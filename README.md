# ds-component-build

A Claude Code skill that builds one design-system component in code from its **CRD** (Component Reference Document), plus a Storybook **designer review gallery** where the designer checks the real component one test at a time. It is made for repositories built with the CRD design-system workflow kit, such as [mm-design-system](https://github.com/LukascKuehne/mm-design-system).

## How it works

1. **Gate.** The skill refuses to build until the CRD is ready for dev: `lifecycle: active`, `requirements` and `design_specs` complete, no `[open]` markers, every open question closed or deferred, and the designer confirms the design review.
2. **Specify.** Each numbered CRD statement (F, S, B, C, A, I) becomes one scenario with a test level. The designer approves the specification once.
3. **Build.** The agent implements the component, binds alias tokens, and names every test after the statement ID it verifies (`F6 applies changes only on Apply`). `[review]` statements are judged by the designer instead of by tests.
4. **Review.** The designer works through one test at a time in Storybook: a task per test, the live Figma frame beside the preview, width and zoom simulation, a verdict per test, four human checks, and one final approval bound to the exact build.
5. **Hand off.** The skill writes only CRD section 3 (implementation decisions, deviations), `status.implementation` and `last_updated`. It never touches sections 1, 2 or 4, `lifecycle` or `version`.

Approvals and evidence live in `.journey/{crd-id}/component-journey.json`. Any later change to the CRD or the build invalidates them.

## Requirements

- Node.js 20+
- A Storybook project (`@storybook/react-vite`)
- `@playwright/test` with Chromium, for comparison screenshots and the browser tests
- A CRD repository following the kit's layout (`docs/crd/`, `.claude/design-system.config.md`)

## Install

From the repository root:

```sh
npx ds-component-build install
```

| What | Where |
| --- | --- |
| The skill (`SKILL.md`, `scripts/`, `reference/`) | `.claude/skills/ds-component-build/` (change with `--skills-dir`) |
| The review gallery | `.storybook/review/` |

Then register the plugin in `.storybook/main.ts` (`ds-component-build snippet` prints the lines):

```ts
import { reviewPlugin } from '../.claude/skills/ds-component-build/scripts/review-server.mjs';

// stories: add './review/**/*.stories.tsx'
viteFinal: async (config) => {
  config.plugins = [...(config.plugins ?? []), reviewPlugin()];
  return config;
},
```

Check the setup with `npx ds-component-build doctor`.

## The CRD helper

`scripts/crd.mjs` does the CRD work so the agent never retypes it:

```sh
node .claude/skills/ds-component-build/scripts/crd.mjs gate docs/crd/Filter_Chip_CRD.md [--design-review-held]
node .claude/skills/ds-component-build/scripts/crd.mjs extract docs/crd/Filter_Chip_CRD.md --root .
node .claude/skills/ds-component-build/scripts/crd.mjs tests docs/crd/Filter_Chip_CRD.md --dir components
node .claude/skills/ds-component-build/scripts/crd.mjs write-back docs/crd/Filter_Chip_CRD.md --decision "..." --deviation "..." --status-implementation in_progress
```

`gate` and `tests` exit 1 with what is missing.

## Tests

`npm test` runs the skill logic, the CRD helper and the installer (no browser). To run the gallery's browser tests in a project:

```sh
npx ds-component-build install --with-tests --force
npx playwright test -c .claude/skills/ds-component-build/test/browser.config.mjs
```

This adds a fixture story to your Storybook; remove `.storybook/review/fixtures/` afterwards.

## Limits

- The Figma embed needs the designer signed in to Figma; "Open the frame in Figma" is always shown.
- Zoom simulation changes the story's CSS viewport (width ÷ zoom). It does not change pixel density, so the gallery also asks for a real browser-zoom check.
- The icon gate and `git`-based checks assume pnpm and a git repository.
- Storybook with React and Vite only.

## Licence

MIT. The engine is a fork of [component-journey](https://github.com/LukascKuehne/component-journey).
