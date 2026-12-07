#!/usr/bin/env node
import { readFileSync } from 'node:fs';
import { dirname, relative, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { configValue, readConfig } from './config.mjs';

// Builds the tickets for one component from its CRD and config § Tracker. It only plans: it never calls a tracker.
// The agent shows the plan, waits for the designer's yes, then creates the items with the adapter (adapters/jira.md).

function frontMatter(crd) {
  const match = /^---\n([\s\S]*?)\n---/.exec(crd);
  const data = {};
  for (const line of (match?.[1] ?? '').split('\n')) {
    const top = /^([\w-]+):\s*(.*)$/.exec(line);
    if (top && top[2].trim()) data[top[1]] = top[2].trim();
  }
  return data;
}

function statements(crd) {
  const section = /# 1 · Requirements([\s\S]*?)\n# 2 · /.exec(crd)?.[1] ?? '';
  const ids = [...section.matchAll(/^\s*[*-]\s+(?:\[(?:open|review)\]\s*)*([FSBCAI]\d+):/gm)].map((match) => match[1]);
  return { total: ids.length, ids };
}

const plain = (cell) => (cell ?? '').replace(/`/g, '');
const fill = (template, values) => plain(template).replace(/\{(\w+)\}/g, (_, name) => values[name] ?? `{${name}}`);

// Tickets are raised when work starts (config § Tracker spin-up), usually before the CRD exists: pass `name` and `figma` then.
export function planTickets({ crd = '', crdPath, config, kind = 'component', amendment, name: givenName, figma: givenFigma }) {
  const tracker = (key) => configValue(config, 'Tracker', key);
  const spinUp = config['Tracker spin-up']?.[kind];
  if (!spinUp) throw new Error(`config § Tracker spin-up has no "${kind}" row`);
  const front = frontMatter(crd);
  const name = front.name ?? givenName;
  if (!name) throw new Error('Give the component name (--name), or a CRD with a name');
  const figma = front.figma ?? givenFigma;
  if (kind === 'amendment' && (!amendment?.n || !amendment?.summary)) throw new Error('An amendment needs --amendment <n> and --summary <text>');
  const values = { Name: name, n: amendment?.n, summary: amendment?.summary };

  const repoUrl = configValue(config, 'Repo', 'url');
  const branch = configValue(config, 'Repo', 'default_branch') ?? 'main';
  // Before the CRD exists there is nothing to link; rewrite the descriptions once it is committed.
  const crdUrl = repoUrl && crd && crdPath ? `${repoUrl.replace(/\/$/, '')}/blob/${branch}/${crdPath}` : null;
  const links = [
    ...(figma ? [{ title: `${name} in Figma`, url: figma }] : []),
    ...(crdUrl ? [{ title: `${name} CRD`, url: crdUrl }] : []),
  ];
  const { total } = statements(crd);
  const itemUrl = tracker('item_url');
  const closing = tracker('Closing line on component items');

  const itemText = (title) => {
    const lines = [`Part of ${fill(spinUp[0], values)}.`];
    if (/Develop/i.test(title)) lines.push(total ? `Build the component from its CRD: ${total} numbered statements, each proved by a test that names its ID, then reviewed by the designer in the Storybook gallery.` : 'Build the component from its CRD once it is ready for dev; each numbered statement is proved by a test that names its ID, then reviewed by the designer in the Storybook gallery.');
    if (/Write|Fold/i.test(title)) lines.push('Written with the CRD workflow (ds-crd-write); the designer decides every open question.');
    if (/Design/i.test(title)) lines.push('Designed in Figma from the CRD (ds-design-component).');
    for (const link of links) lines.push(`${link.title}: ${link.url}`);
    if (closing) lines.push(closing);
    return lines.join('\n\n');
  };

  const items = (spinUp[1] ?? '').split('·').map((part) => part.trim()).filter(Boolean).map((raw) => {
    const note = /\*\(([^)]*)\)\*/.exec(raw)?.[1] ?? null;
    const title = fill(raw.replace(/\s*\*\([^)]*\)\*/, ''), values);
    return { summary: title, description: itemText(title), ...(note ? { note } : {}) };
  });
  const container = { summary: fill(spinUp[0], values), description: [`The ${name} component, from CRD to a reviewed component.`, ...links.map((link) => `${link.title}: ${link.url}`), ...(closing ? [closing] : [])].join('\n\n') };

  return {
    tracker: tracker('tracker'),
    adapter: tracker('adapter'),
    board: tracker('board'),
    newItemsGoTo: tracker('new_items_go_to'),
    itemUrlPattern: itemUrl,
    ticketRef: tracker('ticket_ref'),
    container,
    items,
    links,
    // Config house rules the agent must follow when it creates the items.
    rules: {
      showBeforeCreating: true,
      assignTo: config['Tracker house rules']?.['Assign to']?.[0] ?? null,
      neverChangeSprint: true,
    },
    missing: ['tracker', 'adapter', 'access', 'board'].filter((key) => !tracker(key)),
  };
}

// The stage each item should be in, from the work itself. `readyForDev` and `building` come from ds-component-build
// (its gate and its journey status). PR stages (in_review, verify on merge) follow the PR. Never `done`: that is the human's.
const order = ['new', 'ready_for_dev', 'in_progress', 'in_review', 'verify'];
export function expectedStages({ crd = '', readyForDev = false, building = false, released = false }) {
  const front = frontMatter(crd);
  const status = {};
  for (const line of (/^---\n([\s\S]*?)\n---/.exec(crd)?.[1] ?? '').split('\n')) {
    const nested = /^\s+(\w+):\s*(\S+)/.exec(line);
    if (nested) status[nested[1]] = nested[2];
  }
  const fromSection = (value) => (value === 'complete' ? 'verify' : value === 'in_progress' ? 'in_progress' : 'new');
  const built = front.lifecycle === 'built' || released;
  const develop = built ? 'verify' : building || status.implementation === 'in_progress' ? 'in_progress' : readyForDev ? 'ready_for_dev' : 'new';
  const write = crd ? (status.requirements === 'complete' ? 'verify' : 'in_progress') : 'new';
  const design = fromSection(status.design_specs);
  // The container follows the hand-off to dev (config § Tracker stages: ready_for_dev is "the container and the develop item").
  return {
    container: built ? 'verify' : develop === 'in_progress' ? 'in_progress' : readyForDev ? 'ready_for_dev' : 'new',
    write, design, develop,
  };
}

// Which tracker moves to propose: only forward, never out of blocked, done or removed.
export function proposeMoves(current, expected) {
  const moves = [];
  for (const [item, target] of Object.entries(expected)) {
    const now = current[item];
    if (!now || ['blocked', 'done', 'removed'].includes(now)) continue;
    if (order.indexOf(target) > order.indexOf(now)) moves.push({ item, from: now, to: target });
  }
  return moves;
}

export function renderPlan(plan) {
  const lines = [`Tracker: ${plan.tracker ?? '(not set)'} · board: ${plan.board ?? '(not set)'} · new items go to: ${plan.newItemsGoTo ?? '(not set)'}`, '', `Container: ${plan.container.summary}`];
  plan.items.forEach((item, index) => lines.push(`  ${index + 1}. ${item.summary}${item.note ? `  (${item.note})` : ''}`));
  lines.push('', 'Links on every item:', ...plan.links.map((link) => `  - ${link.title}: ${link.url}`));
  if (plan.missing.length) lines.push('', `Config values still empty: ${plan.missing.join(', ')}. Ask the designer, or run ds-setup.`);
  return lines.join('\n');
}

function option(args, name) {
  const index = args.indexOf(name);
  return index === -1 ? undefined : args[index + 1];
}

function main(argv) {
  const [command, ...args] = argv;
  const crdFile = args[0] && !args[0].startsWith('--') ? args[0] : null;
  const rest = crdFile ? args.slice(1) : args;
  if (!['plan', 'stages'].includes(command) || (command === 'stages' && !crdFile)) {
    console.log(`Usage:
  tickets.mjs plan [<crd>] [--name <component> --figma <link>] [--config <file>] [--kind component|amendment] [--amendment <n> --summary <text>] [--json]
      The tickets to raise when work starts, from config § Tracker. Before the CRD exists, give --name (and --figma).
  tickets.mjs stages <crd> [--ready-for-dev] [--building] [--released]
      The stage each item should be in now. Compare with the tracker and propose only forward moves.
Neither command calls a tracker.`);
    process.exitCode = command ? 1 : 0;
    return;
  }
  if (command === 'stages') {
    const crd = readFileSync(resolve(crdFile), 'utf8');
    console.log(JSON.stringify(expectedStages({ crd, readyForDev: rest.includes('--ready-for-dev'), building: rest.includes('--building'), released: rest.includes('--released') }), null, 2));
    return;
  }
  const crdPath = crdFile ? resolve(crdFile) : null;
  const configFile = resolve(option(rest, '--config') ?? '.claude/design-system.config.md');
  const plan = planTickets({
    crd: crdPath ? readFileSync(crdPath, 'utf8') : '',
    name: option(rest, '--name'),
    figma: option(rest, '--figma'),
    // The CRD link is relative to the repository root, which holds the .claude folder with the config.
    crdPath: crdPath ? relative(dirname(dirname(configFile)), crdPath) : null,
    config: readConfig(readFileSync(configFile, 'utf8')),
    kind: option(rest, '--kind') ?? 'component',
    amendment: option(rest, '--amendment') ? { n: option(rest, '--amendment'), summary: option(rest, '--summary') } : undefined,
  });
  console.log(rest.includes('--json') ? JSON.stringify(plan, null, 2) : renderPlan(plan));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try { main(process.argv.slice(2)); } catch (error) { console.error(error.message); process.exitCode = 1; }
}
