import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { configSnippet, doctor, install } from '../bin/ds-component-build.mjs';

const packageRoot = join(dirname(fileURLToPath(import.meta.url)), '..');

function project({ storybook = true } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'dscb-install-'));
  writeFileSync(join(dir, 'package.json'), JSON.stringify({ devDependencies: { '@storybook/react-vite': '^9.0.0' } }));
  if (storybook) {
    mkdirSync(join(dir, '.storybook'));
    writeFileSync(join(dir, '.storybook', 'main.ts'), 'export default { stories: [] };\n');
  }
  return dir;
}
const cleanup = (...dirs) => dirs.forEach((dir) => rmSync(dir, { recursive: true, force: true }));

test('the bundled kit is byte-for-byte the pinned upstream commit', () => {
  const lock = JSON.parse(readFileSync(join(packageRoot, 'kit.lock.json'), 'utf8'));
  const found = {};
  const walk = (directory) => {
    for (const entry of readdirSync(directory).sort()) {
      const path = join(directory, entry);
      if (statSync(path).isDirectory()) walk(path);
      else found[relative(join(packageRoot, 'kit'), path)] = createHash('sha256').update(readFileSync(path)).digest('hex');
    }
  };
  walk(join(packageRoot, 'kit'));
  assert.deepEqual(found, lock.files);
  assert.match(lock.commit, /^[0-9a-f]{40}$/);
  assert.match(readFileSync(join(packageRoot, 'kit', 'LICENSE'), 'utf8'), /Cassie Groos/);
});

test('install adds the kit skills, the build skill, the kit documents and the gallery; a second run changes nothing', () => {
  const dir = project();
  try {
    const first = install(dir);
    for (const skill of ['ds-setup', 'ds-crd-write', 'ds-crd-review', 'ds-crd-update', 'ds-design-component', 'ds-simplify-prose', 'ds-component-build']) {
      assert.ok(existsSync(join(dir, '.claude/skills', skill, 'SKILL.md')), skill);
    }
    assert.ok(existsSync(join(dir, '.claude/skills/ds-component-build/scripts/journey.mjs')));
    assert.ok(existsSync(join(dir, '.claude/CLAUDE.kit.md')));
    assert.ok(existsSync(join(dir, '.claude/design-system.config.md')));
    assert.ok(existsSync(join(dir, 'docs/crd/crd-template.md')));
    assert.ok(existsSync(join(dir, '.claude/CRD-DS-workflow-starter.LICENSE')));
    assert.ok(existsSync(join(dir, '.storybook/review/DesignerReview.tsx')));
    assert.equal(existsSync(join(dir, '.claude/skills/ds-component-build/test')), false);
    assert.equal(first.kept.length, 0);

    const second = install(dir);
    assert.deepEqual([second.installed, second.updated, second.kept], [[], [], []]);
    assert.equal(second.unchanged.length, first.installed.length);
  } finally { cleanup(dir); }
});

test('your own documents are never overwritten, even with --force; changed tooling is kept until --force', () => {
  const dir = project();
  try {
    mkdirSync(join(dir, '.claude'), { recursive: true });
    writeFileSync(join(dir, '.claude/design-system.config.md'), 'my config\n');
    writeFileSync(join(dir, 'CLAUDE.md'), 'my notes\n@.claude/CLAUDE.kit.md\n');
    install(dir);
    writeFileSync(join(dir, '.storybook/review/review.css'), 'edited');

    const plain = install(dir);
    assert.ok(plain.kept.some((item) => item.file === join('.storybook', 'review', 'review.css') && /--force/.test(item.reason)));
    assert.equal(readFileSync(join(dir, '.storybook/review/review.css'), 'utf8'), 'edited');

    const forced = install(dir, { force: true });
    assert.ok(forced.updated.includes(join('.storybook', 'review', 'review.css')));
    assert.notEqual(readFileSync(join(dir, '.storybook/review/review.css'), 'utf8'), 'edited');
    assert.equal(readFileSync(join(dir, '.claude/design-system.config.md'), 'utf8'), 'my config\n');
    assert.equal(readFileSync(join(dir, 'CLAUDE.md'), 'utf8'), 'my notes\n@.claude/CLAUDE.kit.md\n');
    assert.ok(forced.kept.some((item) => item.file === 'CLAUDE.md' && item.reason === 'your document'));
  } finally { cleanup(dir); }
});

test('a repository without Storybook gets the skills and documents and a note that the gallery was skipped', () => {
  const dir = project({ storybook: false });
  try {
    const result = install(dir);
    assert.ok(existsSync(join(dir, '.claude/skills/ds-crd-write/SKILL.md')));
    assert.equal(existsSync(join(dir, '.storybook')), false);
    assert.ok(result.skipped.includes(join('.storybook', 'review', 'DesignerReview.tsx')));
    assert.equal(result.hasStorybook, false);
  } finally { cleanup(dir); }
});

test('install --with-tests adds the skill tests, the fixture story and the browser spec, in a custom skills folder', () => {
  const dir = project();
  try {
    install(dir, { withTests: true, skillsDir: 'tools/skills' });
    assert.ok(existsSync(join(dir, 'tools/skills/ds-component-build/test/browser.config.mjs')));
    assert.ok(existsSync(join(dir, 'tools/skills/ds-crd-write/SKILL.md')));
    assert.ok(existsSync(join(dir, '.storybook/review/fixtures/Button.stories.tsx')));
    assert.ok(existsSync(join(dir, 'browser-tests/designer-review.spec.ts')));
  } finally { cleanup(dir); }
});

test('doctor reports what is missing until the Storybook plugin is registered', () => {
  const dir = project();
  try {
    install(dir);
    const failing = (list) => list.filter((item) => !item.ok).map((item) => item.name);
    const before = failing(doctor(dir));
    assert.equal(before.includes('CLAUDE.md imports the kit rules'), false, 'the kit CLAUDE.md already imports the kit rules');
    assert.ok(before.includes('Storybook config registers reviewPlugin'));
    assert.match(configSnippet(dir), /from '\.\.\/\.claude\/skills\/ds-component-build\/scripts\/review-server\.mjs'/);
    writeFileSync(join(dir, '.storybook/main.ts'), "stories: ['./review/**/*.stories.tsx']; plugins: [reviewPlugin()]");
    const after = failing(doctor(dir));
    assert.equal(after.includes('Storybook config registers reviewPlugin'), false);
    assert.equal(after.includes('Skill ds-crd-write installed'), false);
  } finally { cleanup(dir); }
});

test('doctor checks the hand-offs: kit additions in CLAUDE.md, config § Sources and the code token table', () => {
  const dir = project();
  try {
    install(dir);
    const failing = () => doctor(dir).filter((item) => !item.ok).map((item) => item.name);
    let names = failing();
    assert.ok(names.includes('CLAUDE.md carries the kit additions (tickets, ready for dev, build)'));
    assert.ok(names.includes('Config § Sources names the components, tokens and icons packages'));
    assert.ok(names.includes('design-foundations.md maps Figma tokens to code (§ Code tokens)'));

    const claude = readFileSync(join(dir, 'CLAUDE.md'), 'utf8');
    writeFileSync(join(dir, 'CLAUDE.md'), `${claude}\n## Workflow kit additions (ds-component-build)\n`);
    const configPath = join(dir, '.claude/design-system.config.md');
    writeFileSync(configPath, readFileSync(configPath, 'utf8')
      .replace(/\| `package_components` \| — \|/, '| `package_components` | @acme/ui |')
      .replace(/\| `package_tokens` \| — \|/, '| `package_tokens` | @acme/tokens |')
      .replace(/\| `package_icons` \| — \|/, '| `package_icons` | @acme/icons |'));
    const foundations = join(dir, 'docs/design/design-foundations.md');
    writeFileSync(foundations, `${readFileSync(foundations, 'utf8')}\n## Code tokens\n`);
    names = failing();
    assert.equal(names.includes('CLAUDE.md carries the kit additions (tickets, ready for dev, build)'), false);
    assert.equal(names.includes('Config § Sources names the components, tokens and icons packages'), false);
    assert.equal(names.includes('design-foundations.md maps Figma tokens to code (§ Code tokens)'), false);
  } finally { cleanup(dir); }
});

test('install skips the kit folder READMEs when the config keeps components and tokens elsewhere', () => {
  const dir = project();
  try {
    mkdirSync(join(dir, '.claude'), { recursive: true });
    writeFileSync(join(dir, '.claude/design-system.config.md'),
      '| `component_code_dir` | `shared-components/react/` | |\n| `token_export_dir` | — | |\n');
    install(dir);
    assert.equal(existsSync(join(dir, 'components/README.md')), false);
    assert.equal(existsSync(join(dir, 'tokens/README.md')), true);
  } finally { cleanup(dir); }
});
