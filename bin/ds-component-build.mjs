#!/usr/bin/env node
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { execFileSync } from 'node:child_process';

const packageRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const skillName = 'ds-component-build';

function plan(target, { skillsDir = '.claude/skills', withTests = false } = {}) {
  const gallery = join(packageRoot, 'gallery');
  const skillDest = join(target, skillsDir, skillName);
  const copies = [{ from: join(packageRoot, 'skill'), to: skillDest, directory: true, skip: withTests ? [] : ['test'] }];
  for (const file of ['DesignerReview.tsx', 'review.css', 'DesignerReview.stories.tsx']) {
    copies.push({ from: join(gallery, file), to: join(target, '.storybook', 'review', file) });
  }
  if (withTests) {
    copies.push({ from: join(gallery, 'fixtures', 'Button.stories.tsx'), to: join(target, '.storybook', 'review', 'fixtures', 'Button.stories.tsx') });
    copies.push({ from: join(gallery, 'designer-review.spec.ts'), to: join(target, 'browser-tests', 'designer-review.spec.ts') });
  }
  return { skillDest, copies };
}

function storybookConfig(target) {
  return ['main.ts', 'main.mts', 'main.js', 'main.mjs', 'main.cjs'].map((name) => join(target, '.storybook', name)).find(existsSync);
}

export function install(target, options = {}) {
  target = resolve(target);
  if (!existsSync(join(target, 'package.json'))) throw new Error(`${target} has no package.json. Run this in the project that owns your Storybook.`);
  if (!storybookConfig(target)) throw new Error(`${target} has no .storybook/main.* file. The designer review gallery needs Storybook (React, Vite).`);
  const { skillDest, copies } = plan(target, options);
  const existing = copies.filter((copy) => existsSync(copy.to)).map((copy) => relative(target, copy.to));
  if (existing.length && !options.force) {
    throw new Error(`Already installed: ${existing.join(', ')}. Use --force to overwrite (local edits are lost).`);
  }
  for (const copy of copies) {
    mkdirSync(dirname(copy.to), { recursive: true });
    cpSync(copy.from, copy.to, {
      recursive: true,
      force: true,
      filter: (source) => !copy.skip?.some((name) => resolve(source) === join(copy.from, name)) && !source.split(sep).includes('node_modules'),
    });
  }
  return { skillDest, files: copies.map((copy) => relative(target, copy.to)), config: relative(target, storybookConfig(target)) };
}

export function configSnippet(target, skillsDir = '.claude/skills') {
  const config = storybookConfig(target);
  const importPath = relative(dirname(config), join(target, skillsDir, skillName, 'scripts', 'review-server.mjs')).split(sep).join('/');
  return `// ${relative(target, config)}
import { reviewPlugin } from '${importPath.startsWith('.') ? importPath : `./${importPath}`}';

stories: [ './review/**/*.stories.tsx', /* ...your existing globs */ ],
viteFinal: async (viteConfig) => {
  viteConfig.plugins = [...(viteConfig.plugins ?? []), reviewPlugin()];
  return viteConfig;
},`;
}

function version(command, args) {
  try { return execFileSync(command, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim(); } catch { return null; }
}

export function doctor(target, { skillsDir = '.claude/skills' } = {}) {
  target = resolve(target);
  const results = [];
  const check = (name, ok, fix) => results.push({ name, ok: Boolean(ok), fix: ok ? undefined : fix });
  const major = Number(process.versions.node.split('.')[0]);
  check('Node.js 20 or newer', major >= 20, 'Install Node.js 20+.');
  const manifest = existsSync(join(target, 'package.json')) ? JSON.parse(readFileSync(join(target, 'package.json'), 'utf8')) : {};
  const deps = { ...manifest.dependencies, ...manifest.devDependencies };
  check('package.json found', existsSync(join(target, 'package.json')), 'Run in your project root or pass --target.');
  check('Storybook (React, Vite) is a dependency', deps['@storybook/react-vite'], 'Install @storybook/react-vite.');
  check('@playwright/test is a dependency', deps['@playwright/test'], 'Install @playwright/test; the gallery uses it to capture comparison screenshots.');
  check('CRD folder found (docs/crd)', existsSync(join(target, 'docs', 'crd')), 'Run in the design-system repo that holds your CRDs.');
  const skillDest = join(target, skillsDir, skillName);
  check('Skill installed', existsSync(join(skillDest, 'SKILL.md')), 'Run: ds-component-build install');
  check('Gallery installed', existsSync(join(target, '.storybook', 'review', 'DesignerReview.tsx')), 'Run: ds-component-build install');
  const config = storybookConfig(target);
  const text = config ? readFileSync(config, 'utf8') : '';
  check('Storybook config registers reviewPlugin', /reviewPlugin\s*\(/.test(text), 'Add the plugin to viteFinal. Run: ds-component-build snippet');
  check('Storybook config lists ./review stories', /review\/\*\*\/\*\.stories/.test(text), 'Add "./review/**/*.stories.tsx" to stories.');
  return results;
}

const help = `ds-component-build: build components from CRDs, with designer review

Usage:
  ds-component-build install [--target <dir>] [--skills-dir <dir>] [--with-tests] [--force]
  ds-component-build doctor  [--target <dir>] [--skills-dir <dir>]
  ds-component-build snippet [--target <dir>] [--skills-dir <dir>]

install   Copies the skill to <skills-dir>/ds-component-build (default .claude/skills) and the
          review gallery to .storybook/review. --with-tests adds the skill's tests and a fixture story.
doctor    Checks the project and prints what to fix.
snippet   Prints the Storybook config lines to add.`;

function parse(argv) {
  const options = { target: process.cwd() };
  const [command, ...rest] = argv;
  for (let i = 0; i < rest.length; i += 1) {
    const arg = rest[i];
    if (arg === '--with-tests') options.withTests = true;
    else if (arg === '--force') options.force = true;
    else if (arg === '--target' || arg === '--skills-dir') {
      if (!rest[i + 1]) throw new Error(`${arg} needs a value`);
      options[arg === '--target' ? 'target' : 'skillsDir'] = rest[++i];
    } else throw new Error(`Unknown option ${arg}`);
  }
  return { command, options };
}

async function main() {
  const { command, options } = parse(process.argv.slice(2));
  if (command === 'install') {
    const result = install(options.target, options);
    console.log(`Installed ${result.files.length} items:\n${result.files.map((file) => `  ${file}`).join('\n')}\n`);
    console.log(`Next: register the review plugin in ${result.config}:\n\n${configSnippet(resolve(options.target), options.skillsDir)}\n\nThen run: ds-component-build doctor`);
  } else if (command === 'doctor') {
    const results = doctor(options.target, options);
    for (const item of results) console.log(`${item.ok ? 'ok  ' : 'FAIL'} ${item.name}${item.fix ? `\n       ${item.fix}` : ''}`);
    process.exitCode = results.every((item) => item.ok) ? 0 : 1;
  } else if (command === 'snippet') {
    console.log(configSnippet(resolve(options.target), options.skillsDir));
  } else {
    console.log(help);
    if (command && command !== '--help' && command !== '-h') process.exitCode = 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => { console.error(error.message); process.exitCode = 1; });
}
