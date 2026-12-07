---
name: ds-component-build
description: Build a design-system component in code from its approved CRD (Component Reference Document), with a designer review gallery in Storybook. Use after a CRD is designed and ready for dev, to check the gate, register the CRD's requirements, implement and test them, review the exact candidate with the designer and write decisions back to the CRD.
user-invocable: true
argument-hint: "[init|gate|specify|build|review|status|resume|handoff] [component]"
---

# Build a component from its CRD

Build one component per journey from its CRD (`docs/crd/{Name}_CRD.md`). The CRD is the contract: only its numbered statements (F, S, B, C, A, I) are requirements. Figma governs appearance, the CRD governs behaviour. Read `.claude/CLAUDE.kit.md` and `.claude/design-system.config.md` first; they hold the rules and paths this skill relies on.

## Where this fits

This skill is the build half of the workflow. The rest is the kit's skills, installed beside it:

1. `ds-setup` fills `.claude/design-system.config.md` for the repository and its Figma files.
2. `ds-crd-write` interviews the designer and writes the CRD. `ds-crd-review` gives a second opinion.
3. `ds-design-component` designs the component in Figma from the CRD, or from the designer's concept draft.
4. `ds-ticket` (installed with this skill) drafts the tickets from the CRD and the design.
5. **This skill** builds, tests and reviews the component in code.
6. `ds-crd-update` amends a CRD after the component has shipped.

If the person has no CRD, hand over to `ds-crd-write`. If the CRD has no Figma design yet, hand over to `ds-design-component`. Never write or edit a CRD yourself from here.

## Kit rules this skill follows

- **The designer holds every role** (owner, designer, publisher, ready-for-dev awarder). Where the skill pauses for approval, ask the designer directly. Record roles with `roles`, giving the same name twice.
- **Ask in the kit's order:** show findings as plain text, end the turn with "N questions. Shall we start the interview?", then one question at a time, recommended option first.
- **Never edit a `ds-*` skill, `crd-how-to.md`, `crd-template.md` or `design-foundations.md`** from here. Propose the change to the skill owners.
- **Never touch CRD sections 1, 2 or 4.** A wrong or missing rule is a decision for the designer, made in the CRD first. This skill writes only section 3, `status.implementation` and `last_updated`.
- **Only what exists now counts.** Never mention or restore anything deleted.
- **No tracker, no branches.** Commit straight to `main` once a piece of work is agreed, with a short plain message, and ask before pushing. Explain commit and push in one line the first time.
- **Every new or changed token is the designer's call** (config § Paths → `token_conventions`): recommend a tier and name with the reason, let the designer decide and record the reason in the CRD's Design decisions after they decide. Never invent a token.

The helper scripts are in `scripts/`; run them with `node` from the project root. The journey record lives in `.journey/{crd-id}/component-journey.json`, written by `journey.mjs` (see [the journey record](reference/record.md)). Read its status before each stage and after each change. Resolve blockers instead of skipping them.

## 0. Environment

Before anything else, check the environment and report what is missing in plain words. Run `ds-component-build doctor` if the package is available (from a clone: `node bin/ds-component-build.mjs doctor`), or check by hand:

- `.claude/design-system.config.md` exists and the values this skill reads are filled in (config § Paths, § Sources, § Figma, § Accessibility). Where one is empty, ask; if the config is mostly empty, hand over to `ds-setup`.
- The Figma file in the CRD's `figma` link answers: read its frame with the Figma tools. A failed read stops the journey: ask the designer for access, or for the right link.
- The token and icon packages named in config § Sources are installed in the project, and Storybook and `@playwright/test` are present.
- `COMPONENTS.md` exists or the conventions can be found (see handover).

Do not install anything silently; explain what is missing and ask.

## 1. Gate

Run `node scripts/crd.mjs gate docs/crd/{Name}_CRD.md`. The gate is computed, never stored. It needs `lifecycle: active`, `requirements` and `design_specs` complete, no `[open]` marker in section 1, and every open question closed or marked `deferred: [reason]`. The one part nothing can infer is the design review: ask the designer whether a designer has checked the CRD against the Figma set, and pass `--design-review-held` only when they confirm.

If the gate blocks, stop and report the blockers. Do not guess, build around them or edit the CRD yourself. Closing a question is the designer's decision (and the MDS owners' where the question names them).

## 2. Handover

Start the journey: `journey.mjs start` with the CRD's `figma` link and a one-line need, and record roles. Read the linked frame through Figma MCP and summarize states, properties, tokens and responsive behaviour. If Figma and the CRD disagree on a fact, flag it; do not pick one. Precedence is Figma for visuals, then the CRD for behaviour, accessibility and rules, then the project's code conventions, then the built API.

Check the component folder and the Storybook for an existing or overlapping component: reuse or extend rather than duplicate. Find how this project builds components with [component conventions](reference/component-conventions.md): read `COMPONENTS.md` if it exists and three or four representative components, and record the examples you will follow in the journey record. If conventions are missing or stale, offer `init`. Take token and icon packages from config § Sources. Icons come from the design-system icon package; use [icon handover](reference/icons.md) to inventory each UI icon, or record verified absence. A missing icon stops the build until the designer adds it.

For `init` (no CRD yet, or a project that needs its toolchain), use [project initialization](reference/init.md). Never run it silently.

## 3. Specify and approve

1. Run `crd.mjs extract docs/crd/{Name}_CRD.md --root .`. It prints the `artifacts`, `requirements` and `scenarioLevels` for `journey.mjs specify`, one scenario per statement, grouped by concern. Add `artifactRoot: "../.."`. Default levels: `[review]` statements are `human`, states, behaviour and accessibility are `browser`, the rest `unit`. Raise or change a level only with a reason; focus, positioning, layout, overflow and animation are never `unit`.
2. Register the variants the designer will review from the CRD's Properties in Figma table (see [designer review](reference/designer-review.md)): stable IDs, interactive story IDs, dedicated Figma links, and for each a `task`, `steps` and the CRD IDs it demonstrates.
3. Draft a test for every non-`[review]` statement before building: the test name starts with the statement ID (`F6 applies changes only on Apply`) and states its assertion; skip it until implemented. A statement that cannot become a concrete assertion is an open question for the designer, not a test to fake.
4. Present the specification and test drafts in plain language and ask the designer to approve (`approve-spec`). The approval covers the CRD's sections 1 and 2. Editing either invalidates it (confirm wording-only fixes with `approve-clarification`); section 3 notes, `status.implementation` and `last_updated` do not.

## 4. Build and check

Verify approval still applies. Build in the component folder following the conventions and examples recorded at handover: existing components, stories and tests come first. Bind **alias** tokens from the token package, never `core`; spacing, radius, type and colour all come from tokens, never raw numbers. Icons come from the icon package. Meet the accessibility standard in config and the CRD's A statements.

Do a **dev review** first: is every statement buildable and testable, and does anything conflict with existing code or the API? Report conflicts to the designer, not into the code. Record choices as `crd.mjs write-back <crd> --decision "..."` (research, patterns, precedents, one line plus why) and anything done differently from the design or the CRD as `--deviation "..."`. Deviations are flagged to the designer, never buried. Set `--status-implementation in_progress` when work starts.

**Write the stories and the llm-readable file with the component.** Stories are the documentation consumers browse; the llm-readable file is what AI assistants read to reuse the component correctly. Where the project keeps one (Prism: `{Name}.llm.json` next to the component, validated by its package build; `COMPONENTS.md` names the location and format), draft it with `node scripts/llm.mjs draft <crd> --component <file.tsx> --package <name> --out <file>`: props, options and the import come from the TypeScript code, purpose, usage, gotchas, accessibility and related components from the CRD. Review every line, write real examples from the stories (the project's build compiles them), reword any CRD numbers that remain, and run `node scripts/llm.mjs check <crd> --component <file.tsx> --file <file> --index <index.ts>` until it passes. Add the file to the candidate. If the project has no such file, ask before inventing a format.

Run `crd.mjs tests <crd> --dir <unit tests> --dir <browser tests>` to see which statement IDs no test cites. Identify the release-affecting candidate with `journey.mjs candidate` (set `root` to the project root), run every build that rewrites output first, then run the checks and record each real result. A failed check stops work: report the results, propose a bounded recovery plan and wait for the designer's authorization. Stop again on a new failure or scope change. If design or requirements must change, stop; the CRD changes first.

## 5. Review

Use [the evidence baseline](reference/evidence.md). Start the review gallery (`scripts/preview.mjs`, see [designer review](reference/designer-review.md)) and keep it available. The designer works through one test at a time with the Figma frame beside the story, then the four human checks, then records final approval for the exact candidate. `[review]` statements are judged here, not by tests. A change to code, tests or configuration creates a new candidate and invalidates the review.

Present a short summary: stage, preview, coverage by statement ID, results, missing evidence, next decision. Missing, failing or invalidated evidence blocks a ready verdict. Run `approve-evidence` only after the designer attests to the tests and evidence for the current candidate.

## 6. Ready and handoff

A component is ready when every item below is true. Check each; do not mark it ready on a feeling.

1. `journey.mjs status` is ready: every statement and baseline has current evidence, and the designer's review and final approval cover this exact candidate.
2. The designer has recorded the release decision (`decision`).
3. The llm-readable file passes `llm.mjs check` (where the project has one), and every deviation is recorded in CRD section 3 and flagged to the designer.
4. Set `status.implementation` to `complete` with `crd.mjs write-back`, after steps 1 to 3.

Then offer, and do only what the designer confirms:

- **Tickets.** With `ds-ticket`, move the develop item to the next stage (config § Tracker stages) and add the evidence summary as a comment: checks recorded, review approved, deviations flagged. Never mark `done`.
- **The CRD and Figma.** Do not change `lifecycle`, `version` or `docs_site`, and do not set Figma status symbols: propose them to the designer, who owns them.
- **Git.** Summarize the candidate, the approved CRD, the evidence, the deviations and the remaining concerns. Ask before committing and before pushing; commit the component, its stories, tests, llm-readable file and the CRD update together with a short message. The helper's verdict is advisory and does not prevent release.

## Status and resume

Read the saved record, compare the current CRD, candidate and evidence inputs, and recheck the Figma reference. Explain failed, missing and stale evidence. Never silently restore a ready status. If the component cannot be identified, ask which one.

## Updating and retiring

A shipped component changes through a CRD amendment, and retirement follows `lifecycle: deprecated`. Follow [component change intents](reference/component-changes.md); the gate and write-back rules above still apply.
