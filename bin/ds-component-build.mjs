#!/usr/bin/env node
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';

const packageRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const buildSkill = 'ds-component-build';

const sameFile = (a, b) => createHash('sha256').update(readFileSync(a)).digest('hex') === createHash('sha256').update(readFileSync(b)).digest('hex');

function filesIn(root, skip = []) {
  const found = [];
  const visit = (directory) => {
    for (const entry of readdirSync(directory).sort()) {
      const path = join(directory, entry);
      const rel = relative(root, path);
      if (skip.some((name) => rel === name || rel.startsWith(`${name}${sep}`)) || entry === 'node_modules') continue;
      if (statSync(path).isDirectory()) visit(path); else found.push(rel);
    }
  };
  if (existsSync(root)) visit(root);
  return found;
}

export function configValue(target, key) {
  const file = join(target, '.claude', 'design-system.config.md');
  if (!existsSync(file)) return '';
  const pattern = new RegExp(`\\|\\s*\`${key}\`\\s*\\|\\s*([^|]*)\\|`);
  return pattern.exec(readFileSync(file, 'utf8'))?.[1]?.trim() ?? '';
}

// Tooling (skills, gallery) is updated with --force. Scaffold files are the repository's own documents: never overwritten.
export function plan(target, { skillsDir = '.claude/skills', withTests = false } = {}) {
  const items = [];
  const add = (from, to, kind) => items.push({ from, to: join(target, to), kind });
  const kitSkills = join(packageRoot, 'kit', '.claude', 'skills');
  for (const name of existsSync(kitSkills) ? readdirSync(kitSkills).sort() : []) {
    for (const file of filesIn(join(kitSkills, name))) add(join(kitSkills, name, file), join(skillsDir, name, file), 'kit skill');
  }
  const ownSkills = [[buildSkill, join(packageRoot, 'skill')], ['ds-ticket', join(packageRoot, 'ticket')]];
  for (const [name, source] of ownSkills) {
    for (const file of filesIn(source, withTests ? [] : ['test'])) add(join(source, file), join(skillsDir, name, file), 'skill');
  }
  const kit = join(packageRoot, 'kit');
  for (const file of ['.claude/CLAUDE.kit.md', '.claude/design-system.config.md', 'CLAUDE.md']) add(join(kit, file), file, 'scaffold');
  // The kit's folder READMEs only belong where the config keeps components and tokens in the kit's folders.
  for (const [key, folder] of [['component_code_dir', 'components'], ['token_export_dir', 'tokens']]) {
    const value = configValue(target, key).replace(/`/g, '').replace(/\/$/, '');
    if (!value || value === '—' || value === folder) add(join(kit, folder, 'README.md'), join(folder, 'README.md'), 'scaffold');
  }
  for (const file of filesIn(join(kit, 'docs'))) add(join(kit, 'docs', file), join('docs', file), 'scaffold');
  add(join(kit, 'LICENSE'), '.claude/CRD-DS-workflow-starter.LICENSE', 'scaffold');
  const gallery = join(packageRoot, 'gallery');
  for (const file of ['DesignerReview.tsx', 'review.css', 'DesignerReview.stories.tsx']) {
    add(join(gallery, file), join('.storybook', 'review', file), 'gallery');
  }
  if (withTests) {
    add(join(gallery, 'fixtures', 'Button.stories.tsx'), join('.storybook', 'review', 'fixtures', 'Button.stories.tsx'), 'gallery');
    add(join(gallery, 'designer-review.spec.ts'), join('browser-tests', 'designer-review.spec.ts'), 'gallery');
  }
  return items.filter((item) => existsSync(item.from));
}

function storybookConfig(target) {
  return ['main.ts', 'main.mts', 'main.js', 'main.mjs', 'main.cjs'].map((name) => join(target, '.storybook', name)).find(existsSync);
}

export function install(target, options = {}) {
  target = resolve(target);
  const hasStorybook = Boolean(storybookConfig(target));
  const result = { installed: [], unchanged: [], kept: [], updated: [], skipped: [], hasStorybook, config: hasStorybook ? relative(target, storybookConfig(target)) : null };
  for (const item of plan(target, options)) {
    const name = relative(target, item.to);
    if (item.kind === 'gallery' && !hasStorybook) { result.skipped.push(name); continue; }
    if (!existsSync(item.to)) {
      mkdirSync(dirname(item.to), { recursive: true });
      cpSync(item.from, item.to);
      result.installed.push(name);
    } else if (sameFile(item.from, item.to)) {
      result.unchanged.push(name);
    } else if (item.kind !== 'scaffold' && options.force) {
      cpSync(item.from, item.to);
      result.updated.push(name);
    } else {
      result.kept.push({ file: name, reason: item.kind === 'scaffold' ? 'your document' : 'differs; use --force to update' });
    }
  }
  return result;
}

export function configSnippet(target, skillsDir = '.claude/skills') {
  const config = storybookConfig(target) ?? join(target, '.storybook', 'main.ts');
  const importPath = relative(dirname(config), join(target, skillsDir, buildSkill, 'scripts', 'review-server.mjs')).split(sep).join('/');
  return `// ${relative(target, config)}
import { reviewPlugin } from '${importPath.startsWith('.') ? importPath : `./${importPath}`}';

stories: [ './review/**/*.stories.tsx', /* ...your existing globs */ ],
viteFinal: async (viteConfig) => {
  viteConfig.plugins = [...(viteConfig.plugins ?? []), reviewPlugin()];
  return viteConfig;
},`;
}

export function doctor(target, { skillsDir = '.claude/skills' } = {}) {
  target = resolve(target);
  const results = [];
  const check = (name, ok, fix) => results.push({ name, ok: Boolean(ok), fix: ok ? undefined : fix });
  const major = Number(process.versions.node.split('.')[0]);
  check('Node.js 20 or newer', major >= 20, 'Install Node.js 20+.');
  const manifest = existsSync(join(target, 'package.json')) ? JSON.parse(readFileSync(join(target, 'package.json'), 'utf8')) : {};
  const deps = { ...manifest.dependencies, ...manifest.devDependencies };
  const skills = ['ds-setup', 'ds-crd-write', 'ds-crd-review', 'ds-crd-update', 'ds-design-component', 'ds-simplify-prose', buildSkill, 'ds-ticket'];
  for (const name of skills) check(`Skill ${name} installed`, existsSync(join(target, skillsDir, name, 'SKILL.md')), 'Run: ds-component-build install');
  check('Kit rules and config present (.claude/CLAUDE.kit.md, design-system.config.md)',
    existsSync(join(target, '.claude', 'CLAUDE.kit.md')) && existsSync(join(target, '.claude', 'design-system.config.md')), 'Run: ds-component-build install, then ask Claude to "Set up the workflow kit."');
  check('CRD folder found (docs/crd)', existsSync(join(target, 'docs', 'crd')), 'Run: ds-component-build install');
  const claude = existsSync(join(target, 'CLAUDE.md')) ? readFileSync(join(target, 'CLAUDE.md'), 'utf8') : '';
  check('CLAUDE.md imports the kit rules', claude.includes('@.claude/CLAUDE.kit.md'), 'Add the line @.claude/CLAUDE.kit.md to CLAUDE.md.');
  check('CLAUDE.md carries the kit additions (tickets, ready for dev, build)', claude.includes('## Workflow kit additions'),
    'Add the block in .claude/skills/ds-component-build/reference/kit-additions.md to CLAUDE.md, below the kit import.');
  const set = (key) => configValue(target, key) && configValue(target, key) !== '—';
  check('Config § Sources names the components, tokens and icons packages', set('package_components') && set('package_tokens') && set('package_icons'),
    'Fill package_components, package_tokens and package_icons in .claude/design-system.config.md § Sources.');
  const foundations = existsSync(join(target, 'docs', 'design', 'design-foundations.md')) ? readFileSync(join(target, 'docs', 'design', 'design-foundations.md'), 'utf8') : '';
  check('design-foundations.md maps Figma tokens to code (§ Code tokens)', /^## Code tokens/m.test(foundations),
    'Add a § Code tokens table: Figma token path to the code variable. The build reads it instead of rediscovering the mapping.');
  // Building and reviewing in a browser needs the code side; the CRD workflow alone does not.
  check('Storybook (React, Vite) is a dependency', deps['@storybook/react-vite'], 'Needed to build and review components. Install @storybook/react-vite.');
  check('@playwright/test is a dependency', deps['@playwright/test'], 'Needed for comparison screenshots and browser tests.');
  check('Gallery installed', existsSync(join(target, '.storybook', 'review', 'DesignerReview.tsx')), 'Run: ds-component-build install (needs a .storybook/main.* file)');
  const config = storybookConfig(target);
  const text = config ? readFileSync(config, 'utf8') : '';
  check('Storybook config registers reviewPlugin', /reviewPlugin\s*\(/.test(text), 'Add the plugin to viteFinal. Run: ds-component-build snippet');
  check('Storybook config lists ./review stories', /review\/\*\*\/\*\.stories/.test(text), 'Add "./review/**/*.stories.tsx" to stories.');
  return results;
}

const help = `ds-component-build: the CRD design-system workflow kit plus the component build

Usage:
  ds-component-build install [--target <dir>] [--skills-dir <dir>] [--with-tests] [--force]
  ds-component-build doctor  [--target <dir>] [--skills-dir <dir>]
  ds-component-build snippet [--target <dir>] [--skills-dir <dir>]

install   Installs the kit's six skills (unmodified), ds-component-build and ds-ticket into <skills-dir>
          (default .claude/skills), and the review gallery into .storybook/review when the project has
          Storybook. Scaffolds the kit's documents (config, docs/, CLAUDE.md) only where missing: your own
          documents are never overwritten. --force updates changed skills and gallery files.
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
    const section = (label, list) => (list.length ? `${label} (${list.length}):\n${list.map((item) => `  ${typeof item === 'string' ? item : `${item.file}  [${item.reason}]`}`).join('\n')}\n` : '');
    console.log(`${section('Installed', result.installed)}${section('Updated', result.updated)}${section('Kept', result.kept)}${result.unchanged.length ? `Already up to date: ${result.unchanged.length} files\n` : ''}`);
    if (result.skipped.length) console.log(`The review gallery was not installed: no .storybook/main.* file. Set up Storybook (React, Vite), then run install again.\n`);
    else console.log(`Register the review plugin in ${result.config}:\n\n${configSnippet(resolve(options.target), options.skillsDir)}\n`);
    const claude = existsSync(join(resolve(options.target), 'CLAUDE.md')) ? readFileSync(join(resolve(options.target), 'CLAUDE.md'), 'utf8') : '';
    if (!claude.includes('## Workflow kit additions')) console.log('Add the kit additions to CLAUDE.md (tickets, ready for dev, build): see .claude/skills/ds-component-build/reference/kit-additions.md\n');
    console.log('Then run: ds-component-build doctor, and ask Claude to "Set up the workflow kit."');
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
