import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import './review.css';

interface Variant {
  id: string;
  title: string;
  storyId?: string;
  reference?: string;
  referenceException?: string;
  rationale?: string;
  referenceRender?: string;
  task?: string;
  steps?: string[];
  scenarios?: string[];
}
interface HumanResult { id: string; baseline: string; status: string; by: string | null; detail: string }
interface Review {
  candidate: string | null;
  fresh: boolean;
  variants: Variant[];
  storyIds: string[];
  reviewed: { variant: string; by?: string; when?: string }[];
  annotations: Annotation[];
  renders: Record<string, { path: string; when: string; width: number }>;
  gaps: string[];
  approval: { by: string; when: string } | null;
  invalidation?: { reason: string; paths: string[]; more?: number; when: string } | null;
  humanChecks?: HumanResult[];
  preview?: { storyIds: string[] } | null;
  candidatePaths?: string[];
}
interface Annotation {
  id: string;
  candidate: string;
  variant: string;
  text: string;
  by?: string;
  disposition: string;
  coordinates?: { x: number; y: number };
  figmaComment?: string;
  assessment?: { by: string; proof: string; candidate: string };
}
interface HumanCheck { id: string; baseline: string; title: string; task: string; steps: string[]; zoom?: boolean }
type Act = (name: string, data: Record<string, unknown>) => Promise<Review | null>;
type Step = { key: string; kind: 'variant'; variant: Variant } | { key: string; kind: 'human'; check: HumanCheck } | { key: string; kind: 'summary' };
type Progress = 'done' | 'open' | 'blocked' | 'todo';

const nameKey = 'component-journey-designer';
const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? '' : 's'}`;
const when = (iso: string) => new Date(iso).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

// Server messages are written for the agent; translate the ones a designer meets into a next step.
function friendly(message: string) {
  const known: [RegExp, string][] = [
    [/current candidate is required|Capture is stale|refresh the candidate/i, 'This build is out of date. Select Reload review and try again.'],
    [/Missing interactive story|interactive story are required/i, 'This variant has no working story yet, so it can’t be checked or captured.'],
    [/Resolve or explicitly accept requested changes/i, 'Resolve or accept the open requests on this variant first.'],
    [/reference exception/i, 'Confirm that you review this variant without a dedicated Figma frame first.'],
    [/failed check requires designer authorization/i, 'A check failed, so the journey is paused. Ask the agent to agree a fix plan with you.'],
    [/Cross-origin|localhost host/i, 'Open the gallery from the address the agent gave you.'],
    [/did not answer|Failed to fetch|NetworkError/i, 'The review server is not answering. Select Reload review, or ask the agent to restart the preview.'],
  ];
  return known.find(([pattern]) => pattern.test(message))?.[1] ?? 'Something went wrong.';
}
const short = (fingerprint: string | null | undefined) => fingerprint ? fingerprint.slice(0, 8) : 'none';
const humanChecks: HumanCheck[] = [
  { id: 'designer-visual-review', baseline: 'visual-review', title: 'Visual review', task: 'Confirm that every variant you reviewed matches its design.', steps: [
    'Compare every variant you reviewed with its Figma frame at the widths you checked.',
    'Note any difference that remains and whether you accepted it.'] },
  { id: 'designer-zoom', baseline: 'zoom', title: '200% browser zoom', zoom: true, task: 'Confirm the component still works when the whole page is zoomed to 200%.', steps: [
    'Open a story in a new tab and set the browser page zoom to 200% with the browser menu or Cmd/Ctrl and +.',
    'Check that text, controls and the documented resizing behavior still work and nothing is cut off.',
    'Restore your previous zoom afterwards.'] },
  { id: 'designer-keyboard', baseline: 'accessibility-human', title: 'Keyboard and focus', task: 'Confirm the component can be used completely without a mouse.', steps: [
    'Without a mouse, Tab to the component and through it.',
    'Use its documented keys (for example arrows, Home, End, Escape) and check that focus is always visible and moves in a sensible order.'] },
  { id: 'designer-screen-reader', baseline: 'accessibility-human', title: 'Screen reader', task: 'Confirm a screen reader announces the component and its changes correctly.', steps: [
    'With VoiceOver, NVDA or another screen reader, move to the component and use it.',
    'Write down the announced name, role and state, and whether changes are announced.'] },
];

const words = (slug: string) => slug.replace(/-/g, ' ').replace(/^./, (first) => first.toUpperCase());
const scenarioLabel = (id: string) => id.split('/').map(words).join(': ');

// Used when the registered variant has no instructions of its own.
function defaultSteps(variant: Variant) {
  return [
    variant.reference
      ? 'Compare the preview with the Figma frame next to it: layout, spacing, type, colour and icons.'
      : 'There is no dedicated Figma frame. Compare the preview with the approved specification in the note next to it.',
    'Use it like a user: hover, press and open it with the mouse, then with the keyboard (Tab, Enter, Space, arrow keys, Escape). Every state should match the design.',
    'Try the width presets and the 200% zoom simulation. Nothing should be cut off, overlap or scroll unexpectedly.',
    'Choose your verdict below. If something is off, describe what you saw and mark the spot on the preview.',
  ];
}

function TaskBlock({ task, steps, scenarios }: { task: string; steps: string[]; scenarios?: string[] }) {
  return <div className="review-task">
    <h3>Your task</h3>
    <p className="review-task-goal">{task}</p>
    <ol className="review-instructions">{steps.map((step) => <li key={step}>{step}</li>)}</ol>
    {scenarios?.length ? <div className="review-scenarios"><p>Approved behavior this covers:</p>
      <ul>{scenarios.map((scenario) => <li key={scenario}>{scenarioLabel(scenario)}</li>)}</ul></div> : null}
  </div>;
}

function variantProgress(variant: Variant, review: Review): Progress {
  if (!variant.storyId || !review.storyIds.includes(variant.storyId)) return 'blocked';
  if (review.annotations.some((item) => item.variant === variant.id && item.disposition === 'unresolved')) return 'open';
  return review.reviewed.some((item) => item.variant === variant.id) ? 'done' : 'todo';
}
// Checks recorded outside the gallery (for example through the journey CLI) count for their evidence category.
function humanResult(check: HumanCheck, review: Review) {
  return review.humanChecks?.find((item) => item.id === check.id) ?? review.humanChecks?.find((item) =>
    item.baseline === check.baseline && !humanChecks.some((known) => known.id === item.id));
}
function humanProgress(check: HumanCheck, review: Review): Progress {
  const result = humanResult(check, review);
  if (result && !review.fresh) return 'todo';
  return !result ? 'todo' : result.status === 'pass' ? 'done' : 'open';
}
const progressLabel: Record<Progress, string> = { done: 'Done', open: 'Needs changes', blocked: 'No story', todo: 'To do' };

// Turns helper gaps into designer-facing tasks that point at the variant they concern.
function tasksFrom(review: Review) {
  const title = (id: string) => review.variants.find((item) => item.id === id)?.title ?? id;
  const tasks = review.gaps.map((gap) => {
    const reviewMatch = /^Review variant: (.+)$/.exec(gap);
    if (reviewMatch) return { text: `Give a verdict for ${title(reviewMatch[1])}`, step: `variant:${reviewMatch[1]}` };
    const storyMatch = /^Missing interactive story: (.+)$/.exec(gap);
    if (storyMatch) return { text: `Missing interactive story: ${title(storyMatch[1])}`, step: `variant:${storyMatch[1]}` };
    if (gap === 'Resolve or accept requested designer changes.') return { text: 'Resolve or accept the open change requests' };
    if (gap === 'Identify the current candidate.') return { text: 'Ask the agent to record the current build' };
    if (gap === 'Verify the current interactive preview.') return { text: 'Wait for the preview to verify, then select Reload review' };
    return { text: gap };
  });
  for (const check of humanChecks) {
    if (humanProgress(check, review) !== 'done') tasks.push({ text: `Record the ${check.title.toLowerCase()} check`, step: `human:${check.id}` });
  }
  return tasks;
}

function Icon({ name }: { name: Progress | 'copy' | 'point' | 'external' }) {
  const paths = {
    done: <path d="M3.5 8.5l3 3 6-7" />,
    open: <><circle cx="8" cy="8" r="5.5" /><path d="M8 5v3.5M8 10.75v.25" /></>,
    blocked: <><circle cx="8" cy="8" r="5.5" /><path d="M4.2 11.8l7.6-7.6" /></>,
    todo: <circle cx="8" cy="8" r="5.5" />,
    copy: <><rect x="5.5" y="5.5" width="8" height="8" rx="1.5" /><path d="M10.5 3.5v-.5a1 1 0 0 0-1-1h-6a1 1 0 0 0-1 1v6a1 1 0 0 0 1 1h.5" /></>,
    point: <><circle cx="8" cy="8" r="3" /><path d="M8 1v3M8 12v3M1 8h3M12 8h3" /></>,
    external: <path d="M6 3.5H3.5v9h9V10M9 3.5h3.5V7M12.5 3.5L7 9" />,
  };
  return <svg className={`review-icon is-${name}`} viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"
    fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">{paths[name]}</svg>;
}

// Keeps blocked actions focusable and explains why they are blocked instead of silently disabling them.
function ActionButton({ blocked, reason, onAct, children, primary, id }: {
  blocked: boolean; reason?: string; onAct: () => void; children: ReactNode; primary?: boolean; id: string;
}) {
  return <span className="review-action">
    <button type="button" className={primary ? 'review-primary' : undefined} aria-disabled={blocked || undefined}
      aria-describedby={blocked && reason ? `${id}-reason` : undefined} onClick={() => { if (!blocked) onAct(); }}>{children}</button>
    {blocked && reason && <span id={`${id}-reason`} className="review-reason">{reason}</span>}
  </span>;
}

function NumberField({ label, value, min, max, onCommit }: {
  label: string; value: number; min: number; max: number; onCommit: (value: number) => void;
}) {
  const [draft, setDraft] = useState(String(value));
  useEffect(() => setDraft(String(value)), [value]);
  const commit = () => {
    const parsed = Number(draft);
    const next = Number.isFinite(parsed) && draft !== '' ? Math.max(min, Math.min(max, Math.round(parsed))) : value;
    onCommit(next);
    setDraft(String(next));
  };
  return <label className="review-field is-number">{label}
    <input type="number" inputMode="numeric" min={min} max={max} value={draft} onBlur={commit}
      onKeyDown={(event) => { if (event.key === 'Enter') commit(); }}
      onChange={(event) => {
        setDraft(event.target.value);
        const parsed = Number(event.target.value);
        if (event.target.value && parsed >= min && parsed <= max) onCommit(parsed);
      }} />
  </label>;
}

export function DesignerReview() {
  const [review, setReview] = useState<Review>();
  const [error, setError] = useState('');
  const [designer, setDesigner] = useState(() => {
    try { return window.localStorage.getItem(nameKey) ?? ''; } catch { return ''; }
  });
  const [busy, setBusy] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [slow, setSlow] = useState(false);
  const [selected, setSelected] = useState<string>();
  // Width and zoom stay the same while moving between tests.
  const [available, setAvailable] = useState(() => (window.innerWidth < 600 ? 375 : 768));
  const [zoom, setZoom] = useState(100);
  const selectedRef = useRef<string | undefined>(undefined);
  selectedRef.current = selected;
  const [copied, setCopied] = useState(false);
  const refreshSequence = useRef(0);
  const main = useRef<HTMLDivElement>(null);
  const updateDesigner = (value: string) => {
    setDesigner(value);
    try { window.localStorage.setItem(nameKey, value); } catch { /* storage is optional */ }
  };
  // Background polls keep an action error visible; only a user action or a load failure replaces it.
  // Responses are applied unless a newer one was already applied, so a slow server still delivers its answer.
  const applied = useRef(0);
  const pollError = useRef(false);
  const refresh = async () => {
    const sequence = ++refreshSequence.current;
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 20000);
    try {
      const response = await fetch('/__component-journey', { signal: controller.signal });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error);
      if (sequence > applied.current) {
        applied.current = sequence;
        setReview(result);
        setSlow(false);
        if (pollError.current) { pollError.current = false; setError(''); }
      }
      return result as Review;
    } catch (failure) {
      if (sequence > applied.current) {
        pollError.current = true;
        setError(failure instanceof DOMException && failure.name === 'AbortError'
          ? 'The review server did not answer within 20 seconds.' : failure instanceof Error ? failure.message : 'Unable to load review');
      }
      return null;
    } finally {
      window.clearTimeout(timeout);
    }
  };
  const action: Act = async (name, data) => {
    setBusy(true);
    setError('');
    pollError.current = false;
    try {
      const response = await fetch('/__component-journey', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: name, data: { candidate: review?.candidate, by: designer, ...data } }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error);
      return await refresh() ?? result;
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Review action failed');
      return null;
    } finally {
      setBusy(false);
    }
  };
  useEffect(() => {
    // Storybook gives the body its own overflow, so sticky header and sidebar never stick; let the page scroll normally.
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'visible';
    return () => { document.body.style.overflow = previous; };
  }, []);
  useEffect(() => {
    // Poll again 5 s after the previous answer, and not while the tab is hidden.
    let stopped = false;
    let timer = 0;
    const slowTimer = window.setTimeout(() => setSlow(true), 8000);
    const loop = async () => {
      if (!document.hidden) await refresh();
      if (!stopped) timer = window.setTimeout(() => void loop(), 5000);
    };
    void loop();
    return () => { stopped = true; window.clearTimeout(timer); window.clearTimeout(slowTimer); };
  }, []);

  const steps: Step[] = review ? [
    ...review.variants.map((variant) => ({ key: `variant:${variant.id}`, kind: 'variant' as const, variant })),
    ...humanChecks.map((check) => ({ key: `human:${check.id}`, kind: 'human' as const, check })),
    { key: 'summary', kind: 'summary' as const },
  ] : [];
  const progressOf = (step: Step): Progress => !review || step.kind === 'summary' ? 'todo'
    : step.kind === 'variant' ? variantProgress(step.variant, review) : humanProgress(step.check, review);
  const tests = steps.filter((step) => step.kind !== 'summary');
  const labelOf = (step: Step, progress: Progress) => step.kind === 'human' && review && !review.fresh &&
    humanResult(step.check, review) ? 'Check again' : progressLabel[progress];
  const doneCount = tests.filter((step) => progressOf(step) === 'done').length;
  const current = steps.find((step) => step.key === selected);
  useEffect(() => {
    if (!review || current) return;
    setSelected((steps.find((step) => step.kind !== 'summary' && progressOf(step) !== 'done') ?? steps[0])?.key);
  }, [review, current]);
  const go = (key: string) => {
    setSelected(key);
    window.scrollTo({ top: 0 });
    window.requestAnimationFrame(() => main.current?.querySelector('h2')?.focus({ preventScroll: true }));
  };
  useEffect(() => {
    const onKey = (event: globalThis.KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (event.metaKey || event.ctrlKey || event.altKey || target?.closest('input, textarea, select, [contenteditable="true"]')) return;
      const index = steps.findIndex((step) => step.key === selected);
      if (index < 0) return;
      if (event.key === ']' && index < steps.length - 1) go(steps[index + 1].key);
      if (event.key === '[' && index > 0) go(steps[index - 1].key);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });
  const advance = (from: string, latest: Review | null) => {
    if (selectedRef.current !== from) return;
    const state = latest ?? review;
    const index = steps.findIndex((step) => step.key === from);
    const isOpen = (step: Step) => step.kind === 'summary' || !state ||
      (step.kind === 'variant' ? variantProgress(step.variant, state) : humanProgress(step.check, state)) !== 'done';
    const next = steps.slice(index + 1).find(isOpen) ?? steps.find((step) => step.key !== from && isOpen(step)) ?? steps.at(-1);
    if (next) go(next.key);
  };
  const approveReason = review?.approval ? 'Already approved for this build.' : !review?.fresh ? 'The build is out of date.'
    : !designer.trim() ? 'Enter your name first.'
      : review.gaps.length ? 'Some tests are still open; see the list above.' : undefined;
  const position = current ? tests.findIndex((step) => step.key === current.key) + 1 : 0;

  return <main className="journey-review">
    <header className="review-header">
      <div className="review-heading">
        <h1>Designer review</h1>
        {review && <p className="review-status" role="status">
          <span className={`review-state ${review.approval ? 'is-approved' : review.fresh ? 'is-current' : 'is-stale'}`}>
            {review.approval ? 'Approved build' : review.fresh ? 'Current build' : 'Out-of-date build'}
          </span>
          <span className="review-hash" title={`${review.candidate ?? ''}: the exact version under review. Approval applies to this build only.`}>{short(review.candidate)}</span>
          {review.candidate && <button type="button" className="review-quiet is-small" aria-label="Copy the full build ID"
            onClick={() => { void navigator.clipboard?.writeText(review.candidate ?? '').then(() => setCopied(true)); }}>
            <Icon name="copy" />{copied ? 'Copied' : 'Copy'}</button>}
          <span className="review-count">{doneCount} of {plural(tests.length, 'test')} done</span>
        </p>}
      </div>
      <div className="review-header-actions">
        <label className="review-field review-name">Designer name
          <input value={designer} autoComplete="name" onChange={(event) => updateDesigner(event.target.value)} />
        </label>
        <button type="button" onClick={async () => {
          setRefreshing(true);
          setError('');
          try { await refresh(); } finally { setRefreshing(false); }
        }}>Reload review</button>

      </div>
    </header>
    {error && <div className="review-banner is-error" role="alert"><p><strong>{friendly(error)}</strong></p>
      <details><summary>Technical details</summary><p>{error}</p></details></div>}
    {!review && <p className="review-empty">{error
      ? 'The review isn’t running. Ask the agent to start the review preview, then select Reload review.'
      : slow ? 'Still loading. The review server is slow; this can take up to a minute after the preview starts.' : 'Loading the review…'}</p>}
    {review && !review.fresh && <StaleBanner review={review} />}
    {review?.approval && <p className="review-banner is-approved" role="status"><Icon name="done" />Final designer approval saved for this build by {review.approval.by}, {when(review.approval.when)}.</p>}
    {review && <div className="review-layout">
      <nav className="review-steps" aria-label="Tests">
        {position > 0 && <p className="review-position">Test {position} of {tests.length}</p>}
        <ol>
          {steps.filter((step) => step.kind !== 'summary').map((step, index, list) => {
            const progress = progressOf(step);
            const title = step.kind === 'variant' ? step.variant.title : step.kind === 'human' ? step.check.title : '';
            return <li key={step.key} className={step.kind === 'human' && list[index - 1]?.kind === 'variant' ? 'is-group-start' : undefined}>
              <button type="button" aria-current={step.key === selected ? 'step' : undefined} className={`is-${progress}`} onClick={() => go(step.key)}>
                <span className="review-step-title">{title}</span>
                <span className="review-step-state"><Icon name={progress} /><span className="review-visually-hidden">{labelOf(step, progress)}</span></span>
              </button>
            </li>;
          })}
        </ol>
        <button type="button" className="review-summary-link" aria-current={selected === 'summary' ? 'step' : undefined}
          onClick={() => go('summary')}>Summary and approval</button>
      </nav>
      <div className="review-main" ref={main}>
        <fieldset disabled={busy || refreshing} className="review-fieldset">
          {current?.kind === 'variant' && <VariantTest key={`${review.candidate}-${current.key}`} variant={current.variant}
            review={review} designer={designer} action={action} position={position} total={tests.length}
            available={available} zoom={zoom} setAvailable={setAvailable} setZoom={setZoom}
            onDone={(latest) => advance(current.key, latest)} />}
          {current?.kind === 'human' && <HumanTest key={`${review.candidate}-${current.key}`} check={current.check}
            review={review} designer={designer} action={action} position={position} total={tests.length}
            onDone={(latest) => advance(current.key, latest)} />}
          {current?.kind === 'summary' && <Summary review={review} go={go}
            approve={<ActionButton id="approve" primary blocked={Boolean(approveReason) || busy} reason={approveReason}
              onAct={() => void action('approve-review', { approved: true })}>Approve all variants</ActionButton>} />}
        </fieldset>
        {current && <div className="review-pager">
          <button type="button" disabled={steps.indexOf(current) === 0} onClick={() => go(steps[steps.indexOf(current) - 1].key)}>Previous test</button>
          <span className="review-hint">Shortcuts: [ previous, ] next</span>
          <button type="button" disabled={steps.indexOf(current) === steps.length - 1} onClick={() => go(steps[steps.indexOf(current) + 1].key)}>Next test</button>
        </div>}
        <p className="review-saving" role="status">{busy ? 'Saving…' : refreshing ? 'Reloading the review…' : ''}</p>
      </div>
    </div>}
  </main>;
}

const physicalMinHeight = 480;
// Like real page zoom, the story's CSS viewport shrinks to available ÷ zoom and is then scaled back up to the available space.
const storyWidth = (available: number, zoom: number) => Math.round(available * 100 / zoom);

function StaleBanner({ review }: { review: Review }) {
  const paths = review.invalidation?.paths ?? [];
  const component = paths.filter((path) => review.candidatePaths?.includes(path));
  const other = paths.filter((path) => !component.includes(path));
  const list = (title: string, items: string[], note: string) => items.length ? <div>
    <p><strong>{title}</strong> {note}</p><ul>{items.map((path) => <li key={path}><code>{path}</code></li>)}</ul></div> : null;
  return <div className="review-banner is-stale" role="alert">
    <p><strong>This review is paused: the build changed.</strong> Your earlier feedback is kept. Ask the agent to check the change and record the new build, then select Reload review and give each verdict again.</p>
    {paths.length ? <details><summary>What changed: {plural(paths.length + (review.invalidation?.more ?? 0), 'file')}</summary>
      {list('Component files', component, 'These change the component itself.')}
      {list('Other project files', other, 'These can still change how stories look, for example shared styles or setup. Ask whether they matter for this component.')}
    </details> : null}
  </div>;
}

function Preview({ variant, available, zoom, selecting, point, onPoint, onFit }: {
  variant: Variant; available: number; zoom: number; selecting: boolean;
  point?: { x: number; y: number }; onPoint: (point: { x: number; y: number }) => void; onFit: (fit: number) => void;
}) {
  const frame = useRef<HTMLIFrameElement>(null);
  const viewport = useRef<HTMLDivElement>(null);
  const [room, setRoom] = useState(available);
  useEffect(() => {
    const element = viewport.current;
    if (!element) return;
    const observer = new ResizeObserver(([entry]) => setRoom(Math.floor(entry.contentRect.width)));
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  // Wider available widths are shown smaller to fit the pane; the story's CSS viewport does not change.
  const fit = Math.min(1, room / available);
  useEffect(() => onFit(fit), [fit]);
  const scale = zoom / 100 * fit;
  const width = storyWidth(available, zoom);
  const minHeight = Math.round(physicalMinHeight / (zoom / 100));
  const [height, setHeight] = useState(minHeight);
  const minHeightRef = useRef(minHeight);
  minHeightRef.current = minHeight;
  useEffect(() => setHeight(minHeight), [minHeight, width]);
  const [pending, setPending] = useState({ x: 0.5, y: 0.5 });
  const [loaded, setLoaded] = useState(false);
  const [late, setLate] = useState(false);
  useEffect(() => {
    const timer = window.setTimeout(() => setLate(true), 10000);
    return () => window.clearTimeout(timer);
  }, []);
  // Stories may focus their own content on load, which scrolls this page. Keep the story's focus (its focus ring is
  // part of what is reviewed) but restore the page position unless the designer scrolls.
  const holdScroll = () => {
    const position = window.scrollY;
    let moved = false;
    const stop = () => { moved = true; };
    const events = ['wheel', 'touchmove', 'keydown', 'pointerdown'] as const;
    events.forEach((name) => window.addEventListener(name, stop, { once: true, passive: true }));
    const started = Date.now();
    const timer = window.setInterval(() => {
      if (!moved && Math.abs(window.scrollY - position) > 2) window.scrollTo({ top: position });
      if (moved || Date.now() - started > 30000) {
        window.clearInterval(timer);
        events.forEach((name) => window.removeEventListener(name, stop));
      }
    }, 50);
  };
  const enterPreview = () => {
    const target = frame.current;
    target?.focus();
    target?.contentDocument?.querySelector<HTMLElement>('button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])')?.focus();
  };
  useEffect(() => {
    // Stories grow when menus open; size the frame to its content so nothing is clipped.
    const timer = window.setInterval(() => {
      const content = frame.current?.contentDocument?.documentElement;
      if (!content) return;
      if (content.querySelector('#storybook-root')?.childElementCount) setLoaded(true);
      const next = Math.max(minHeightRef.current, Math.min(1600, content.scrollHeight));
      setHeight((current) => Math.abs(current - next) > 2 ? next : current);
    }, 400);
    return () => window.clearInterval(timer);
  }, []);
  const move = (event: KeyboardEvent<HTMLButtonElement>) => {
    const step = event.shiftKey ? 0.1 : 0.02;
    const delta = ({ ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] } as Record<string, number[]>)[event.key];
    if (!delta) return;
    event.preventDefault();
    setPending((current) => ({ x: Math.min(1, Math.max(0, current.x + delta[0])), y: Math.min(1, Math.max(0, current.y + delta[1])) }));
  };
  const shown = selecting ? pending : point;
  return <div className="review-preview-pane"><button type="button" className="review-quiet review-enter" onClick={enterPreview}>Move keyboard focus into the preview</button>
  <div className="review-viewport" ref={viewport}>
    <div className="review-preview" style={{ width: available * fit, height: height * scale }}>
      <iframe ref={frame} title={`${variant.title} interactive preview`} src={`/iframe.html?id=${variant.storyId}&viewMode=story`}
        onLoad={holdScroll}
        style={{ width, height, transform: `scale(${scale})`, transformOrigin: 'top left' }} />
      {selecting && <button type="button" className="review-point-selector" aria-label="Annotation point selector"
        onKeyDown={move}
        onClick={(event) => {
          const rect = event.currentTarget.getBoundingClientRect();
          onPoint(event.detail === 0 ? pending : {
            x: (event.clientX - rect.left) / rect.width, y: (event.clientY - rect.top) / rect.height,
          });
        }}><span>Click the spot you mean, or move with the arrow keys and press Enter.</span></button>}
      {shown && <span className="review-point" style={{ left: `${shown.x * 100}%`, top: `${shown.y * 100}%` }}><Icon name="point" /></span>}
      {!loaded && <div className="review-loading" role="status"><p>Loading the story…</p>
        {late && <p>Taking long? <a href={`/iframe.html?id=${variant.storyId}&viewMode=story`} target="_blank" rel="noreferrer">Open it in a new tab</a></p>}</div>}
    </div>
  </div></div>;
}

type Verdict = 'right' | 'changes' | 'accept';

function VariantTest({ variant, review, designer, action, position, total, onDone, available, zoom, setAvailable, setZoom }: {
  variant: Variant; review: Review; designer: string; action: Act; position: number; total: number;
  onDone: (latest: Review | null) => void;
  available: number; zoom: number; setAvailable: (value: number) => void; setZoom: (value: number) => void;
}) {
  const [verdict, setVerdict] = useState<Verdict>();
  const [note, setNote] = useState('');
  const [reason, setReason] = useState('');
  const [accepted, setAccepted] = useState(false);
  const [fit, setFit] = useState(1);
  const width = storyWidth(available, zoom);
  const [selecting, setSelecting] = useState(false);
  const [point, setPoint] = useState<{ x: number; y: number }>();
  const [comparison, setComparison] = useState('');
  const [figma, setFigma] = useState(Boolean(variant.reference));
  const open = review.annotations.filter((item) => item.variant === variant.id &&
    (item.candidate === review.candidate || item.disposition === 'unresolved'));
  const earlier = review.annotations.filter((item) => item.variant === variant.id && !open.includes(item));
  const exists = Boolean(variant.storyId && review.storyIds.includes(variant.storyId));
  const verified = Boolean(variant.storyId && review.preview?.storyIds.includes(variant.storyId));
  const unresolved = open.some((item) => item.disposition === 'unresolved');
  const reviewed = review.reviewed.some((item) => item.variant === variant.id);
  const name = designer.trim();
  const needsException = Boolean(variant.referenceException && !accepted);
  const saveReason = !review.fresh ? 'The build is out of date.' : !exists ? 'This variant has no interactive story.'
    : !name ? 'Enter your name first.' : !verdict ? 'Choose a verdict first.'
      : verdict !== 'changes' && unresolved ? 'Resolve or accept the open requests above first.'
        : verdict !== 'changes' && needsException ? 'Confirm the Figma frame note above first.'
          : verdict !== 'right' && !note.trim() ? 'Describe what you saw first.'
            : verdict === 'accept' && !reason.trim() ? 'Say why the difference is acceptable.' : undefined;
  const [changing, setChanging] = useState(false);
  const record = review.reviewed.find((item) => item.variant === variant.id);
  const acceptedHere = review.annotations.filter((item) => item.variant === variant.id && item.disposition === 'accepted' &&
    item.assessment?.candidate === review.candidate);
  const exceptionNote = variant.referenceException ? <div className="review-exception">
    <p><strong>{variant.referenceException === 'specification-only' ? 'No Figma frame.' : 'Nearest Figma frame only.'}</strong> {variant.rationale}</p>
    <label><input type="checkbox" checked={accepted} onChange={(event) => setAccepted(event.target.checked)} />I review this without a dedicated Figma frame</label>
  </div> : null;
  const stage = useRef<HTMLDivElement>(null);
  const [stageWidth, setStageWidth] = useState(0);
  useEffect(() => {
    const element = stage.current;
    if (!element) return;
    const observer = new ResizeObserver(([entry]) => setStageWidth(Math.floor(entry.contentRect.width)));
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  const side = Boolean(variant.reference ? figma : variant.referenceException);
  const besides = side && (stageWidth / 2 - 40) / available >= 0.75;
  const [figmaLoaded, setFigmaLoaded] = useState(false);
  const save = async () => {
    let latest: Review | null = null;
    if (verdict === 'right') latest = await action('review-variant', { variant: variant.id, referenceAccepted: accepted });
    if (verdict === 'changes') latest = await action('annotate', { variant: variant.id, text: note, coordinates: point });
    if (verdict === 'accept') {
      const annotated = await action('annotate', { variant: variant.id, text: note, coordinates: point });
      const created = annotated?.annotations.filter((item) => item.variant === variant.id && item.text === note.trim() &&
        item.disposition === 'unresolved').at(-1);
      if (!created) return;
      if (!await action('annotation-disposition', { variant: variant.id, id: created.id, disposition: 'accepted', proof: reason })) return;
      latest = await action('review-variant', { variant: variant.id, referenceAccepted: accepted });
    }
    if (latest) onDone(latest);
  };
  return <section aria-label={variant.title} className="review-test">
    <div className="review-test-head">
      <h2 tabIndex={-1}>{variant.title}</h2>
      <p className="review-meta">Variant {review.variants.indexOf(variant) + 1} of {review.variants.length} · test {position} of {total}{reviewed && <span className="review-done"><Icon name="done" />Done</span>}</p>
    </div>
    <TaskBlock task={variant.task ?? (variant.reference
      ? `Check that “${variant.title}” looks and behaves like its Figma frame.`
      : `Check that “${variant.title}” matches the approved specification.`)}
      steps={variant.steps ?? defaultSteps(variant)} scenarios={variant.scenarios} />
    <div className="review-reference">
      {variant.reference && <>
        <a href={variant.reference} target="_blank" rel="noreferrer">Open in Figma<Icon name="external" /></a>
        <button type="button" className="review-quiet" aria-pressed={figma} onClick={() => setFigma(!figma)}>
          {figma ? 'Hide Figma frame' : 'Show Figma frame'}</button>
      </>}
      {variant.storyId && exists && <a href={`/iframe.html?id=${variant.storyId}&viewMode=story`} target="_blank" rel="noreferrer">Open story in a new tab<Icon name="external" /></a>}
    </div>
    {variant.referenceException && variant.reference && exceptionNote}
    <div className="review-controls">
      <div className="review-presets" role="group" aria-label="Width presets">
        {([['Mobile', 375], ['Tablet', 768], ['Laptop', 1024], ['Desktop', 1280]] as const).map(([label, value]) =>
          <button type="button" key={label} className="review-quiet" aria-pressed={available === value} onClick={() => setAvailable(value)}>{label} {value}</button>)}
      </div>
      <NumberField label="Available width" value={available} min={160} max={1920} onCommit={setAvailable} />
      <div className="review-presets" role="group" aria-label="Zoom presets">
        {[100, 200, 400].map((value) => <button type="button" key={value} className="review-quiet" aria-pressed={zoom === value}
          onClick={() => setZoom(value)}>{value}%</button>)}
      </div>
      <NumberField label="Zoom simulation (%)" value={zoom} min={50} max={400} onCommit={setZoom} />
      <p className="review-hint review-viewport-note">The story behaves as if the screen were {width} px wide{zoom === 100 ? '.' : `, like ${zoom}% page zoom in a ${available} px window.`}{fit < 1 ? ` Shown at ${Math.round(fit * 100)}% to fit this page.` : ''}</p>
      {zoom !== 100 && <p className="review-hint">Simulation only - not actual browser zoom. Pixel density and image sharpness stay at 100%; record real 200% zoom in the human check.</p>}
    </div>
    <div ref={stage} className={besides ? 'review-stage with-side' : 'review-stage'}>
      {exists ? <Preview variant={variant} available={available} zoom={zoom} onFit={setFit} selecting={selecting} point={point}
        onPoint={(next) => { setPoint(next); setSelecting(false); }} />
        : <p className="review-banner is-error" role="alert">Missing interactive story. Ask for the story to be added; this variant cannot be reviewed until then.</p>}
      {figma && variant.reference && <div className="review-figma">
        <div className={figmaLoaded ? 'review-figma-frame is-loaded' : 'review-figma-frame'}><iframe title={`${variant.title}: Figma frame`} onLoad={() => setFigmaLoaded(true)}
          src={`https://www.figma.com/embed?embed_host=component-journey&url=${encodeURIComponent(variant.reference)}`} /></div>
        <p className="review-hint">Not loading or asking you to sign in? <a href={variant.reference} target="_blank" rel="noreferrer">Open the frame in Figma<Icon name="external" /></a></p>
      </div>}
      {!variant.reference && exceptionNote}
    </div>
    <div className="review-capture">
      <button type="button" className="review-quiet" disabled={!review.fresh || !verified || width < 160 || width > 1440}
        onClick={() => void action('capture', { variant: variant.id, width })}>Take a comparison screenshot</button>
      <span className="review-hint">{width < 160 || width > 1440 ? 'Captures need a story viewport between 160 and 1440 CSS px.'
        : 'Optional. Saved at full size so you can compare it with the design.'}</span>
      {review.renders[variant.id] && <div className="review-comparison">
        <figure><img alt={`${variant.title} comparison screenshot`}
          src={`/__component-journey/render?variant=${variant.id}&candidate=${review.candidate}&kind=candidate&t=${review.renders[variant.id].when}`}
          onError={() => setComparison('The capture could not be loaded. Capture again before comparing.')} />
          <figcaption>Screenshot at {review.renders[variant.id].width} px wide, full size</figcaption></figure>
        {variant.referenceRender ? <Comparison variant={variant} candidate={review.candidate}
          captured={review.renders[variant.id].when} /> : <p className="review-hint">No local reference render. Compare with the Figma frame or the approved specification and write down what differs.</p>}
      </div>}
      {comparison && <p className="review-banner is-error" role="alert">{comparison}</p>}
    </div>
    {open.length > 0 && <div className="review-annotations">
      <h3>Open requests on this variant</h3>
      {open.map((annotation) => <AnnotationReview key={annotation.id} annotation={annotation}
        variant={variant.id} designer={designer} action={action} candidate={review.candidate} />)}
    </div>}
    {earlier.length > 0 && <details className="review-annotations is-earlier">
      <summary>{plural(earlier.length, 'earlier request')}, already handled</summary>
      {earlier.map((annotation) => <div key={annotation.id} className="review-history">
        <p>{annotation.text}</p>
        <p className="review-hint">{annotation.disposition} on build {short(annotation.assessment?.candidate ?? annotation.candidate)}
          {annotation.assessment ? `: ${annotation.assessment.proof}` : ''}</p>
      </div>)}
    </details>}
    {record && !changing ? <div className="review-recorded">
      <h3>Your verdict</h3>
      <p><strong>{acceptedHere.length ? 'Accepted with differences' : 'Looks right'}</strong>
        {record.by ? ` · ${record.by}` : ''}{record.when ? `, ${when(record.when)}` : ''}</p>
      {acceptedHere.length > 0 && <ul>{acceptedHere.map((item) => <li key={item.id}>{item.text}: {item.assessment?.proof}</li>)}</ul>}
      <button type="button" className="review-quiet" onClick={() => setChanging(true)}>Change verdict</button>
    </div> : <fieldset className="review-verdict">
      <legend>Your verdict</legend>
      <div className="review-choices">
        {([['right', 'Looks right', 'Matches the design and the specification.'],
          ['changes', 'Needs changes', 'Saved as an open request for the next build.'],
          ['accept', 'Accept a difference', 'It differs, but the difference is fine.']] as const).map(([value, label, hint]) =>
          <label key={value} className="review-choice"><input type="radio" name={`${variant.id}-verdict`} value={value}
            checked={verdict === value} onChange={() => setVerdict(value)} /><span><strong>{label}</strong><span>{hint}</span></span></label>)}
      </div>
      {verdict && verdict !== 'right' && <div className="review-compose">
        <label className="review-field">What did you see, and where? <textarea value={note} placeholder="For example: the menu covers the button at 375 px"
          onChange={(event) => setNote(event.target.value)} /></label>
        <div className="review-row">
          <button type="button" className="review-quiet" disabled={!exists} aria-pressed={selecting} onClick={() => setSelecting(!selecting)}>
            <Icon name="point" />Select annotation point</button>
          {point && !selecting && <span className="review-hint">Point set at {Math.round(point.x * 100)}%, {Math.round(point.y * 100)}%</span>}
        </div>
        {verdict === 'accept' && <label className="review-field">Why is the difference acceptable?
          <input value={reason} onChange={(event) => setReason(event.target.value)} /></label>}
      </div>}
      <ActionButton id={`${variant.id}-save`} primary blocked={Boolean(saveReason)} reason={saveReason} onAct={() => void save()}>
        Save verdict and continue</ActionButton>
    </fieldset>}
  </section>;
}

function HumanTest({ check, review, designer, action, position, total, onDone }: {
  check: HumanCheck; review: Review; designer: string; action: Act; position: number; total: number;
  onDone: (latest: Review | null) => void;
}) {
  const result = humanResult(check, review);
  const [changing, setChanging] = useState(false);
  const [verdict, setVerdict] = useState<'pass' | 'fail'>();
  const [notes, setNotes] = useState('');
  const [browser, setBrowser] = useState(() => {
    const agent = navigator.userAgent;
    const match = /(Edg|Firefox|Chrome|Version)\/(\d+)/.exec(agent);
    const name = match?.[1] === 'Edg' ? 'Edge' : match?.[1] === 'Version' ? 'Safari' : match?.[1] ?? '';
    return name ? `${name} ${match?.[2]}` : '';
  });
  const [zoomMethod, setZoomMethod] = useState('');
  const [zoomSet, setZoomSet] = useState(false);
  const saveReason = !review.fresh ? 'The build is out of date.' : !designer.trim() ? 'Enter your name first.'
    : !verdict ? 'Choose a result first.' : !notes.trim() ? 'Describe what you checked and observed.'
      : check.zoom && verdict === 'pass' && (!zoomSet || !browser.trim() || !zoomMethod.trim())
        ? 'Confirm 200% page zoom, the browser and how you set it.' : undefined;
  return <section aria-label={check.title} className="review-test">
    <div className="review-test-head">
      <h2 tabIndex={-1}>{check.title}</h2>
      <p className="review-meta">Human check {humanChecks.indexOf(check) + 1} of {humanChecks.length} · test {position} of {total}
        {result && <span className={result.status === 'pass' ? 'review-done' : 'review-failed'}>
          <Icon name={result.status === 'pass' ? 'done' : 'open'} />{result.status === 'pass' ? 'Passed' : 'Needs changes'}</span>}</p>
    </div>
    <TaskBlock task={check.task} steps={check.steps} />
    <p className="review-stories">Stories: {review.variants.filter((item) => item.storyId && review.storyIds.includes(item.storyId)).map((item, index) =>
      <span key={item.id}>{index > 0 && ' · '}<a href={`/iframe.html?id=${item.storyId}&viewMode=story`} target="_blank" rel="noreferrer">{item.title}</a></span>)}</p>
    {result && review.fresh && !changing ? <div className="review-recorded">
      <h3>Your result</h3>
      <p><strong>{result.status === 'pass' ? 'Passes' : 'Needs changes'}</strong>{result.by ? ` · ${result.by}` : ''}</p>
      <p>{result.detail}</p>
      <button type="button" className="review-quiet" onClick={() => setChanging(true)}>Record again</button>
    </div> : <fieldset className="review-verdict">
      <legend>Your result</legend>
      <div className="review-choices">
        {([['pass', 'Passes', 'Works as specified.'], ['fail', 'Needs changes', 'Something does not work. Recording this pauses the journey until a fix plan is agreed.']] as const)
          .map(([value, label, hint]) => <label key={value} className="review-choice"><input type="radio" name={`${check.id}-verdict`} value={value}
            checked={verdict === value} onChange={() => setVerdict(value)} /><span><strong>{label}</strong><span>{hint}</span></span></label>)}
      </div>
      <label className="review-field">What did you check and observe? <textarea value={notes} onChange={(event) => setNotes(event.target.value)} /></label>
      {check.zoom && <div className="review-zoom">
        <label className="review-check"><input type="checkbox" checked={zoomSet} onChange={(event) => setZoomSet(event.target.checked)} />My browser page zoom was at 200%</label>
        <div className="review-row"><label className="review-field">Browser <input value={browser} onChange={(event) => setBrowser(event.target.value)} /></label>
        <label className="review-field">How did you set it? <input value={zoomMethod} placeholder="e.g. Cmd + four times"
          onChange={(event) => setZoomMethod(event.target.value)} /></label></div>
      </div>}
      <ActionButton id={`${check.id}-save`} primary blocked={Boolean(saveReason)} reason={saveReason} onAct={async () => {
        const latest = await action('human-check', { id: check.id, verdict, notes,
          ...(check.zoom ? { browserZoom: zoomSet ? 200 : undefined, browser, zoomMethod } : {}) });
        if (latest) onDone(latest);
      }}>Save result and continue</ActionButton>
    </fieldset>}
  </section>;
}

function Summary({ review, go, approve }: { review: Review; go: (key: string) => void; approve: ReactNode }) {
  const rows = [
    ...review.variants.map((variant) => {
      const progress = variantProgress(variant, review);
      const record = review.reviewed.find((item) => item.variant === variant.id);
      const accepted = review.annotations.filter((item) => item.variant === variant.id && item.disposition === 'accepted' &&
        item.assessment?.candidate === review.candidate);
      const open = review.annotations.filter((item) => item.variant === variant.id && item.disposition === 'unresolved');
      return { key: `variant:${variant.id}`, title: variant.title, done: progress === 'done',
        result: progress === 'done' ? (accepted.length ? 'Accepted with differences' : 'Looks right')
          : progress === 'open' ? 'Needs changes' : progress === 'blocked' ? 'No working story' : 'Not reviewed yet',
        by: record?.by ?? '', note: [...accepted.map((item) => `${item.text}: ${item.assessment?.proof}`), ...open.map((item) => item.text)].join(' · ') };
    }),
    ...humanChecks.map((check) => {
      const result = humanResult(check, review);
      const progress = humanProgress(check, review);
      return { key: `human:${check.id}`, title: check.title, done: progress === 'done',
        result: !result ? 'Not recorded yet' : !review.fresh ? 'Check again (earlier build)' : result.status === 'pass' ? 'Passes' : 'Needs changes',
        by: result?.by ?? '', note: result?.detail ?? '' };
    }),
  ];
  const general = review.gaps.filter((gap) => !/^(Review variant|Missing interactive story): /.test(gap) &&
    gap !== 'Resolve or accept requested designer changes.').map((gap) => tasksFrom({ ...review, gaps: [gap] })[0].text);
  const done = rows.filter((row) => row.done).length;
  return <section aria-label="Summary and approval" className="review-test">
    <div className="review-test-head"><h2 tabIndex={-1}>Summary and approval</h2>
      <p className="review-meta">{done} of {plural(rows.length, 'test')} done · build {short(review.candidate)}</p></div>
    <div className="review-evidence-wrap"><table className="review-evidence">
      <thead><tr><th scope="col">Test</th><th scope="col">Result</th><th scope="col">By</th><th scope="col">Notes</th></tr></thead>
      <tbody>{rows.map((row) => <tr key={row.key} className={row.done ? 'is-done' : 'is-open'}>
        <th scope="row"><button type="button" className="review-link" onClick={() => go(row.key)}>{row.title}</button></th>
        <td>{row.result}</td><td>{row.by}</td><td>{row.note}</td></tr>)}</tbody>
    </table></div>
    {general.length > 0 && <div><h3>Before you approve</h3><ul className="review-tasks">{general.map((text) => <li key={text}>{text}</li>)}</ul></div>}
    <div className="review-approval">
      <h3>Final approval</h3>
      {review.approval ? <p>Approved by {review.approval.by}, {when(review.approval.when)}, for build {short(review.candidate)}.</p>
        : <p>Approve once every variant has a verdict. Approval applies only to this exact build; if the build changes, every verdict is needed again.</p>}
      {approve}
    </div>
  </section>;
}

function AnnotationReview({ annotation, variant, designer, action, candidate }: {
  annotation: Annotation; variant: string; designer: string; action: Act; candidate: string | null;
}) {
  const [reason, setReason] = useState('');
  const [figmaComment, setFigmaComment] = useState(annotation.figmaComment ?? '');
  const blockedReason = !designer.trim() ? 'Enter your name first.' : !reason.trim() ? 'Say why first.' : undefined;
  return <div className={`review-annotation is-${annotation.disposition}`}>
    <p className="review-annotation-text">{annotation.text}</p>
    <p className="review-annotation-meta">
      <span className="review-chip"><span className="review-visually-hidden">Status: </span>{annotation.disposition}</span>
      {annotation.by && <span>by {annotation.by}</span>}
      {annotation.candidate !== candidate && <span>raised on build {short(annotation.candidate)}</span>}
      {annotation.coordinates && <span>Preview point: {Math.round(annotation.coordinates.x * 100)}%, {Math.round(annotation.coordinates.y * 100)}%</span>}
    </p>
    <div className="review-row">
      <label className="review-field">Why? (saved with your decision) <input value={reason} onChange={(event) => setReason(event.target.value)} /></label>
      <label className="review-field">Link to a Figma comment (optional) <input type="url" value={figmaComment} onChange={(event) => setFigmaComment(event.target.value)} /></label>
    </div>
    <div className="review-row">
      {(['fixed', 'accepted', 'unresolved'] as const).map((disposition) =>
        <ActionButton key={disposition} id={`${annotation.id}-${disposition}`} blocked={Boolean(blockedReason)}
          reason={disposition === 'fixed' ? blockedReason : undefined}
          onAct={() => void action('annotation-disposition', {
            variant, id: annotation.id, disposition, proof: reason,
            verified: disposition === 'fixed', ...(figmaComment ? { figmaComment } : {}),
          })}>{disposition === 'accepted' ? 'Accept as it is' : disposition === 'fixed' ? 'Fixed, I checked it' : 'Still needs work'}</ActionButton>)}
    </div>
  </div>;
}

function Comparison({ variant, candidate, captured }: { variant: Variant; candidate: string | null; captured: string }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [message, setMessage] = useState('Preparing optional visual difference...');
  const reference = `/__component-journey/render?variant=${variant.id}&candidate=${candidate}&kind=reference`;
  useEffect(() => {
    let cancelled = false;
    const load = (source: string) => new Promise<HTMLImageElement>((resolve, reject) => {
      const image = new Image();
      image.onload = () => resolve(image);
      image.onerror = () => reject(new Error('Comparison image unavailable; compare manually and record findings.'));
      image.src = source;
    });
    void Promise.all([load(reference), load(`/__component-journey/render?variant=${variant.id}&candidate=${candidate}&kind=candidate&t=${captured}`)])
      .then(([design, render]) => {
        if (cancelled || !canvas.current) return;
        if (design.width !== render.width || design.height !== render.height) {
          setMessage('Image dimensions differ. Recapture at matching dimensions or compare manually; pixel diff is unavailable.');
          return;
        }
        const target = canvas.current;
        target.width = design.width;
        target.height = design.height;
        const context = target.getContext('2d');
        if (!context) throw new Error('Canvas comparison is unavailable; compare manually.');
        context.drawImage(design, 0, 0);
        const pixels = context.getImageData(0, 0, target.width, target.height);
        context.drawImage(render, 0, 0);
        const current = context.getImageData(0, 0, target.width, target.height);
        let changed = 0;
        for (let i = 0; i < pixels.data.length; i += 4) {
          const differs = [0, 1, 2, 3].some((channel) => pixels.data[i + channel] !== current.data[i + channel]);
          if (differs) changed += 1;
          pixels.data[i] = differs ? 180 : 240;
          pixels.data[i + 1] = differs ? 30 : 240;
          pixels.data[i + 2] = differs ? 70 : 240;
          pixels.data[i + 3] = 255;
        }
        context.putImageData(pixels, 0, 0);
        setMessage(`${changed} differing pixels. Assistance only, not designer approval or proof of parity.`);
      }).catch((failure: unknown) => {
        if (!cancelled) setMessage(failure instanceof Error ? failure.message : 'Comparison failed; compare manually.');
      });
    return () => { cancelled = true; };
  }, [reference, variant.id, candidate, captured]);
  return <div>
    <img src={reference} alt={`${variant.title} reference render`} />
    <canvas ref={canvas} role="img" aria-label={`${variant.title} optional pixel diff`} />
    <p className="review-hint">{message}</p>
  </div>;
}
