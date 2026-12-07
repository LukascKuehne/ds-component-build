import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { configSnippet, doctor, install } from '../bin/ds-component-build.mjs';

function project() {
  const dir = mkdtempSync(join(tmpdir(), 'cj-install-'));
  writeFileSync(join(dir, 'package.json'), JSON.stringify({ devDependencies: { '@storybook/react-vite': '^9.0.0' } }));
  mkdirSync(join(dir, '.storybook'));
  writeFileSync(join(dir, '.storybook', 'main.ts'), 'export default { stories: [] };\n');
  return dir;
}

test('install copies the skill and gallery, skips tests by default and refuses to overwrite', () => {
  const dir = project();
  try {
    install(dir);
    assert.ok(existsSync(join(dir, '.claude/skills/ds-component-build/SKILL.md')));
    assert.ok(existsSync(join(dir, '.claude/skills/ds-component-build/scripts/journey.mjs')));
    assert.ok(existsSync(join(dir, '.storybook/review/DesignerReview.tsx')));
    assert.equal(existsSync(join(dir, '.claude/skills/ds-component-build/test')), false);
    assert.equal(existsSync(join(dir, 'browser-tests')), false);
    assert.throws(() => install(dir), /Already installed/);
    writeFileSync(join(dir, '.storybook/review/review.css'), 'edited');
    install(dir, { force: true });
    assert.notEqual(readFileSync(join(dir, '.storybook/review/review.css'), 'utf8'), 'edited');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('install --with-tests adds the skill tests, the fixture story and the browser spec', () => {
  const dir = project();
  try {
    install(dir, { withTests: true, skillsDir: 'tools/skills' });
    assert.ok(existsSync(join(dir, 'tools/skills/ds-component-build/test/browser.config.mjs')));
    assert.ok(existsSync(join(dir, '.storybook/review/fixtures/Button.stories.tsx')));
    assert.ok(existsSync(join(dir, 'browser-tests/designer-review.spec.ts')));
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('install rejects projects without Storybook, and the snippet points at the installed plugin', () => {
  const empty = mkdtempSync(join(tmpdir(), 'cj-empty-'));
  writeFileSync(join(empty, 'package.json'), '{}');
  const dir = project();
  try {
    assert.throws(() => install(empty), /\.storybook\/main/);
    assert.match(configSnippet(dir), /from '\.\.\/\.claude\/skills\/ds-component-build\/scripts\/review-server\.mjs'/);
  } finally { rmSync(empty, { recursive: true, force: true }); rmSync(dir, { recursive: true, force: true }); }
});

test('doctor reports what is missing until the config registers the plugin', () => {
  const dir = project();
  try {
    install(dir);
    const failing = doctor(dir).filter((item) => !item.ok).map((item) => item.name);
    assert.ok(failing.includes('Storybook config registers reviewPlugin'));
    assert.ok(failing.includes('Storybook config lists ./review stories'));
    writeFileSync(join(dir, '.storybook/main.ts'), "stories: ['./review/**/*.stories.tsx']; plugins: [reviewPlugin()]");
    const after = doctor(dir).filter((item) => !item.ok).map((item) => item.name);
    assert.equal(after.includes('Storybook config registers reviewPlugin'), false);
    assert.equal(after.includes('Skill installed'), false);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
