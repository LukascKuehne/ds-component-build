# Designer review

## Register approved scope

Add a nonempty `variants` list to `specify`, matching the approved CRD (the variant axes in its Properties in Figma table). Each entry has:

- `id`: unique lowercase slug.
- `title`: designer-facing state name.
- `storyId`: Storybook interactive story ID; missing stories are displayed and block approval.
- `reference`: HTTPS Figma node link for the dedicated frame.
- `referenceException` and `rationale`: `nearest-reference` (requires a Figma link) or `specification-only` (permits no link). Both need explicit designer acceptance.
- `referenceRender` (optional): a local raster image inside the change directory. It is fingerprinted; changing it requires renewed scope and approval.
- `task` (recommended): one sentence saying what the designer should confirm for this variant, in their language.
- `steps` (recommended): the numbered steps for how to test it: what to open, which states to trigger (hover, press, keys), which widths or zoom to try and what the right result looks like.
- `scenarios` (recommended): the `requirement/scenario` IDs this variant demonstrates; they must be registered requirements. The gallery lists them as the approved behavior the test covers.

Write these from the approved scenarios and the Figma frame, so each test says what and how to test. Without them the gallery shows generic default steps. They are part of the approved scope: changing them requires renewed approval.

Reapprove the specification if its variant list, references or requirements change. Include release-affecting component, story, styling, tests, configuration and dependency inputs in the candidate. Exclude `component-journey.json` and `.review-renders` because they are mutable review outputs.

## Start automatically at review entry

Run:

```
node <skill-dir>/scripts/preview.mjs --change <change-directory> --root <project-root> --port <available-port>
```

The project must already have its Storybook and Playwright dependencies. The launcher starts development Storybook bound to `127.0.0.1`, verifies the live index and candidate and prints the Designer Review URL. Open that URL using the available browser tool. Keep the service available while the designer reviews: use a long-lived owned execution handle, retain its handle, and stop that handle at review completion. A port conflict is an explicit failure: select another available port rather than stopping an unrelated preview.

The gallery polls for freshness, automatically uses Storybook's current development renders and checks project source/configuration/dependency and public-asset fingerprints as equivalent freshness evidence. Source coverage is not restricted to the component directories. Excluded: `node_modules`, `.git`, `.next`, `.cache`, `.turbo`, `.scratch`, `.impeccable`, `openspec`, `storybook-static`, `test-results`, `playwright-report`, `coverage`, `out` and the change directory itself. Generated package output such as `dist` is included, so run builds before recording the candidate. Keep journey notes, captures and presentations in `.scratch/` or outside the repository; writing them anywhere else during review makes it stale. A changed candidate, specification, reference render or preview source invalidates every reviewed variant and final approval. When preview sources changed, the review status names the changed paths (up to 50) under `invalidation`; the server keeps the per-file list in `.review-renders/preview-sources.json`. Reidentify the complete candidate, refresh the gallery, and review every variant again. Startup and refresh failures block review.

## Guide the review

The gallery presents one test at a time: every registered variant, then four human checks (visual review, 200% browser zoom, keyboard and focus, screen reader), then a summary. The list on the left shows each test's status; after a verdict is saved the gallery moves to the next open test. Blocked actions stay focusable and say why they are blocked. Previous and Next (or the `[` and `]` keys) move between tests; width and zoom stay the same across tests. Variants with a Figma link show the live Figma embed beside the preview (designers need to be signed in to Figma; an "Open the frame in Figma" link is always shown). Variants without a dedicated frame show the approved-specification note there instead. When side by side would shrink the preview below 75%, the frame moves below the preview. A slow story shows a loading overlay and, after 10 seconds, a link to open it in a new tab. Counters read "Variant x of n · test y of m" and "Human check x of 4 · test y of m". Stories keep their own focus so focus states can be judged; "Move keyboard focus into the preview" enters the story from the keyboard. When the build changes, the banner separates changed component files from other project files.

1. Enter the designer's name; the browser remembers it.
2. For each variant, use the interactive preview. It grows with the story's content. Set the available width (presets or field) and the zoom simulation: like real page zoom, the story's CSS viewport becomes available width ÷ zoom (640 CSS px at 200% of 1280) and is scaled back up, so breakpoints, wrapping and viewport-based positioning react. It is still labeled simulation: pixel density, `resolution` queries and sharpness stay at 100% (see `.scratch/component-journey-learnings/research/zoom-simulation.md`). Use the optional Figma frame beside the preview and the optional capture with pixel assistance. Screenshots and zero differing pixels are not approval or proof of parity.
3. Give one verdict per variant:
   - **Looks right** marks the variant reviewed (`review-variant`). Open requests must be resolved and any reference exception accepted first.
   - **Needs changes** saves the feedback ("What did you see, and where?"), optionally with a point on the preview, as an unresolved request (`annotate`).

   A saved verdict is shown read-only; "Change verdict" reopens it. A recorded human check offers "Record again".
   - **Accept a difference** saves the note, accepts it with the designer's reason (`annotation-disposition: accepted`) and marks the variant reviewed.
4. Open requests from earlier candidates appear on their variant. Confirm a verified fix, accept the difference or reopen it, each with a reason. Requests already handled stay as collapsed history. Code changes require a new candidate and every verdict again. When a finding exposes a missing or wrong rule, change the specification first and get it approved before fixing the code.
5. For each human check, follow the instructions, open the stories in a new tab, and record a result with what was checked and observed. The 200% zoom check also needs the browser, how real page zoom was set and a confirmation that it was at 200%. A result is recorded as a designer `check` (`method: human`, `level: human`) for the current candidate; a failing result stops the journey until a recovery plan is authorized. Checks recorded outside the gallery for the same evidence category count as done.
6. The summary shows an evidence table (test, result, by, notes), a "Before you approve" list of what is left and a Final approval section. The approve button lives only there. Give one final approval with Approve all variants only when all variants are covered. The saved approval includes designer, time, candidate, variants, references/exceptions and accepted differences. It does not approve the owner's evidence or release decision.

## Public helper actions

All mutations require the exact current `candidate` fingerprint. Run them through the journey CLI described in [record](record.md).

- `review-status`: no data; returns freshness, variants, current progress, captures, final approval, blockers, retained annotations and, after a source change, `invalidation: {reason, paths, more?, when}`.
- `preview-ready`: `{candidate, url, storyIds, proof, sourceFingerprint?, changedPaths?}`. Records actual localhost/index/source verification. The review middleware supplies this automatically.
- `capture-ready`: `{candidate, variant, path, width}`. Records an existing local candidate render; the middleware normally captures it with Playwright first.
- `annotate`: `{candidate, variant, by, text, coordinates?: {x, y}}`. Coordinates are normalized between 0 and 1. New feedback invalidates that variant's completion and final approval.
- `annotation-disposition`: `{candidate, variant, id, by, disposition, proof, verified?, figmaComment?}`. Disposition is `unresolved`, `fixed` (requires `verified: true`) or `accepted`. Figma comment links must be HTTPS on Figma. Changing a disposition requires the variant to be marked reviewed again.
- `review-variant`: `{candidate, variant, by, referenceAccepted?}`. Requires a current verified story and no unresolved feedback; reference exceptions require `referenceAccepted: true`. This is the designer's explicit manual-review attestation.
- `approve-review`: `{candidate, by, approved: true}`. Requires complete preview coverage, every variant reviewed and resolved requested changes.
- `human-check` (gallery endpoint only): `{candidate, id, verdict: "pass" | "fail", notes, by, browserZoom?, browser?, zoomMethod?}`. `id` is `designer-visual-review`, `designer-zoom`, `designer-keyboard` or `designer-screen-reader`; the endpoint maps it to its evidence category and records a human designer `check` through the journey CLI. `review-status` returns the current candidate's human results as `humanChecks`.

The local endpoint only serves registered raster images and whitelisted review mutations, with localhost host/origin checks and bounded JSON requests. Notes are saved only after persistence succeeds; storage errors must be resolved rather than reported as successful saves.
