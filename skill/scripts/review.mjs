import { createHash } from 'node:crypto';
import { artifactFingerprint } from './artifacts.mjs';
import { reviewStatus } from './designer-review.mjs';
import { iconGate } from './icons.mjs';
import {
  baselineStatus, consumerStatus, evidenceBaselines, journeyScopeFingerprint, retirementStatus,
} from './change-scope.mjs';

export const baseline = evidenceBaselines;
export const scenarioLevels = ['unit', 'browser', 'human'];

// Older records have no scenario levels; a check without a level counts as unit (automated) or human.
function satisfiesLevel(result, required) {
  if (!required) return true;
  const level = result.level ?? (result.method === 'human' ? 'human' : 'unit');
  return required === 'unit' ? level !== 'human' : level === required;
}

export function specificationFingerprint(state) {
  return createHash('sha256').update(JSON.stringify([
    state.specification.approval.fingerprint,
    state.specification.approval.designFingerprint,
    journeyScopeFingerprint(state),
  ])).digest('hex');
}

export function evidenceReview(state, change) {
  const latest = new Map();
  for (const check of state.checks ?? []) {
    if (check.candidate === state.candidate.fingerprint) latest.set(check.id, check);
  }
  const results = [...latest.values()];
  const passed = results.filter((result) => result.status === 'pass');
  const applicable = state.intent === 'retire'
    ? state.specification.applicableBaselines : baseline;
  const notApplicable = new Map((state.specification.notApplicable ?? [])
    .map((item) => [item.baseline, item.rationale]));
  const gaps = applicable
    .filter((name) => !passed.some((result) => result.baseline === name))
    .map((name) => `Missing passing evidence: ${name}`);
  if (state.intent === 'retire') {
    for (const [name, rationale] of notApplicable) {
      if (!results.some((result) => result.baseline === name &&
        result.status === 'not-applicable' && result.notApplicableRationale === rationale)) {
        gaps.push(`Missing owner-approved not-applicable record: ${name}`);
      }
    }
  }
  for (const result of results) {
    if (result.status === 'not-applicable') {
      if (state.intent !== 'retire' ||
        notApplicable.get(result.baseline) !== result.notApplicableRationale) {
        gaps.push(`Check ${result.id} has an unapproved not-applicable result`);
      }
      continue;
    }
    if (result.status !== 'pass') gaps.push(`Check ${result.id} is ${result.status}: ${result.detail}`);
    if (result.status === 'pass' && result.baseline === 'zoom' &&
      (!result.browser || !result.zoomMethod || result.browserZoom !== 200)) {
      gaps.push(`Check ${result.id} lacks actual browser zoom details`);
    }
    if (result.status === 'pass' && result.baseline === 'visual') {
      if (!result.candidateRender) {
        gaps.push(`Check ${result.id} lacks a candidate render`);
      } else if (!/^https?:\/\//i.test(result.candidateRender) &&
        (!result.candidateRenderFingerprint ||
          artifactFingerprint(change, { render: result.candidateRender }) !== result.candidateRenderFingerprint)) {
        gaps.push(`Candidate render for ${result.id} is missing or changed`);
      }
    }
    if (result.proofFile &&
      artifactFingerprint(change, { proof: result.proofFile }) !== result.proofFingerprint) {
      gaps.push(`Evidence file for ${result.id} is missing or changed`);
    }
    if (result.scopeProof &&
      artifactFingerprint(change, { proof: result.scopeProof }) !== result.scopeProofFingerprint) {
      gaps.push(`Dependency-scope proof for ${result.id} is missing or changed`);
    }
  }
  for (const requirement of state.specification.requirements) {
    for (const scenario of requirement.scenarios) {
      const id = `${requirement.id}/${scenario}`;
      const required = state.specification.scenarioLevels?.[id];
      const covering = passed.filter((result) => result.scenarios.includes(id));
      if (!covering.length) {
        gaps.push(`Missing passing scenario evidence: ${id}`);
      } else if (!covering.some((result) => satisfiesLevel(result, required))) {
        gaps.push(`Missing passing ${required}-level evidence: ${id}`);
      }
    }
  }
  for (const dependent of state.specification.dependents ?? []) {
    for (const scenario of dependent.scenarios) {
      const id = `dependent/${dependent.id}/${scenario}`;
      if (!passed.some((result) => result.scenarios.includes(id))) {
        gaps.push(`Missing passing dependent regression evidence: ${id}`);
      }
    }
  }
  const baselineReviewStatus = baselineStatus(state, change);
  gaps.push(...baselineReviewStatus.blockers);
  const consumers = consumerStatus(state, change);
  gaps.push(...consumers.blockers);
  let icons = { ready: true, blockers: [] };
  let designerReview = null;
  if (state.intent !== 'retire') {
    if (!state.designConfirmation || state.designConfirmation.design !== state.specification.approval.designFingerprint) {
      gaps.push('Confirm the approved design and appearance.');
    }
    if (state.intent === 'create' || state.specification.iconImpact) icons = iconGate(state);
    designerReview = reviewStatus(state, change);
    gaps.push(...icons.blockers, ...designerReview.gaps);
    if (!designerReview.approval) gaps.push('Obtain final designer approval for the complete current candidate.');
  } else {
    if (state.specification.iconImpact) gaps.push(...iconGate(state).blockers);
    gaps.push(...(retirementStatus(state, change)?.blockers ?? []));
  }
  const signature = createHash('sha256').update(JSON.stringify({
    candidate: state.candidate.fingerprint,
    specification: state.specification.approval,
    requirements: state.specification.requirements,
    confirmation: state.designConfirmation,
    results,
    designerApproval: designerReview?.approval ?? null,
    icons: state.icons,
    baseline: baselineReviewStatus,
    consumers,
    retirement: state.intent === 'retire' ? retirementStatus(state, change) : null,
  })).digest('hex');
  return { gaps, results, signature, baseline: baselineReviewStatus, consumers };
}
