# ds-component-build

The whole path from a component idea to a reviewed component, for Claude Code: the **CRD design-system workflow kit** (interview, CRD, Figma design) plus the **build**: tickets, code, tests, the llm-readable file and a Storybook **review gallery** where the designer checks the real component against Figma.

## The journey

| Step | Who does it | Skill |
| --- | --- | --- |
| Check the repository, the config and the Figma files | Claude | `ds-setup` (kit), then step 0 of `ds-component-build` |
| Give a first draft of the component in Figma | Designer | `ds-design-component` (kit) takes a concept |
| Interview until everything is clear; write the CRD | Claude and designer | `ds-crd-write` (kit); `ds-crd-review` for a second opinion |
| Design the component and its documentation in Figma | Claude and designer | `ds-design-component` (kit) |
| Draft the Jira tickets | Claude, designer confirms | `ds-ticket` |
| Build the component (tsx, css), stories and tests from the CRD and `COMPONENTS.md` | Claude | `ds-component-build` |
| Write the llm-readable file | Claude, designer reviews | `ds-component-build` (`llm.mjs`) |
| Load the review gallery with the test scenarios | Claude | `ds-component-build` |
| Test and compare against Figma; feedback loops | Designer | the gallery |
| Mark the component ready | Designer, Claude prepares | `ds-component-build` step 6, `ds-ticket` |
| Amend a shipped component | Claude and designer | `ds-crd-update` (kit) |

The designer holds every role and every approval. Skills never act for a role; they ask.

## What is in the package

- `kit/`: the starter kit's skills, rules, config template and CRD and design documents, **unmodified**, pinned to a commit (see [NOTICE.md](NOTICE.md)). A test fails if any file differs from `kit.lock.json`.
- `skill/`: `ds-component-build`: environment check, gate, handover, specification, build, review, ready. Helpers: `crd.mjs` (gate, extract, coverage, write-back), `llm.mjs` (the llm-readable file), `journey.mjs` (approvals and evidence), `preview.mjs` (the gallery).
- `ticket/`: `ds-ticket`: raises, finds, links and moves the tickets for a component, following config § Tracker. The Jira adapter uses the Atlassian MCP server.
- `gallery/`: the Storybook review gallery.
- `research/`: the sources behind the Jira adapter and the llm-readable file.

## Requirements

- Node.js 20+
- Claude Code, with the Figma plugin for the design steps
- For building and reviewing: a Storybook project (`@storybook/react-vite`) and `@playwright/test` with Chromium. The CRD, design and ticket steps need neither.
- For the llm-readable file: TypeScript 5.x in the project (the compiler API it reads is not in TypeScript 7)
- For Jira: the Atlassian MCP server added to Claude Code (below)

## Install

From the repository root:

```sh
npx ds-component-build install
npx ds-component-build doctor
```

Then start Claude Code and say **"Set up the workflow kit."**

`install` puts the eight skills in `.claude/skills/` (change with `--skills-dir`) and the review gallery in `.storybook/review/`. It scaffolds the kit's documents (`.claude/CLAUDE.kit.md`, `.claude/design-system.config.md`, `docs/`, `CLAUDE.md`) **only where missing**: your own documents are never overwritten, not even with `--force`. `--force` updates changed skills and gallery files. A repository without Storybook gets the skills and documents, and a note that the gallery was skipped.

Register the review plugin in `.storybook/main.ts` (`ds-component-build snippet` prints the lines):

```ts
import { reviewPlugin } from '../.claude/skills/ds-component-build/scripts/review-server.mjs';

// stories: add './review/**/*.stories.tsx'
viteFinal: async (config) => {
  config.plugins = [...(config.plugins ?? []), reviewPlugin()];
  return config;
},
```

## Tickets (Jira)

`ds-ticket` follows config § Tracker. `node .claude/skills/ds-ticket/scripts/tickets.mjs plan docs/crd/{Name}_CRD.md` prints the container and work items to create, with the Figma and CRD links; it calls no tracker. Claude shows the plan, waits for a yes, then creates the items through the Atlassian MCP server:

```sh
claude mcp add --transport http atlassian https://mcp.atlassian.com/v2/mcp
```

Run `/mcp` and sign in in the browser; no token is ever typed or stored. The adapter is [ticket/adapters/jira.md](ticket/adapters/jira.md). It was written from Atlassian's documentation and **not tested against a live Jira**: the tool input schemas, Markdown versus Atlassian document format in descriptions, and the one-call link behaviour are marked unverified there and must be read from the server at runtime.

## The llm-readable file

Prism keeps a validated `{Name}.llm.json` next to each component. `llm.mjs draft` writes it: props, options and the import from the TypeScript code; purpose, usage, gotchas, accessibility and related components from the CRD; examples left empty, because they must be real code your build compiles. `llm.mjs check` compares it with the code and the CRD. The choice of format follows [research/llm-readable-component-docs.md](research/llm-readable-component-docs.md): DESIGN.md is complementary and optional, not a replacement.

## The review

The designer works through one test at a time: a task, the real component at the width they choose, the Figma frame beside it, and a verdict. Then four human checks (visual match, real 200% browser zoom, keyboard and focus, screen reader) and one final approval for the exact build. Approvals and evidence live in `.journey/{crd-id}/component-journey.json`; any later change to the build invalidates them. The specification approval covers CRD sections 1 and 2 only, so build notes in section 3 do not invalidate it.

## Tests

`npm test` runs everything without a browser. To run the gallery's browser tests in a project:

```sh
npx ds-component-build install --with-tests --force
npx playwright test -c .claude/skills/ds-component-build/test/browser.config.mjs
```

This adds a fixture story to your Storybook; remove `.storybook/review/fixtures/` afterwards.

## Limits

- The Jira adapter is untested against a live Jira (see above).
- The kit's other skills are used as they are. The full kit's `ds-ready-for-dev`, `ds-helper`, `ds-token-variables`, `ds-design-journey`, `ds-crd-read` and `ds-publish` are not part of the starter and are not included.
- The Figma embed needs the designer signed in to Figma; "Open the frame in Figma" is always shown.
- Zoom simulation changes the story's CSS viewport (width ÷ zoom); it does not change pixel density, so the gallery also asks for a real browser-zoom check.
- The icon gate and git-based checks assume pnpm and a git repository.
- The build and gallery are for Storybook with React and Vite.
- Run on one component so far (Filter Chip); the designer review of that run is not done.

## Licence

MIT, LukascKuehne. The bundled kit is MIT, Cassie Groos; see [NOTICE.md](NOTICE.md).
