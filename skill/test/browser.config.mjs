import { defineConfig, devices } from '@playwright/test';
import { createReviewFixture } from './review-fixture.mjs';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';

const change = process.env.REVIEW_TEST_CHANGE ?? createReviewFixture().change;
// Run from the project root, or set COMPONENT_JOURNEY_ROOT.
const root = resolve(process.env.COMPONENT_JOURNEY_ROOT ?? process.cwd());
process.env.REVIEW_TEST_CHANGE = change;
process.env.DS_SKILL_DIR = fileURLToPath(new URL('..', import.meta.url));
export default defineConfig({
  testDir: resolve(root, 'browser-tests'),
  testMatch: 'designer-review.spec.ts',
  workers: 1,
  globalTeardown: fileURLToPath(new URL('./review-teardown.mjs', import.meta.url)),
  use: { ...devices['Desktop Chrome'], baseURL: 'http://127.0.0.1:6117', screenshot: 'only-on-failure' },
  webServer: {
    command: `node "${fileURLToPath(new URL('../scripts/preview.mjs', import.meta.url))}" --change "${change}" --root "${root}" --port 6117`,
    url: 'http://127.0.0.1:6117/__component-journey',
    timeout: 120000,
    reuseExistingServer: false,
  },
});
