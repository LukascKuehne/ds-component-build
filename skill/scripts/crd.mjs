#!/usr/bin/env node
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { artifactFingerprint } from './artifacts.mjs';

// Concern letter -> requirement group. Only ID'd bullets in section 1 are the contract.
export const groups = {
  F: 'functional', S: 'states', B: 'behaviour', C: 'content', A: 'accessibility', I: 'integration',
};
// Default test level per concern; `[review]` statements are always human. The agent may override levels when registering.
const levelByConcern = { F: 'unit', C: 'unit', I: 'unit', S: 'browser', B: 'browser', A: 'browser' };

function frontMatterOf(content) {
  const match = /^---\r?\n([\s\S]*?)\r?\n---/.exec(content);
  if (!match) throw new Error('The CRD has no front matter');
  const data = {};
  let parent = null;
  for (const line of match[1].split(/\r?\n/)) {
    if (!line.trim() || line.trim().startsWith('#')) continue;
    const nested = /^\s+([\w-]+):\s*(.*)$/.exec(line);
    if (nested && parent) { data[parent][nested[1]] = nested[2].trim(); continue; }
    const top = /^([\w-]+):\s*(.*)$/.exec(line);
    if (!top) continue;
    if (top[2].trim() === '') { data[top[1]] = {}; parent = top[1]; } else { data[top[1]] = top[2].trim(); parent = null; }
  }
  return { data, end: match[0].length };
}

function sectionsOf(body) {
  const lines = body.split(/\r?\n/);
  const sections = {};
  let current = null;
  for (const line of lines) {
    const heading = /^# (\d) · /.exec(line);
    if (heading) { current = heading[1]; sections[current] = []; continue; }
    if (current) sections[current].push(line);
  }
  return Object.fromEntries(Object.entries(sections).map(([key, value]) => [key, value.join('\n')]));
}

export function parseCrd(content) {
  const { data: frontMatter, end } = frontMatterOf(content);
  const sections = sectionsOf(content.slice(end));
  const requirements = sections['1'] ?? '';
  const statements = [];
  let last = null;
  for (const line of requirements.split(/\r?\n/)) {
    const statement = /^\s*[*-]\s+((?:\[(?:open|review)\]\s*)*)([FSBCAI]\d+):\s*(.*)$/.exec(line);
    if (statement) {
      last = {
        id: statement[2],
        concern: statement[2][0],
        text: statement[3].trim(),
        open: /\[open\]/.test(statement[1]),
        review: /\[review\]/.test(statement[1]),
      };
      statements.push(last);
    } else if (last && /^\s{2,}\S/.test(line)) {
      last.text += ` ${line.trim()}`;
    } else {
      last = null;
    }
  }
  const openMarkers = (requirements.match(/\[open\]/g) ?? []).length;
  const questionsBlock = /## Open questions\r?\n([\s\S]*?)(?=\n## |\n---|$)/.exec(requirements)?.[1] ?? '';
  const questions = questionsBlock.split(/\r?\n/)
    .filter((line) => line.trim().startsWith('|'))
    .map((line) => line.split('|').slice(1, -1).map((cell) => cell.trim()))
    .filter((cells) => cells.length >= 4 && cells[0] && cells[0] !== 'Question' && !/^-+$/.test(cells[0]))
    .map(([question, owner, by, status]) => ({
      question, owner, by, status,
      closed: /^(closed|resolved|done)\b/i.test(status) || /^deferred:\s*\S/i.test(status),
    }));
  return { frontMatter, statements, openMarkers, questions, sections };
}

// "Ready for dev" is computed, never stored. The design review is the one part only a human can confirm.
export function gate(crd, { designReviewHeld = false, designReviewStale = false } = {}) {
  const blockers = [];
  const { frontMatter } = crd;
  if (String(frontMatter.format) !== '2') blockers.push(`The CRD format is ${frontMatter.format}; this skill reads format 2.`);
  if (frontMatter.lifecycle !== 'active') blockers.push(`The CRD lifecycle is ${frontMatter.lifecycle}; it must be active, which means a designer has designed it.`);
  for (const key of ['requirements', 'design_specs']) {
    if (frontMatter.status?.[key] !== 'complete') blockers.push(`status.${key} is ${frontMatter.status?.[key] ?? 'missing'}; it must be complete.`);
  }
  if (crd.openMarkers) blockers.push(`${crd.openMarkers} [open] marker(s) remain in section 1.`);
  for (const question of crd.questions.filter((item) => !item.closed)) {
    blockers.push(`Open question (${question.owner}, by ${question.by}): ${question.question}`);
  }
  if (!crd.statements.length) blockers.push('Section 1 has no numbered statements to build and test.');
  if (designReviewStale) blockers.push('The design review was recorded for an earlier version of sections 1 and 2: a designer must check the CRD against the Figma set again.');
  else if (!designReviewHeld) blockers.push('The design review is not recorded: a designer must check the CRD against the Figma set (journey action design-review).');
  return { ready: blockers.length === 0, blockers };
}

export function specifyPayload(crd, crdPath) {
  const byConcern = new Map();
  for (const statement of crd.statements) {
    if (!byConcern.has(statement.concern)) byConcern.set(statement.concern, []);
    byConcern.get(statement.concern).push(statement);
  }
  const requirements = [];
  const scenarioLevels = {};
  for (const [concern, name] of Object.entries(groups)) {
    const items = byConcern.get(concern);
    if (!items) continue;
    requirements.push({ id: name, scenarios: items.map((item) => item.id) });
    for (const item of items) scenarioLevels[`${name}/${item.id}`] = item.review ? 'human' : levelByConcern[concern];
  }
  return { artifacts: { crd: crdPath }, requirements, scenarioLevels, questions: [], conflicts: [] };
}

// Test names cite the statement ID they verify, e.g. test('F6 applies only on Apply').
export function testCoverage(crd, directories) {
  const names = [];
  const visit = (path) => {
    for (const entry of readdirSync(path)) {
      if (['node_modules', '.git', 'dist'].includes(entry)) continue;
      const full = join(path, entry);
      if (statSync(full).isDirectory()) visit(full);
      else if (/\.(?:test|spec)\.[cm]?[jt]sx?$/.test(entry)) {
        const source = readFileSync(full, 'utf8');
        for (const match of source.matchAll(/\b(?:test|it)(?:\.\w+)*\(\s*(['"`])((?:(?!\1).)*)\1/g)) names.push(match[2]);
      }
    }
  };
  for (const directory of [directories].flat()) if (existsSync(directory)) visit(directory);
  const cited = (id) => names.some((name) => new RegExp(`(^|[^A-Za-z0-9])${id}(?![0-9])`).test(name));
  const testable = crd.statements.filter((statement) => !statement.review);
  return {
    covered: testable.filter((statement) => cited(statement.id)).map((statement) => statement.id),
    missing: testable.filter((statement) => !cited(statement.id)).map((statement) => statement.id),
    review: crd.statements.filter((statement) => statement.review).map((statement) => statement.id),
  };
}

// Reads the design review recorded in a journey and checks it still matches the CRD's contract.
export function designReviewFrom(journeyDir, crdFile) {
  const file = join(journeyDir, 'component-journey.json');
  if (!existsSync(file)) return { held: false, stale: false };
  const review = JSON.parse(readFileSync(file, 'utf8')).designReview;
  if (!review) return { held: false, stale: false };
  const root = resolve(journeyDir, review.artifactRoot ?? '.');
  if (resolve(root, review.crd) !== resolve(crdFile)) return { held: false, stale: false };
  const current = artifactFingerprint(root, { crd: review.crd });
  return current === review.fingerprint ? { held: true, stale: false, by: review.by, when: review.when } : { held: false, stale: true };
}

// The version bump when implementation completes (crd-how-to § Versioning): a section reaching complete is minor before 1.0;
// after 1.0 the contract is fixed and dev happening afterwards is a patch. One bump per pull request.
export function nextVersion(version) {
  const match = /^(\d+)\.(\d+)\.(\d+)$/.exec(String(version).trim());
  if (!match) throw new Error(`Unreadable version ${version}`);
  const [major, minor, patch] = match.slice(1).map(Number);
  return major >= 1 ? `${major}.${minor}.${patch + 1}` : `${major}.${minor + 1}.0`;
}

function today() { return new Date().toISOString().slice(0, 10); }

function insertBullet(content, heading, bullet) {
  const lines = content.split('\n');
  const start = lines.findIndex((line) => line.trim() === heading);
  if (start === -1) throw new Error(`The CRD has no "${heading}" heading`);
  let end = lines.length;
  for (let i = start + 1; i < lines.length; i += 1) {
    if (/^(#{1,6} |---\s*$)/.test(lines[i])) { end = i; break; }
  }
  let insertAt = end;
  while (insertAt - 1 > start && lines[insertAt - 1].trim() === '') insertAt -= 1;
  const existing = lines.slice(start + 1, insertAt).some((line) => line.trim());
  lines.splice(insertAt, 0, ...(existing ? [] : ['']), bullet);
  return lines.join('\n');
}

// Only section 3, `status.implementation` and `last_updated` change. Sections 1 and 2 need a new decision, so they are never written here.
export function writeBack(content, { statusImplementation, decision, deviation, built } = {}) {
  let result = content;
  if (built) {
    // The component landed: the kit makes active -> built the machine's job, with the implementation complete and one version bump.
    const { data, end } = frontMatterOf(result);
    if (data.lifecycle !== 'active') throw new Error(`Only an active CRD can become built; this one is ${data.lifecycle}`);
    const head = result.slice(0, end)
      .replace(/^lifecycle:.*$/m, 'lifecycle: built')
      .replace(/^version:.*$/m, `version: ${nextVersion(data.version)}`);
    result = head + result.slice(end);
    statusImplementation = 'complete';
  }
  if (statusImplementation !== undefined) {
    if (!['not_started', 'in_progress', 'complete'].includes(statusImplementation)) {
      throw new Error('status.implementation must be not_started, in_progress or complete');
    }
    const { end } = frontMatterOf(result);
    const head = result.slice(0, end);
    if (!/^\s+implementation:.*$/m.test(head)) throw new Error('The CRD has no status.implementation key');
    result = head.replace(/^(\s+implementation:).*$/m, `$1 ${statusImplementation}`) + result.slice(end);
  }
  if (decision) result = insertBullet(result, '## Implementation decisions', `* ${today()}: ${decision.trim()}`);
  if (deviation) result = insertBullet(result, '## Dev notes & deviations', `* ${today()}: ${deviation.trim()}`);
  if (result !== content) {
    const { end } = frontMatterOf(result);
    result = result.slice(0, end).replace(/^last_updated:.*$/m, `last_updated: ${today()}`) + result.slice(end);
  }
  return result;
}

const kebab = (text) => text.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

// Proposes the review variants from section 2's Properties table, so the variants follow the design instead of being retyped.
// The agent adds the Figma node link of each frame, the story IDs and the statements each variant demonstrates.
export function proposeVariants(crd, { storyPrefix } = {}) {
  const table = /## Properties in Figma([\s\S]*?)(?=\n## |\n---|$)/.exec(crd.sections['2'] ?? '')?.[1] ?? '';
  const rows = table.split('\n').filter((line) => line.trim().startsWith('|'))
    .map((line) => line.trim().replace(/^\||\|$/g, '').split('|').map((cell) => cell.trim()))
    .filter((cells) => cells.length >= 5 && cells[0] !== 'Property' && !/^-+$/.test(cells[0].replace(/[:\s]/g, '')));
  const props = rows.map(([property, type, fallback, options, description]) => ({
    property, type, default: fallback, description,
    values: options.split(',').map((value) => value.trim()).filter(Boolean),
  }));
  const name = crd.frontMatter.name ?? 'Component';
  const story = (id) => (storyPrefix ? `${storyPrefix}--${id}` : null);
  const variants = [];
  const reference = crd.frontMatter.figma || null;
  const isState = (prop) => /^state\b/i.test(prop.property);
  // Figma-only axes (the kit's "Figma-only — don't build") have nothing to review in code.
  const figmaOnly = (prop) => /figma-only/i.test(prop.description);
  const inCode = (prop) => /\bin code\b|breakpoint/i.test(prop.description);
  const axes = props.filter((prop) => /variant/i.test(prop.type) && prop.values.length > 1 && !figmaOnly(prop));
  for (const axis of axes.filter((prop) => !isState(prop) && !inCode(prop))) {
    for (const value of axis.values) variants.push({ id: kebab(value), title: `${name}: ${axis.property} ${value}`, storyId: story(kebab(value)), reference, from: `${axis.property} = ${value}` });
  }
  const state = axes.find(isState);
  if (state) variants.push({ id: 'states', title: `Every state next to its Figma frame`, storyId: story('states'), reference, from: `${state.property}: ${state.values.join(', ')}` });
  const content = props.filter((prop) => !/variant/i.test(prop.type));
  if (content.length) variants.push({ id: 'content', title: 'Content options', storyId: story('content'), reference, from: content.map((prop) => prop.property).join(', ') });
  for (const axis of axes.filter(inCode)) {
    for (const value of axis.values) {
      // Chosen in code, not by the consumer: the frame may not exist. Check the Figma set; without a frame, review it against the CRD.
      variants.push({ id: kebab(value), title: `${name}: ${value}`, storyId: story(kebab(value)), reference, from: `${axis.property} = ${value} (chosen in code)`, checkFrame: true });
    }
  }
  return variants;
}

function option(args, name) {
  const index = args.indexOf(name);
  return index === -1 ? undefined : args[index + 1];
}

function main(argv) {
  const [command, crdFile, ...rest] = argv;
  if (!['gate', 'extract', 'write-back', 'tests', 'variants'].includes(command) || !crdFile) {
    console.log(`Usage:
  crd.mjs gate <crd> [--journey <dir>]            Is the CRD ready for dev? Reads the design review from the journey. Exits 1 with the blockers when not.
  crd.mjs variants <crd> [--story-prefix <id>]    Propose the review variants from section 2's Properties table.
  crd.mjs extract <crd> [--root <dir>]            Print the requirements, scenarios and levels for the journey's specify action.
  crd.mjs tests <crd> [--dir <dir>]...            Which statement IDs are cited by a test name? Repeat --dir for unit and browser tests (default: components)
  crd.mjs write-back <crd> [--status-implementation <value>] [--decision <text>] [--deviation <text>] [--built]
          --built: lifecycle active to built, implementation complete, one version bump. Only when the component lands.`);
    process.exitCode = 1;
    return;
  }
  const path = resolve(crdFile);
  const content = readFileSync(path, 'utf8');
  const crd = parseCrd(content);
  if (command === 'gate') {
    const journey = option(rest, '--journey');
    const review = journey ? designReviewFrom(resolve(journey), path) : { held: false, stale: false };
    const result = { ...gate(crd, { designReviewHeld: review.held, designReviewStale: review.stale }), ...(review.held ? { designReview: { by: review.by, when: review.when } } : {}) };
    console.log(JSON.stringify(result, null, 2));
    process.exitCode = result.ready ? 0 : 1;
  } else if (command === 'variants') {
    console.log(JSON.stringify(proposeVariants(crd, { storyPrefix: option(rest, '--story-prefix') }), null, 2));
  } else if (command === 'extract') {
    const root = resolve(option(rest, '--root') ?? process.cwd());
    console.log(JSON.stringify(specifyPayload(crd, relative(root, path)), null, 2));
  } else if (command === 'tests') {
    const directories = rest.flatMap((arg, index) => (arg === '--dir' && rest[index + 1] ? [resolve(rest[index + 1])] : []));
    const result = testCoverage(crd, directories.length ? directories : [resolve('components')]);
    console.log(JSON.stringify(result, null, 2));
    process.exitCode = result.missing.length ? 1 : 0;
  } else {
    const updated = writeBack(content, {
      statusImplementation: option(rest, '--status-implementation'),
      decision: option(rest, '--decision'),
      deviation: option(rest, '--deviation'),
      built: rest.includes('--built'),
    });
    if (updated === content) console.log('Nothing to change.');
    else { writeFileSync(path, updated); console.log(`Updated ${path}`); }
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try { main(process.argv.slice(2)); } catch (error) { console.error(error.message); process.exitCode = 1; }
}
