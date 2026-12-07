import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { withScenarioLevels } from './levels.mjs';

const cli = new URL('../scripts/journey.mjs', import.meta.url);

function command(change, action, data) {
  if (action === 'specify') data = {
    variants: [{ id: 'default', title: 'Default', storyId: 'journey-fixture--default',
      referenceException: 'specification-only', rationale: 'The fixture is defined by its specification.' }],
    ...data,
  };
  data = withScenarioLevels(action, data);
  const args = [fileURLToPath(cli), action, '--change', change];
  if (data !== undefined) args.push('--data', JSON.stringify(data));
  const result = spawnSync(process.execPath, args, { encoding: 'utf8' });
  if (action === 'start' && result.status === 0 && data.intent === 'create') {
    assert.equal(command(change, 'icon-inventory', { requirements: [], noIcons: true }).status, 0);
  }
  return { ...result, output: result.stdout ? JSON.parse(result.stdout) : null };
}

function approveDesignerReview(change) {
  const candidate = command(change, 'status').output.candidate;
  const preview = command(change, 'preview-ready', { candidate, storyIds: ['journey-fixture--default'],
    proof: 'Live fixture preview checked', url: 'http://127.0.0.1:6117' });
  assert.equal(preview.status, 0, preview.stderr);
  const freshness = command(change, 'review-status').output;
  assert.equal(freshness.fresh, true, JSON.stringify(freshness));
  assert.equal(command(change, 'review-variant', { candidate, variant: 'default',
    by: 'Designer', referenceAccepted: true }).status, 0);
  assert.equal(command(change, 'approve-review', { candidate, by: 'Designer', approved: true }).status, 0);
}

function writeArtifacts(change) {
  const artifacts = {};
  for (const name of ['crd']) {
    artifacts[name] = `${name}.md`;
    writeFileSync(join(change, artifacts[name]), name);
  }
  return artifacts;
}

function updateSpecification(change, overrides = {}) {
  return {
    artifacts: writeArtifacts(change),
    requirements: [{ id: 'button', scenarios: ['activate'] }],
    questions: [],
    conflicts: [],
    variants: [
      { id: 'default', title: 'Default', storyId: 'journey-fixture--default', existing: true,
        referenceException: 'specification-only', rationale: 'The approved baseline is the reference.' },
      { id: 'loading', title: 'Loading', storyId: 'journey-fixture--loading', existing: false,
        referenceException: 'specification-only', rationale: 'No dedicated frame exists.' },
    ],
    consumers: [{ id: 'storefront', name: 'Storefront', migrationRequired: false,
      migrationRationale: 'The Button public contract remains compatible.' }],
    consumerInventoryConfirmed: true,
    dependents: [],
    regressionScopeApproved: true,
    breakingChange: false,
    iconImpact: false,
    ...overrides,
  };
}

function startUpdate(change, overrides = {}) {
  const result = command(change, 'start', {
    intent: 'update',
    component: 'Button',
    componentReference: 'shared-components/Button',
    need: 'Update Button behavior',
    visualChange: false,
    figma: 'https://www.figma.com/design/example/Button?node-id=1-2',
    ...overrides,
  });
  assert.equal(result.status, 0, result.stderr);
  return result.output;
}

function approveUpdateSpecification(change, overrides = {}) {
  const result = command(change, 'specify', updateSpecification(change, overrides));
  assert.equal(result.status, 0, result.stderr);
  const approval = command(change, 'approve-spec', {
    by: 'Owner', what: 'Update requirements and consumer scope', when: '2026-11-30',
    designApproved: true, requirementsApproved: true,
    consumerInventoryConfirmed: true, regressionScopeApproved: true,
    ...(overrides.breakingChange ? { breakingChangeApproved: true, migrationPlanApproved: true } : {}),
  });
  assert.equal(approval.status, 0, approval.stderr);
  return approval.output;
}

function approveUpdateBaseline(change) {
  mkdirSync(join(change, 'baseline/source'), { recursive: true });
  mkdirSync(join(change, 'baseline/renders'), { recursive: true });
  writeFileSync(join(change, 'baseline/source/Button.tsx'), 'export const Button = "before";');
  writeFileSync(join(change, 'baseline/renders/default.png'), 'before render');
  return command(change, 'approve-baseline', {
    source: { 'shared-components/Button/Button.tsx': 'baseline/source/Button.tsx' },
    renders: [{ variant: 'default', path: 'baseline/renders/default.png' }],
    by: 'Owner', when: '2026-11-30', scopeConfirmed: true, approved: true,
  });
}

function candidateUpdate(change) {
  writeFileSync(join(change, 'Button.tsx'), 'export const Button = "after";');
  const candidate = command(change, 'candidate', {
    root: change, paths: ['Button.tsx'], scopeConfirmed: true,
  });
  assert.equal(candidate.status, 0, candidate.stderr);
  return candidate.output.candidate;
}

function successfulConsumerCheck(change, candidate, appRoot, overrides = {}) {
  mkdirSync(appRoot, { recursive: true });
  writeFileSync(join(appRoot, 'package.json'), '{}');
  writeFileSync(join(appRoot, 'usage.tsx'), 'import { Button } from "@example/ui";');
  return command(change, 'consumer-check', {
    appId: 'storefront',
    candidate,
    sourceFingerprint: candidate,
    accessible: true,
    candidatePath: change,
    pathMethod: 'source',
    appRoot,
    appPaths: ['package.json', 'usage.tsx'],
    appScopeConfirmed: true,
    appRevision: 'app-revision-1',
    by: 'Storefront Maintainer',
    buildType: { status: 'pass', proof: 'Build and type checks passed.' },
    affectedUsage: { status: 'pass', proof: 'Button usage integration passed.' },
    migrationStatus: 'not-required',
    ...overrides,
  });
}

test('a journey can be resumed and identifies missing Figma context', (t) => {
  const change = mkdtempSync(join(tmpdir(), 'component-journey-'));
  t.after(() => rmSync(change, { recursive: true, force: true }));

  const start = command(change, 'start', {
    figma: 'https://figma.example/component',
    need: 'A shared message composer',
    intent: 'create',
  });
  assert.equal(start.status, 0, start.stderr);
  const status = command(change, 'status');
  assert.equal(status.status, 0, status.stderr);
  assert.equal(status.output.stage, 'handover');
  assert.match(status.output.nextAction, /figma/i);
  assert.equal(status.output.ready, false);
});

  test('update journeys require an owner-approved baseline of existing variants before candidate work', (t) => {
    const change = mkdtempSync(join(tmpdir(), 'component-journey-'));
    t.after(() => rmSync(change, { recursive: true, force: true }));
    assert.notEqual(command(change, 'start', {
      intent: 'update', component: 'Button', visualChange: false,
      figma: 'https://www.figma.com/design/example/Button?node-id=1-2', need: 'Update Button behavior',
    }).status, 0);
    const started = startUpdate(change);
    assert.equal(started.stage, 'specify');
    approveUpdateSpecification(change);
    assert.equal(command(change, 'status').output.stage, 'baseline');
    assert.notEqual(command(change, 'candidate', {
      root: change, paths: ['Button.tsx'], scopeConfirmed: true,
    }).status, 0);

    mkdirSync(join(change, 'baseline/source'), { recursive: true });
    writeFileSync(join(change, 'baseline/source/Button.tsx'), 'before');
    const missingRender = command(change, 'approve-baseline', {
      source: { 'shared-components/Button/Button.tsx': 'baseline/source/Button.tsx' },
      renders: [], by: 'Owner', when: '2026-11-30', scopeConfirmed: true, approved: true,
    });
    assert.notEqual(missingRender.status, 0);

    const approved = approveUpdateBaseline(change);
    assert.equal(approved.status, 0, approved.stderr);
    assert.equal(approved.output.stage, 'build');
    assert.equal(command(change, 'status').output.baseline.fresh, true);
    const candidate = candidateUpdate(change);
    assert.equal(command(change, 'status').output.stage, 'review');
    assert.equal(command(change, 'status').output.candidate, candidate);
    writeFileSync(join(change, 'baseline/renders/default.png'), 'changed baseline');
    assert.equal(command(change, 'status').output.ready, false);
    assert.match(command(change, 'status').output.nextAction, /baseline/i);
  });

  test('visual updates require Figma while nonvisual updates retain the approved existing design', (t) => {
    const change = mkdtempSync(join(tmpdir(), 'component-journey-'));
    t.after(() => rmSync(change, { recursive: true, force: true }));
    const visual = command(change, 'start', {
      intent: 'update', component: 'Button', componentReference: 'shared-components/Button',
      need: 'Change Button appearance',
      visualChange: true, figma: 'https://www.figma.com/design/example/Button?node-id=1-2',
    });
    assert.equal(visual.status, 0, visual.stderr);
    assert.equal(visual.output.stage, 'handover');
    assert.notEqual(command(change, 'specify', updateSpecification(change)).status, 0);
    const incomplete = command(change, 'handover', {
      connected: true, observed: 'Updated layout', missingRequired: [], missingOptional: [], overlap: 'none',
    });
    assert.notEqual(incomplete.status, 0);
    const complete = command(change, 'handover', {
      connected: true, observed: 'Updated layout', snapshot: 'updated-layout.png', version: 'v2',
      missingRequired: [], missingOptional: [], overlap: 'none',
    });
    assert.equal(complete.status, 0, complete.stderr);
    assert.equal(complete.output.stage, 'specify');
  });

  test('updates with shared icon changes cannot enter implementation without verified icon inventory', (t) => {
    const change = mkdtempSync(join(tmpdir(), 'component-journey-'));
    t.after(() => rmSync(change, { recursive: true, force: true }));
    startUpdate(change);
    approveUpdateSpecification(change, { iconImpact: true });
    assert.equal(approveUpdateBaseline(change).status, 0);
    assert.equal(command(change, 'status').output.stage, 'icons');
    const inventory = command(change, 'icon-inventory', { requirements: [], noIcons: true });
    assert.equal(inventory.status, 0, inventory.stderr);
    assert.equal(inventory.output.stage, 'build');
  });

  test('downstream checks require a complete local candidate identity and invalidate on app or candidate changes', (t) => {
    const change = mkdtempSync(join(tmpdir(), 'component-journey-'));
    const appRoot = join(change, 'storefront');
    t.after(() => rmSync(change, { recursive: true, force: true }));
    startUpdate(change);
    assert.equal(command(change, 'specify', updateSpecification(change)).status, 0);
    const incompleteInventory = command(change, 'approve-spec', {
      by: 'Owner', what: 'Incomplete consumer scope', when: '2026-11-30',
      designApproved: true, requirementsApproved: true,
      consumerInventoryConfirmed: false, regressionScopeApproved: true,
    });
    assert.notEqual(incompleteInventory.status, 0);
    approveUpdateSpecification(change);
    assert.equal(approveUpdateBaseline(change).status, 0);
    const candidate = candidateUpdate(change);
    assert.match(command(change, 'status').output.nextAction, /storefront/i);

    const missingAccess = successfulConsumerCheck(change, candidate, appRoot, { accessible: false });
    assert.notEqual(missingAccess.status, 0);
    const staleCandidate = successfulConsumerCheck(change, 'not-the-candidate', appRoot);
    assert.notEqual(staleCandidate.status, 0);
    const result = successfulConsumerCheck(change, candidate, appRoot);
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.output.consumers[0].fresh, true);
    assert.doesNotMatch(result.output.nextAction, /storefront/i);

    writeFileSync(join(appRoot, 'usage.tsx'), 'changed app integration');
    const staleApp = command(change, 'status').output;
    assert.equal(staleApp.ready, false);
    assert.match(staleApp.nextAction, /storefront.*changed/i);

    writeFileSync(join(appRoot, 'usage.tsx'), 'import { Button } from "@example/ui";');
    writeFileSync(join(change, 'Button.tsx'), 'new candidate');
    const nextCandidate = command(change, 'candidate', {
      root: change, paths: ['Button.tsx'], scopeConfirmed: true,
    });
    assert.equal(nextCandidate.status, 0, nextCandidate.stderr);
    assert.notEqual(nextCandidate.output.candidate, candidate);
    assert.equal(command(change, 'status').output.ready, false);
    assert.match(command(change, 'status').output.nextAction, /storefront/i);
  });

  test('breaking updates need an approved migration plan and completed required app migration', (t) => {
    const change = mkdtempSync(join(tmpdir(), 'component-journey-'));
    const appRoot = join(change, 'storefront');
    t.after(() => rmSync(change, { recursive: true, force: true }));
    startUpdate(change);
    const noPlan = command(change, 'specify', updateSpecification(change, { breakingChange: true }));
    assert.notEqual(noPlan.status, 0);

    approveUpdateSpecification(change, {
      breakingChange: true,
      compatibilityAssessment: 'The removed prop is used by Storefront.',
      migrationPlan: 'Migrate Storefront to the replacement prop before release.',
      consumers: [{ id: 'storefront', name: 'Storefront', migrationRequired: true }],
    });
    assert.equal(approveUpdateBaseline(change).status, 0);
    const candidate = candidateUpdate(change);
    const noMigration = successfulConsumerCheck(change, candidate, appRoot, {
      migrationStatus: 'not-required',
    });
    assert.notEqual(noMigration.status, 0);
    const complete = successfulConsumerCheck(change, candidate, appRoot, {
      migrationStatus: 'complete',
      migrationReference: 'Storefront change PR 123',
    });
    assert.equal(complete.status, 0, complete.stderr);
    assert.doesNotMatch(complete.output.nextAction, /storefront/i);
  });

  test('generated-package consumer results require current attested output', (t) => {
    const change = mkdtempSync(join(tmpdir(), 'component-journey-'));
    const appRoot = join(change, 'storefront');
    t.after(() => rmSync(change, { recursive: true, force: true }));
    startUpdate(change);
    approveUpdateSpecification(change);
    assert.equal(approveUpdateBaseline(change).status, 0);
    const candidate = candidateUpdate(change);
    mkdirSync(join(change, 'dist/ui'), { recursive: true });
    writeFileSync(join(change, 'dist/ui/index.js'), 'export const Button = "generated";');
    const candidatePath = join(change, 'dist/ui');
    const result = successfulConsumerCheck(change, candidate, appRoot, {
      pathMethod: 'generated-package',
      candidatePath,
      generatedOutputCurrent: true,
      generatedPaths: ['dist/ui/index.js'],
    });
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.output.consumers[0].fresh, true);
    writeFileSync(join(change, 'dist/ui/index.js'), 'stale output');
    const stale = command(change, 'status').output;
    assert.equal(stale.consumers[0].fresh, false);
    assert.match(stale.nextAction, /generated package output/i);
  });

  test('retirement requires an approved plan, applicable evidence, app checks and candidate-bound removal confirmation', (t) => {
    const change = mkdtempSync(join(tmpdir(), 'component-journey-'));
    t.after(() => rmSync(change, { recursive: true, force: true }));
    const start = command(change, 'start', {
      intent: 'retire', component: 'LegacyButton', componentReference: 'shared-components/LegacyButton',
      need: 'Retire LegacyButton',
    });
    assert.equal(start.status, 0, start.stderr);
    assert.equal(start.output.stage, 'specify');
    const artifacts = writeArtifacts(change);
    const spec = {
      artifacts, requirements: [{ id: 'migration', scenarios: ['complete'] }],
      questions: [], conflicts: [], variants: [],
      consumers: [{ id: 'storefront', name: 'Storefront', migrationRequired: false,
        migrationRationale: 'The retired component has no remaining app usage.' }],
      consumerInventoryConfirmed: true,
      dependents: [], regressionScopeApproved: true,
      migrationPlan: 'Migrate all known usage and remove LegacyButton.',
      deprecationRequired: false,
      iconImpact: false,
      applicableBaselines: ['behavior', 'integration'],
      notApplicable: [
        { baseline: 'visual', rationale: 'No component remains to render after retirement.' },
        { baseline: 'visual-review', rationale: 'No component remains to render after retirement.' },
        { baseline: 'responsive', rationale: 'No component remains to resize after retirement.' },
        { baseline: 'zoom', rationale: 'No component remains to zoom after retirement.' },
        { baseline: 'accessibility-automated', rationale: 'No component remains to evaluate after retirement.' },
        { baseline: 'accessibility-human', rationale: 'No component remains to evaluate after retirement.' },
      ],
    };
    assert.equal(command(change, 'specify', spec).status, 0);
    const approved = command(change, 'approve-spec', {
      by: 'Owner', what: 'Retirement evidence plan', when: '2026-11-30',
      evidencePlanApproved: true, requirementsApproved: true,
      consumerInventoryConfirmed: true, regressionScopeApproved: true,
    });
    assert.equal(approved.status, 0, approved.stderr);
    assert.equal(approved.output.stage, 'migration-plan');
    assert.notEqual(command(change, 'candidate', {
      root: change, paths: ['source.txt'], scopeConfirmed: true,
    }).status, 0);
    assert.equal(command(change, 'approve-retirement-plan', {
      by: 'Designer', approved: true, proof: 'Migration plan approved.',
    }).status, 0);
    writeFileSync(join(change, 'source.txt'), 'LegacyButton removed from source');
    const candidate = command(change, 'candidate', {
      root: change, paths: ['source.txt'], scopeConfirmed: true,
    });
    assert.equal(candidate.status, 0, candidate.stderr);
    assert.match(command(change, 'status').output.nextAction, /storefront/i);
    const consumer = successfulConsumerCheck(change, candidate.output.candidate, join(change, 'storefront'));
    assert.equal(consumer.status, 0, consumer.stderr);
    assert.notEqual(command(change, 'confirm-retirement', {
      candidate: candidate.output.candidate, by: 'Designer',
      sourceRemoved: true, publicApiRemoved: false,
      proof: 'Removal review', proofFile: 'removal-proof.md',
    }).status, 0);
    writeFileSync(join(change, 'removal-proof.md'), 'Source and public API removal checked.');
    const confirmation = command(change, 'confirm-retirement', {
      candidate: candidate.output.candidate, by: 'Designer',
      sourceRemoved: true, publicApiRemoved: true,
      proof: 'Source and public API removal checked.', proofFile: 'removal-proof.md',
    });
    assert.equal(confirmation.status, 0, confirmation.stderr);
    assert.equal(confirmation.output.retirement.confirmation.candidate, candidate.output.candidate);
    writeFileSync(join(change, 'source.txt'), 'updated candidate source');
    const changedCandidate = command(change, 'candidate', {
      root: change, paths: ['source.txt'], scopeConfirmed: true,
    });
    assert.equal(changedCandidate.status, 0, changedCandidate.stderr);
    assert.notEqual(changedCandidate.output.candidate, candidate.output.candidate);
    assert.equal(changedCandidate.output.retirement.confirmationFresh, false);
    assert.equal(command(change, 'check', {
      id: 'visual-na', status: 'not-applicable', method: 'human', detail: 'No visual target.',
      baseline: 'visual', notApplicableApproved: true,
      by: 'Designer',
      rationale: 'No component remains to render after retirement.',
    }).status, 0);
    assert.notEqual(command(change, 'check', {
      id: 'visual-pass', status: 'pass', method: 'human', detail: 'No component.',
      proof: 'N/A', baseline: 'visual',
    }).status, 0);
  });

  test('retirement enforces policy-required deprecation before the candidate stage', (t) => {
    const change = mkdtempSync(join(tmpdir(), 'component-journey-'));
    t.after(() => rmSync(change, { recursive: true, force: true }));
    command(change, 'start', {
      intent: 'retire', component: 'OldButton', componentReference: 'shared-components/OldButton',
      need: 'Retire OldButton',
    });
    const artifacts = writeArtifacts(change);
    command(change, 'specify', {
      artifacts, requirements: [{ id: 'migration', scenarios: ['complete'] }],
      questions: [], conflicts: [], variants: [], consumers: [],
      consumerInventoryConfirmed: true, dependents: [], regressionScopeApproved: true,
      migrationPlan: 'Migrate consumers then remove the component.',
      deprecationRequired: true, iconImpact: false, applicableBaselines: ['integration'], notApplicable: [
        { baseline: 'behavior', rationale: 'No component behavior remains.' },
        { baseline: 'visual', rationale: 'No component remains.' },
        { baseline: 'visual-review', rationale: 'No component remains.' },
        { baseline: 'responsive', rationale: 'No component remains.' },
        { baseline: 'zoom', rationale: 'No component remains.' },
        { baseline: 'accessibility-automated', rationale: 'No component remains.' },
        { baseline: 'accessibility-human', rationale: 'No component remains.' },
      ],
    });
    command(change, 'approve-spec', {
      by: 'Owner', what: 'Retirement', when: '2026-11-30',
      evidencePlanApproved: true, requirementsApproved: true,
      consumerInventoryConfirmed: true, regressionScopeApproved: true,
    });
    assert.equal(command(change, 'approve-retirement-plan', {
      by: 'Designer', approved: true, proof: 'Migration plan approved.',
    }).output.stage, 'deprecation');
    assert.notEqual(command(change, 'candidate', {
      root: change, paths: ['source.txt'], scopeConfirmed: true,
    }).status, 0);
    const deprecation = command(change, 'record-deprecation', {
      by: 'Owner', completed: true, proof: 'Required deprecation period completed.',
    });
    assert.equal(deprecation.status, 0, deprecation.stderr);
    assert.equal(deprecation.output.stage, 'build');
  });
test('required Figma gaps and reuse decisions block handover; optional gaps do not', (t) => {
  const change = mkdtempSync(join(tmpdir(), 'component-journey-'));
  t.after(() => rmSync(change, { recursive: true, force: true }));
  command(change, 'start', { figma: 'figma://composer', need: 'Composer', intent: 'create' });
  const handover = {
    connected: true,
    observed: 'Default state and tokens',
    snapshot: 'approved-composer.png',
    version: 'v1',
    missingRequired: ['Error state'],
    missingOptional: ['Code Connect'],
    overlap: 'pending',
  };
  assert.equal(command(change, 'handover', handover).status, 0);
  const blocked = command(change, 'status').output;
  assert.equal(blocked.stage, 'handover');
  assert.match(blocked.nextAction, /error state/i);
  assert.match(blocked.nextAction, /reuse/i);
  assert.equal(command(change, 'handover', {
    ...handover, missingRequired: [], overlap: 'create-confirmed',
  }).status, 0);
  const resolved = command(change, 'status').output;
  assert.equal(resolved.stage, 'specify');
  assert.equal(resolved.ready, false);
});

test('build requires resolved questions and owner approval of the current artifacts', (t) => {
  const change = mkdtempSync(join(tmpdir(), 'component-journey-'));
  t.after(() => rmSync(change, { recursive: true, force: true }));
  command(change, 'start', { figma: 'figma://composer', need: 'Composer', intent: 'create' });
  command(change, 'handover', {
    connected: true, observed: 'Design states and tokens', missingRequired: [],
    missingOptional: [], overlap: 'none',
  });
  const artifacts = {};
  for (const name of ['crd']) {
    artifacts[name] = `${name}.md`;
    writeFileSync(join(change, artifacts[name]), name);
  }
  writeFileSync(join(change, 'additional-requirements.md'), 'Another spec');
  artifacts.crd = ['crd.md', 'additional-requirements.md'];
  const draft = {
    artifacts,
    requirements: [{ id: 'send', scenarios: ['enter'] }],
    questions: ['Can empty messages be sent?'],
    conflicts: [],
  };
  assert.notEqual(command(change, 'specify', {
    ...draft, requirements: [{ id: 'send', scenarios: ['enter', 'enter'] }],
  }).status, 0);
  assert.equal(command(change, 'specify', draft).status, 0);
  const owner = {
    by: 'Owner', what: 'Design and requirements', when: '2026-11-26',
    designApproved: true, requirementsApproved: true,
  };
  assert.notEqual(command(change, 'approve-spec', owner).status, 0);
  assert.equal(command(change, 'specify', { ...draft, questions: [] }).status, 0);
  assert.notEqual(command(change, 'approve-spec', { ...owner, requirementsApproved: false }).status, 0);
  assert.equal(command(change, 'approve-spec', owner).status, 0);
  const approved = command(change, 'status').output;
  assert.equal(approved.stage, 'build');
  assert.match(approved.nextAction, /implement/i);
  assert.equal(approved.approvals.specification.by, 'Owner');
  assert.equal(approved.approvals.specification.kind, 'designer-attestation');
  assert.equal(approved.approvals.specification.current, true);
  command(change, 'handover', {
    connected: true, observed: 'Changed design states', missingRequired: [],
    missingOptional: [], overlap: 'none',
  });
  assert.equal(command(change, 'status').output.stage, 'specify');
  assert.equal(command(change, 'approve-spec', owner).status, 0);
  writeFileSync(join(change, 'additional-requirements.md'), 'Changed behavior');
  const stale = command(change, 'status').output;
  assert.equal(stale.stage, 'specify');
  assert.equal(stale.ready, false);
  assert.equal(stale.approvals.specification.current, false);
  assert.match(stale.nextAction, /approval/i);
});

test('a candidate requires approval and becomes stale when its inputs change', (t) => {
  const change = mkdtempSync(join(tmpdir(), 'component-journey-'));
  t.after(() => rmSync(change, { recursive: true, force: true }));
  command(change, 'start', { figma: 'figma://composer', need: 'Composer', intent: 'create' });
  const candidate = { root: change, paths: ['component.tsx'], scopeConfirmed: true };
  writeFileSync(join(change, 'component.tsx'), 'first');
  assert.notEqual(command(change, 'candidate', candidate).status, 0);
  command(change, 'handover', {
    connected: true, observed: 'Design', missingRequired: [], missingOptional: [], overlap: 'none',
  });
  const artifacts = {};
  for (const name of ['crd']) {
    artifacts[name] = `${name}.md`;
    writeFileSync(join(change, artifacts[name]), name);
  }
  command(change, 'specify', {
    artifacts, requirements: [{ id: 'send', scenarios: ['enter'] }], questions: [], conflicts: [],
  });
  command(change, 'approve-spec', { by: 'Owner', what: 'Design and requirements', when: '2026-11-26', designApproved: true, requirementsApproved: true });
  const selfReferential = command(change, 'candidate', {
    ...candidate, paths: ['component.tsx', 'component-journey.json'],
  });
  assert.notEqual(selfReferential.status, 0);
  assert.match(selfReferential.stderr, /journey record/i);
  assert.equal(command(change, 'candidate', candidate).status, 0);
  assert.equal(command(change, 'status').output.stage, 'review');
  writeFileSync(join(change, 'component.tsx'), 'changed');
  const stale = command(change, 'status').output;
  assert.equal(stale.ready, false);
  assert.match(stale.nextAction, /candidate.*changed/i);
  unlinkSync(join(change, 'component.tsx'));
  assert.match(command(change, 'status').output.nextAction, /candidate.*changed/i);
});

test('a failed check stops work until a bounded recovery is authorized', (t) => {
  const change = mkdtempSync(join(tmpdir(), 'component-journey-'));
  t.after(() => rmSync(change, { recursive: true, force: true }));
  command(change, 'start', { figma: 'figma://composer', need: 'Composer', intent: 'create' });
  command(change, 'handover', {
    connected: true, observed: 'Design', missingRequired: [], missingOptional: [], overlap: 'none',
  });
  const artifacts = {};
  for (const name of ['crd']) {
    artifacts[name] = `${name}.md`;
    writeFileSync(join(change, artifacts[name]), name);
  }
  command(change, 'specify', {
    artifacts, requirements: [{ id: 'send', scenarios: ['enter'] }], questions: [], conflicts: [],
  });
  command(change, 'approve-spec', { by: 'Owner', what: 'Design and requirements', when: '2026-11-26', designApproved: true, requirementsApproved: true });
  const failed = { id: 'send-enter', status: 'fail', detail: 'Enter did not send', method: 'automated' };
  assert.equal(command(change, 'check', failed).status, 0);
  assert.match(command(change, 'status').output.nextAction, /authorize.*recovery/i);
  assert.notEqual(command(change, 'check', { ...failed, status: 'pass' }).status, 0);
  assert.equal(command(change, 'authorize-recovery', { by: 'Designer', plan: 'Fix enter handling' }).status, 0);
  assert.equal(command(change, 'check', { ...failed, status: 'pass', detail: 'Enter sends', proof: 'test output' }).status, 0);
  assert.equal(command(change, 'check', failed).status, 0);
  assert.match(command(change, 'status').output.nextAction, /authorize.*recovery/i);
});

test('a ready verdict requires the exact candidate, complete evidence and owner approval', (t) => {
  const change = mkdtempSync(join(tmpdir(), 'component-journey-'));
  t.after(() => rmSync(change, { recursive: true, force: true }));
  command(change, 'start', { figma: 'figma://composer', need: 'Composer', intent: 'create' });
  command(change, 'handover', {
    connected: true, observed: 'Design', missingRequired: [], missingOptional: [], overlap: 'none',
  });
  const artifacts = {};
  for (const name of ['crd']) {
    artifacts[name] = `${name}.md`;
    writeFileSync(join(change, artifacts[name]), name);
  }
  command(change, 'specify', {
    artifacts, requirements: [{ id: 'send', scenarios: ['enter'] }], questions: [], conflicts: [],
  });
  const owner = {
    by: 'Owner', what: 'Design and requirements', when: '2026-11-26',
    designApproved: true, requirementsApproved: true,
  };
  command(change, 'approve-spec', owner);
  writeFileSync(join(change, 'component.tsx'), 'first');
  command(change, 'candidate', { root: change, paths: ['component.tsx'], scopeConfirmed: true });
  assert.match(command(change, 'status').output.nextAction, /missing passing evidence: zoom/i);
  assert.notEqual(command(change, 'decision', { by: 'Owner', decision: 'release', when: '2026-11-26' }).status, 0);
  assert.notEqual(command(change, 'approve-evidence', owner).status, 0);
  const categories = ['behavior', 'visual', 'visual-review', 'responsive', 'zoom',
    'integration', 'accessibility-automated', 'accessibility-human'];
  writeFileSync(join(change, 'zoom-evidence.txt'), 'Actual browser zoom 200%');
  writeFileSync(join(change, 'candidate-render.png'), 'Candidate render');
  const zoomWithoutMethod = command(change, 'check', {
    id: 'zoom', status: 'pass', method: 'human', detail: '200% zoom',
    proof: 'Observed result', baseline: 'zoom', browserZoom: 200,
  });
  assert.notEqual(zoomWithoutMethod.status, 0);
  assert.match(zoomWithoutMethod.stderr, /browser/i);
  const visualWithoutRender = command(change, 'check', {
    id: 'visual', status: 'pass', method: 'human', detail: 'Compared',
    proof: 'Observed result', baseline: 'visual', reference: 'figma://composer',
  });
  assert.notEqual(visualWithoutRender.status, 0);
  assert.match(visualWithoutRender.stderr, /candidate render/i);
  for (const category of categories) {
    const human = ['visual-review', 'accessibility-human'].includes(category);
    const result = command(change, 'check', {
      id: category, status: 'pass', method: human ? 'human' : 'automated',
      detail: 'Checked', proof: 'Observed result', baseline: category,
      scenarios: category === 'behavior' ? ['send/enter'] : [],
      ...(human ? { by: 'Designer', role: 'designer' } : {}),
      ...(category === 'visual' ? {
        reference: 'figma://composer', candidateRender: 'candidate-render.png',
      } : {}),
      ...(category === 'zoom' ? {
        browserZoom: 200, browser: 'Example browser', zoomMethod: 'Browser zoom control',
        proofFile: 'zoom-evidence.txt',
      } : {}),
    });
    assert.equal(result.status, 0, result.stderr);
  }
  assert.notEqual(command(change, 'approve-evidence', owner).status, 0);
  assert.equal(command(change, 'confirm-design', {
    method: 'attestation', by: 'Designer', when: '2026-11-26',
  }).status, 0);
  const evidenceOwner = { ...owner, what: 'Tests and evidence', testsApproved: true, evidenceApproved: true };
  assert.notEqual(command(change, 'approve-evidence', { ...evidenceOwner, evidenceApproved: false }).status, 0);
  assert.notEqual(command(change, 'approve-evidence', evidenceOwner).status, 0);
  approveDesignerReview(change);
  assert.equal(command(change, 'approve-evidence', evidenceOwner).status, 0);
  const ready = command(change, 'status').output;
  assert.equal(ready.ready, true);
  assert.equal(ready.advisory, true);
  assert.equal(ready.designerReview.approved, true);
  assert.equal(ready.approvals.evidence.current, true);
  writeFileSync(join(change, 'candidate-render.png'), 'Changed render');
  assert.equal(command(change, 'status').output.ready, false);
  unlinkSync(join(change, 'candidate-render.png'));
  assert.match(command(change, 'status').output.nextAction, /candidate render.*missing/i);
  writeFileSync(join(change, 'candidate-render.png'), 'Candidate render');
  writeFileSync(join(change, 'zoom-evidence.txt'), 'Changed evidence');
  const missingEvidence = command(change, 'status').output;
  assert.equal(missingEvidence.ready, false);
  assert.equal(missingEvidence.approvals.evidence.current, false);
  writeFileSync(join(change, 'zoom-evidence.txt'), 'Actual browser zoom 200%');
  assert.equal(command(change, 'status').output.ready, true);
  command(change, 'check', {
    id: 'lint', status: 'fail', method: 'automated', detail: 'Lint failed',
  });
  command(change, 'authorize-recovery', { by: 'Designer', plan: 'Resolve lint' });
  assert.notEqual(command(change, 'approve-evidence', evidenceOwner).status, 0);
  command(change, 'check', {
    id: 'lint', status: 'pass', method: 'automated', detail: 'Lint passed', proof: 'Lint output',
  });
  assert.equal(command(change, 'approve-evidence', evidenceOwner).status, 0);
  const handoff = command(change, 'decision', { by: 'Owner', decision: 'release', when: '2026-11-26' });
  assert.equal(handoff.status, 0, handoff.stderr);
  assert.equal(handoff.output.decision.decision, 'release');
  assert.equal(handoff.output.publication, 'not-recorded');
  writeFileSync(join(change, 'component.tsx'), 'changed');
  const changed = command(change, 'status').output;
  assert.equal(changed.ready, false);
  assert.equal(changed.decision.current, false);
});

test('prior evidence can be reused only when its recorded inputs remain unchanged', (t) => {
  const change = mkdtempSync(join(tmpdir(), 'component-journey-'));
  t.after(() => rmSync(change, { recursive: true, force: true }));
  command(change, 'start', { figma: 'figma://composer', need: 'Composer', intent: 'create' });
  command(change, 'handover', {
    connected: true, observed: 'Design', missingRequired: [], missingOptional: [], overlap: 'none',
  });
  const artifacts = {};
  for (const name of ['crd']) {
    artifacts[name] = `${name}.md`;
    writeFileSync(join(change, artifacts[name]), name);
  }
  command(change, 'specify', {
    artifacts, requirements: [{ id: 'send', scenarios: ['enter'] }], questions: [], conflicts: [],
  });
  command(change, 'approve-spec', { by: 'Owner', what: 'Design and requirements', when: '2026-11-26', designApproved: true, requirementsApproved: true });
  writeFileSync(join(change, 'component.tsx'), 'first');
  writeFileSync(join(change, 'stories.tsx'), 'first');
  const candidate = { root: change, paths: ['component.tsx', 'stories.tsx'], scopeConfirmed: true };
  command(change, 'candidate', candidate);
  const original = command(change, 'status').output.candidate;
  const check = {
    id: 'behavior', status: 'pass', method: 'automated', detail: 'Passed', proof: 'Test output',
    baseline: 'behavior', scenarios: ['send/enter'], inputs: ['component.tsx'],
    inputScopeReason: 'The test executes only this component.',
  };
  assert.notEqual(command(change, 'check', check).status, 0);
  writeFileSync(join(change, 'dependency-trace.txt'), 'component.tsx');
  assert.equal(command(change, 'check', { ...check, scopeProof: 'dependency-trace.txt' }).status, 0);
  assert.equal(command(change, 'check', {
    id: 'full-scope', status: 'pass', method: 'automated', detail: 'Passed', proof: 'Test output',
  }).status, 0);
  writeFileSync(join(change, 'stories.tsx'), 'changed');
  command(change, 'candidate', candidate);
  const reused = command(change, 'reuse-check', {
    id: 'behavior', candidate: original, reason: 'The test inputs are unchanged.', scopeProofVerified: true,
  });
  assert.equal(reused.status, 0, reused.stderr);
  assert.doesNotMatch(reused.output.nextAction, /missing passing evidence: behavior/i);
  writeFileSync(join(change, 'dependency-trace.txt'), 'changed');
  assert.match(command(change, 'status').output.nextAction, /dependency-scope proof.*changed/i);
  writeFileSync(join(change, 'dependency-trace.txt'), 'component.tsx');
  writeFileSync(join(change, 'new-config.json'), '{}');
  command(change, 'candidate', { ...candidate, paths: [...candidate.paths, 'new-config.json'] });
  assert.notEqual(command(change, 'reuse-check', {
    id: 'full-scope', candidate: original, reason: 'Existing inputs are unchanged.',
  }).status, 0);
  writeFileSync(join(change, 'component.tsx'), 'changed');
  command(change, 'candidate', candidate);
  assert.notEqual(command(change, 'reuse-check', {
    id: 'behavior', candidate: original, reason: 'The test inputs are unchanged.',
  }).status, 0);
});

function approvedCreate(t, specification = {}) {
  const change = mkdtempSync(join(tmpdir(), 'component-journey-'));
  t.after(() => rmSync(change, { recursive: true, force: true }));
  command(change, 'start', { figma: 'figma://menu', need: 'Menu', intent: 'create' });
  command(change, 'handover', { connected: true, observed: 'Design', missingRequired: [], missingOptional: [], overlap: 'none' });
  const artifacts = writeArtifacts(change);
  const specified = command(change, 'specify', {
    artifacts, requirements: [{ id: 'menu', scenarios: ['focus', 'label'] }], questions: [], conflicts: [], ...specification,
  });
  assert.equal(specified.status, 0, specified.stderr);
  const owner = { by: 'Owner', what: 'Design and requirements', when: '2026-12-01', designApproved: true, requirementsApproved: true };
  assert.equal(command(change, 'approve-spec', owner).status, 0);
  return { change, artifacts };
}

test('scenario levels must cover every scenario and require evidence at that level', (t) => {
  const draft = mkdtempSync(join(tmpdir(), 'component-journey-'));
  t.after(() => rmSync(draft, { recursive: true, force: true }));
  command(draft, 'start', { figma: 'figma://menu', need: 'Menu', intent: 'create' });
  command(draft, 'handover', { connected: true, observed: 'Design', missingRequired: [], missingOptional: [], overlap: 'none' });
  const spec = { artifacts: writeArtifacts(draft), requirements: [{ id: 'menu', scenarios: ['focus', 'label'] }], questions: [], conflicts: [] };
  const partial = command(draft, 'specify', { ...spec, scenarioLevels: { 'menu/focus': 'browser' } });
  assert.match(partial.stderr, /every requirement\/scenario/);
  assert.match(command(draft, 'specify', { ...spec, scenarioLevels: { 'menu/focus': 'e2e', 'menu/label': 'unit' } }).stderr,
    /unit, browser or human/);

  const { change } = approvedCreate(t, { scenarioLevels: { 'menu/focus': 'browser', 'menu/label': 'unit' } });
  writeFileSync(join(change, 'component.tsx'), 'menu');
  command(change, 'candidate', { root: change, paths: ['component.tsx'], scopeConfirmed: true });
  assert.notEqual(command(change, 'check', { id: 'mixed', status: 'pass', method: 'automated', level: 'human',
    detail: 'Wrong level', proof: 'Output' }).status, 0);
  command(change, 'check', { id: 'jsdom', status: 'pass', method: 'automated', detail: 'Vitest', proof: 'Output',
    scenarios: ['menu/focus', 'menu/label'] });
  let blockers = command(change, 'status').output.blockers.join('\n');
  assert.match(blockers, /Missing passing browser-level evidence: menu\/focus/);
  assert.doesNotMatch(blockers, /menu\/label/);
  command(change, 'check', { id: 'playwright', status: 'pass', method: 'automated', level: 'browser', detail: 'Chrome',
    proof: 'Output', scenarios: ['menu/focus'] });
  blockers = command(change, 'status').output.blockers.join('\n');
  assert.doesNotMatch(blockers, /menu\/focus/);
});

test('a clarification renews approval only when approved behavior and scope are unchanged', (t) => {
  const { change, artifacts } = approvedCreate(t);
  const clarification = { by: 'Owner', what: 'Fix a contradictory THEN line', when: '2026-12-01', behaviorUnchanged: true };
  assert.notEqual(command(change, 'approve-clarification', clarification).status, 0);
  writeFileSync(join(change, artifacts.crd), 'crd, clarified wording');
  const stale = command(change, 'status').output;
  assert.equal(stale.stage, 'specify');
  assert.match(stale.nextAction, /clarification/);
  assert.notEqual(command(change, 'approve-clarification', { ...clarification, behaviorUnchanged: false }).status, 0);
  const renewed = command(change, 'approve-clarification', clarification);
  assert.equal(renewed.status, 0, renewed.stderr);
  assert.equal(renewed.output.stage, 'build');
  const record = JSON.parse(readFileSync(join(change, 'component-journey.json'), 'utf8'));
  assert.equal(record.history.at(-1).type, 'specification-clarification');

  const levels = { 'menu/focus': 'browser', 'menu/label': 'unit', 'menu/arrow': 'browser' };
  command(change, 'specify', { artifacts, requirements: [{ id: 'menu', scenarios: ['focus', 'label', 'arrow'] }],
    questions: [], conflicts: [], scenarioLevels: levels });
  assert.match(command(change, 'approve-clarification', clarification).stderr, /otherwise use approve-spec/);
});

test('status reports roles and effort without warnings and without blocking readiness', (t) => {
  const { change } = approvedCreate(t);
  assert.deepEqual(command(change, 'status').output.warnings, []);
  assert.notEqual(command(change, 'roles', { owner: 'Lukas' }).status, 0);
  const roles = command(change, 'roles', { owner: 'Lukas', designer: 'lukas' }).output;
  assert.deepEqual(roles.warnings, []);
  assert.notEqual(command(change, 'effort', { stage: 'build', person: 'Lukas', minutes: 0 }).status, 0);
  assert.notEqual(command(change, 'effort', { stage: 'later', person: 'Lukas', minutes: 5 }).status, 0);
  command(change, 'effort', { stage: 'build', person: 'Developer', minutes: 90, support: 'Explained focus handling' });
  const effort = command(change, 'effort', { stage: 'build', person: 'Designer', minutes: 30 }).output.effort;
  assert.deepEqual(effort, { totalMinutes: 120, byStage: { build: 120 }, supportNotes: 1 });
});

test('a CRD outside the journey folder is the approved artifact and its edits require renewed approval', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'ds-component-build-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const change = join(root, '.journey', 'menu');
  mkdirSync(change, { recursive: true });
  mkdirSync(join(root, 'docs', 'crd'), { recursive: true });
  writeFileSync(join(root, 'docs', 'crd', 'Menu_CRD.md'), '* F1: opens');
  command(change, 'start', { figma: 'figma://menu', need: 'Menu', intent: 'create' });
  command(change, 'handover', { connected: true, observed: 'Design', missingRequired: [], missingOptional: [], overlap: 'none' });
  const specified = command(change, 'specify', {
    artifacts: { crd: 'docs/crd/Menu_CRD.md' }, artifactRoot: '../..',
    requirements: [{ id: 'functional', scenarios: ['F1'] }], questions: [], conflicts: [],
  });
  assert.equal(specified.status, 0, specified.stderr);
  const owner = { by: 'Designer', what: 'CRD', when: '2026-12-07', designApproved: true, requirementsApproved: true };
  assert.equal(command(change, 'approve-spec', owner).status, 0);
  assert.equal(command(change, 'status').output.approvals.specification.current, true);
  writeFileSync(join(root, 'docs', 'crd', 'Menu_CRD.md'), '* F1: opens and closes');
  assert.equal(command(change, 'status').output.approvals.specification.current, false);
  const missing = command(change, 'specify', {
    artifacts: { crd: 'docs/crd/Nope_CRD.md' }, artifactRoot: '../..',
    requirements: [{ id: 'functional', scenarios: ['F1'] }], questions: [], conflicts: [],
  });
  assert.match(missing.stderr, /CRD file must exist/);
});

test('a CRD approval covers sections 1 and 2 only, so build notes in section 3 do not invalidate it', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'ds-component-build-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const change = join(root, '.journey', 'menu');
  mkdirSync(change, { recursive: true });
  const crd = (requirements, notes) => `---\nstatus:\n  implementation: ${notes ? 'in_progress' : 'not_started'}\n---\n\n# 1 · Requirements\n\n${requirements}\n\n# 2 · Design specifications\n\nTable\n\n# 3 · Implementation\n\n${notes}\n\n# 4 · Documentation guidance\n`;
  writeFileSync(join(root, 'Menu_CRD.md'), crd('* F1: opens', ''));
  command(change, 'start', { figma: 'figma://menu', need: 'Menu', intent: 'create' });
  command(change, 'handover', { connected: true, observed: 'Design', missingRequired: [], missingOptional: [], overlap: 'none' });
  assert.equal(command(change, 'specify', {
    artifacts: { crd: 'Menu_CRD.md' }, artifactRoot: '../..', requirements: [{ id: 'functional', scenarios: ['F1'] }], questions: [], conflicts: [],
  }).status, 0);
  assert.equal(command(change, 'approve-spec', { by: 'Designer', what: 'CRD', when: '2026-12-07', designApproved: true, requirementsApproved: true }).status, 0);
  const current = () => command(change, 'status').output.approvals.specification.current;
  assert.equal(current(), true);
  writeFileSync(join(root, 'Menu_CRD.md'), crd('* F1: opens', '* 2026-12-07: Used a portal.'));
  assert.equal(current(), true);
  writeFileSync(join(root, 'Menu_CRD.md'), crd('* F1: opens and closes', '* 2026-12-07: Used a portal.'));
  assert.equal(current(), false);
});
