import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createReviewFixture } from './review-fixture.mjs';
import { reviewMiddleware } from '../scripts/review-server.mjs';

test('preview freshness tracks app sources and public assets outside the component directories', async (t) => {
  const { change } = createReviewFixture();
  t.after(() => rmSync(change, { recursive: true, force: true }));
  const root = join(change, 'project');
  mkdirSync(join(root, 'app'), { recursive: true });
  mkdirSync(join(root, 'public'));
  writeFileSync(join(root, 'package.json'), '{}');
  writeFileSync(join(root, 'app', 'preview.tsx'), 'export const preview = "first";');
  writeFileSync(join(root, 'public', 'reference.bin'), 'first asset');
  let middleware;
  const server = createServer((request, response) => {
    if (request.url === '/index.json') {
      response.setHeader('Content-Type', 'application/json');
      response.end(JSON.stringify({ entries: {
        'inputs-actions-button--primary': { type: 'story' },
        'inputs-actions-button--pill-button': { type: 'story' },
      } }));
    } else middleware(request, response, () => { response.statusCode = 404; response.end(); });
  });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  t.after(() => new Promise((done) => server.close(done)));
  const origin = `http://127.0.0.1:${server.address().port}`;
  middleware = reviewMiddleware(change, origin, root);
  const status = async () => {
    const response = await fetch(`${origin}/__component-journey`);
    assert.equal(response.status, 200, await response.clone().text());
    return response.json();
  };
  assert.equal((await status()).fresh, true);
  writeFileSync(join(root, 'app', 'preview.tsx'), 'export const preview = "changed";');
  const stale = await status();
  assert.equal(stale.fresh, false);
  assert.deepEqual(stale.invalidation.paths, [join('app', 'preview.tsx')]);
  execFileSync(process.execPath, [fileURLToPath(new URL('../scripts/journey.mjs', import.meta.url)),
    'candidate', '--change', change, '--data', JSON.stringify({
      root: change, paths: ['candidate.txt'], scopeConfirmed: true,
    })]);
  assert.equal((await status()).fresh, true);
  writeFileSync(join(root, 'public', 'reference.bin'), 'changed asset');
  const staleAsset = await status();
  assert.equal(staleAsset.fresh, false);
  assert.deepEqual(staleAsset.invalidation.paths, [join('public', 'reference.bin')]);
});
