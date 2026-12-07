import { existsSync, readFileSync, realpathSync, statSync, writeFileSync as writeRaw, renameSync, unlinkSync } from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { artifactFingerprint, specRoot } from './artifacts.mjs';
import { baseline, evidenceReview, scenarioLevels, specificationFingerprint } from './review.mjs';
import { variantsFrom, reviewStatus, applyReviewAction, currentCandidate, reviewScope, invalidateReview } from './designer-review.mjs';
import { iconGate, runIconAction } from './icons.mjs';
import { effortFrom, progressStatus, rolesFrom } from './progress.mjs';
import {
  approveBaseline, baselineStatus, consumerStatus, evidenceBaselines, journeyScopeFingerprint,
  recordConsumerCheck, retirementStatus,
} from './change-scope.mjs';

function writeFileSync(file, contents, options) {
  if (options?.flag === 'wx') return writeRaw(file, contents, options);
  const temporary = `${file}.${randomUUID()}.tmp`;
  try {
    writeRaw(temporary, contents, { flag: 'wx', mode: 0o600 });
    renameSync(temporary, file);
  } finally {
    if (existsSync(temporary)) unlinkSync(temporary);
  }
}

function text(value, label) {
  if (typeof value !== 'string' || !value.trim()) throw new Error(`${label} is required`);
  return value.trim();
}

function texts(value, label) {
  if (!Array.isArray(value)) throw new Error(`${label} must be a list`);
  return value.map((item) => text(item, label));
}

function consumersFrom(data) {
  if (!Array.isArray(data)) throw new Error('Owner-confirmed consumer inventory is required');
  const consumers = data.map((item) => {
    if (typeof item?.migrationRequired !== 'boolean') throw new Error('Each consumer must state whether a migration is required');
    const consumer = {
      id: text(item.id, 'Consumer ID'),
      name: text(item.name, 'Consumer name'),
      migrationRequired: item.migrationRequired,
      ...(!item.migrationRequired ? { migrationRationale: text(item.migrationRationale, 'No-migration rationale') } : {}),
    };
    if (!/^[a-z0-9][a-z0-9-]*$/.test(consumer.id)) throw new Error('Consumer IDs must be lowercase slugs');
    return consumer;
  });
  if (new Set(consumers.map((consumer) => consumer.id)).size !== consumers.length) {
    throw new Error('Consumer IDs must be unique');
  }
  return consumers;
}

function dependentsFrom(data) {
  if (!Array.isArray(data)) throw new Error('Affected dependent-component scope is required');
  const dependents = data.map((item) => {
    const dependent = {
      id: text(item?.id, 'Dependent component ID'),
      name: text(item?.name, 'Dependent component name'),
      scenarios: texts(item?.scenarios, 'Dependent regression scenarios'),
    };
    if (!/^[a-z0-9][a-z0-9-]*$/.test(dependent.id) || !dependent.scenarios.length ||
      dependent.scenarios.some((scenario) => scenario.includes('/')) ||
      new Set(dependent.scenarios).size !== dependent.scenarios.length) {
      throw new Error('Dependent IDs and regression scenarios must be unique slugs without slashes');
    }
    return dependent;
  });
  if (new Set(dependents.map((item) => item.id)).size !== dependents.length) {
    throw new Error('Dependent component IDs must be unique');
  }
  return dependents;
}

function scenarioLevelsFrom(data, requirements) {
  const ids = requirements.flatMap((requirement) => requirement.scenarios.map((scenario) => `${requirement.id}/${scenario}`));
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    throw new Error('A test level (unit, browser or human) is required for every scenario');
  }
  const keys = Object.keys(data);
  if (keys.length !== ids.length || ids.some((id) => !keys.includes(id))) {
    throw new Error('Scenario levels must name every requirement/scenario exactly once');
  }
  if (Object.values(data).some((level) => !scenarioLevels.includes(level))) {
    throw new Error('Scenario levels must be unit, browser or human');
  }
  return Object.fromEntries(ids.map((id) => [id, data[id]]));
}

function designFingerprint(state) {
  return createHash('sha256').update(JSON.stringify([
    state.intent, state.component ?? null, state.componentReference ?? null, state.visualChange ?? null,
    state.handover.figma, state.figmaContext,
  ])).digest('hex');
}

function recordHistory(state, type, record) {
  state.history ??= [];
  state.history.push({ type, ...record });
}

function argumentsFrom(argv) {
  const [action, ...options] = argv;
  const values = {};
  for (let i = 0; i < options.length; i += 2) {
    if (!['--change', '--data'].includes(options[i]) || options[i + 1] === undefined) {
      throw new Error('Use an action, --change <directory>, and optional --data <JSON>');
    }
    if (values[options[i]] !== undefined) throw new Error(`Duplicate option: ${options[i]}`);
    values[options[i]] = options[i + 1];
  }
  const change = resolve(text(values['--change'], 'Change directory'));
  if (!statSync(change).isDirectory()) throw new Error('Change directory must exist');
  const data = values['--data'] === undefined ? undefined : JSON.parse(values['--data']);
  if (data !== undefined && (data === null || typeof data !== 'object' || Array.isArray(data))) {
    throw new Error('Data must be a JSON object');
  }
  return { action, change, data };
}

function clarificationApplies(state, change) {
  const approval = state.specification?.approval;
  return Boolean(approval) && designFingerprint(state) === approval.designFingerprint &&
    journeyScopeFingerprint(state) === approval.scopeFingerprint &&
    artifactFingerprint(specRoot(state, change), state.specification.artifacts) !== approval.fingerprint;
}

function status(state, change) {
  const context = state.figmaContext;
  const blockers = [];
  const needsFigma = state.intent === 'create' || (state.intent === 'update' && state.visualChange);
  if (needsFigma) {
    if (!context?.connected) blockers.push('Read required Figma context through MCP.');
    if (context?.missingRequired.length) blockers.push(`Resolve required Figma context: ${context.missingRequired.join(', ')}.`);
    if (context?.overlap === 'pending') blockers.push('Resolve the reuse decision with the owner.');
  }
  let stage = blockers.length ? 'handover' : 'specify';
  if (!blockers.length && state.specification) {
    if (state.specification.questions.length || state.specification.conflicts.length) {
      blockers.push('Resolve specification questions and conflicts.');
    } else if (!state.specification.approval ||
      artifactFingerprint(specRoot(state, change), state.specification.artifacts) !== state.specification.approval.fingerprint ||
      designFingerprint(state) !== state.specification.approval.designFingerprint ||
      journeyScopeFingerprint(state) !== state.specification.approval.scopeFingerprint) {
      blockers.push(state.intent === 'retire'
        ? 'Obtain owner approval of the current requirements and evidence plan.'
        : 'Obtain owner approval of the current design and requirements.');
      if (clarificationApplies(state, change)) {
        blockers.push('If approved behavior is unchanged, the owner may confirm the edit as a clarification instead.');
      }
    } else if (state.intent === 'update' && !baselineStatus(state, change).fresh) {
      stage = 'baseline';
      blockers.push(...baselineStatus(state, change).blockers);
    } else if (state.intent === 'retire' && state.retirement?.planApproval?.scopeFingerprint !==
      state.specification.approval.scopeFingerprint) {
      stage = 'migration-plan';
      blockers.push('Obtain designer approval of the retirement migration plan.');
    } else if (state.intent === 'retire' && state.specification.deprecationRequired &&
      !state.retirement?.deprecation?.completed) {
      stage = 'deprecation';
      blockers.push('Complete the policy-required deprecation period before removal.');
    } else {
      stage = 'build';
    }
  }
  if (stage === 'build' && state.candidate) {
    const fingerprint = artifactFingerprint(resolve(change, state.candidate.root), state.candidate.inputs);
    if (fingerprint !== state.candidate.fingerprint) {
      blockers.push('Candidate inputs changed; identify the new candidate and re-evaluate evidence.');
    } else {
      stage = 'review';
    }
  }
  const icons = state.intent !== 'create' && !state.specification?.iconImpact
    ? { ready: true, blockers: [] } : iconGate(state);
  if (!icons.ready && ['build', 'review'].includes(stage)) {
    stage = 'icons';
    blockers.push(...icons.blockers);
  }
  if (state.failure) blockers.unshift(`Check ${state.failure.id} failed: ${state.failure.detail}. Authorize recovery before continuing.`);
  let review;
  if (stage === 'review') {
    review = evidenceReview(state, change);
    blockers.push(...review.gaps);
    if (!review.gaps.length && state.evidenceApproval?.signature !== review.signature) {
      blockers.push('Obtain owner approval of tests and evidence for this candidate.');
    }
  }
  const ready = stage === 'review' && !blockers.length;
  const progress = progressStatus(state, change, ready);
  const designer = stage === 'review' && state.intent !== 'retire' ? reviewStatus(state, change) : null;
  const baselineReviewStatus = baselineStatus(state, change);
  const consumers = consumerStatus(state, change);
  const retirement = retirementStatus(state, change);
  return {
    intent: state.intent,
    component: state.component ?? null,
    componentReference: state.componentReference ?? null,
    stage,
    ready,
    advisory: true,
    nextAction: blockers.join(' ') || (stage === 'build' ? 'Implement the approved change.'
      : stage === 'review' ? 'Request the owner’s release decision.'
        : 'Check the CRD gate, then register the CRD’s requirements.'),
    blockers,
    warnings: progress.warnings,
    roles: progress.roles,
    effort: progress.effort,
    approvals: {
      specification: state.specification?.approval
        ? { ...state.specification.approval, current: !['handover', 'specify'].includes(stage) } : null,
      evidence: state.evidenceApproval ? { ...state.evidenceApproval, current: ready } : null,
    },
    icons,
    candidate: state.candidate?.fingerprint ?? null,
    baseline: baselineReviewStatus,
    consumers: consumers.results,
    ...(retirement ? { retirement } : {}),
    ...(designer ? { designerReview: {
      fresh: designer.fresh,
      reviewed: designer.reviewed.map((item) => item.variant),
      required: state.specification.variants.length,
      approved: Boolean(designer.approval),
      preview: designer.preview?.url ?? null,
    } } : {}),
    ...(state.decision ? {
      decision: {
        ...state.decision,
        current: state.decision.decision === 'release'
          ? ready && state.decision.signature === review?.signature
          : true,
      },
      publication: 'not-recorded',
    } : {}),
  };
}

function main() {
  const { action, change, data } = argumentsFrom(process.argv.slice(2));
  const file = join(change, 'component-journey.json');
  if (action === 'start') {
    if (!data) throw new Error('Start requires handover data');
    if (!['create', 'update', 'retire'].includes(data.intent)) {
      throw new Error('Journey intent must be create, update, or retire');
    }
    if (data.intent === 'update' && typeof data.visualChange !== 'boolean') {
      throw new Error('Updates must explicitly state whether appearance changes');
    }
    const intent = data.intent;
    const component = intent === 'create' ? undefined : text(data.component, 'Existing component');
    const componentReference = intent === 'create' ? undefined : text(data.componentReference, 'Prior component context reference');
    const figma = intent === 'retire' ? (data.figma === undefined ? null : text(data.figma, 'Existing design reference'))
      : text(data.figma, 'Figma reference');
    const state = {
      intent,
      ...(component ? { component } : {}),
      ...(componentReference ? { componentReference } : {}),
      ...(intent === 'update' ? { visualChange: data.visualChange } : {}),
      ...(data.roles === undefined ? {} : { roles: rolesFrom(data.roles) }),
      handover: {
        figma,
        need: text(data.need, 'Need'),
        decision: intent,
      },
    };
    if (intent !== 'create' && !state.handover.figma && intent !== 'retire') {
      throw new Error('Updates require the approved existing design reference');
    }
    if (intent === 'update' && !state.visualChange) {
      state.figmaContext = {
        connected: false, observed: 'Appearance is unchanged; retain the approved existing design reference.',
        missingRequired: [], missingOptional: [], overlap: 'none', appearanceUnchanged: true,
      };
    }
    if (intent === 'retire') {
      state.figmaContext = {
        connected: false, observed: 'Retirement does not require a component gallery.',
        missingRequired: [], missingOptional: [], overlap: 'none',
      };
    }
    writeFileSync(file, `${JSON.stringify(state, null, 2)}\n`, { flag: 'wx' });
    console.log(JSON.stringify(status(state, change)));
    return;
  }
  if (!existsSync(file)) throw new Error('No journey exists in this change');
  const state = JSON.parse(readFileSync(file, 'utf8'));
  if (state.designerReview && !state.designerReview.invalidated && !currentCandidate(state, change)) {
    invalidateReview(state);
    writeFileSync(file, `${JSON.stringify(state, null, 2)}\n`);
  }
  if (action === 'review-status') {
    if (state.intent === 'retire') {
      console.log(JSON.stringify(retirementStatus(state, change)));
      return;
    }
    console.log(JSON.stringify(reviewStatus(state, change)));
    return;
  }
  if (state.failure && !['status', 'authorize-recovery', 'decision', 'roles', 'effort'].includes(action)) {
    throw new Error('A failed check requires designer authorization before continuing');
  }
  // Ready for dev: the one part of the gate only a person can confirm. Bound to the CRD's contract (sections 1 and 2).
  if (action === 'design-review') {
    if (data?.held !== true) throw new Error('Record a design review only after a designer has held it: held must be true');
    const crd = text(data.crd, 'CRD path');
    const artifactRoot = data.artifactRoot === undefined ? '.' : text(data.artifactRoot, 'Artifact root');
    const fingerprint = artifactFingerprint(resolve(change, artifactRoot), { crd });
    if (!fingerprint) throw new Error('The CRD file must exist');
    state.designReview = {
      by: text(data.by, 'Designer'), when: data.when === undefined ? new Date().toISOString() : text(data.when, 'Review time'),
      crd, artifactRoot, fingerprint, ...(data.note === undefined ? {} : { note: text(data.note, 'Note') }),
    };
    recordHistory(state, 'design-review', state.designReview);
    writeFileSync(file, `${JSON.stringify(state, null, 2)}\n`);
    console.log(JSON.stringify(status(state, change)));
    return;
  }
  if (action === 'roles') {
    state.roles = rolesFrom(data);
    recordHistory(state, 'roles', { ...state.roles, when: new Date().toISOString() });
    writeFileSync(file, `${JSON.stringify(state, null, 2)}\n`);
    console.log(JSON.stringify(status(state, change)));
    return;
  }
  if (action === 'effort') {
    state.effort ??= [];
    state.effort.push(effortFrom(data));
    writeFileSync(file, `${JSON.stringify(state, null, 2)}\n`);
    console.log(JSON.stringify(status(state, change)));
    return;
  }
  if (['icon-inventory', 'icon-confirm', 'icon-permission', 'icon-refresh'].includes(action)) {
    const result = runIconAction(state, action, data, change);
    writeFileSync(file, `${JSON.stringify(state, null, 2)}\n`);
    if (result?.error) throw new Error(result.error);
    console.log(JSON.stringify(status(state, change)));
    return;
  }
  if (['preview-ready', 'capture-ready', 'review-variant', 'annotate', 'annotation-disposition', 'approve-review'].includes(action)) {
    // The gallery sends preview-ready on every poll; it records no review result, and applyReviewAction still requires
    // an approved, current candidate. Skipping the full status (which verifies icon exports in a child process) keeps polls fast.
    if (action !== 'preview-ready' && status(state, change).stage !== 'review') throw new Error('Approved current candidate is required');
    applyReviewAction(state, action, data, change);
    writeFileSync(file, `${JSON.stringify(state, null, 2)}\n`);
    console.log(JSON.stringify(reviewStatus(state, change)));
    return;
  }
  if (action === 'handover') {
    if (!(state.intent === 'create' || state.intent === 'update' && state.visualChange)) {
      throw new Error('This journey does not require a Figma handover');
    }
    if (!data || typeof data.connected !== 'boolean') throw new Error('Figma connection status is required');
    if (!['none', 'pending', 'create-confirmed', 'update-confirmed'].includes(data.overlap)) throw new Error('Reuse assessment is required');
    if (state.intent === 'update' && state.visualChange && data.connected &&
      (!data.snapshot || !data.version)) {
      throw new Error('Visual updates must record the updated design snapshot and version');
    }
    state.figmaContext = {
      connected: data.connected,
      observed: data.connected ? text(data.observed, 'Observed Figma context') : null,
      missingRequired: texts(data.missingRequired, 'Required gaps'),
      missingOptional: texts(data.missingOptional, 'Optional gaps'),
      overlap: data.overlap,
      ...(data.snapshot === undefined ? {} : { snapshot: text(data.snapshot, 'Design snapshot') }),
      ...(data.version === undefined ? {} : { version: text(data.version, 'Design version') }),
    };
    writeFileSync(file, `${JSON.stringify(state, null, 2)}\n`);
    console.log(JSON.stringify(status(state, change)));
    return;
  }
  if (action === 'specify') {
    if (status(state, change).stage === 'handover') throw new Error('Complete the Figma handover first');
    if (!data || !data.artifacts || typeof data.artifacts !== 'object' || Array.isArray(data.artifacts)) {
      throw new Error('The CRD artifact is required');
    }
    const artifacts = {};
    for (const name of ['crd']) {
      const value = data.artifacts[name];
      artifacts[name] = Array.isArray(value) ? texts(value, name) : text(value, name);
      if (!artifacts[name].length) throw new Error(`${name} requires an artifact`);
    }
    if (!artifactFingerprint(specRoot(state, change, data.artifactRoot), artifacts)) throw new Error('The CRD file must exist');
    if (!Array.isArray(data.requirements) || !data.requirements.length) throw new Error('Requirements and scenarios are required');
    const requirements = data.requirements.map((requirement) => ({
      id: text(requirement?.id, 'Requirement ID'),
      scenarios: texts(requirement?.scenarios, 'Scenarios'),
    }));
    if (new Set(requirements.map((requirement) => requirement.id)).size !== requirements.length ||
      requirements.some((requirement) => requirement.id.includes('/') || !requirement.scenarios.length ||
        new Set(requirement.scenarios).size !== requirement.scenarios.length ||
        requirement.scenarios.some((scenario) => scenario.includes('/')))) {
      throw new Error('Requirement and scenario IDs must be unique, nonempty and contain no slash');
    }
    const variants = variantsFrom(data.variants, change, state.intent);
    const scenarioIds = requirements.flatMap((requirement) => requirement.scenarios.map((scenario) => `${requirement.id}/${scenario}`));
    if (variants.some((variant) => variant.scenarios?.some((scenario) => !scenarioIds.includes(scenario)))) {
      throw new Error('Variant scenarios must name registered requirement/scenario IDs');
    }
    if (state.intent === 'update' && !variants.some((variant) => variant.existing)) {
      throw new Error('An update must cover at least one documented existing variant');
    }
    if (data.artifactRoot !== undefined) state.artifactRoot = text(data.artifactRoot, 'Artifact root');
    const specification = {
      artifacts,
      requirements,
      variants,
      questions: texts(data.questions, 'Questions'),
      conflicts: texts(data.conflicts, 'Conflicts'),
      scenarioLevels: scenarioLevelsFrom(data.scenarioLevels, requirements),
    };
    if (['update', 'retire'].includes(state.intent)) {
      specification.consumers = consumersFrom(data.consumers);
      specification.dependents = dependentsFrom(data.dependents);
    }
    if (state.intent === 'update') {
      if (typeof data.breakingChange !== 'boolean' || typeof data.iconImpact !== 'boolean') {
        throw new Error('Updates must assess breaking changes and shared icon impact');
      }
      specification.breakingChange = data.breakingChange;
      specification.iconImpact = data.iconImpact;
      if (data.breakingChange) {
        specification.compatibilityAssessment = text(data.compatibilityAssessment, 'Compatibility assessment');
        specification.migrationPlan = text(data.migrationPlan, 'Breaking-change migration plan');
      }
    }
    if (state.intent === 'retire') {
      if (typeof data.deprecationRequired !== 'boolean' || typeof data.iconImpact !== 'boolean') {
        throw new Error('Retirement must assess deprecation policy and shared icon impact');
      }
      if (!Array.isArray(data.applicableBaselines) || !Array.isArray(data.notApplicable)) {
        throw new Error('Retirement evidence applicability and approved exclusions are required');
      }
      const applicableBaselines = texts(data.applicableBaselines, 'Applicable evidence baselines');
      const notApplicable = data.notApplicable.map((item) => ({
        baseline: text(item?.baseline, 'Not-applicable baseline'),
        rationale: text(item?.rationale, 'Not-applicable rationale'),
      }));
      const partition = [...applicableBaselines, ...notApplicable.map((item) => item.baseline)];
      if (partition.length !== evidenceBaselines.length ||
        new Set(partition).size !== evidenceBaselines.length ||
        partition.some((item) => !evidenceBaselines.includes(item))) {
        throw new Error('Each evidence baseline must be either applicable or owner-approved not applicable');
      }
      specification.migrationPlan = text(data.migrationPlan, 'Retirement migration plan');
      specification.deprecationRequired = data.deprecationRequired;
      specification.iconImpact = data.iconImpact;
      specification.applicableBaselines = applicableBaselines;
      specification.notApplicable = notApplicable;
    }
    state.specification = specification;
    writeFileSync(file, `${JSON.stringify(state, null, 2)}\n`);
    console.log(JSON.stringify(status(state, change)));
    return;
  }
  if (action === 'approve-spec') {
    if (status(state, change).stage === 'handover' || !state.specification) throw new Error('A complete handover and specification are required');
    if (state.specification.questions.length || state.specification.conflicts.length) throw new Error('Resolve questions and conflicts before approval');
    if (!data || data.requirementsApproved !== true ||
      (state.intent === 'retire' ? data.evidencePlanApproved !== true : data.designApproved !== true)) {
      throw new Error(state.intent === 'retire'
        ? 'Owner approval of requirements and evidence applicability is required'
        : 'Owner approval of both design and requirements is required');
    }
    if (['update', 'retire'].includes(state.intent)) {
      if (data.consumerInventoryConfirmed !== true || data.regressionScopeApproved !== true) {
        throw new Error('Owner confirmation of the complete consumer and dependent-component scope is required');
      }
      state.specification.consumerInventoryConfirmed = true;
      state.specification.regressionScopeApproved = true;
    }
    if (state.intent === 'update' && state.specification.breakingChange) {
      if (data.breakingChangeApproved !== true || data.migrationPlanApproved !== true) {
        throw new Error('Owner approval of the breaking-change assessment and migration plan is required before implementation');
      }
      state.specification.breakingChangeApproved = true;
      state.specification.migrationPlanApproved = true;
    }
    const fingerprint = artifactFingerprint(specRoot(state, change), state.specification.artifacts);
    if (!fingerprint) throw new Error('The CRD file must exist');
    state.specification.approval = {
      by: text(data.by, 'Approver'), what: text(data.what, 'Approval scope'),
      when: text(data.when, 'Approval time'), fingerprint,
      designFingerprint: designFingerprint(state), kind: 'designer-attestation',
      designApproved: state.intent !== 'retire',
      requirementsApproved: true,
      ...(state.intent === 'retire' ? { evidencePlanApproved: true } : {}),
    };
    state.specification.approval.scopeFingerprint = journeyScopeFingerprint(state);
    recordHistory(state, 'specification-approval', state.specification.approval);
    writeFileSync(file, `${JSON.stringify(state, null, 2)}\n`);
    console.log(JSON.stringify(status(state, change)));
    return;
  }
  if (action === 'approve-clarification') {
    if (!clarificationApplies(state, change)) {
      throw new Error('A clarification needs an earlier approval and unchanged design, requirements, scenarios and variants; otherwise use approve-spec');
    }
    if (data?.behaviorUnchanged !== true) throw new Error('The owner must confirm that approved behavior is unchanged');
    const clarification = {
      by: text(data.by, 'Approver'), what: text(data.what, 'Clarification'), when: text(data.when, 'Approval time'),
      kind: 'designer-attestation', behaviorUnchanged: true,
      previousFingerprint: state.specification.approval.fingerprint,
      fingerprint: artifactFingerprint(specRoot(state, change), state.specification.artifacts),
    };
    state.specification.approval = { ...state.specification.approval, fingerprint: clarification.fingerprint, clarifiedBy: clarification };
    recordHistory(state, 'specification-clarification', clarification);
    writeFileSync(file, `${JSON.stringify(state, null, 2)}\n`);
    console.log(JSON.stringify(status(state, change)));
    return;
  }
  if (action === 'approve-baseline') {
    if (status(state, change).stage !== 'baseline') throw new Error('An approved update specification is required before baseline approval');
    state.baseline = approveBaseline(state, data, change);
    recordHistory(state, 'baseline-approval', state.baseline.approval);
    writeFileSync(file, `${JSON.stringify(state, null, 2)}\n`);
    console.log(JSON.stringify(status(state, change)));
    return;
  }
  if (action === 'approve-retirement-plan') {
    if (status(state, change).stage !== 'migration-plan' || state.intent !== 'retire') {
      throw new Error('An approved retirement specification is required before plan approval');
    }
    if (data?.approved !== true) throw new Error('Explicit designer approval of the retirement migration plan is required');
    state.retirement ??= {};
    state.retirement.planApproval = {
      by: text(data.by, 'Designer'),
      proof: text(data.proof, 'Migration plan approval record'),
      when: new Date().toISOString(),
      scopeFingerprint: state.specification.approval.scopeFingerprint,
    };
    recordHistory(state, 'retirement-plan-approval', state.retirement.planApproval);
    writeFileSync(file, `${JSON.stringify(state, null, 2)}\n`);
    console.log(JSON.stringify(status(state, change)));
    return;
  }
  if (action === 'record-deprecation') {
    if (status(state, change).stage !== 'deprecation' || state.intent !== 'retire') {
      throw new Error('A policy-required deprecation stage is not active');
    }
    if (data?.completed !== true) throw new Error('The required deprecation period must be complete');
    state.retirement ??= {};
    state.retirement.deprecation = {
      completed: true, by: text(data.by, 'Owner'),
      proof: text(data.proof, 'Deprecation completion evidence'),
      when: new Date().toISOString(),
    };
    recordHistory(state, 'deprecation-completion', state.retirement.deprecation);
    writeFileSync(file, `${JSON.stringify(state, null, 2)}\n`);
    console.log(JSON.stringify(status(state, change)));
    return;
  }
  if (action === 'candidate') {
    if (!['build', 'review'].includes(status(state, change).stage)) throw new Error('Approved design and requirements are required');
    if (!data || data.scopeConfirmed !== true) throw new Error('Confirm the full candidate input scope');
    const root = resolve(text(data.root, 'Candidate root'));
    if (!statSync(root).isDirectory()) throw new Error('Candidate root must be a directory');
    const paths = texts(data.paths, 'Candidate paths');
    if (!paths.length || new Set(paths).size !== paths.length) throw new Error('Unique candidate input paths are required');
    const inputs = Object.fromEntries(paths.map((path) => [path, path]));
    const fingerprint = artifactFingerprint(root, inputs);
    if (!fingerprint) throw new Error('Every candidate input must exist');
    if (paths.some((path) => realpathSync(resolve(root, path)) === realpathSync(file))) {
      throw new Error('The mutable journey record cannot be a candidate input');
    }
    if (paths.some((path) => realpathSync(resolve(root, path)).startsWith(`${resolve(change, '.review-renders')}${sep}`))) {
      throw new Error('Mutable review captures cannot be candidate inputs');
    }
    state.candidate = { root: relative(change, root), inputs, fingerprint };
    if (state.intent !== 'retire' && (state.designerReview?.candidate !== fingerprint ||
      state.designerReview.invalidated || state.designerReview.scope !== reviewScope(state))) {
      state.designerReview = {
        candidate: fingerprint, scope: reviewScope(state), annotations: state.designerReview?.annotations ?? [], reviewed: [],
      };
    }
    writeFileSync(file, `${JSON.stringify(state, null, 2)}\n`);
    console.log(JSON.stringify(status(state, change)));
    return;
  }
  if (action === 'check') {
    if (!['build', 'review'].includes(status(state, change).stage)) throw new Error('Approved design and requirements are required');
    if (!data || !['pass', 'fail', 'missing', 'not-run', 'not-applicable'].includes(data.status) ||
      !['automated', 'human'].includes(data.method)) throw new Error('Check status and method are required');
    const result = {
      id: text(data.id, 'Check ID'), status: data.status,
      method: data.method, detail: text(data.detail, 'Check detail'),
      candidate: state.candidate?.fingerprint ?? null,
      scenarios: data.scenarios === undefined ? [] : texts(data.scenarios, 'Scenarios'),
    };
    if (data.level !== undefined) {
      if (!scenarioLevels.includes(data.level) || (data.level === 'human') !== (data.method === 'human')) {
        throw new Error('Check level must be unit or browser for automated checks and human for human checks');
      }
      result.level = data.level;
    }
    if (data.baseline !== undefined) {
      if (!baseline.includes(data.baseline)) throw new Error('Unknown evidence baseline');
      result.baseline = data.baseline;
    }
    if (state.intent === 'retire' && data.status === 'pass' &&
      state.specification.notApplicable.some((item) => item.baseline === data.baseline)) {
      throw new Error('An owner-approved not-applicable baseline cannot be recorded as a passing result');
    }
    if (data.status === 'not-applicable') {
      const approved = state.intent === 'retire' && state.specification.notApplicable
        .find((item) => item.baseline === data.baseline && item.rationale === data.rationale);
      if (!approved || data.notApplicableApproved !== true) {
        throw new Error('A retirement baseline exclusion needs its exact owner-approved rationale');
      }
      result.notApplicableRationale = approved.rationale;
      result.by = text(data.by, 'Reviewer');
    }
    if (data.status === 'pass') {
      result.proof = text(data.proof, 'Evidence reference');
      if (data.proofFile !== undefined) {
        result.proofFile = text(data.proofFile, 'Evidence file');
        result.proofFingerprint = artifactFingerprint(change, { proof: result.proofFile });
        if (!result.proofFingerprint) throw new Error('Evidence file must exist');
      }
      if (data.absence === true && data.verified !== true) throw new Error('Absence must be verified before passing');
      if (data.absence === true) result.verifiedAbsence = true;
      if (['visual-review', 'accessibility-human'].includes(data.baseline)) {
        if (data.method !== 'human' || data.role !== 'designer') throw new Error('The designer must perform this evaluation');
        result.by = text(data.by, 'Designer');
      }
      if (data.method === 'human' && !result.by && data.by !== undefined) result.by = text(data.by, 'Person');
      if (data.baseline === 'visual') {
        if (data.reference !== state.handover.figma) throw new Error('Visual comparison requires the approved Figma reference');
        result.reference = data.reference;
        result.candidateRender = text(data.candidateRender, 'Candidate render');
        if (!/^https?:\/\//i.test(result.candidateRender)) {
          result.candidateRenderFingerprint = artifactFingerprint(change, { render: result.candidateRender });
          if (!result.candidateRenderFingerprint) throw new Error('Candidate render file must exist');
        }
      }
      if (data.baseline === 'zoom') {
        if (data.browserZoom !== 200) throw new Error('Actual 200% browser zoom evidence is required');
        result.browserZoom = data.browserZoom;
        result.browser = text(data.browser, 'Browser');
        result.zoomMethod = text(data.zoomMethod, 'Browser zoom method and observation');
      }
      if (state.candidate && status(state, change).stage === 'review') {
        result.candidateRoot = state.candidate.root;
        const inputs = data.inputs === undefined ? Object.keys(state.candidate.inputs) : texts(data.inputs, 'Evidence inputs');
        if (!inputs.length || new Set(inputs).size !== inputs.length ||
          inputs.some((input) => !(input in state.candidate.inputs))) throw new Error('Evidence inputs must be unique candidate inputs');
        result.inputs = Object.fromEntries(inputs.map((input) => [input, input]));
        result.inputFingerprint = artifactFingerprint(resolve(change, state.candidate.root), result.inputs);
        result.specificationFingerprint = specificationFingerprint(state);
        if (inputs.length !== Object.keys(state.candidate.inputs).length) {
          result.inputScopeReason = text(data.inputScopeReason, 'Evidence input scope reason');
          result.scopeProof = text(data.scopeProof, 'Evidence dependency-scope proof');
          result.scopeProofFingerprint = artifactFingerprint(change, { proof: result.scopeProof });
          if (!result.scopeProofFingerprint) throw new Error('Evidence dependency-scope proof must exist');
        }
      }
    }
    state.checks ??= [];
    state.checks.push(result);
    if (result.status === 'fail') state.failure = result;
    writeFileSync(file, `${JSON.stringify(state, null, 2)}\n`);
    console.log(JSON.stringify(status(state, change)));
    return;
  }
  if (action === 'reuse-check') {
    if (status(state, change).stage !== 'review' || !data) throw new Error('A current candidate is required');
    const previous = [...(state.checks ?? [])].reverse()
      .find((check) => check.id === data.id && check.candidate === data.candidate && check.status === 'pass');
    if (!previous?.inputs || !previous.inputFingerprint ||
      previous.specificationFingerprint !== specificationFingerprint(state)) {
      throw new Error('Prior evidence inputs or approved specification cannot be verified');
    }
    if (previous.candidateRoot !== state.candidate.root ||
      (!previous.scopeProof && Object.keys(previous.inputs).length !== Object.keys(state.candidate.inputs).length)) {
      throw new Error('Candidate input scope changed; rerun the check');
    }
    if (previous.scopeProof &&
      (data.scopeProofVerified !== true ||
        artifactFingerprint(change, { proof: previous.scopeProof }) !== previous.scopeProofFingerprint)) {
      throw new Error('Confirm the recorded dependency-scope proof before reuse');
    }
    if (Object.keys(previous.inputs).some((input) => !(input in state.candidate.inputs)) ||
      artifactFingerprint(resolve(change, state.candidate.root), previous.inputs) !== previous.inputFingerprint) {
      throw new Error('Prior evidence inputs changed or are missing');
    }
    state.checks.push({
      ...previous, candidate: state.candidate.fingerprint,
      reused: {
        candidate: previous.candidate, reason: text(data.reason, 'Evidence reuse reason'),
        ...(previous.scopeProof ? { scopeVerification: 'attested' } : {}),
      },
    });
    writeFileSync(file, `${JSON.stringify(state, null, 2)}\n`);
    console.log(JSON.stringify(status(state, change)));
    return;
  }
  if (action === 'consumer-check') {
    if (status(state, change).stage !== 'review') throw new Error('A current component candidate is required');
    const result = recordConsumerCheck(state, data, change);
    recordHistory(state, 'consumer-check', {
      appId: result.appId, candidate: result.candidate, appRevision: result.appRevision,
      appInputFingerprint: result.appInputFingerprint, by: result.by,
    });
    writeFileSync(file, `${JSON.stringify(state, null, 2)}\n`);
    console.log(JSON.stringify(status(state, change)));
    return;
  }
  if (action === 'confirm-retirement') {
    if (state.intent !== 'retire' || status(state, change).stage !== 'review' ||
      data?.candidate !== state.candidate?.fingerprint) {
      throw new Error('A current retirement candidate is required');
    }
    if (data.sourceRemoved !== true || data.publicApiRemoved !== true) {
      throw new Error('Designer confirmation must verify both source and public-API removal');
    }
    const proofFile = text(data.proofFile, 'Removal proof file');
    const proofFingerprint = artifactFingerprint(change, { proof: proofFile });
    if (!proofFingerprint) throw new Error('Removal proof file must exist inside the change');
    state.retirement ??= {};
    state.retirement.confirmation = {
      candidate: data.candidate,
      scopeFingerprint: state.specification.approval.scopeFingerprint,
      sourceRemoved: true,
      publicApiRemoved: true,
      by: text(data.by, 'Designer'),
      proof: text(data.proof, 'Removal proof summary'),
      proofFile,
      proofFingerprint,
      when: new Date().toISOString(),
    };
    recordHistory(state, 'retirement-confirmation', state.retirement.confirmation);
    writeFileSync(file, `${JSON.stringify(state, null, 2)}\n`);
    console.log(JSON.stringify(status(state, change)));
    return;
  }
  if (action === 'confirm-design') {
    if (state.intent === 'retire') throw new Error('Retirement uses candidate-bound removal confirmation');
    if (status(state, change).stage !== 'review') throw new Error('A current candidate is required');
    if (!data || !['comparison', 'attestation'].includes(data.method)) throw new Error('Design confirmation method is required');
    state.designConfirmation = {
      method: data.method, by: text(data.by, 'Designer'), when: text(data.when, 'Confirmation time'),
      design: state.specification.approval.designFingerprint,
      ...(data.method === 'comparison' ? { proof: text(data.proof, 'Comparison evidence') } : {}),
    };
    recordHistory(state, 'design-confirmation', state.designConfirmation);
    writeFileSync(file, `${JSON.stringify(state, null, 2)}\n`);
    console.log(JSON.stringify(status(state, change)));
    return;
  }
  if (action === 'approve-evidence') {
    if (status(state, change).stage !== 'review' || !data) throw new Error('A current candidate is required');
    if (data.testsApproved !== true || data.evidenceApproved !== true) {
      throw new Error('Owner approval of both tests and evidence is required');
    }
    const review = evidenceReview(state, change);
    if (review.gaps.length) throw new Error(review.gaps.join('; '));
    state.evidenceApproval = {
      by: text(data.by, 'Approver'), what: text(data.what, 'Approval scope'),
      when: text(data.when, 'Approval time'), kind: 'designer-attestation',
      testsApproved: true, evidenceApproved: true, signature: review.signature,
    };
    recordHistory(state, 'evidence-approval', state.evidenceApproval);
    writeFileSync(file, `${JSON.stringify(state, null, 2)}\n`);
    console.log(JSON.stringify(status(state, change)));
    return;
  }
  if (action === 'decision') {
    if (!data || !['release', 'postpone', 'decline'].includes(data.decision)) throw new Error('Owner release decision is required');
    const current = status(state, change);
    if (data.decision === 'release' && !current.ready) throw new Error('Approved current candidate and evidence are required');
    state.decision = {
      decision: data.decision, by: text(data.by, 'Owner'), when: text(data.when, 'Decision time'),
      candidate: state.candidate?.fingerprint ?? null,
      signature: current.ready ? evidenceReview(state, change).signature : null,
      kind: 'designer-attestation',
    };
    recordHistory(state, 'release-decision', state.decision);
    writeFileSync(file, `${JSON.stringify(state, null, 2)}\n`);
    console.log(JSON.stringify(status(state, change)));
    return;
  }
  if (action === 'authorize-recovery') {
    if (!state.failure || !data) throw new Error('A failed check and designer authorization are required');
    state.recoveries ??= [];
    state.recoveries.push({ failure: state.failure, by: text(data.by, 'Designer'), plan: text(data.plan, 'Recovery plan') });
    delete state.failure;
    writeFileSync(file, `${JSON.stringify(state, null, 2)}\n`);
    console.log(JSON.stringify(status(state, change)));
    return;
  }
  if (action !== 'status') throw new Error(`Unknown action: ${action}`);
  console.log(JSON.stringify(status(state, change)));
}

try {
  main();
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
}
