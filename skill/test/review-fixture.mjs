import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { withScenarioLevels } from './levels.mjs';

export function createReviewFixture() {
  const change = mkdtempSync(join(tmpdir(), 'storybook-review-'));
  const cli = fileURLToPath(new URL('../scripts/journey.mjs', import.meta.url));
  const run = (action, data) => JSON.parse(execFileSync(process.execPath,
    [cli, action, '--change', change, '--data', JSON.stringify(withScenarioLevels(action, data))], { encoding: 'utf8' }));
  run('start', { figma: 'https://www.figma.com/design/example/Buttons?node-id=1-2', need: 'Review buttons', intent: 'create' });
  run('handover', { connected: true, observed: 'Button states', missingRequired: [], missingOptional: [], overlap: 'none' });
  run('icon-inventory', { requirements: [], noIcons: true });
  const artifacts = {};
  for (const name of ['crd']) {
    artifacts[name] = `${name}.md`;
    writeFileSync(join(change, artifacts[name]), `Approved ${name}`);
  }
  run('specify', { artifacts, requirements: [{ id: 'buttons', scenarios: ['select'] }],
    questions: [], conflicts: [], variants: [
      { id: 'primary', title: 'Primary', storyId: 'component-journey-fixture-button--primary',
        referenceException: 'specification-only', rationale: 'Fixture is specified without a Figma frame.' },
      { id: 'pill', title: 'Pill', storyId: 'component-journey-fixture-button--pill-button',
        reference: 'https://www.figma.com/design/example/Buttons?node-id=1-2',
        task: 'Check that the pill button keeps its fully rounded shape in every state.',
        steps: ['Hover and press the button; the corners stay fully rounded.', 'Tab to it; the focus ring follows the rounded shape.'],
        scenarios: ['buttons/select'] },
      { id: 'missing', title: 'Missing state', storyId: 'component-journey-fixture-button--does-not-exist',
        referenceException: 'specification-only', rationale: 'Missing story regression.' },
    ] });
  run('approve-spec', { by: 'Owner', what: 'Buttons', when: '2026-11-27',
    designApproved: true, requirementsApproved: true });
  writeFileSync(join(change, 'candidate.txt'), 'first candidate');
  run('candidate', { root: change, paths: ['candidate.txt'], scopeConfirmed: true });
  return { change, root: resolve(fileURLToPath(new URL('../../../..', import.meta.url))) };
}
