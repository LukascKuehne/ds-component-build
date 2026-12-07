# ds-component-build

The whole path from a component idea to a reviewed component, for Claude Code: the **CRD design-system workflow kit** (interview, CRD, Figma design) plus the **build**: tickets, code, tests, the llm-readable file and a Storybook **review gallery** where the designer checks the real component against Figma.

## The journey

Eight steps, one owner each. Every step hands the next one something it can check.

| Step | Owner | Hands over |
| --- | --- | --- |
| Setup | `ds-setup` (kit), then § 0 of `ds-component-build` | The config, with § Sources, § Tracker and the code token table |
| Raise the tickets | `ds-ticket`, when work starts | The container and its work items, linked to the Figma concept |
| Sketch and interview | Designer, `ds-crd-write` (kit) | A CRD with its requirements complete |
| Design | `ds-design-component` (kit) | The Figma set; `design_specs` complete |
| Ready for dev | `ds-component-build` § 1 | The design review recorded, the gate passed, the review variants proposed; tickets at `ready_for_dev` |
| Build | `ds-component-build` § 2 to 4 | Code, stories, tests and the llm-readable file, following the repository's `COMPONENTS.md`; the candidate and its evidence |
| Review | Designer, in the gallery | A verdict per variant and one approval for the exact build. A code fix goes back to Build; a wrong rule goes back to the CRD (`ds-crd-update`) and Ready for dev |
| Built | `ds-component-build` § 6, with `ds-ticket` | `lifecycle: built`, one version bump, tickets moved forward, one commit or pull request |

Amending a shipped component starts again at the CRD with `ds-crd-update` (kit).

The designer holds every role and every approval. Skills never act for a role; they ask.

**Keep the CRDs in the repository the components are built in.** The CRD, the code and the journey record (`.journey/{crd-id}/`) then change in one pull request, and the gate reads the CRD the code was built from. Point config § Repo → `component_code_dir` at the component folder; the installer then leaves out the kit's `components/` and `tokens/` READMEs where they do not apply.

The starter kit says "No tracker" and skips `ds-ready-for-dev`. The repository's `CLAUDE.md` turns tickets on and names this package's gate as ready for dev, with the block in [skill/reference/kit-additions.md](skill/reference/kit-additions.md). `doctor` checks for it.

## Commands Claude runs

| Command | When |
| --- | --- |
| `tickets.mjs plan --name "{Name}" --figma <link>` | Raise the tickets before a CRD exists |
| `tickets.mjs stages <crd> [--ready-for-dev] [--building] [--released]` | At each hand-off: where each item should be |
| `journey.mjs design-review` | The designer says the CRD and the Figma set agree |
| `crd.mjs gate <crd> --journey .journey/{id}` | Ready for dev; stale when CRD sections 1–2 change after the design review |
| `crd.mjs variants <crd>` | Propose the review variants from the Properties table |
| `llm.mjs draft` / `llm.mjs check` | The llm-readable file |
| `crd.mjs write-back <crd> --built` | Built: lifecycle, implementation status and the version bump |

## What is in the package

- `kit/`: the starter kit's skills, rules, config template and CRD and design documents, **unmodified**, pinned to a commit (see [NOTICE.md](NOTICE.md)). A test fails if any file differs from `kit.lock.json`.
- `skill/`: `ds-component-build`: environment check, ready for dev, handover, specification, build, review, built. Helpers: `crd.mjs` (gate, variants, extract, coverage, write-back), `llm.mjs` (the llm-readable file), `journey.mjs` (approvals and evidence), `preview.mjs` (the gallery).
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

`ds-ticket` follows config § Tracker. `node .claude/skills/ds-ticket/scripts/tickets.mjs plan docs/crd/{Name}_CRD.md` prints the container and work items to create, with the Figma and CRD links (before the CRD exists, use `plan --name "{Name}" --figma <link>`); it calls no tracker. Claude shows the plan, waits for a yes, then creates the items through the Atlassian MCP server:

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
- The kit's other skills are used as they are and do not call `ds-ticket`: Claude offers each ticket move when a step finishes. The full kit's `ds-ready-for-dev` (replaced by this package's gate), `ds-helper`, `ds-token-variables`, `ds-design-journey`, `ds-crd-read` and `ds-publish` are not part of the starter and are not included.
- The Figma embed needs the designer signed in to Figma; "Open the frame in Figma" is always shown.
- Zoom simulation changes the story's CSS viewport (width ÷ zoom); it does not change pixel density, so the gallery also asks for a real browser-zoom check.
- The icon gate and git-based checks assume pnpm and a git repository.
- The build and gallery are for Storybook with React and Vite.
- Run on one component so far (Filter Chip); the designer review of that run is not done.

## Licence

MIT, LukascKuehne. The bundled kit is MIT, Cassie Groos; see [NOTICE.md](NOTICE.md).
