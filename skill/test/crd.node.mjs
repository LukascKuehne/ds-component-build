import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { gate, parseCrd, specifyPayload, testCoverage, writeBack } from '../scripts/crd.mjs';

const fixture = fileURLToPath(new URL('./fixtures/Filter_Chip_CRD.md', import.meta.url));
const cli = fileURLToPath(new URL('../scripts/crd.mjs', import.meta.url));
const source = readFileSync(fixture, 'utf8');
const ready = source
  .replace(/\| The MDS focus.*\n/, '| The MDS focus colour fails. | MDS owners | Before build | deferred: MDS decides after launch |\n')
  .replace(/\| The counter falls.*\n/, '| The counter fails. | Designer | Before build | Closed |\n');

test('parses front matter and numbered statements, including wrapped lines and [review]', () => {
  const crd = parseCrd(source);
  assert.equal(crd.frontMatter.lifecycle, 'active');
  assert.equal(crd.frontMatter.status.design_specs, 'complete');
  assert.equal(crd.statements.length, 44);
  const f6 = crd.statements.find((statement) => statement.id === 'F6');
  assert.match(f6.text, /only when the Apply button is activated/);
  assert.equal(crd.statements.find((statement) => statement.id === 'F11').text.includes('one\n'), false);
  assert.match(crd.statements.find((statement) => statement.id === 'F11').text, /when no value is applied, and the clear button when one or more are\.$/);
  assert.equal(crd.statements.find((statement) => statement.id === 'S8').review, true);
  assert.equal(crd.questions.length, 2);
});

test('the gate blocks on open questions, [open] markers and an unconfirmed design review', () => {
  assert.deepEqual(gate(parseCrd(source), { designReviewHeld: true }).blockers.length, 2);
  assert.equal(gate(parseCrd(ready)).blockers.length, 1);
  assert.equal(gate(parseCrd(ready), { designReviewHeld: true }).ready, true);
  const marked = ready.replace('* F2:', '* [open] F2:');
  assert.match(gate(parseCrd(marked), { designReviewHeld: true }).blockers.join(' '), /1 \[open\] marker/);
  const draft = ready.replace('lifecycle: active', 'lifecycle: backlog').replace('design_specs: complete', 'design_specs: in_progress');
  const blockers = gate(parseCrd(draft), { designReviewHeld: true }).blockers.join(' ');
  assert.match(blockers, /lifecycle is backlog/);
  assert.match(blockers, /design_specs is in_progress/);
});

test('extract groups statements by concern and assigns test levels', () => {
  const payload = specifyPayload(parseCrd(source), 'docs/crd/Filter_Chip_CRD.md');
  assert.deepEqual(payload.artifacts, { crd: 'docs/crd/Filter_Chip_CRD.md' });
  assert.deepEqual(payload.requirements.map((requirement) => requirement.id),
    ['functional', 'states', 'behaviour', 'content', 'accessibility', 'integration']);
  assert.equal(payload.scenarioLevels['functional/F6'], 'unit');
  assert.equal(payload.scenarioLevels['states/S4'], 'browser');
  assert.equal(payload.scenarioLevels['states/S8'], 'human');
  assert.equal(Object.keys(payload.scenarioLevels).length, 44);
});

test('test coverage matches statement IDs in test names, not substrings', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'crd-tests-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  writeFileSync(join(dir, 'chip.test.tsx'), `
    test('F1 a chip is a toggle or a menu chip', () => {});
    it("F10 a toggle chip has no trailing icon", () => {});
    test.skip('S1 default', () => {});
    test('F11 and F12 share a case', () => {});
  `);
  const browser = join(dir, 'browser');
  mkdirSync(browser);
  writeFileSync(join(browser, 'chip.spec.ts'), "test('F2 toggles on Space', () => {}); test('A8 focuses the first option', () => {});");
  const result = testCoverage(parseCrd(source), [dir, browser]);
  assert.deepEqual(['F1', 'F10', 'S1', 'F11', 'F12'].filter((id) => !result.covered.includes(id)), []);
  assert.equal(result.covered.includes('F2'), true);
  assert.equal(result.covered.includes('A8'), true);
  assert.equal(result.covered.includes('F13'), false);
  assert.deepEqual(result.review, ['S8']);
});

test('write-back changes only section 3, status.implementation and last_updated', () => {
  const crd = parseCrd(source);
  const updated = writeBack(source, {
    statusImplementation: 'in_progress',
    decision: 'Render the menu in a portal so it escapes clipping.',
    deviation: 'Width is reserved for the bold label in code only.',
  });
  const after = parseCrd(updated);
  assert.equal(after.frontMatter.status.implementation, 'in_progress');
  assert.equal(after.sections['1'], crd.sections['1']);
  assert.equal(after.sections['2'], crd.sections['2']);
  assert.equal(after.sections['4'], crd.sections['4']);
  assert.match(after.sections['3'], /## Implementation decisions\n\n\* \d{4}-\d\d-\d\d: Render the menu in a portal/);
  assert.match(after.sections['3'], /## Dev notes & deviations\n\n\* \d{4}-\d\d-\d\d: Width is reserved/);
  const twice = parseCrd(writeBack(updated, { decision: 'A second decision.' }));
  assert.match(twice.sections['3'], /portal so it escapes clipping\.\n\* \d{4}-\d\d-\d\d: A second decision\./);
  assert.throws(() => writeBack(source, { statusImplementation: 'done' }), /not_started, in_progress or complete/);
});

test('the CLI exits 1 with blockers until the CRD is ready', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'crd-cli-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'Filter_Chip_CRD.md');
  copyFileSync(fixture, file);
  const blocked = spawnSync(process.execPath, [cli, 'gate', file, '--design-review-held'], { encoding: 'utf8' });
  assert.equal(blocked.status, 1);
  assert.match(blocked.stdout, /Open question/);
  writeFileSync(file, ready);
  assert.equal(execFileSync(process.execPath, [cli, 'gate', file, '--design-review-held'], { encoding: 'utf8' }).includes('"ready": true'), true);
  mkdirSync(join(dir, 'components'));
  assert.equal(spawnSync(process.execPath, [cli, 'tests', file, '--dir', join(dir, 'components')]).status, 1);
});
