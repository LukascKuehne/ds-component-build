---
name: ds-component-build
description: Build a design-system component in code from its CRD (Component Reference Document) once it is ready for dev, with a designer review gallery in Storybook. Use after the CRD and the Figma design exist, to check ready for dev, record the design review, register the requirements, implement and test them, write the llm-readable file, review the exact candidate with the designer and mark the component built.
user-invocable: true
argument-hint: "[init|ready|specify|build|review|built|status|resume] [component]"
---

# Build a component from its CRD

Build one component per journey from its CRD (`docs/crd/{Name}_CRD.md`). The CRD is the contract: only its numbered statements (F, S, B, C, A, I) are requirements. Figma governs appearance, the CRD governs behaviour. Read `.claude/CLAUDE.kit.md` and `.claude/design-system.config.md` first; they hold the rules and paths this skill relies on.

## Where this fits

One flow, one owner per step, one hand-off file between steps. The kit's skills are installed beside this one.

| Step | Owner | Hands over |
| --- | --- | --- |
| Setup | `ds-setup`, then this skill's environment check | The config, including § Sources and § Tracker |
| Raise the tickets | `ds-ticket` | The container and its work items, when work starts |
| Sketch and interview | the designer, `ds-crd-write` | A CRD with its requirements complete |
| Design | `ds-design-component` | The Figma set; `design_specs` complete |
| Ready for dev | **this skill**, § 1 | The design review recorded; the develop item at `ready_for_dev` |
| Build | **this skill**, § 2 to 4 | Code, stories, tests, the llm-readable file; the candidate and its evidence |
| Review | the designer, in the gallery (§ 5) | Verdicts and one approval for the exact candidate |
| Built | **this skill** (§ 6), with `ds-ticket` | `lifecycle: built`, the version bump, the items moved forward, the commit |

If the person has no CRD, hand over to `ds-crd-write`; if it has no Figma design yet, to `ds-design-component`. Never write sections 1, 2 or 4 of a CRD yourself.

## Kit rules this skill follows

- **The designer holds every role** (owner, designer, publisher, ready-for-dev awarder). Where the skill pauses for approval, ask the designer directly. Record roles with `roles`, giving the same name twice.
- **Ask in the kit's order:** show findings as plain text, end the turn with "N questions. Shall we start the interview?", then one question at a time, recommended option first.
- **Never edit a `ds-*` skill, `crd-how-to.md`, `crd-template.md` or `design-foundations.md`** from here. Propose the change to the skill owners.
- **The CRD:** this skill writes section 3, `status.implementation`, `last_updated`, and in § 6 `lifecycle: built` and the version, as the kit's how-to makes those the machine's job. Sections 1, 2 and 4 are the designer's: a wrong or missing rule goes back through `ds-crd-update`, then a new approval.
- **Only what exists now counts.** Never mention or restore anything deleted.
- **Branches follow config § Repo → `direct_push`.** Commit once a piece of work is agreed, with a short plain message, and ask before pushing. Explain commit and push in one line the first time.
- **Tickets follow the repository's `CLAUDE.md`.** Where it carries the kit additions ([kit additions](reference/kit-additions.md)) and config § Tracker is filled in, hand ticket steps to `ds-ticket`; otherwise skip them, as the starter says.
- **Every new or changed token is the designer's call** (config § Paths → `token_conventions`): recommend a tier and name with the reason, let the designer decide and record the reason in the CRD's Design decisions after they decide. Never invent a token.

The helper scripts are in `scripts/`; run them with `node` from the project root. The journey record lives in `.journey/{crd-id}/component-journey.json`, written by `journey.mjs` (see [the journey record](reference/record.md)). Read its status before each stage and after each change. Resolve blockers instead of skipping them.

## 0. Environment

Before anything else, check the environment and report what is missing in plain words. Run `ds-component-build doctor` if the package is available (from a clone: `node bin/ds-component-build.mjs doctor`), or check by hand:

- `.claude/design-system.config.md` exists and the values this skill reads are filled in: § Paths, § Sources (the components, tokens and icons packages), § Figma and § Accessibility. Where one is empty, ask; if the config is mostly empty, hand over to `ds-setup`.
- The repository's `CLAUDE.md` carries the [kit additions](reference/kit-additions.md). If not, show the block and ask before adding it.
- `design-foundations.md` has the table of Figma tokens to code (§ Code tokens). Without it, every build rediscovers the mapping: propose the table to the designer.
- The Figma file in the CRD's `figma` link answers: read its frame with the Figma tools. A failed read stops the journey: ask the designer for access, or for the right link.
- The packages named in config § Sources are installed in the project, and Storybook and `@playwright/test` are present.
- `COMPONENTS.md` exists, or the conventions can be found (see handover).

Do not install anything silently; explain what is missing and ask.

## 1. Ready for dev

Ready for dev is computed, never stored. It needs `lifecycle: active`, `requirements` and `design_specs` complete, no `[open]` marker in section 1, every open question closed or marked `deferred: [reason]`, and a design review: a designer has checked the CRD against the Figma set.

1. Start the journey if it does not exist: create `.journey/{crd-id}/`, then `journey.mjs start` with the CRD's `figma` link and a one-line need, and record roles.
2. Ask the designer whether the design review has been held. Only on their yes, record it: `journey.mjs design-review` with `{by, held: true, crd: "docs/crd/{Name}_CRD.md", artifactRoot: "../.."}`. The record is bound to sections 1 and 2; any later change to them makes it stale.
3. Run `node scripts/crd.mjs gate docs/crd/{Name}_CRD.md --journey .journey/{crd-id}`.
4. Check the review variants have frames: `node scripts/crd.mjs variants docs/crd/{Name}_CRD.md` proposes them from the Properties table. Find each in the Figma set. A variant flagged `checkFrame` without a frame is either designed now (`ds-design-component`) or reviewed against the CRD only, with the designer's reason. Decide it here, not during the build.

If anything blocks, stop and report it. Do not guess, build around it or edit the CRD yourself. Closing a question is the designer's decision (and the MDS owners' where the question names them).

When it passes, and tickets are in use: `ds-ticket` moves the container and the develop item to `ready_for_dev` (`tickets.mjs stages <crd> --ready-for-dev`, forward moves only, after the designer's yes).

## 2. Handover

Read the linked frame through Figma MCP and summarize states, properties, tokens and responsive behaviour. If Figma and the CRD disagree on a fact, flag it; do not pick one. Precedence is Figma for visuals, then the CRD for behaviour, accessibility and rules, then the project's code conventions, then the built API. Map every token through `design-foundations.md` § Code tokens.

Check the component folder and the Storybook for an existing or overlapping component: reuse or extend rather than duplicate. Find how this project builds components with [component conventions](reference/component-conventions.md): read `COMPONENTS.md` if it exists and three or four representative components, and record the examples you will follow in the journey record. If conventions are missing or stale, offer `init`. Take the components, token and icon packages from config § Sources. Use [icon handover](reference/icons.md) to inventory each UI icon, or record verified absence. A missing icon stops the build until the designer adds it.

For `init` (no CRD yet, or a project that needs its toolchain), use [project initialization](reference/init.md). Never run it silently.

## 3. Specify and approve

1. Run `crd.mjs extract docs/crd/{Name}_CRD.md --root .`. It prints the `artifacts`, `requirements` and `scenarioLevels` for `journey.mjs specify`, one scenario per statement, grouped by concern. Add `artifactRoot: "../.."`. Default levels: `[review]` statements are `human`, states, behaviour and accessibility are `browser`, the rest `unit`. Raise or change a level only with a reason; focus, positioning, layout, overflow and animation are never `unit`.
2. Register the variants decided in § 1 (`crd.mjs variants` proposed them from the Properties table; see [designer review](reference/designer-review.md)): stable IDs, interactive story IDs, the Figma node link of each frame (or the agreed CRD-only reason), and for each a `task`, `steps` and the CRD IDs it demonstrates, so the gallery tells the designer what to test and how.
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

**Feedback loops.** Each "needs changes" request is one of two kinds; say which before acting:

- **The code does not match the CRD or the design:** fix it, record a new candidate (§ 4), and the designer reviews every variant again.
- **The rule itself is wrong or missing:** stop. The CRD changes first through `ds-crd-update` (and the design through `ds-design-component` when it is visual). That invalidates the approval and possibly the design review: run § 1 again, register the variants again, get a new approval, then fix the code and add a test for the new or corrected statement.

## 6. Built

The component is built when every item below is true. Check each; do not mark it on a feeling.

1. `journey.mjs status` is ready: every statement and baseline has current evidence, and the designer's review and final approval cover this exact candidate.
2. The designer has recorded the release decision (`decision`).
3. The llm-readable file passes `llm.mjs check` (where the project has one), and every deviation is recorded in CRD section 3 and flagged to the designer.

Then, in the same commit or pull request that lands the component:

- **The CRD:** `crd.mjs write-back <crd> --built` sets `lifecycle: built`, `status.implementation: complete` and bumps the version once (minor before 1.0, patch after: crd-how-to § Versioning; one bump per pull request). The kit makes these the machine's job when the component lands.
- **Tickets**, when in use: `tickets.mjs stages <crd> --released` gives the stages; `ds-ticket` proposes the forward moves (develop item to `in_review` with the pull request, `verify` on merge, never `done`) and adds the evidence summary as a comment. The designer confirms each.
- **Figma:** the page's status symbols stay with the people named in config § Roles. Remind the designer; never set them.
- **Git:** summarize the candidate, the approved CRD, the evidence, the deviations and the remaining concerns. Ask before committing and before pushing; commit the component, its stories, tests, llm-readable file, the journey record and the CRD update together. The helper's verdict is advisory and does not prevent release.

## Status and resume

Read the saved record, compare the current CRD, candidate and evidence inputs, and recheck the Figma reference. Explain failed, missing and stale evidence. Never silently restore a ready status. If the component cannot be identified, ask which one.

## Updating and retiring

A shipped component changes through a CRD amendment, and retirement follows `lifecycle: deprecated`. Follow [component change intents](reference/component-changes.md); the gate and write-back rules above still apply.
