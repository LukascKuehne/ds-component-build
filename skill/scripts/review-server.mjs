import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join, extname, resolve, sep } from 'node:path';
import { artifactFingerprint } from './artifacts.mjs';

const cli = fileURLToPath(new URL('./journey.mjs', import.meta.url));
const actions = new Set(['review-variant', 'annotate', 'annotation-disposition', 'approve-review', 'capture', 'human-check']);
// Human checks the designer records from the gallery; the baseline is fixed here, never taken from the request.
const humanChecks = {
  'designer-visual-review': 'visual-review',
  'designer-zoom': 'zoom',
  'designer-keyboard': 'accessibility-human',
  'designer-screen-reader': 'accessibility-human',
};

function humanCheck(state, data) {
  if (!state.fresh || data?.candidate !== state.candidate) throw new Error('A current candidate is required');
  const baseline = humanChecks[data.id];
  if (!baseline) throw new Error('Unknown human check');
  if (!['pass', 'fail'].includes(data.verdict)) throw new Error('A pass or fail verdict is required');
  const notes = typeof data.notes === 'string' ? data.notes.trim() : '';
  if (!notes) throw new Error('Describe what you checked and observed');
  return {
    id: data.id, baseline, status: data.verdict, method: 'human', level: 'human', role: 'designer', by: data.by, detail: notes,
    ...(data.verdict === 'pass' ? { proof: `Designer observation in the review gallery: ${notes}` } : {}),
    // The designer's visual review is the evidence for scenarios approved at the human level (for example a [review] statement).
    ...(data.verdict === 'pass' && baseline === 'visual-review' && state.humanScenarios?.length ? { scenarios: state.humanScenarios } : {}),
    ...(baseline === 'zoom' && data.verdict === 'pass'
      ? { browserZoom: data.browserZoom, browser: data.browser, zoomMethod: data.zoomMethod } : {}),
  };
}

function sourceManifest(root, change) {
  const inputs = {};
  const excluded = new Set(['node_modules', '.git', '.journey', '.next', '.cache', '.turbo', '.scratch', '.impeccable',
    'openspec', 'storybook-static', 'test-results', 'playwright-report', 'coverage', 'out']);
  const visit = (directory) => {
    if (!existsSync(join(root, directory))) return;
    for (const entry of readdirSync(join(root, directory), { withFileTypes: true })) {
      const path = join(directory, entry.name);
      if (resolve(root, path) === resolve(change)) continue;
      if (entry.isDirectory() && !excluded.has(entry.name)) visit(path);
      else if (entry.isFile() && (path.startsWith(`public${sep}`) ||
        /\.(?:[cm]?[jt]sx?|mdx|css|scss|json|ya?ml|png|jpe?g|webp|svg|gif|ico|avif|woff2?|ttf|eot|wasm|glsl)$/.test(entry.name))) inputs[path] = path;
    }
  };
  visit('');
  for (const file of ['package.json', 'pnpm-lock.yaml', 'tsconfig.json']) {
    if (existsSync(join(root, file))) inputs[file] = file;
  }
  const fingerprint = artifactFingerprint(root, inputs);
  if (!fingerprint) throw new Error('Preview source files could not be verified');
  const files = Object.fromEntries(Object.keys(inputs).sort().map((path) => [path, fileHash(join(root, path))]));
  return { fingerprint, files };
}

// Per-file hashes for the change list are reused while size and modification time are unchanged.
const hashes = new Map();
function fileHash(file) {
  const { size, mtimeMs } = statSync(file);
  const cached = hashes.get(file);
  if (cached && cached.size === size && cached.mtimeMs === mtimeMs) return cached.hash;
  const hash = createHash('sha256').update(readFileSync(file)).digest('hex');
  hashes.set(file, { size, mtimeMs, hash });
  return hash;
}

// The per-file list lives with the mutable review captures so a stale preview can name what changed.
function changedSources(change, manifest) {
  const file = join(change, '.review-renders', 'preview-sources.json');
  const previous = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : null;
  if (previous?.fingerprint === manifest.fingerprint) return [];
  mkdirSync(join(change, '.review-renders'), { recursive: true });
  writeFileSync(file, `${JSON.stringify(manifest)}\n`);
  if (!previous) return [];
  const paths = new Set([...Object.keys(previous.files), ...Object.keys(manifest.files)]);
  return [...paths].filter((path) => previous.files[path] !== manifest.files[path]).sort();
}

export function reviewMiddleware(change, origin, root = process.cwd()) {
  const run = (action, data) => JSON.parse(execFileSync(process.execPath,
    [cli, action, '--change', change, ...(data ? ['--data', JSON.stringify(data)] : [])],
    { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }));
  let storyIndex = null;
  return async (request, response, next) => {
    if (!request.url?.startsWith('/__component-journey')) return next();
    response.setHeader('Cache-Control', 'no-store');
    response.setHeader('Content-Type', 'application/json');
    try {
      if (request.headers.origin && request.headers.origin !== origin) throw new Error('Cross-origin review requests are not allowed');
      if (request.headers.host !== new URL(origin).host) throw new Error('Review requires the configured localhost host');
      if (request.method === 'GET' && request.url.startsWith('/__component-journey/render?')) {
        const query = new URL(request.url, origin).searchParams;
        const state = run('review-status');
        if (!state.fresh || query.get('candidate') !== state.candidate) throw new Error('Capture is stale; refresh review');
        const variant = state.variants.find((item) => item.id === query.get('variant'));
        if (!variant) throw new Error('Unknown approved variant');
        const reference = query.get('kind') === 'reference';
        const render = state.renders[variant.id];
        const path = reference ? variant.referenceRender : render?.path;
        if (!path) throw new Error('No local reference render is registered; compare manually with the design');
        const fingerprint = artifactFingerprint(change, { render: path });
        if (!fingerprint || fingerprint !== (reference ? variant.referenceFingerprint : render.fingerprint)) throw new Error('Render is missing or changed');
        const types = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp' };
        const contentType = types[extname(path).toLowerCase()];
        if (!contentType) throw new Error('Only raster comparison images may be served');
        response.setHeader('Content-Type', contentType);
        response.end(readFileSync(resolve(change, path)));
        return;
      }
      if (request.method === 'GET' && request.url === '/__component-journey') {
        let state = run('review-status');
        // The story index is slow to build; a few seconds of staleness only delays a missing-story notice.
        if (!storyIndex || Date.now() - storyIndex.at > 10000) {
          const indexResponse = await fetch(`${origin}/index.json`);
          if (!indexResponse.ok) throw new Error(`Storybook index failed: ${indexResponse.status}`);
          storyIndex = { at: Date.now(), value: await indexResponse.json() };
        }
        const index = storyIndex.value;
        const storyIds = state.variants.map((variant) => variant.storyId).filter((id) => index.entries[id]?.type === 'story');
        if (state.fresh) {
          const manifest = sourceManifest(root, change);
          run('preview-ready', { candidate: state.candidate, storyIds, url: origin,
            sourceFingerprint: manifest.fingerprint, changedPaths: changedSources(change, manifest),
            proof: 'Live Storybook development index, preview sources and candidate source fingerprints verified.' });
          state = run('review-status');
        }
        response.end(JSON.stringify({ ...state, storyIds, change }));
        return;
      }
      if (request.method !== 'POST' || request.url !== '/__component-journey') throw new Error('Unknown review endpoint');
      if (request.headers['content-type'] !== 'application/json') throw new Error('Review actions require application/json');
      let body = '';
      for await (const chunk of request) {
        body += chunk;
        if (Buffer.byteLength(body) > 65536) throw new Error('Review request is too large');
      }
      const { action, data } = JSON.parse(body);
      if (!actions.has(action)) throw new Error('Unknown review action');
      if (action === 'human-check') {
        run('check', humanCheck(run('review-status'), data));
        response.end(JSON.stringify(run('review-status')));
        return;
      }
      if (action === 'capture') {
        const state = run('review-status');
        const variant = state.variants.find((item) => item.id === data?.variant);
        if (!state.fresh || data?.candidate !== state.candidate) throw new Error('A current candidate is required');
        if (!variant?.storyId || !state.preview?.storyIds.includes(variant.storyId)) throw new Error('Missing interactive story');
        if (!Number.isInteger(data.width) || data.width < 160 || data.width > 1440) throw new Error('Capture width must be 160-1440 pixels');
        const { chromium } = await import('@playwright/test').catch(() => {
          throw new Error('Comparison screenshots need @playwright/test in the project. Install it and run `playwright install chromium`.');
        });
        const browser = await chromium.launch();
        try {
          const page = await browser.newPage({ viewport: { width: data.width, height: 480 } });
          await page.goto(`${origin}/iframe.html?id=${variant.storyId}&viewMode=story`);
          const component = page.locator('#storybook-root');
          await component.locator(':scope > *').first().waitFor();
          await page.evaluate(() => document.fonts.ready);
          const directory = join(change, '.review-renders');
          mkdirSync(directory, { recursive: true });
          const path = `.review-renders/${state.candidate}-${variant.id}-${data.width}.png`;
          await component.screenshot({ path: join(change, path), animations: 'disabled' });
          response.end(JSON.stringify(run('capture-ready', { ...data, path })));
        } finally {
          await browser.close();
        }
        return;
      }
      response.end(JSON.stringify(run(action, data)));
    } catch (error) {
      response.statusCode = 400;
      const message = error.stderr?.toString().trim() || error.message;
      response.end(JSON.stringify({ error: message }));
    }
  };
}

export function reviewPlugin() {
  const change = process.env.COMPONENT_JOURNEY_CHANGE;
  if (!change) return { name: 'component-journey-review' };
  const origin = process.env.COMPONENT_JOURNEY_ORIGIN;
  if (!origin || new URL(origin).hostname !== '127.0.0.1') throw new Error('Review requires a localhost origin');
  return {
    name: 'component-journey-review',
    configureServer(server) { server.middlewares.use(reviewMiddleware(change, origin)); },
  };
}
