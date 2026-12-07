import { artifactFingerprint, specRoot } from './artifacts.mjs';
import { baselineStatus, journeyScopeFingerprint } from './change-scope.mjs';
import { resolve } from 'node:path';
import { createHash, randomUUID } from 'node:crypto';

function text(value, label) {
  if (typeof value !== 'string' || !value.trim()) throw new Error(`${label} is required`);
  return value.trim();
}

export function variantsFrom(data, change, intent = 'create') {
  if (!Array.isArray(data) || (intent !== 'retire' && !data.length)) throw new Error('Approved variants are required');
  if (intent === 'retire' && data.length) throw new Error('Retirement does not define component variants');
  const variants = data.map((item) => {
    const variant = {
      id: text(item.id, 'Variant ID'),
      title: text(item.title, 'Variant title'),
      ...(item.storyId ? { storyId: text(item.storyId, 'Story ID') } : {}),
    };
    if (!/^[a-z0-9][a-z0-9-]*$/.test(variant.id) ||
      (variant.storyId && !/^[a-z0-9][a-z0-9-]*$/.test(variant.storyId))) {
      throw new Error('Variant and story IDs must be lowercase slugs');
    }
    if (item.referenceException) {
      if (!['nearest-reference', 'specification-only'].includes(item.referenceException)) {
        throw new Error('Unknown reference exception');
      }
      variant.referenceException = item.referenceException;
      variant.rationale = text(item.rationale, 'Reference exception rationale');
    }
    if (item.reference) {
      const url = new URL(item.reference);
      if (url.protocol !== 'https:' || !['www.figma.com', 'figma.com'].includes(url.hostname)) {
        throw new Error('Design references must be Figma HTTPS links');
      }
      variant.reference = url.href;
    }
    if (!variant.reference && variant.referenceException !== 'specification-only') {
      throw new Error('A design reference or specification-only exception is required');
    }
    if (item.referenceRender) {
      variant.referenceRender = text(item.referenceRender, 'Reference render');
      variant.referenceFingerprint = artifactFingerprint(change, { render: variant.referenceRender });
      if (!variant.referenceFingerprint) throw new Error('Reference render must exist inside the change directory');
    }
    if (intent === 'update') {
      if (typeof item.existing !== 'boolean') throw new Error('Each update variant must identify whether it already exists');
      variant.existing = item.existing;
    }
    // Optional designer-facing test instructions, shown in the review gallery.
    if (item.task !== undefined) variant.task = text(item.task, 'Variant task');
    if (item.steps !== undefined) {
      if (!Array.isArray(item.steps) || !item.steps.length) throw new Error('Variant steps must be a nonempty list');
      variant.steps = item.steps.map((step) => text(step, 'Variant step'));
    }
    if (item.scenarios !== undefined) {
      if (!Array.isArray(item.scenarios) || !item.scenarios.length) throw new Error('Variant scenarios must be a nonempty list');
      variant.scenarios = item.scenarios.map((scenario) => text(scenario, 'Variant scenario'));
    }
    return variant;
  });
  if (new Set(variants.map((variant) => variant.id)).size !== variants.length) {
    throw new Error('Variant IDs must be unique');
  }
  return variants;
}

export function currentCandidate(state, change) {
  if (!state.candidate || state.designerReview?.invalidated || !state.specification?.approval) return false;
  if (artifactFingerprint(specRoot(state, change), state.specification.artifacts) !== state.specification.approval.fingerprint) return false;
  if (state.specification.approval.scopeFingerprint !== journeyScopeFingerprint(state)) return false;
  if (!baselineStatus(state, change).fresh) return false;
  if (state.specification.variants.some((variant) => variant.referenceRender &&
    artifactFingerprint(change, { render: variant.referenceRender }) !== variant.referenceFingerprint)) return false;
  const design = createHash('sha256').update(JSON.stringify([
    state.intent, state.component ?? null, state.componentReference ?? null, state.visualChange ?? null,
    state.handover.figma, state.figmaContext,
  ])).digest('hex');
  if (design !== state.specification.approval.designFingerprint) return false;
  if (state.designerReview?.scope !== reviewScope(state)) return false;
  return artifactFingerprint(resolve(change, state.candidate.root), state.candidate.inputs) === state.candidate.fingerprint;
}

export function reviewScope(state) {
  return createHash('sha256').update(JSON.stringify(state.specification)).digest('hex');
}

export function invalidateReview(state, invalidation) {
  state.designerReview = {
    candidate: state.candidate.fingerprint, scope: state.designerReview?.scope,
    invalidated: true, annotations: state.designerReview?.annotations ?? [], reviewed: [],
    ...(invalidation ? { invalidation } : {}),
  };
}

function humanCheckResults(state) {
  const latest = {};
  for (const check of state.checks ?? []) {
    if (check.method === 'human' && check.candidate && check.candidate === state.candidate?.fingerprint &&
      ['visual-review', 'zoom', 'accessibility-human'].includes(check.baseline)) {
      latest[check.id] = { id: check.id, baseline: check.baseline, status: check.status, by: check.by ?? null, detail: check.detail };
    }
  }
  return Object.values(latest);
}

export function reviewStatus(state, change) {
  const fresh = currentCandidate(state, change);
  const gaps = reviewGaps(state, change);
  return {
    candidate: state.candidate?.fingerprint ?? null,
    fresh,
    variants: state.specification?.variants ?? [],
    annotations: state.designerReview?.annotations ?? [],
    reviewed: fresh ? state.designerReview?.reviewed ?? [] : [],
    approval: !gaps.length ? state.designerReview?.approval ?? null : null,
    preview: fresh ? state.designerReview?.preview ?? null : null,
    renders: fresh ? state.designerReview?.renders ?? {} : {},
    invalidation: state.designerReview?.invalidated ? state.designerReview.invalidation ?? null : null,
    humanChecks: humanCheckResults(state),
    candidatePaths: Object.keys(state.candidate?.inputs ?? {}),
    humanScenarios: Object.entries(state.specification?.scenarioLevels ?? {}).filter(([, level]) => level === 'human').map(([id]) => id),
    gaps,
  };
}

export function reviewGaps(state, change) {
  const gaps = [];
  if (!currentCandidate(state, change)) gaps.push('Identify the current candidate.');
  const review = state.designerReview;
  if (review?.preview?.candidate !== state.candidate?.fingerprint) gaps.push('Verify the current interactive preview.');
  for (const variant of state.specification?.variants ?? []) {
    if (!variant.storyId || !review?.preview?.storyIds.includes(variant.storyId)) gaps.push(`Missing interactive story: ${variant.id}`);
    if (!review?.reviewed.some((item) => item.variant === variant.id &&
      (!variant.referenceException || item.referenceAccepted))) gaps.push(`Review variant: ${variant.id}`);
  }
  if (review?.annotations.some((item) => item.disposition === 'unresolved' &&
    state.specification.variants.some((variant) => variant.id === item.variant))) {
    gaps.push('Resolve or accept requested designer changes.');
  }
  return gaps;
}

export function applyReviewAction(state, action, data, change) {
  if (!currentCandidate(state, change) || data?.candidate !== state.candidate.fingerprint) {
    throw new Error('A current candidate is required; refresh the candidate and preview');
  }
  state.designerReview ??= { annotations: [], reviewed: [] };
  if (action === 'approve-review') {
    const gaps = reviewGaps(state, change);
    if (gaps.length) throw new Error(gaps.join('; '));
    if (data.approved !== true) throw new Error('Explicit designer approval is required');
    state.designerReview.approval = {
      by: text(data.by, 'Designer'), when: new Date().toISOString(), candidate: data.candidate,
      variants: state.specification.variants.map((item) => ({ ...item })),
      reviewed: state.designerReview.reviewed,
      acceptedDifferences: state.designerReview.annotations.filter((item) =>
        item.disposition === 'accepted' && state.specification.variants.some((variant) => variant.id === item.variant)),
    };
    return;
  }
  if (action === 'preview-ready') {
    const url = new URL(text(data.url, 'Preview URL'));
    if (url.protocol !== 'http:' || !['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)) {
      throw new Error('The preview must use localhost HTTP');
    }
    if (!Array.isArray(data.storyIds) || data.storyIds.some((id) => typeof id !== 'string')) {
      throw new Error('Verified story IDs are required');
    }
    if (state.designerReview.preview?.sourceFingerprint && data.sourceFingerprint &&
      state.designerReview.preview.sourceFingerprint !== data.sourceFingerprint) {
      const paths = Array.isArray(data.changedPaths) ? data.changedPaths.filter((path) => typeof path === 'string') : [];
      invalidateReview(state, {
        reason: 'Preview sources changed during review',
        paths: paths.slice(0, 50),
        ...(paths.length > 50 ? { more: paths.length - 50 } : {}),
        when: new Date().toISOString(),
      });
      return;
    }
    state.designerReview.preview = {
      candidate: data.candidate, url: url.origin, storyIds: data.storyIds,
      proof: text(data.proof, 'Preview verification proof'),
      ...(data.sourceFingerprint ? { sourceFingerprint: data.sourceFingerprint } : {}),
    };
    return;
  }
  const variant = state.specification.variants.find((item) => item.id === data.variant);
  if (!variant) throw new Error('Unknown approved variant');
  if (action === 'capture-ready') {
    const fingerprint = artifactFingerprint(change, { render: text(data.path, 'Candidate render') });
    if (!fingerprint) throw new Error('Candidate render must exist');
    state.designerReview.renders ??= {};
    state.designerReview.renders[variant.id] = {
      path: data.path, fingerprint, candidate: data.candidate, width: data.width,
      when: new Date().toISOString(),
    };
    return;
  }
  if (action === 'annotate') {
    const coordinates = data.coordinates;
    if (coordinates && (!Number.isFinite(coordinates.x) || !Number.isFinite(coordinates.y) ||
      coordinates.x < 0 || coordinates.x > 1 || coordinates.y < 0 || coordinates.y > 1)) {
      throw new Error('Annotation coordinates must be normalized between 0 and 1');
    }
    state.designerReview.annotations.push({
      id: randomUUID(), candidate: data.candidate, variant: variant.id,
      by: text(data.by, 'Designer'), text: text(data.text, 'Annotation'),
      when: new Date().toISOString(), disposition: 'unresolved',
      ...(coordinates ? { coordinates: { x: coordinates.x, y: coordinates.y } } : {}),
    });
    state.designerReview.reviewed = state.designerReview.reviewed.filter((item) => item.variant !== variant.id);
    delete state.designerReview.approval;
    return;
  }
  if (action === 'annotation-disposition') {
    const annotation = state.designerReview.annotations.find((item) =>
      item.id === data.id && item.variant === variant.id);
    if (!annotation) throw new Error('Unknown current annotation');
    if (!['unresolved', 'fixed', 'accepted'].includes(data.disposition)) throw new Error('Unknown disposition');
    if (data.disposition === 'fixed' && data.verified !== true) throw new Error('A fix must be verified against the current candidate');
    if (data.figmaComment) {
      const link = new URL(data.figmaComment);
      if (link.protocol !== 'https:' || !['figma.com', 'www.figma.com'].includes(link.hostname)) {
        throw new Error('Figma comment links must use Figma HTTPS');
      }
      annotation.figmaComment = link.href;
    }
    annotation.disposition = data.disposition;
    annotation.assessment = {
      by: text(data.by, 'Designer'), proof: text(data.proof, 'Disposition reason'),
      when: new Date().toISOString(), candidate: data.candidate,
    };
    state.designerReview.reviewed = state.designerReview.reviewed.filter((item) => item.variant !== variant.id);
    delete state.designerReview.approval;
    return;
  }
  if (action === 'review-variant') {
    const preview = state.designerReview.preview;
    if (preview?.candidate !== data.candidate || !preview.storyIds.includes(variant.storyId)) {
      throw new Error('A verified current preview and interactive story are required');
    }
    if (variant.referenceException && data.referenceAccepted !== true) {
      throw new Error('The designer must explicitly accept the reference exception');
    }
    if (state.designerReview.annotations.some((item) =>
      item.variant === variant.id && item.disposition === 'unresolved')) {
      throw new Error('Resolve or explicitly accept requested changes before reviewing');
    }
    state.designerReview.reviewed = state.designerReview.reviewed.filter((item) => item.variant !== variant.id);
    state.designerReview.reviewed.push({
      variant: variant.id, by: text(data.by, 'Designer'), when: new Date().toISOString(),
      referenceAccepted: data.referenceAccepted === true,
    });
    delete state.designerReview.approval;
    return;
  }
  throw new Error(`Unknown review action: ${action}`);
}
