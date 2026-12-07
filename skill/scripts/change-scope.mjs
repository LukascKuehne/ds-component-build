import { createHash } from 'node:crypto';
import { existsSync, realpathSync, statSync } from 'node:fs';
import { isAbsolute, relative, resolve, sep } from 'node:path';
import { artifactFingerprint } from './artifacts.mjs';

export const evidenceBaselines = [
  'behavior', 'visual', 'visual-review', 'responsive', 'zoom',
  'integration', 'accessibility-automated', 'accessibility-human',
];

function text(value, label) {
  if (typeof value !== 'string' || !value.trim()) throw new Error(`${label} is required`);
  return value.trim();
}

function list(value, label) {
  if (!Array.isArray(value)) throw new Error(`${label} must be a list`);
  return value.map((item) => text(item, label));
}

function inside(root, target) {
  const rel = relative(root, target);
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel));
}

function safeArtifactFingerprint(root, artifacts) {
  if (!artifacts || typeof artifacts !== 'object' || !existsSync(root)) return null;
  const canonicalRoot = realpathSync(root);
  for (const value of Object.values(artifacts)) {
    for (const path of Array.isArray(value) ? value : [value]) {
      if (typeof path !== 'string' || !path.trim() || isAbsolute(path)) return null;
      const target = resolve(canonicalRoot, path);
      if (!existsSync(target) || !inside(canonicalRoot, realpathSync(target))) return null;
    }
  }
  return artifactFingerprint(canonicalRoot, artifacts);
}

export function journeyScopeFingerprint(state) {
  const specification = state.specification;
  return createHash('sha256').update(JSON.stringify({
    intent: state.intent,
    component: state.component ?? null,
    componentReference: state.componentReference ?? null,
    visualChange: state.visualChange ?? null,
    requirements: specification.requirements,
    variants: specification.variants,
    consumers: specification.consumers ?? [],
    dependents: specification.dependents ?? [],
    consumerInventoryConfirmed: specification.consumerInventoryConfirmed ?? false,
    regressionScopeApproved: specification.regressionScopeApproved ?? false,
    breakingChange: specification.breakingChange ?? false,
    breakingChangeApproved: specification.breakingChangeApproved ?? false,
    migrationPlanApproved: specification.migrationPlanApproved ?? false,
    compatibilityAssessment: specification.compatibilityAssessment ?? null,
    migrationPlan: specification.migrationPlan ?? null,
    deprecationRequired: specification.deprecationRequired ?? false,
    iconImpact: specification.iconImpact ?? false,
    applicableBaselines: specification.applicableBaselines ?? evidenceBaselines,
    notApplicable: specification.notApplicable ?? [],
    // Records created before scenario levels keep their original scope fingerprint.
    ...(specification.scenarioLevels ? { scenarioLevels: specification.scenarioLevels } : {}),
  })).digest('hex');
}

export function approveBaseline(state, data, change) {
  if (state.intent !== 'update') throw new Error('Pre-change baselines apply only to updates');
  if (data?.approved !== true || data.scopeConfirmed !== true) {
    throw new Error('Owner approval and a complete baseline scope are required');
  }
  if (!data.source || typeof data.source !== 'object' || Array.isArray(data.source) ||
      !Object.keys(data.source).length) throw new Error('Baseline source snapshots are required');
  const source = Object.fromEntries(Object.entries(data.source).map(([original, snapshot]) => [
    text(original, 'Original source path'), text(snapshot, 'Baseline snapshot path'),
  ]));
  const sourceFingerprint = artifactFingerprint(change, source);
  if (!sourceFingerprint) throw new Error('Every baseline source snapshot must exist inside the change');
  if (!Array.isArray(data.renders)) throw new Error('Baseline renders must be a list');
  const renders = {};
  for (const item of data.renders) {
    const variant = text(item?.variant, 'Baseline variant');
    const path = text(item?.path, 'Baseline render path');
    if (renders[variant]) throw new Error(`Duplicate baseline render for ${variant}`);
    renders[variant] = path;
  }
  const required = state.specification.variants.filter((variant) => variant.existing).map((variant) => variant.id);
  const missing = required.filter((variant) => !renders[variant]);
  if (missing.length) throw new Error(`Baseline renders are required for existing variants: ${missing.join(', ')}`);
  if (Object.keys(renders).some((variant) => !required.includes(variant))) {
    throw new Error('Baseline renders may only be registered for existing variants');
  }
  const renderFingerprint = Object.keys(renders).length
    ? artifactFingerprint(change, renders) : null;
  if (Object.keys(renders).length && !renderFingerprint) throw new Error('Every baseline render must exist inside the change');
  return {
    source,
    sourceFingerprint,
    renders,
    renderFingerprint,
    approval: {
      by: text(data.by, 'Owner'),
      when: text(data.when, 'Approval time'),
      scopeConfirmed: true,
    },
  };
}

export function baselineStatus(state, change) {
  if (state.intent !== 'update') return { required: false, fresh: true, blockers: [] };
  const record = state.baseline;
  if (!record?.approval || !record.sourceFingerprint) {
    return { required: true, fresh: false, blockers: ['Capture and obtain owner approval of the pre-change source/render baseline.'] };
  }
  const sourceFingerprint = safeArtifactFingerprint(change, record.source);
  const renderFingerprint = Object.keys(record.renders ?? {}).length
    ? safeArtifactFingerprint(change, record.renders) : null;
  const blockers = [];
  if (!sourceFingerprint || sourceFingerprint !== record.sourceFingerprint) {
    blockers.push('The pre-change source baseline is missing or changed; re-establish and approve it.');
  }
  if (Object.keys(record.renders ?? {}).length && renderFingerprint !== record.renderFingerprint) {
    blockers.push('A pre-change render is missing or changed; re-establish and approve the baseline.');
  }
  return {
    required: true,
    fresh: !blockers.length,
    sourceFingerprint: record.sourceFingerprint,
    renders: Object.keys(record.renders ?? {}),
    blockers,
  };
}

function currentAppInputFingerprint(result) {
  if (!existsSync(result.appRoot) || !statSync(result.appRoot).isDirectory()) return null;
  return safeArtifactFingerprint(result.appRoot, result.appInputs);
}

export function recordConsumerCheck(state, data, change) {
  if (!['update', 'retire'].includes(state.intent)) throw new Error('Consumer validation applies to updates and retirement');
  if (!state.candidate || data?.candidate !== state.candidate.fingerprint ||
      data.sourceFingerprint !== state.candidate.fingerprint) {
    throw new Error('Consumer validation must identify the exact current source candidate');
  }
  const app = state.specification.consumers.find((item) => item.id === data.appId);
  if (!app) throw new Error('The app is not in the owner-confirmed consumer inventory');
  if (data.accessible !== true) throw new Error('The downstream app must access the local candidate path');
  const appRoot = resolve(text(data.appRoot, 'Downstream app root'));
  if (!existsSync(appRoot) || !statSync(appRoot).isDirectory()) throw new Error('Downstream app root is unavailable');
  const appPaths = list(data.appPaths, 'Downstream app inputs');
  if (!appPaths.length || new Set(appPaths).size !== appPaths.length || data.appScopeConfirmed !== true) {
    throw new Error('Confirm the complete downstream app input scope');
  }
  const appInputs = Object.fromEntries(appPaths.map((path) => [path, path]));
  const appInputFingerprint = artifactFingerprint(appRoot, appInputs);
  if (!appInputFingerprint) throw new Error('Every downstream app input must exist');
  const candidateRoot = realpathSync(resolve(change, state.candidate.root));
  const candidatePath = realpathSync(resolve(text(data.candidatePath, 'Local candidate path')));
  if (!inside(candidateRoot, candidatePath)) throw new Error('The local path must resolve inside the component candidate');
  if (!['source', 'generated-package'].includes(data.pathMethod)) throw new Error('Candidate path method must be source or generated-package');
  if (data.pathMethod === 'generated-package' && data.generatedOutputCurrent !== true) {
    throw new Error('The downstream maintainer must attest that generated package output is current');
  }
  if (data.pathMethod === 'source' && data.generatedOutputCurrent !== undefined) {
    throw new Error('Generated-output freshness applies only to generated-package paths');
  }
  let generatedInputs;
  let generatedFingerprint;
  if (data.pathMethod === 'generated-package') {
    const generatedPaths = list(data.generatedPaths, 'Generated package inputs');
    if (!generatedPaths.length || new Set(generatedPaths).size !== generatedPaths.length) {
      throw new Error('Unique generated package inputs are required');
    }
    generatedInputs = Object.fromEntries(generatedPaths.map((path) => [path, path]));
    generatedFingerprint = artifactFingerprint(candidateRoot, generatedInputs);
    if (!generatedFingerprint) throw new Error('Every generated package input must exist inside the candidate');
  }
  const statusValue = (value, label) => {
    if (!value || !['pass', 'fail', 'missing', 'not-run'].includes(value.status)) {
      throw new Error(`${label} status is required`);
    }
    return {
      status: value.status,
      detail: text(value.proof ?? value.detail, `${label} evidence`),
    };
  };
  const migrationStatus = text(data.migrationStatus, 'Migration status');
  let migrationReference;
  if (app.migrationRequired) {
    if (migrationStatus !== 'complete') throw new Error('The required separate app migration must be complete');
    migrationReference = text(data.migrationReference, 'Completed app migration reference');
  } else if (migrationStatus !== 'not-required') {
    throw new Error('Record the owner-approved no-migration decision for this app');
  }
  const result = {
    appId: app.id,
    candidate: state.candidate.fingerprint,
    sourceFingerprint: data.sourceFingerprint,
    accessible: true,
    candidatePath: candidatePath,
    pathMethod: data.pathMethod,
    ...(data.pathMethod === 'generated-package' ? { generatedOutputCurrent: true } : {}),
    ...(generatedInputs ? { generatedInputs, generatedFingerprint } : {}),
    appRoot,
    appInputs,
    appInputFingerprint,
    appRevision: text(data.appRevision, 'Downstream app revision'),
    appScopeConfirmed: true,
    by: text(data.by, 'Downstream maintainer'),
    buildType: statusValue(data.buildType, 'Build/type'),
    affectedUsage: statusValue(data.affectedUsage, 'Affected usage'),
    migrationStatus,
    ...(migrationReference ? { migrationReference } : {}),
    when: new Date().toISOString(),
  };
  state.consumerChecks ??= [];
  state.consumerChecks.push(result);
  return result;
}

export function consumerStatus(state, change) {
  if (!['update', 'retire'].includes(state.intent) || !state.candidate) {
    return { results: [], blockers: [] };
  }
  const results = [];
  const blockers = [];
  for (const app of state.specification?.consumers ?? []) {
    const record = [...(state.consumerChecks ?? [])].reverse().find((item) => item.appId === app.id);
    const gaps = [];
    if (!record) {
      gaps.push(`Validate downstream app ${app.name} against the current candidate.`);
    } else {
      if (record.candidate !== state.candidate.fingerprint ||
          record.sourceFingerprint !== state.candidate.fingerprint) {
        gaps.push(`Downstream app ${app.name} was checked against a different component candidate.`);
      }
      if (!record.accessible) gaps.push(`Downstream app ${app.name} cannot access the local candidate path.`);
      if (record.pathMethod === 'generated-package' && record.generatedOutputCurrent !== true) {
        gaps.push(`Downstream app ${app.name} lacks a generated-output freshness attestation.`);
      }
      if (record.pathMethod === 'generated-package' &&
        (!record.generatedInputs ||
          safeArtifactFingerprint(resolve(change, state.candidate.root), record.generatedInputs) !== record.generatedFingerprint)) {
        gaps.push(`Generated package output for downstream app ${app.name} changed or is unavailable.`);
      }
      if (record.buildType?.status !== 'pass') gaps.push(`Downstream app ${app.name} lacks passing build/type checks.`);
      if (record.affectedUsage?.status !== 'pass') gaps.push(`Downstream app ${app.name} lacks passing affected-usage checks.`);
      if (app.migrationRequired && record.migrationStatus !== 'complete') {
        gaps.push(`Required migration for downstream app ${app.name} is incomplete.`);
      }
      if (!app.migrationRequired && record.migrationStatus !== 'not-required') {
        gaps.push(`Record the approved no-migration outcome for downstream app ${app.name}.`);
      }
      const currentInputs = currentAppInputFingerprint(record);
      if (!currentInputs || currentInputs !== record.appInputFingerprint) {
        gaps.push(`Downstream app ${app.name} inputs changed or are unavailable; revalidate that app.`);
      }
      const candidateRootPath = resolve(change, state.candidate.root);
      const candidateRoot = existsSync(candidateRootPath) ? realpathSync(candidateRootPath) : null;
      if (!existsSync(record.candidatePath) ||
          (candidateRoot && !inside(candidateRoot, realpathSync(record.candidatePath)))) {
        gaps.push(`Downstream app ${app.name} local candidate path is unavailable or changed.`);
      }
    }
    const result = {
      appId: app.id, name: app.name, revision: record?.appRevision ?? null,
      pathMethod: record?.pathMethod ?? null, fresh: gaps.length === 0, gaps,
    };
    results.push(result);
    blockers.push(...gaps);
  }
  return { results, blockers };
}

export function retirementStatus(state, change) {
  if (state.intent !== 'retire') return null;
  const planApproved = state.retirement?.planApproval?.scopeFingerprint ===
    state.specification?.approval?.scopeFingerprint;
  const deprecationComplete = !state.specification?.deprecationRequired || Boolean(state.retirement?.deprecation?.completed);
  const confirmation = state.retirement?.confirmation;
  const confirmationFresh = Boolean(state.candidate && confirmation &&
    confirmation.candidate === state.candidate.fingerprint &&
    confirmation.scopeFingerprint === state.specification?.approval?.scopeFingerprint &&
    confirmation.sourceRemoved && confirmation.publicApiRemoved &&
    safeArtifactFingerprint(change, { proof: confirmation.proofFile }) === confirmation.proofFingerprint);
  const blockers = [];
  if (state.candidate && !confirmationFresh) blockers.push('Confirm candidate-bound source and public-API removal against the approved retirement plan.');
  return {
    planApproved, deprecationComplete, confirmationFresh,
    confirmation: confirmationFresh ? confirmation : null,
    blockers,
  };
}
