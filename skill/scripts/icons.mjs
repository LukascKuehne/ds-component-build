import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const script = fileURLToPath(import.meta.url);

function text(value, label) {
  if (typeof value !== 'string' || !value.trim()) throw new Error(`${label} is required`);
  return value.trim();
}

function inside(root, path) {
  const rel = relative(root, path);
  return !rel.startsWith('..') && !isAbsolute(rel);
}

function packageDetails(root, icons) {
  const project = realpathSync(root);
  const consumer = realpathSync(resolve(project, icons.packageRoot));
  if (!inside(project, consumer)) throw new Error('Package root must be inside the project');
  const manifest = JSON.parse(readFileSync(join(consumer, 'package.json'), 'utf8'));
  const sections = ['dependencies', 'devDependencies', 'optionalDependencies'].filter((key) => manifest[key]?.[icons.packageName]);
  if (sections.length !== 1) {
    throw new Error(`${icons.packageName} is not a dependency of ${icons.packageRoot}`);
  }
  let directory = consumer;
  while (inside(project, directory)) {
    const installed = join(directory, 'node_modules', icons.packageName);
    if (existsSync(join(installed, 'package.json'))) {
      const location = realpathSync(installed);
      const pkg = JSON.parse(readFileSync(join(location, 'package.json'), 'utf8'));
      if (pkg.name !== icons.packageName || !pkg.version || !pkg.exports) throw new Error('Invalid installed icon package manifest');
      return { project, consumer, location, version: pkg.version, section: sections[0], specifier: manifest[sections[0]][icons.packageName] };
    }
    const parent = dirname(directory);
    if (parent === directory) break;
    directory = parent;
  }
  throw new Error(`Installed dependency ${icons.packageName} not found`);
}

function verify(root, icons) {
  const details = packageDetails(root, icons);
  const result = execFileSync(process.execPath, [
    '--experimental-import-meta-resolve', script, '--verify', details.consumer,
    details.location, icons.packageName, JSON.stringify(icons.requirements),
  ], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  return { version: details.version, specifier: details.specifier, missing: JSON.parse(result.trim().split('\n').at(-1)) };
}

export function iconGate(state, root = process.cwd()) {
  const icons = state.icons;
  if (!icons) return { ready: false, blockers: ['Inventory required UI icons or record their verified absence.'] };
  if (icons.noIcons) return { ready: true, blockers: [], version: null };
  try {
    const { version, specifier, missing } = verify(root, icons);
    const blockers = missing.map((item) => `Designer must add ${item.identity} for ${item.slot} (${item.state}); exact export ${item.exportName} is missing.`);
    if (icons.refreshRequired && !icons.refreshed) {
      blockers.push(!icons.confirmation ? 'Obtain designer confirmation that the missing icons were added.'
        : icons.permission !== true ? 'Obtain permission to refresh the published icon package.'
          : 'Refresh the published icon package and verify its exports.');
    }
    if (icons.refreshed && version !== icons.publishedVersion) {
      blockers.push(`Installed icon package version ${version} no longer matches verified published version ${icons.publishedVersion}.`);
    }
    if (icons.refreshed && specifier !== icons.publishedVersion) {
      blockers.push('The icon dependency changed after the verified package refresh.');
    }
    if (icons.error) blockers.push(`Icon refresh failed: ${icons.error}`);
    return { ready: !blockers.length, blockers, version, missing, ...(icons.changes ? { changes: icons.changes } : {}) };
  } catch (error) {
    return { ready: false, blockers: [`Icon verification failed: ${error.stderr?.toString().trim() || error.message}`] };
  }
}

function dependencyDiff(root, files) {
  return execFileSync('git', ['diff', 'HEAD', '--no-ext-diff', '--unified=3', '--', ...files], {
    cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
  });
}

function fingerprint(value) {
  return createHash('sha256').update(value).digest('hex');
}

function changedLines(diff) {
  return diff.split('\n').filter((line) => /^[+-]/.test(line) && !/^(?:---|\+\+\+)/.test(line));
}

function containsLines(after, before) {
  const counts = new Map();
  for (const line of after) counts.set(line, (counts.get(line) ?? 0) + 1);
  return before.every((line) => {
    const remaining = counts.get(line) ?? 0;
    counts.set(line, remaining - 1);
    return remaining > 0;
  });
}

function unrelatedLockLines(content, packageName) {
  const result = [];
  let iconIndent = null;
  for (const line of content.split('\n')) {
    const trimmed = line.trimStart();
    const indent = line.length - trimmed.length;
    if (iconIndent !== null) {
      if (!trimmed || indent > iconIndent) continue;
      iconIndent = null;
    }
    const key = trimmed.replace(/^['"]/, '');
    if (key.startsWith(packageName) && /^(?:@|:|'|")/.test(key.slice(packageName.length))) {
      iconIndent = indent;
      continue;
    }
    result.push(line);
  }
  return result;
}

function refresh(state) {
  const icons = state.icons;
  if (!icons?.confirmation || icons.permission !== true || icons.refreshed) throw new Error('Designer confirmation and approved update permission are required');
  delete icons.error;
  try {
    const details = packageDetails(process.cwd(), icons);
    if (details.specifier !== icons.originalSpecifier) throw new Error('Icon dependency changed since inventory; resolve the conflict first');
    const manifestFile = join(details.consumer, 'package.json');
    const lockFile = join(details.project, 'pnpm-lock.yaml');
    if (!existsSync(lockFile)) throw new Error('Project pnpm-lock.yaml is required');
    const files = [relative(details.project, manifestFile), 'pnpm-lock.yaml'];
    const previousDiff = dependencyDiff(details.project, files);
    if (fingerprint(previousDiff) !== icons.postInstallDiff &&
        previousDiff.split(/^@@/m).some((hunk) => hunk.includes(icons.packageName) && changedLines(hunk).length)) {
      throw new Error('Existing icon dependency edits conflict with refresh; resolve them first');
    }
    const beforeManifest = readFileSync(manifestFile, 'utf8');
    const beforeLock = readFileSync(lockFile, 'utf8');
    const version = JSON.parse(execFileSync('pnpm', ['view', `${icons.packageName}@${icons.channel}`, 'version', '--json'], {
      cwd: details.project, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
    }));
    if (typeof version !== 'string' || !/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/.test(version)) {
      throw new Error('Registry did not return one published version');
    }
    const flags = details.section === 'devDependencies' ? ['--save-dev']
      : details.section === 'optionalDependencies' ? ['--save-optional'] : ['--save-prod'];
    try {
      execFileSync('pnpm', ['--dir', details.consumer, 'add', `${icons.packageName}@${version}`, '--save-exact', '--ignore-scripts', ...flags], {
        cwd: details.project, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
      });
      const before = JSON.parse(beforeManifest);
      const after = JSON.parse(readFileSync(manifestFile, 'utf8'));
      if (after[details.section]?.[icons.packageName] !== version) throw new Error('Installed manifest does not reference the published version');
      delete before[details.section][icons.packageName];
      delete after[details.section][icons.packageName];
      if (JSON.stringify(before) !== JSON.stringify(after) ||
          !containsLines(unrelatedLockLines(readFileSync(lockFile, 'utf8'), icons.packageName), unrelatedLockLines(beforeLock, icons.packageName)) ||
          !containsLines(changedLines(dependencyDiff(details.project, files)), changedLines(previousDiff))) {
        throw new Error('Refresh conflicts with unrelated dependency-file edits');
      }
    } catch (error) {
      writeFileSync(manifestFile, beforeManifest);
      writeFileSync(lockFile, beforeLock);
      throw error;
    }
    icons.changes = files.filter((file, index) => readFileSync(join(details.project, file), 'utf8') !== [beforeManifest, beforeLock][index]);
    icons.publishedVersion = version;
    icons.originalSpecifier = version;
    icons.postInstallDiff = fingerprint(dependencyDiff(details.project, files));
    const verified = verify(details.project, icons);
    if (verified.version !== version) throw new Error(`Installed version ${verified.version} differs from published ${version}`);
    if (verified.missing.length) throw new Error(`Installed package is missing: ${verified.missing.map((item) => `${item.exportName} (${item.slot}, ${item.state})`).join(', ')}`);
    icons.refreshed = true;
    return iconGate(state, details.project);
  } catch (error) {
    icons.error = error.stderr?.toString().trim() || error.message;
    return { ...iconGate(state), error: icons.error };
  }
}

export function runIconAction(state, action, data = {}, change) {
  if (action === 'icon-refresh') return refresh(state);
  if (action === 'icon-confirm') {
    if (!state.icons?.refreshRequired || state.icons.refreshed) throw new Error('No icon handover is pending');
    if (data.confirmed !== true) throw new Error('Explicit designer confirmation is required');
    state.icons.confirmation = { by: text(data.by, 'Designer') };
    state.icons.permission = null;
    return iconGate(state);
  }
  if (action === 'icon-permission') {
    if (!state.icons?.confirmation || state.icons.refreshed) throw new Error('Designer confirmation is required before permission');
    if (typeof data.approved !== 'boolean') throw new Error('Explicit update permission is required');
    state.icons.permission = data.approved;
    return iconGate(state);
  }
  if (action !== 'icon-inventory') throw new Error(`Unknown icon action: ${action}`);
  const requirements = data.requirements;
  if (!Array.isArray(requirements)) throw new Error('Icon requirements must be a list');
  if (!requirements.length) {
    if (data.noIcons !== true) throw new Error('Explicit verified absence is required');
    if (state.icons?.refreshRequired && !state.icons.refreshed) throw new Error('Resolve the pending icon handover first');
    state.icons = { noIcons: true };
  } else {
    const packageName = text(data.packageName, 'Package name');
    if (!/^(?:@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*$/.test(packageName)) throw new Error('Invalid package name');
    const pending = state.icons?.refreshRequired && !state.icons.refreshed;
    state.icons = {
      packageRoot: text(data.packageRoot, 'Package root'),
      packageName,
      channel: text(data.channel, 'Release channel'),
      requirements: requirements.map((item) => ({
        identity: text(item.identity, 'Icon identity'),
        slot: text(item.slot, 'Design slot'),
        state: text(item.state, 'Icon state'),
        exportName: text(item.exportName, 'Export name'),
        subpath: item.subpath === undefined ? '.' : text(item.subpath, 'Export subpath'),
      })),
      ...(pending ? { refreshRequired: true } : {}),
    };
    if (!/^[a-zA-Z][a-zA-Z0-9._-]*$/.test(state.icons.channel)) throw new Error('Invalid release channel');
    state.icons.originalSpecifier = packageDetails(process.cwd(), state.icons).specifier;
    const result = iconGate(state);
    if (result.missing?.length) state.icons.refreshRequired = true;
  }
  return iconGate(state);
}

async function main() {
  if (process.argv[2] === '--verify') {
    const [, , , consumer, location, name, json] = process.argv;
    const missing = [];
    for (const item of JSON.parse(json)) {
      if (item.subpath !== '.' && (!/^\.\/[a-zA-Z0-9_./-]+$/.test(item.subpath) ||
          item.subpath.slice(2).split('/').some((segment) => !segment || segment === '.' || segment === '..'))) {
        throw new Error('Invalid package export subpath');
      }
      const specifier = name + (item.subpath === '.' ? '' : item.subpath.slice(1));
      let url;
      try {
        url = import.meta.resolve(specifier, pathToFileURL(join(consumer, 'package.json')).href);
      } catch (error) {
        if (error.code !== 'ERR_PACKAGE_PATH_NOT_EXPORTED') throw error;
        missing.push(item);
        continue;
      }
      const file = realpathSync(fileURLToPath(url));
      if (!inside(location, file)) throw new Error('Export resolves outside installed package');
      const exports = await import(url);
      if (!Object.hasOwn(exports, item.exportName)) missing.push(item);
    }
    console.log(JSON.stringify(missing));
    return;
  }
  const [action, ...args] = process.argv.slice(2);
  const options = {};
  for (let i = 0; i < args.length; i += 2) {
    if (!['--change', '--data'].includes(args[i]) || args[i + 1] === undefined || options[args[i]]) throw new Error('Use an action, --change, and --data');
    options[args[i]] = args[i + 1];
  }
  const file = join(resolve(text(options['--change'], 'Change')), 'component-journey.json');
  const state = JSON.parse(readFileSync(file, 'utf8'));
  const result = action === 'status' ? iconGate(state) : runIconAction(state, action, JSON.parse(options['--data'] || '{}'), dirname(file));
  if (action !== 'status') writeFileSync(file, `${JSON.stringify(state, null, 2)}\n`);
  console.log(JSON.stringify(result));
  if (result.error) process.exitCode = 1;
}

if (process.argv[1] && resolve(process.argv[1]) === script) {
  main().catch((error) => { console.error(error.message); process.exitCode = 1; });
}
