import test from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, mkdirSync, readFileSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { randomUUID } from 'node:crypto';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { withScenarioLevels } from './levels.mjs';

const cli = fileURLToPath(new URL('../scripts/icons.mjs', import.meta.url));
const journeyCli = fileURLToPath(new URL('../scripts/journey.mjs', import.meta.url));

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'icons-test-'));
  const change = join(root, 'change');
  const icon = join(root, 'node_modules/@example/icons');
  mkdirSync(change, { recursive: true });
  mkdirSync(icon, { recursive: true });
  writeFileSync(join(root, 'package.json'), JSON.stringify({
    name: 'fixture', dependencies: { '@example/icons': '1.0.0' },
  }));
  writeFileSync(join(root, 'pnpm-lock.yaml'), "lockfileVersion: '9.0'\n");
  writeFileSync(join(icon, 'package.json'), JSON.stringify({
    name: '@example/icons', version: '1.0.0', type: 'module', exports: { './react': './index.js' },
  }));
  writeFileSync(join(icon, 'index.js'), 'export const Search = 1;\n');
  writeFileSync(join(change, 'component-journey.json'), '{}\n');
  const git = (...args) => spawnSync('git', ['-c', 'user.name=test', '-c', 'user.email=test@example.com', ...args], { cwd: root });
  git('init', '-q');
  git('commit', '-q', '--allow-empty', '-m', 'fixture');
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return { root, change, icon };
}

function command(f, action, data) {
  const args = [cli, action, '--change', f.change];
  if (data !== undefined) args.push('--data', JSON.stringify(data));
  const result = spawnSync(process.execPath, args, {
    cwd: f.root, encoding: 'utf8', env: { ...process.env, PATH: `${join(f.root, 'bin')}:${process.env.PATH}` },
  });
  return { ...result, output: result.stdout ? JSON.parse(result.stdout) : null };
}

function journey(f, action, data) {
  data = withScenarioLevels(action, data);
  const args = [journeyCli, action, '--change', f.change];
  if (data !== undefined) args.push('--data', JSON.stringify(data));
  const result = spawnSync(process.execPath, args, { cwd: f.root, encoding: 'utf8' });
  return { ...result, output: result.stdout ? JSON.parse(result.stdout) : null };
}

const inventory = {
  packageRoot: '.', packageName: '@example/icons', channel: 'staging',
  requirements: [{ identity: 'Search', slot: 'Search button', state: 'default', exportName: 'Search', subpath: './react' }],
};

test('inventory checks the installed package and exact export', (t) => {
  const f = fixture(t);
  const result = command(f, 'icon-inventory', inventory);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.output.ready, true);
  assert.equal(result.output.version, '1.0.0');
});

test('approved refresh selects the configured published channel and verifies the installed result', (t) => {
  const f = fixture(t);
  mkdirSync(join(f.root, 'bin'));
  const pnpm = join(f.root, 'bin/pnpm');
  writeFileSync(pnpm, `#!/usr/bin/env node
const fs = require('fs');
const path = require('path');
const args = process.argv.slice(2);
fs.appendFileSync('calls', JSON.stringify(args) + '\\n');
if (args[0] === 'view' && args[1] === '@example/icons@staging' && args[2] === 'version' && args[3] === '--json') {
  console.log(JSON.stringify('1.1.0-staging.2'));
} else if (args[0] === '--dir' && args[2] === 'add' && args[3] === '@example/icons@1.1.0-staging.2') {
  const pkg = path.join('node_modules/@example/icons', 'package.json');
  const json = JSON.parse(fs.readFileSync(pkg));
  json.version = '1.1.0-staging.2';
  fs.writeFileSync(pkg, JSON.stringify(json));
  fs.writeFileSync('node_modules/@example/icons/index.js', 'export const SearchFilled = 1;\\n');
  const manifest = JSON.parse(fs.readFileSync('package.json'));
  manifest.dependencies['@example/icons'] = '1.1.0-staging.2';
  fs.writeFileSync('package.json', JSON.stringify(manifest));
  fs.appendFileSync('pnpm-lock.yaml', '# updated\\n');
} else { console.error('unexpected package manager arguments'); process.exit(1); }
`);
  chmodSync(pnpm, 0o755);
  command(f, 'icon-inventory', { ...inventory, requirements: [{ ...inventory.requirements[0], exportName: 'SearchFilled' }] });
  command(f, 'icon-confirm', { confirmed: true, by: 'Designer' });
  command(f, 'icon-permission', { approved: true });
  const result = command(f, 'icon-refresh', {});
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.output.ready, true);
  assert.equal(result.output.version, '1.1.0-staging.2');
  assert.deepEqual(result.output.changes.sort(), ['package.json', 'pnpm-lock.yaml']);
  assert.match(readFileSync(join(f.root, 'calls'), 'utf8'), /@example\/icons@staging/);
  assert.equal(command(f, 'status').output.ready, true);
  const manifest = JSON.parse(readFileSync(join(f.root, 'package.json'), 'utf8'));
  manifest.dependencies['@example/icons'] = '1.0.0';
  writeFileSync(join(f.root, 'package.json'), JSON.stringify(manifest));
  assert.equal(command(f, 'status').output.ready, false);
  manifest.dependencies['@example/icons'] = '1.1.0-staging.2';
  writeFileSync(join(f.root, 'package.json'), JSON.stringify(manifest));
  const installed = JSON.parse(readFileSync(join(f.icon, 'package.json'), 'utf8'));
  installed.version = '1.0.0';
  writeFileSync(join(f.icon, 'package.json'), JSON.stringify(installed));
  assert.equal(command(f, 'status').output.ready, false);
});

test('missing artwork stays blocked through designer confirmation and declined permission', (t) => {
  const f = fixture(t);
  const missing = { ...inventory, requirements: [{ ...inventory.requirements[0], exportName: 'SearchFilled', state: 'selected' }] };
  const initial = command(f, 'icon-inventory', missing);
  assert.equal(initial.output.ready, false);
  assert.match(initial.output.blockers.join(' '), /Search.*Search button.*selected.*SearchFilled/);
  assert.notEqual(command(f, 'icon-permission', { approved: true }).status, 0);
  assert.equal(command(f, 'icon-confirm', { by: 'Designer', confirmed: true }).output.ready, false);
  writeFileSync(join(f.icon, 'index.js'), 'export const SearchFilled = 1;\n');
  assert.equal(command(f, 'status').output.ready, false);
  assert.equal(command(f, 'icon-permission', { approved: false }).output.ready, false);
  assert.notEqual(command(f, 'icon-refresh', {}).status, 0);
});

test('a published version without the exact icon remains blocked and can be retried', (t) => {
  const f = fixture(t);
  mkdirSync(join(f.root, 'bin'));
  const pnpm = join(f.root, 'bin/pnpm');
  writeFileSync(pnpm, `#!/usr/bin/env node
const fs = require('fs');
const args = process.argv.slice(2);
if (args[0] === 'view') console.log(JSON.stringify('1.1.0-staging.2'));
else {
  const p = 'node_modules/@example/icons/package.json';
  const pkg = JSON.parse(fs.readFileSync(p));
  pkg.version = '1.1.0-staging.2';
  fs.writeFileSync(p, JSON.stringify(pkg));
  const manifest = JSON.parse(fs.readFileSync('package.json'));
  manifest.dependencies['@example/icons'] = pkg.version;
  fs.writeFileSync('package.json', JSON.stringify(manifest));
  if (fs.existsSync('retry')) fs.writeFileSync('node_modules/@example/icons/index.js', 'export const SearchFilled = 1;\\n');
}
`);
  chmodSync(pnpm, 0o755);
  command(f, 'icon-inventory', { ...inventory, requirements: [{ ...inventory.requirements[0], exportName: 'SearchFilled' }] });
  command(f, 'icon-confirm', { confirmed: true, by: 'Designer' });
  command(f, 'icon-permission', { approved: true });
  const failed = command(f, 'icon-refresh', {});
  assert.notEqual(failed.status, 0);
  assert.match(failed.output.error, /missing.*SearchFilled/i);
  assert.equal(command(f, 'status').output.ready, false);
  writeFileSync(join(f.root, 'retry'), '');
  const retry = command(f, 'icon-refresh', {});
  assert.equal(retry.status, 0, retry.stderr || retry.output?.error);
  assert.equal(retry.output.ready, true);
});

test('verified absence is explicit and survives a restart', (t) => {
  const f = fixture(t);
  assert.notEqual(command(f, 'icon-inventory', { requirements: [] }).status, 0);
  assert.equal(command(f, 'icon-inventory', { requirements: [], noIcons: true }).output.ready, true);
  assert.equal(command(f, 'status').output.ready, true);
});

for (const failure of ['registry', 'install', 'conflict']) {
  test(`${failure} failure is reported and preserves existing dependency files`, (t) => {
    const f = fixture(t);
    mkdirSync(join(f.root, 'bin'));
    const pnpm = join(f.root, 'bin/pnpm');
    writeFileSync(pnpm, `#!/usr/bin/env node
const fs = require('fs');
const mode = ${JSON.stringify(failure)};
if (process.argv[2] === 'view') {
  if (mode === 'registry') { console.error('registry unavailable'); process.exit(1); }
  console.log(JSON.stringify('1.1.0-staging.2'));
} else {
  if (mode === 'install') { console.error('install failed'); process.exit(1); }
  const manifest = JSON.parse(fs.readFileSync('package.json'));
  manifest.dependencies['@example/icons'] = '1.1.0-staging.2';
  delete manifest.dependencies.unrelated;
  fs.writeFileSync('package.json', JSON.stringify(manifest));
  fs.writeFileSync('pnpm-lock.yaml', 'damaged\\n');
}

`);
    chmodSync(pnpm, 0o755);
    const manifest = JSON.parse(readFileSync(join(f.root, 'package.json'), 'utf8'));
    manifest.dependencies.unrelated = '^2.0.0';
    writeFileSync(join(f.root, 'package.json'), JSON.stringify(manifest));
    const before = readFileSync(join(f.root, 'package.json'), 'utf8');
    const lock = readFileSync(join(f.root, 'pnpm-lock.yaml'), 'utf8');
    command(f, 'icon-inventory', { ...inventory, requirements: [{ ...inventory.requirements[0], exportName: 'SearchFilled' }] });
    command(f, 'icon-confirm', { confirmed: true, by: 'Designer' });
    command(f, 'icon-permission', { approved: true });
    const result = command(f, 'icon-refresh', {});
    assert.notEqual(result.status, 0);
    assert.match(result.output.error, new RegExp(failure, 'i'));
    assert.equal(command(f, 'status').output.ready, false);
    assert.equal(readFileSync(join(f.root, 'package.json'), 'utf8'), before);
    assert.equal(readFileSync(join(f.root, 'pnpm-lock.yaml'), 'utf8'), lock);
  });
}

test('refresh refuses to discard unrelated existing lockfile edits', (t) => {
  const f = fixture(t);
  mkdirSync(join(f.root, 'bin'));
  const pnpm = join(f.root, 'bin/pnpm');
  writeFileSync(pnpm, `#!/usr/bin/env node
const fs = require('fs');
if (process.argv[2] === 'view') console.log(JSON.stringify('1.1.0-staging.2'));
else {
  const manifest = JSON.parse(fs.readFileSync('package.json'));
  manifest.dependencies['@example/icons'] = '1.1.0-staging.2';
  fs.writeFileSync('package.json', JSON.stringify(manifest));
  fs.writeFileSync('pnpm-lock.yaml', "lockfileVersion: '9.0'\\n");
  const p = 'node_modules/@example/icons/package.json';
  const pkg = JSON.parse(fs.readFileSync(p));
  pkg.version = '1.1.0-staging.2';
  fs.writeFileSync(p, JSON.stringify(pkg));
  fs.writeFileSync('node_modules/@example/icons/index.js', 'export const SearchFilled = 1;\\n');
}
`);
  chmodSync(pnpm, 0o755);
  const lock = "lockfileVersion: '9.0'\n# unrelated edit\n";
  writeFileSync(join(f.root, 'pnpm-lock.yaml'), lock);
  command(f, 'icon-inventory', { ...inventory, requirements: [{ ...inventory.requirements[0], exportName: 'SearchFilled' }] });
  command(f, 'icon-confirm', { confirmed: true, by: 'Designer' });
  command(f, 'icon-permission', { approved: true });
  const result = command(f, 'icon-refresh', {});
  assert.notEqual(result.status, 0);
  assert.match(result.output.error, /conflict/i);
  assert.equal(readFileSync(join(f.root, 'pnpm-lock.yaml'), 'utf8'), lock);
});

test('real journey CLI blocks build until exact icon inventory is verified', (t) => {
  function approvedJourney() {
    const f = fixture(t);
    unlinkSync(join(f.change, 'component-journey.json'));
    const run = (action, data) => {
      const result = journey(f, action, data);
      assert.equal(result.status, 0, result.stderr);
      return result.output;
    };
    run('start', { figma: 'figma://search', need: 'Search', intent: 'create' });
    run('handover', { connected: true, observed: 'Search button', missingRequired: [], missingOptional: [], overlap: 'none' });
    const artifacts = {};
    for (const name of ['crd']) {
      artifacts[name] = `${name}.md`;
      writeFileSync(join(f.change, artifacts[name]), name);
    }
    run('specify', {
      artifacts, requirements: [{ id: 'search', scenarios: ['submit'] }],
      variants: [{ id: 'default', title: 'Default', referenceException: 'specification-only', rationale: 'Specified layout' }],
      questions: [], conflicts: [],
    });
    run('approve-spec', { by: 'Owner', what: 'Design and requirements', when: '2026-11-27', designApproved: true, requirementsApproved: true });
    writeFileSync(join(f.change, 'component.tsx'), 'Search component');
    return f;
  }
  const candidate = (f) => ({ root: f.change, paths: ['component.tsx'], scopeConfirmed: true });
  const check = { id: 'search-test', status: 'pass', method: 'automated', detail: 'Passed', proof: 'test output' };

  const missing = approvedJourney();
  assert.equal(journey(missing, 'status').output.stage, 'icons');
  assert.notEqual(journey(missing, 'candidate', candidate(missing)).status, 0);
  assert.notEqual(journey(missing, 'check', check).status, 0);
  const missingInventory = { ...inventory, requirements: [{ ...inventory.requirements[0], exportName: 'SearchFilled' }] };
  const inventoried = journey(missing, 'icon-inventory', missingInventory);
  assert.equal(inventoried.status, 0, inventoried.stderr);
  assert.match(inventoried.output.blockers.join(' '), /SearchFilled/);
  const confirmed = journey(missing, 'icon-confirm', { confirmed: true, by: 'Designer' });
  assert.equal(confirmed.status, 0, confirmed.stderr);
  assert.equal(confirmed.output.stage, 'icons');
  writeFileSync(join(missing.icon, 'index.js'), 'export const SearchFilled = 1;\n');
  assert.notEqual(journey(missing, 'candidate', candidate(missing)).status, 0);
  assert.notEqual(journey(missing, 'check', check).status, 0);

  const available = approvedJourney();
  const verified = journey(available, 'icon-inventory', inventory);
  assert.equal(verified.status, 0, verified.stderr);
  assert.equal(verified.output.stage, 'build');
  const built = journey(available, 'candidate', candidate(available));
  assert.equal(built.status, 0, built.stderr);
  assert.equal(built.output.stage, 'review');
  const checked = journey(available, 'check', check);
  assert.equal(checked.status, 0, checked.stderr);
});
