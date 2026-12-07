import test from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { withScenarioLevels } from './levels.mjs';

const cli = fileURLToPath(new URL('../scripts/journey.mjs', import.meta.url));
function command(change, action, data) {
  data = withScenarioLevels(action, data);
  const result = spawnSync(process.execPath, [cli, action, '--change', change,
    ...(data === undefined ? [] : ['--data', JSON.stringify(data)])], { encoding: 'utf8' });
  return { ...result, output: result.stdout ? JSON.parse(result.stdout) : null };
}

function fixture(t) {
  const change = mkdtempSync(join(tmpdir(), 'designer-review-'));
  t.after(() => rmSync(change, { recursive: true, force: true }));
  const start = command(change, 'start', {
    figma: 'https://www.figma.com/design/example/Component?node-id=1-2',
    need: 'A reusable component', intent: 'create',
  });
  assert.equal(start.status, 0, start.stderr);
  command(change, 'handover', {
    connected: true, observed: 'Default and selected', missingRequired: [],
    missingOptional: [], overlap: 'none',
  });
  assert.equal(command(change, 'icon-inventory', { requirements: [], noIcons: true }).status, 0);
  const artifacts = {};
  for (const name of ['crd']) {
    artifacts[name] = `${name}.md`;
    writeFileSync(join(change, artifacts[name]), name);
  }
  return { change, artifacts };
}

test('journeys register the approved variant scope and reject missing scope', (t) => {
  const { change, artifacts } = fixture(t);
  const spec = { artifacts, requirements: [{ id: 'select', scenarios: ['click'] }],
    questions: [], conflicts: [] };
  assert.notEqual(command(change, 'specify', spec).status, 0);
  const registered = command(change, 'specify', {
    ...spec, variants: [
      { id: 'default', title: 'Default', storyId: 'review-fixture--default',
        reference: 'https://www.figma.com/design/example/Component?node-id=1-2' },
      { id: 'selected', title: 'Selected', storyId: 'review-fixture--selected',
        referenceException: 'specification-only', rationale: 'No selected design frame exists.' },
    ],
  });

  assert.equal(registered.status, 0, registered.stderr);
  assert.equal(command(change, 'review-status').output.variants.length, 2);
});

test('review progress needs a current preview and is invalidated by candidate changes', (t) => {
    const { change, artifacts } = fixture(t);
    const result = command(change, 'specify', {
      artifacts, requirements: [{ id: 'select', scenarios: ['click'] }], questions: [], conflicts: [],
      variants: [{ id: 'default', title: 'Default', storyId: 'review-fixture--default',
        referenceException: 'specification-only', rationale: 'Specification is the reference.' }],
    });

    test('annotations survive reloads without changing the candidate and requested changes block review', (t) => {
      const { change, artifacts } = fixture(t);
      command(change, 'specify', {
        artifacts, requirements: [{ id: 'select', scenarios: ['click'] }], questions: [], conflicts: [],
        variants: [{ id: 'default', title: 'Default', storyId: 'review-fixture--default',
          referenceException: 'specification-only', rationale: 'Specified state.' }],
      });
      command(change, 'approve-spec', { by: 'Owner', what: 'Design', when: '2026-11-27',
        designApproved: true, requirementsApproved: true });
      writeFileSync(join(change, 'component.tsx'), 'first');
      command(change, 'candidate', { root: change, paths: ['component.tsx'], scopeConfirmed: true });
      const candidate = command(change, 'review-status').output.candidate;
      command(change, 'preview-ready', { candidate, storyIds: ['review-fixture--default'],
        proof: 'Live stories checked', url: 'http://127.0.0.1:6117' });
      const created = command(change, 'annotate', {
        candidate, variant: 'default', by: 'Designer', text: 'Pill shape is incorrect',
        coordinates: { x: 0.25, y: 0.5 },
      });
      assert.equal(created.status, 0, created.stderr);
      const saved = command(change, 'review-status').output;
      assert.equal(saved.candidate, candidate);
      assert.equal(saved.fresh, true);
      assert.equal(saved.annotations[0].text, 'Pill shape is incorrect');
      assert.notEqual(command(change, 'review-variant', {
        candidate, variant: 'default', by: 'Designer', referenceAccepted: true,
      }).status, 0);
      const id = saved.annotations[0].id;
      assert.equal(command(change, 'annotation-disposition', {
        candidate, variant: 'default', id, by: 'Designer', disposition: 'accepted',
        proof: 'The designer accepts this difference.', figmaComment: 'https://www.figma.com/design/example/Component?comment-id=123',
      }).status, 0);
      assert.equal(command(change, 'review-variant', {
        candidate, variant: 'default', by: 'Designer', referenceAccepted: true,
      }).status, 0);
      assert.equal(command(change, 'review-status').output.annotations[0].disposition, 'accepted');
      command(change, 'annotate', { candidate, variant: 'default', by: 'Designer', text: 'Requested fix before re-review' });
      const pending = command(change, 'review-status').output.annotations[1];
      writeFileSync(join(change, 'component.tsx'), 'fixed geometry');
      command(change, 'candidate', { root: change, paths: ['component.tsx'], scopeConfirmed: true });
      const next = command(change, 'review-status').output.candidate;
      command(change, 'preview-ready', { candidate: next, storyIds: ['review-fixture--default'],
        proof: 'New candidate live', url: 'http://127.0.0.1:6117' });
      assert.notEqual(command(change, 'review-variant', {
        candidate: next, variant: 'default', by: 'Designer', referenceAccepted: true,
      }).status, 0);
      const fixed = command(change, 'annotation-disposition', {
        candidate: next, variant: 'default', id: pending.id, by: 'Designer',
        disposition: 'fixed', verified: true, proof: 'Checked geometry against current candidate.',
      });
      assert.equal(fixed.status, 0, fixed.stderr);
      assert.equal(command(change, 'review-variant', {
        candidate: next, variant: 'default', by: 'Designer', referenceAccepted: true,
      }).status, 0);
      assert.equal(command(change, 'review-status').output.annotations[1].candidate, candidate);
      command(change, 'preview-ready', { candidate: next, storyIds: ['review-fixture--default'],
        sourceFingerprint: 'preview-source-one', proof: 'Verified preview source', url: 'http://127.0.0.1:6117' });
      command(change, 'preview-ready', { candidate: next, storyIds: ['review-fixture--default'],
        sourceFingerprint: 'preview-source-two', proof: 'Source changed', url: 'http://127.0.0.1:6117' });
      assert.equal(command(change, 'review-status').output.fresh, false);
      assert.deepEqual(command(change, 'review-status').output.reviewed, []);
    });
    assert.equal(result.status, 0, result.stderr);
    command(change, 'approve-spec', { by: 'Owner', what: 'Variants and requirements', when: '2026-11-27',
      designApproved: true, requirementsApproved: true });
    writeFileSync(join(change, 'component.tsx'), 'first');
    const candidate = { root: change, paths: ['component.tsx'], scopeConfirmed: true };
    assert.equal(command(change, 'candidate', candidate).status, 0);
    const fingerprint = command(change, 'review-status').output.candidate;
    assert.notEqual(command(change, 'review-variant', {
      candidate: fingerprint, variant: 'default', by: 'Designer', referenceAccepted: true,
    }).status, 0);
    assert.equal(command(change, 'preview-ready', {
      candidate: fingerprint, storyIds: ['review-fixture--default'], proof: 'Live Storybook index and source checked',
      url: 'http://127.0.0.1:6117',
    }).status, 0);
    assert.equal(command(change, 'review-variant', {
      candidate: fingerprint, variant: 'default', by: 'Designer', referenceAccepted: true,
    }).status, 0);
    assert.deepEqual(command(change, 'review-status').output.reviewed.map((item) => item.variant), ['default']);
    writeFileSync(join(change, 'component.tsx'), 'changed');
    assert.deepEqual(command(change, 'review-status').output.reviewed, []);
    assert.equal(command(change, 'candidate', candidate).status, 0);
    assert.deepEqual(command(change, 'review-status').output.reviewed, []);
    assert.notEqual(command(change, 'review-variant', {
      candidate: fingerprint, variant: 'default', by: 'Designer',
    }).status, 0);
});

test('final designer approval requires complete coverage and remains separate from owner release approval', (t) => {
  const { change, artifacts } = fixture(t);
  command(change, 'specify', { artifacts, requirements: [{ id: 'select', scenarios: ['click'] }],
    scenarioLevels: { 'select/click': 'human' },
    questions: [], conflicts: [], variants: [
      { id: 'default', title: 'Default', storyId: 'review-fixture--default', referenceException: 'specification-only', rationale: 'No dedicated frame.' },
      { id: 'selected', title: 'Selected', storyId: 'review-fixture--selected', referenceException: 'specification-only', rationale: 'No dedicated frame.' },
    ] });
  command(change, 'approve-spec', { by: 'Owner', what: 'Design', when: '2026-11-27', designApproved: true, requirementsApproved: true });
  writeFileSync(join(change, 'component.tsx'), 'first');
  command(change, 'candidate', { root: change, paths: ['component.tsx'], scopeConfirmed: true });
  const candidate = command(change, 'review-status').output.candidate;
  command(change, 'preview-ready', { candidate, storyIds: ['review-fixture--default'], proof: 'Live Storybook', url: 'http://127.0.0.1:6117' });
  command(change, 'review-variant', { candidate, variant: 'default', by: 'Designer', referenceAccepted: true });
  assert.notEqual(command(change, 'approve-review', { candidate, by: 'Designer', approved: true }).status, 0);
  command(change, 'preview-ready', { candidate, storyIds: ['review-fixture--default', 'review-fixture--selected'], proof: 'Live Storybook', url: 'http://127.0.0.1:6117' });
  assert.equal(command(change, 'review-variant', { candidate, variant: 'selected', by: 'Designer', referenceAccepted: true }).status, 0);
  chmodSync(change, 0o500);
  try {
    const unsaved = command(change, 'approve-review', { candidate, by: 'Designer', approved: true });
    assert.notEqual(unsaved.status, 0);
    assert.match(unsaved.stderr, /EACCES|EPERM/);
    assert.equal(command(change, 'review-status').output.approval, null);
  } finally {
    chmodSync(change, 0o700);
  }
  const approval = command(change, 'approve-review', { candidate, by: 'Designer', approved: true });
  assert.equal(approval.status, 0, approval.stderr);
  assert.equal(approval.output.approval.candidate, candidate);
  assert.equal(approval.output.approval.variants.length, 2);
  assert.equal(command(change, 'status').output.ready, false);
  assert.notEqual(command(change, 'decision', { decision: 'release', by: 'Owner', when: '2026-11-27' }).status, 0);
  writeFileSync(join(change, 'render.png'), 'Rendered comparison fixture');
  const baseline = ['behavior', 'visual', 'visual-review', 'responsive', 'zoom',
    'integration', 'accessibility-automated', 'accessibility-human'];
  for (const name of baseline) {
    const check = command(change, 'check', {
      id: name, status: 'pass', method: 'human', detail: 'Observed fixture result', proof: 'Fixture evidence',
      baseline: name, scenarios: ['select/click'], role: 'designer', by: 'Designer',
      ...(name === 'visual' ? { reference: 'https://www.figma.com/design/example/Component?node-id=1-2', candidateRender: 'render.png' } : {}),
      ...(name === 'zoom' ? { browserZoom: 200, browser: 'Fixture browser', zoomMethod: 'Browser menu actual page zoom' } : {}),
    });
    assert.equal(check.status, 0, check.stderr);
  }
  command(change, 'confirm-design', { method: 'attestation', by: 'Designer', when: '2026-11-27' });
  const owner = command(change, 'approve-evidence', { by: 'Owner', what: 'Evidence', when: '2026-11-27', testsApproved: true, evidenceApproved: true });
  assert.equal(owner.status, 0, owner.stderr);
  assert.equal(command(change, 'status').output.ready, true);
  assert.equal(command(change, 'decision', { decision: 'release', by: 'Owner', when: '2026-11-27' }).status, 0);
  command(change, 'preview-ready', { candidate, storyIds: ['review-fixture--default'], proof: 'Story removed', url: 'http://127.0.0.1:6117' });
  assert.equal(command(change, 'review-status').output.approval, null);
  writeFileSync(join(change, 'component.tsx'), 'changed');
  assert.equal(command(change, 'review-status').output.approval, null);
  writeFileSync(join(change, 'component.tsx'), 'first');
  assert.deepEqual(command(change, 'review-status').output.reviewed, []);
});

test('storage failures leave annotations unsaved and return a nonzero result', (t) => {
  const { change, artifacts } = fixture(t);
  command(change, 'specify', { artifacts, requirements: [{ id: 'select', scenarios: ['click'] }],
    questions: [], conflicts: [], variants: [
      { id: 'default', title: 'Default', storyId: 'review-fixture--default',
        referenceException: 'specification-only', rationale: 'No dedicated frame.' },
    ] });
  command(change, 'approve-spec', { by: 'Owner', what: 'Design', when: '2026-11-27', designApproved: true, requirementsApproved: true });
  writeFileSync(join(change, 'component.tsx'), 'first');
  command(change, 'candidate', { root: change, paths: ['component.tsx'], scopeConfirmed: true });
  const candidate = command(change, 'review-status').output.candidate;
  chmodSync(change, 0o500);
  try {
    const result = command(change, 'annotate', { candidate, variant: 'default', by: 'Designer', text: 'Unsaved feedback' });
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /EACCES|EPERM/);
    assert.deepEqual(command(change, 'review-status').output.annotations, []);
  } finally {
    chmodSync(change, 0o700);
  }
});

test('variants can carry designer task instructions that name registered scenarios', (t) => {
  const { change, artifacts } = fixture(t);
  const variant = { id: 'default', title: 'Default', storyId: 'review-fixture--default', referenceException: 'specification-only',
    rationale: 'Specified.', task: 'Check the default state.', steps: ['Open it.', 'Close it.'], scenarios: ['select/click'] };
  const spec = { artifacts, requirements: [{ id: 'select', scenarios: ['click'] }], questions: [], conflicts: [] };
  assert.match(command(change, 'specify', { ...spec, variants: [{ ...variant, scenarios: ['select/hover'] }] }).stderr,
    /registered requirement\/scenario IDs/);
  assert.match(command(change, 'specify', { ...spec, variants: [{ ...variant, steps: [] }] }).stderr, /nonempty list/);
  assert.equal(command(change, 'specify', { ...spec, variants: [variant] }).status, 0);
  const stored = JSON.parse(readFileSync(join(change, 'component-journey.json'), 'utf8')).specification.variants[0];
  assert.deepEqual([stored.task, stored.steps, stored.scenarios], [variant.task, variant.steps, variant.scenarios]);
});

test('review status lists the scenarios approved at the human level', (t) => {
  const { change, artifacts } = fixture(t);
  command(change, 'specify', { artifacts, requirements: [{ id: 'states', scenarios: ['S1', 'S8'] }], questions: [], conflicts: [],
    scenarioLevels: { 'states/S1': 'browser', 'states/S8': 'human' },
    variants: [{ id: 'one', title: 'One', storyId: 'one--story', referenceException: 'specification-only', rationale: 'Specified without a frame.' }] });
  assert.deepEqual(command(change, 'review-status').output.humanScenarios, ['states/S8']);
});
