import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { checkLlm, draftLlm } from '../scripts/llm.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..', '..');
const crdText = readFileSync(join(here, 'fixtures', 'Filter_Chip_CRD.md'), 'utf8');
const componentFile = join(here, 'fixtures', 'Chip.tsx');
const cli = join(here, '..', 'scripts', 'llm.mjs');

const draft = () => draftLlm({ crdText, componentFile, root, packageName: '@acme/ui', componentName: 'Chip' });

test('props, options and the import come from the code', () => {
  const json = draft();
  assert.equal(json.name, 'Chip');
  assert.deepEqual(json.import, { package: '@acme/ui', namedExport: 'Chip' });
  assert.equal(json.props.label.required, true);
  assert.equal(json.props.label.description, "The filter's name");
  assert.equal(json.props.type.required, false);
  assert.equal(json.props.type.default, 'menu');
  assert.equal(json.props.onSelectedChange.type, '(selected: boolean) => void');
  assert.deepEqual(json.options.type, { type: 'enum', values: ['menu', 'toggle'], default: 'menu', description: 'Chip behaviour' });
});

test('purpose, usage, accessibility and related components come from the CRD, without CRD numbers', () => {
  const json = draft();
  assert.match(json.description, /^Lets shoppers narrow a list of results/);
  assert.equal(json.category, 'form-control');
  assert.match(json.usage.when, /^To filter a list of results by one property/);
  assert.match(json.usage.avoid, /use Input Chip/);
  assert.ok(json.usage.guidelines.some((line) => line.startsWith('Closing the menu without the Apply button throws away')));
  assert.equal(json.accessibility.requirements.length, 9);
  assert.match(json.accessibility.requirements[0], /^The clear button is its own focusable control/);
  assert.deepEqual(json.relatedComponents, ['Checkbox', 'Button']);
  assert.deepEqual(json.examples, []);
  assert.doesNotMatch(JSON.stringify(json.usage.guidelines), /\((?:F7)\)/);
});

test('check fails without examples, accepts a complete file and flags wrong props, required flags and stray CRD IDs', () => {
  const json = draft();
  const empty = checkLlm({ crdText, json, componentFile, root, componentName: 'Chip' });
  assert.equal(empty.ok, false);
  assert.ok(empty.problems.some((problem) => /No examples/.test(problem)));

  json.examples = [{ name: 'Basic', code: '<Chip label="Brand" />' }];
  const good = checkLlm({ crdText, json, componentFile, root, componentName: 'Chip' });
  assert.equal(good.ok, true, JSON.stringify(good));
  assert.ok(good.warnings.some((warning) => /CRD IDs \(F4\)/.test(warning)), 'the inline F4 mention is flagged');

  json.props.nope = { type: 'string' };
  json.props.label.required = false;
  json.options.ghost = { type: 'enum', values: [] };
  const bad = checkLlm({ crdText, json, componentFile, root, componentName: 'Chip' });
  assert.equal(bad.ok, false);
  assert.ok(bad.problems.some((problem) => /Prop "nope" is not a prop/.test(problem)));
  assert.ok(bad.problems.some((problem) => /"label": required is false in the file but true/.test(problem)));
  assert.ok(bad.problems.some((problem) => /Option "ghost" is not a prop/.test(problem)));
});

test('check warns about related components the index does not export and props nobody documented', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'llm-index-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const index = join(dir, 'index.ts');
  writeFileSync(index, "export { Checkbox } from './Checkbox';\n");
  const json = draft();
  json.examples = [{ name: 'Basic', code: '<Chip label="x" />' }];
  delete json.props.selected;
  const result = checkLlm({ crdText, json, componentFile, root, indexFile: index, componentName: 'Chip' });
  assert.ok(result.warnings.some((warning) => /Related component "Button" is not exported/.test(warning)));
  assert.ok(!result.warnings.some((warning) => /Related component "Checkbox"/.test(warning)));
  assert.ok(result.warnings.some((warning) => /Prop "selected" exists in the code but is not documented/.test(warning)));
});

test('the command line drafts a file, refuses to overwrite it and checks it', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'llm-cli-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const crdFile = join(here, 'fixtures', 'Filter_Chip_CRD.md');
  const out = join(dir, 'Chip.llm.json');
  const args = ['draft', crdFile, '--component', componentFile, '--root', root, '--package', '@acme/ui', '--out', out];
  assert.equal(spawnSync(process.execPath, [cli, ...args], { encoding: 'utf8' }).status, 0);
  const again = spawnSync(process.execPath, [cli, ...args], { encoding: 'utf8' });
  assert.equal(again.status, 1);
  assert.match(again.stderr, /already exists/);
  const check = spawnSync(process.execPath, [cli, 'check', crdFile, '--component', componentFile, '--file', out, '--root', root], { encoding: 'utf8' });
  assert.equal(check.status, 1);
  assert.match(check.stdout, /No examples/);
});

test('related components ignore a "None" children list', async () => {
  const { relatedOf } = await import('../scripts/llm.mjs');
  assert.deepEqual(relatedOf('**Children:**\n\nNone.\n\n**Used in:**'), []);
  assert.deepEqual(relatedOf('**Children:** Button and Checkbox in the component library.'), ['Button', 'Checkbox']);
});
