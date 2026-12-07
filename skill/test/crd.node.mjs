import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { gate, nextVersion, parseCrd, proposeVariants, specifyPayload, testCoverage, writeBack } from '../scripts/crd.mjs';

const fixture = fileURLToPath(new URL('./fixtures/Filter_Chip_CRD.md', import.meta.url));
const cli = fileURLToPath(new URL('../scripts/crd.mjs', import.meta.url));
const journeyCli = fileURLToPath(new URL('../scripts/journey.mjs', import.meta.url));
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

test('the gate reads the design review from the journey, and a change to sections 1 or 2 makes it stale', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'crd-cli-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'docs', 'crd', 'Filter_Chip_CRD.md');
  const change = join(dir, '.journey', 'filter-chip');
  mkdirSync(dirname(file), { recursive: true });
  mkdirSync(change, { recursive: true });
  writeFileSync(file, ready);
  const gateRun = () => spawnSync(process.execPath, [cli, 'gate', file, '--journey', change], { encoding: 'utf8' });

  let result = gateRun();
  assert.equal(result.status, 1);
  assert.match(result.stdout, /design review is not recorded/);

  const journey = (action, data) => spawnSync(process.execPath, [journeyCli, action, '--change', change, '--data', JSON.stringify(data)], { encoding: 'utf8' });
  assert.equal(journey('start', { figma: 'https://www.figma.com/design/x/y?node-id=1-2', need: 'Filter Chip', intent: 'create' }).status, 0);
  assert.notEqual(journey('design-review', { by: 'Lukas', crd: 'docs/crd/Filter_Chip_CRD.md', artifactRoot: '../..' }).status, 0, 'held must be stated');
  assert.equal(journey('design-review', { by: 'Lukas', held: true, crd: 'docs/crd/Filter_Chip_CRD.md', artifactRoot: '../..' }).status, 0);

  result = gateRun();
  assert.equal(result.status, 0, result.stdout);
  assert.equal(JSON.parse(result.stdout).designReview.by, 'Lukas');

  writeFileSync(file, writeBack(ready, { decision: 'A build note in section 3.' }));
  assert.equal(gateRun().status, 0, 'section 3 notes do not touch the review');

  writeFileSync(file, ready.replace('* F2:', '* F2: Changed.'));
  result = gateRun();
  assert.equal(result.status, 1);
  assert.match(result.stdout, /earlier version of sections 1 and 2/);

  writeFileSync(file, source);
  assert.match(gateRun().stdout, /Open question/);
  mkdirSync(join(dir, 'components'));
  assert.equal(spawnSync(process.execPath, [cli, 'tests', file, '--dir', join(dir, 'components')]).status, 1);
});

test('built sets lifecycle, completes the implementation and bumps the version once', () => {
  assert.equal(nextVersion('0.4.0'), '0.5.0');
  assert.equal(nextVersion('1.2.3'), '1.2.4');
  const after = parseCrd(writeBack(source, { built: true }));
  assert.equal(after.frontMatter.lifecycle, 'built');
  assert.equal(after.frontMatter.version, '0.5.0');
  assert.equal(after.frontMatter.status.implementation, 'complete');
  assert.throws(() => writeBack(source.replace('lifecycle: active', 'lifecycle: backlog'), { built: true }), /Only an active CRD/);
});

test('variants are proposed from the Properties table; layouts chosen in code are flagged for a frame check', () => {
  const variants = proposeVariants(parseCrd(source), { storyPrefix: 'inputs-actions-filterchip' });
  assert.deepEqual(variants.map((variant) => variant.id), ['menu', 'toggle', 'states', 'content', 'popover', 'bottom-sheet']);
  assert.equal(variants[0].storyId, 'inputs-actions-filterchip--menu');
  assert.match(variants[0].reference, /node-id=33005-4017/);
  assert.deepEqual(variants.filter((variant) => variant.checkFrame).map((variant) => variant.id), ['popover', 'bottom-sheet']);
});

test('variants skip Figma-only axes and find a state axis named after its part', () => {
  const table = `| Property | Type | Default | Options | Description |
|---|---|---|---|---|
| Steps | Variant | 2 | 2, 3, 4 | Figma-only: shows each length. |
| Size | Variant | default | default, small | |
| State (step) | Variant | completed | completed, current, upcoming | Set per step. |
| Position (step) | Variant | start | start, middle, end | Figma-only — don't build. |
| Sub Label (step) | Text | Sub label | | |
`;
  const crd = source.replace(/## Properties in Figma\n[\s\S]*?(?=\n## )/, `## Properties in Figma\n\n${table}`);
  const variants = proposeVariants(parseCrd(crd));
  assert.deepEqual(variants.map((variant) => variant.id), ['default', 'small', 'states', 'content']);
  assert.match(variants.find((variant) => variant.id === 'states').from, /^State \(step\): completed, current, upcoming$/);
});
