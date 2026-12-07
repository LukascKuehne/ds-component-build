import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { configValue, readConfig } from '../scripts/config.mjs';
import { expectedStages, planTickets, proposeMoves, renderPlan } from '../scripts/tickets.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..', '..');
const kitConfig = readFileSync(join(root, 'kit', '.claude', 'design-system.config.md'), 'utf8');
const crd = readFileSync(join(root, 'skill', 'test', 'fixtures', 'Filter_Chip_CRD.md'), 'utf8');
const jiraConfig = kitConfig
  .replace('| `tracker` | — |', '| `tracker` | Jira |')
  .replace('| `adapter` | — |', '| `adapter` | `ds-ticket/adapters/jira.md` |')
  .replace('| `board` | — |', '| `board` | DS |')
  .replace('| `new_items_go_to` | — |', '| `new_items_go_to` | Backlog |')
  .replace('| `slug` | e.g.', '| `slug` | e.g.');

test('the config reader finds values by section and key and treats a dash or an empty cell as not set', () => {
  const config = readConfig(kitConfig);
  assert.equal(configValue(config, 'Repo', 'default_branch'), 'main');
  assert.equal(configValue(config, 'Repo', 'docs_site'), null);
  assert.equal(configValue(config, 'Tracker', 'tracker'), null);
  assert.equal(configValue(readConfig(jiraConfig), 'Tracker', 'tracker'), 'Jira');
  assert.equal(configValue(readConfig(jiraConfig), 'Tracker', 'adapter'), 'ds-ticket/adapters/jira.md');
  assert.deepEqual(config['Tracker spin-up'].component.length, 2);
  assert.equal(configValue(config, 'Nope', 'key'), null);
});

test('the plan lists the container and the work items from config § Tracker spin-up, with the Figma and CRD links', () => {
  const config = readConfig(`${jiraConfig}\n## Repo\n\n| Key | Value |\n|---|---|\n| \`url\` | https://github.com/acme/ds |\n| \`default_branch\` | main |\n`);
  const plan = planTickets({ crd, crdPath: 'docs/crd/Filter_Chip_CRD.md', config });
  assert.equal(plan.tracker, 'Jira');
  assert.equal(plan.container.summary, 'Component: Filter Chip');
  assert.deepEqual(plan.items.map((item) => item.summary), ['Write the Filter Chip CRD', 'Design the Filter Chip component', 'Develop the Filter Chip component']);
  assert.deepEqual(plan.links.map((link) => link.url), [
    'https://www.figma.com/design/6eBMsT6rIV3rKJE07YLBXD/Core-Components--Chip--Copy-?node-id=33005-4017',
    'https://github.com/acme/ds/blob/main/docs/crd/Filter_Chip_CRD.md',
  ]);
  const develop = plan.items[2].description;
  assert.match(develop, /44 numbered statements/);
  assert.match(develop, /figma\.com/);
  assert.equal(plan.rules.showBeforeCreating, true);
  assert.deepEqual(plan.missing, ['access']);
});

test('an amendment plan needs its number and summary, and notes the item that is only written when missing', () => {
  const config = readConfig(jiraConfig);
  assert.throws(() => planTickets({ crd, crdPath: 'x.md', config, kind: 'amendment' }), /--amendment/);
  const plan = planTickets({ crd, crdPath: 'x.md', config, kind: 'amendment', amendment: { n: '2', summary: 'Add a disabled state' } });
  assert.equal(plan.container.summary, 'Component: Filter Chip — Amendment 2: Add a disabled state');
  assert.equal(plan.items.length, 4);
  assert.match(plan.items[0].note, /only if not written/);
  assert.equal(plan.items[0].summary, 'Write Amendment 2 in the Filter Chip CRD');
});

test('the rendered plan says which config values are still empty and never calls a tracker', () => {
  const plan = planTickets({ crd, crdPath: 'docs/crd/Filter_Chip_CRD.md', config: readConfig(kitConfig) });
  const text = renderPlan(plan);
  assert.match(text, /Config values still empty: tracker, adapter, access, board/);
  assert.match(text, /3\. Develop the Filter Chip component/);
});

test('the command line prints the plan for a CRD and exits 1 without arguments', () => {
  const script = join(here, '..', 'scripts', 'tickets.mjs');
  const crdFile = join(root, 'skill', 'test', 'fixtures', 'Filter_Chip_CRD.md');
  const configFile = join(root, 'kit', '.claude', 'design-system.config.md');
  const run = spawnSync(process.execPath, [script, 'plan', crdFile, '--config', configFile, '--json'], { encoding: 'utf8' });
  assert.equal(run.status, 0, run.stderr);
  assert.equal(JSON.parse(run.stdout).items.length, 3);
  assert.equal(spawnSync(process.execPath, [script, 'plan'], { encoding: 'utf8' }).status, 1);
});

test('tickets can be planned when work starts, before the CRD exists', () => {
  const plan = planTickets({ config: readConfig(jiraConfig), name: 'Filter Chip', figma: 'https://www.figma.com/design/x/y?node-id=1-2' });
  assert.equal(plan.container.summary, 'Component: Filter Chip');
  assert.equal(plan.items.length, 3);
  assert.deepEqual(plan.links.map((link) => link.title), ['Filter Chip in Figma']);
  assert.match(plan.items[2].description, /once it is ready for dev/);
  assert.throws(() => planTickets({ config: readConfig(jiraConfig) }), /--name/);
});

test('expected stages follow the work, and only forward moves are proposed', () => {
  assert.deepEqual(expectedStages({}), { container: 'new', write: 'new', design: 'new', develop: 'new' });
  const interviewing = crd.replace('requirements: complete', 'requirements: in_progress').replace('design_specs: complete', 'design_specs: not_started');
  assert.deepEqual(expectedStages({ crd: interviewing }), { container: 'new', write: 'in_progress', design: 'new', develop: 'new' });
  assert.equal(expectedStages({ crd }).develop, 'new', 'designed but not ready for dev: the open questions block it');
  assert.deepEqual(expectedStages({ crd, readyForDev: true }), { container: 'ready_for_dev', write: 'verify', design: 'verify', develop: 'ready_for_dev' });
  assert.deepEqual(expectedStages({ crd, readyForDev: true, building: true }), { container: 'in_progress', write: 'verify', design: 'verify', develop: 'in_progress' });
  assert.deepEqual(expectedStages({ crd: crd.replace('lifecycle: active', 'lifecycle: built') }), { container: 'verify', write: 'verify', design: 'verify', develop: 'verify' });

  const moves = proposeMoves({ container: 'ready_for_dev', write: 'done', design: 'in_review', develop: 'blocked' }, { container: 'in_progress', write: 'verify', design: 'verify', develop: 'ready_for_dev' });
  assert.deepEqual(moves, [{ item: 'container', from: 'ready_for_dev', to: 'in_progress' }, { item: 'design', from: 'in_review', to: 'verify' }]);
  assert.deepEqual(proposeMoves({ develop: 'in_progress' }, { develop: 'ready_for_dev' }), [], 'never backwards');
});
