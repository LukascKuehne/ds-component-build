import { expect, test, type Page } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { copyFileSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

test.skip(!process.env.REVIEW_TEST_CHANGE, 'Requires the isolated live designer-review configuration.');

const gallery = '/iframe.html?id=workflow-designer-review--review&viewMode=story';
const tests = (page: Page) => page.getByRole('navigation', { name: 'Tests' });
const openTest = (page: Page, title: string) => tests(page).getByRole('button', { name: new RegExp(`^${title}\\b`) }).click();
const openSummary = (page: Page) => tests(page).getByRole('button', { name: 'Summary and approval' }).click();
const record = () => JSON.parse(readFileSync(resolve(process.env.REVIEW_TEST_CHANGE!, 'component-journey.json'), 'utf8'));

test('the review gallery lists approved variants and human checks, missing stories and freshness', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await page.goto(gallery);
  await expect(page.getByRole('heading', { name: 'Designer review' })).toBeVisible();
  for (const title of ['Primary', 'Pill', 'Keyboard and focus', '200% browser zoom']) {
    await expect(tests(page).getByRole('button', { name: new RegExp(`^${title}\\b`) })).toBeVisible();
  }
  await expect(tests(page).getByRole('button', { name: /^Missing state No story/ })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Your task' })).toBeVisible();
  await openTest(page, 'Pill');
  await expect(page.getByText('Check that the pill button keeps its fully rounded shape in every state.')).toBeVisible();
  await expect(page.getByText('Tab to it; the focus ring follows the rounded shape.')).toBeVisible();
  await expect(page.getByText('Buttons: Select', { exact: true })).toBeVisible();
  await openTest(page, 'Missing state');
  await expect(page.getByText('Missing interactive story')).toBeVisible();
  await expect(page.getByText('Current build', { exact: true })).toBeVisible();
  await openSummary(page);
  await expect(page.getByRole('row', { name: /Missing state No working story/ })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Approve all variants' })).toBeDisabled();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});

test('a "needs changes" verdict persists and must be resolved before the variant can pass', async ({ page }) => {
  await page.goto(gallery);
  await page.getByLabel('Designer name').fill('Designer');
  await openTest(page, 'Primary');
  const primary = page.getByRole('region', { name: 'Primary', exact: true });
  await primary.getByRole('radio', { name: /^Needs changes/ }).check();
  await primary.getByLabel('What did you see, and where?').fill('The pill geometry needs review.');
  await primary.getByRole('button', { name: 'Save verdict and continue' }).click();
  await expect(page.getByRole('region', { name: 'Pill', exact: true })).toBeVisible();
  await page.reload();
  await openTest(page, 'Primary');
  await expect(primary.getByText('The pill geometry needs review.', { exact: true })).toBeVisible();
  await primary.getByLabel('I review this without a dedicated Figma frame').check();
  await primary.getByRole('radio', { name: /^Looks right/ }).check();
  await expect(primary.getByRole('button', { name: 'Save verdict and continue' })).toBeDisabled();
  await primary.getByLabel('Why? (saved with your decision)').fill('Designer accepts this specific difference.');
  await primary.getByRole('button', { name: 'Accept as it is' }).click();
  await primary.getByRole('button', { name: 'Save verdict and continue' }).click();
  await expect(tests(page).getByRole('button', { name: /^Primary Done/ })).toBeVisible();
  await openTest(page, 'Pill');
  const pill = page.getByRole('region', { name: 'Pill', exact: true });
  await pill.getByRole('radio', { name: /^Accept a difference/ }).check();
  await pill.getByLabel('What did you see, and where?').fill('Corner radius is 1px smaller than in Figma.');
  await expect(pill.getByRole('button', { name: 'Save verdict and continue' })).toBeDisabled();
  await pill.getByLabel('Why is the difference acceptable?').fill('Matches the token; Figma is outdated.');
  await pill.getByRole('button', { name: 'Save verdict and continue' }).click();
  await expect(tests(page).getByRole('button', { name: /^Pill Done/ })).toBeVisible();
  await openTest(page, 'Pill');
  await expect(pill.getByText('Accepted with differences')).toBeVisible();
  await pill.getByRole('button', { name: 'Change verdict' }).click();
  await expect(pill.getByRole('radio', { name: /^Looks right/ })).toBeVisible();
  const accepted = record().designerReview.annotations.find((item: { text: string }) => item.text.startsWith('Corner radius'));
  expect([accepted.disposition, accepted.assessment.proof]).toEqual(['accepted', 'Matches the token; Figma is outdated.']);
});

test('review controls distinguish simulated zoom and preserve an annotated point', async ({ page }) => {
  await page.goto(gallery);
  await page.getByLabel('Designer name').fill('Designer');
  await openTest(page, 'Pill');
  const pill = page.getByRole('region', { name: 'Pill', exact: true });
  await pill.getByLabel('Available width').fill('1280');
  await pill.getByLabel('Zoom simulation (%)').fill('200');
  await expect(pill.getByText(/^Simulation only - not actual browser zoom\./)).toBeVisible();
  await expect(pill.getByText(/^The story behaves as if the screen were 640 px wide, like 200% page zoom in a 1280 px window\./)).toBeVisible();
  await expect(pill.locator('iframe[title="Pill: Figma frame"]')).toBeVisible();
  await expect(pill.getByRole('link', { name: 'Open the frame in Figma' })).toBeVisible();
  const story = await pill.locator('iframe[title="Pill interactive preview"]').elementHandle().then((handle) => handle!.contentFrame());
  await expect.poll(() => story!.evaluate(() => [window.innerWidth, matchMedia('(max-width: 767px)').matches])).toEqual([640, true]);
  const room = await pill.locator('.review-viewport').evaluate((element) => element.clientWidth - 32);
  const box = await pill.locator('.review-preview').boundingBox();
  expect(Math.abs(box!.width - Math.min(1280, room))).toBeLessThanOrEqual(1);
  if (room < 1280) await expect(pill.getByText(/Shown at \d+% to fit this page\./)).toBeVisible();
  await pill.getByRole('button', { name: '400%' }).click();
  await expect.poll(() => story!.evaluate(() => window.innerWidth)).toBe(320);
  await pill.getByRole('button', { name: '200%' }).click();
  await page.getByRole('heading', { name: 'Pill', exact: true }).focus();
  await page.keyboard.press(']');
  await expect(page.getByRole('region', { name: 'Missing state', exact: true })).toBeVisible();
  await expect(page.getByLabel('Zoom simulation (%)')).toHaveValue('200');
  await page.getByRole('button', { name: 'Previous test' }).click();
  await pill.getByRole('button', { name: 'Change verdict' }).click();
  await pill.getByRole('radio', { name: /^Needs changes/ }).check();
  await pill.getByRole('button', { name: 'Select annotation point' }).click();
  await pill.getByLabel('Annotation point selector').click({ position: { x: 100, y: 50 } });
  await pill.getByLabel('What did you see, and where?').fill('Point-specific feedback');
  await pill.getByRole('button', { name: 'Save verdict and continue' }).click();
  await expect(page.getByRole('region', { name: 'Missing state', exact: true })).toBeVisible();
  await openTest(page, 'Pill');
  await expect(pill.getByText(/Preview point:/)).toBeVisible();
  await pill.getByRole('button', { name: 'Take a comparison screenshot' }).click();
  await expect(pill.getByRole('img', { name: 'Pill comparison screenshot' })).toBeVisible();
  await expect(pill.getByText(/No local reference render/)).toBeVisible();
  await openTest(page, '200% browser zoom');
  await expect(page.getByText(/set the browser page zoom to 200%/)).toBeVisible();
});

test('available reference renders provide optional pixel assistance without granting approval', async ({ page, request }) => {
  const change = process.env.REVIEW_TEST_CHANGE!;
  await page.goto(gallery);
  await openTest(page, 'Pill');
  const pill = page.getByRole('region', { name: 'Pill', exact: true });
  await pill.getByRole('button', { name: 'Take a comparison screenshot' }).click();
  await expect(pill.getByRole('img', { name: 'Pill comparison screenshot' })).toBeVisible();
  const state = record();
  copyFileSync(resolve(change, state.designerReview.renders.pill.path), resolve(change, 'reference.png'));
  const variants = state.specification.variants.map((item: { id: string }) =>
    item.id === 'pill' ? { ...item, referenceRender: 'reference.png' } : item);
  for (const [action, data] of [
    ['specify', { ...state.specification, variants }],
    ['approve-spec', { by: 'Owner', what: 'Reference fixture', when: '2026-11-27', designApproved: true, requirementsApproved: true }],
    ['candidate', { root: change, paths: ['candidate.txt'], scopeConfirmed: true }],
  ] as const) {
    execFileSync(process.execPath, [resolve(process.env.DS_SKILL_DIR ?? '.claude/skills/ds-component-build', 'scripts/journey.mjs'), action,
      '--change', change, '--data', JSON.stringify(data)]);
  }
  await page.getByRole('button', { name: 'Reload review' }).click();
  await pill.getByRole('button', { name: 'Take a comparison screenshot' }).click();
  await expect(pill.getByText(/^\d+ differing pixels\. Assistance only, not designer approval or proof of parity\.$/)).toBeVisible();
  await openSummary(page);
  await expect(page.getByRole('button', { name: 'Approve all variants' })).toBeDisabled();
  const blocked = await request.post('/__component-journey', {
    headers: { Origin: 'https://unrelated.example' },
    data: { action: 'annotate', data: { candidate: state.candidate.fingerprint, variant: 'pill', by: 'Designer', text: 'Cross-origin feedback' } },
  });
  expect(blocked.status()).toBe(400);
  expect((await blocked.json()).error).toMatch(/Cross-origin/);
});

test('human checks are recorded as designer evidence for the current candidate', async ({ page, request }) => {
  await page.goto(gallery);
  await page.getByLabel('Designer name').fill('Designer');
  await openTest(page, 'Keyboard and focus');
  const keyboard = page.getByRole('region', { name: 'Keyboard and focus', exact: true });
  await keyboard.getByRole('radio', { name: /^Passes/ }).check();
  await expect(keyboard.getByRole('button', { name: 'Save result and continue' })).toBeDisabled();
  await keyboard.getByLabel('What did you check and observe?').fill('Tabbed through both buttons; focus visible.');
  await keyboard.getByRole('button', { name: 'Save result and continue' }).click();
  await expect(tests(page).getByRole('button', { name: /^Keyboard and focus Done/ })).toBeVisible();
  await openTest(page, '200% browser zoom');
  const zoom = page.getByRole('region', { name: '200% browser zoom', exact: true });
  await zoom.getByRole('radio', { name: /^Passes/ }).check();
  await zoom.getByLabel('What did you check and observe?').fill('Nothing clipped at 200%.');
  await zoom.getByLabel('Browser', { exact: true }).fill('Chrome 142');
  await expect(zoom.getByRole('button', { name: 'Save result and continue' })).toBeDisabled();
  await zoom.getByLabel('My browser page zoom was at 200%').check();
  await zoom.getByLabel('How did you set it?').fill('Cmd + to 200%');
  await zoom.getByRole('button', { name: 'Save result and continue' }).click();
  await expect(tests(page).getByRole('button', { name: /^200% browser zoom Done/ })).toBeVisible();
  const checks = record().checks.filter((check: { id: string }) => check.id.startsWith('designer-'));
  expect(checks.map((check: { id: string; baseline: string; method: string; level: string; by: string }) =>
    [check.id, check.baseline, check.method, check.level, check.by])).toEqual([
    ['designer-keyboard', 'accessibility-human', 'human', 'human', 'Designer'],
    ['designer-zoom', 'zoom', 'human', 'human', 'Designer'],
  ]);
  const forged = await request.post('/__component-journey', { headers: { 'Content-Type': 'application/json' },
    data: { action: 'human-check', data: { candidate: record().candidate.fingerprint, id: 'behavior', verdict: 'pass', notes: 'x', by: 'Designer' } } });
  expect((await forged.json()).error).toMatch(/Unknown human check/);
});

test('complete coverage enables one final approval and changed candidates invalidate it', async ({ page }) => {
  const change = process.env.REVIEW_TEST_CHANGE!;
  const state = record();
  const run = (action: string, data: Record<string, unknown>) => execFileSync(process.execPath,
    [resolve(process.env.DS_SKILL_DIR ?? '.claude/skills/ds-component-build', 'scripts/journey.mjs'), action, '--change', change, '--data', JSON.stringify(data)]);
  const variants = state.specification.variants.filter((item: { id: string }) => item.id !== 'missing');
  run('specify', { ...state.specification, variants });
  run('approve-spec', { by: 'Owner', what: 'Complete fixture', when: '2026-11-27', designApproved: true, requirementsApproved: true });
  run('candidate', { root: change, paths: ['candidate.txt'], scopeConfirmed: true });
  await page.goto(gallery);
  await page.getByLabel('Designer name').fill('Designer');
  for (const title of ['Primary', 'Pill']) {
    await openTest(page, title);
    const region = page.getByRole('region', { name: title, exact: true });
    for (const annotation of await region.locator('.review-annotation').all()) {
      if (await annotation.getByText('Status: unresolved', { exact: true }).count()) {
        await annotation.getByLabel('Why? (saved with your decision)').fill('Designer accepts this specific difference.');
        await annotation.getByRole('button', { name: 'Accept as it is' }).click();
      }
    }
    if (title === 'Primary') await region.getByLabel('I review this without a dedicated Figma frame').check();
    await region.getByRole('radio', { name: /^Looks right/ }).check();
    await region.getByRole('button', { name: 'Save verdict and continue' }).click();
    await expect(tests(page).getByRole('button', { name: new RegExp(`^${title} Done`) })).toBeVisible();
  }
  await openSummary(page);
  await expect(page.getByRole('row', { name: /^Pill (Looks right|Accepted with differences) Designer/ })).toBeVisible();
  await page.getByRole('button', { name: 'Approve all variants' }).click();
  await expect(page.getByText(/Final designer approval saved for this build by Designer/)).toBeVisible();
  writeFileSync(resolve(change, 'candidate.txt'), 'next candidate');
  await page.getByRole('button', { name: 'Reload review' }).click();
  await expect(page.getByText('Out-of-date build', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Approve all variants' })).toBeDisabled();
  await expect(page.getByText(/Final designer approval saved for this build by Designer/)).not.toBeVisible();
});
