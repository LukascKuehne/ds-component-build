# LLM-readable description of one design-system component: format comparison

Researched 2026-12-07. Web pages were fetched with curl on that date; all URLs below returned HTTP 200. Local Prism files were read directly.

## Short answer

1. Keep the per-component `.llm.json` (option B). It is the only option that carries usage rules, accessibility and related components per component, and Prism already checks its props and examples against the real types.
2. Generate props and examples from code. Generate purpose, usage, gotchas, accessibility and related components from the CRD, then have a human review them. Nothing validates these prose fields today.
3. DESIGN.md is complementary, not a replacement. It is system-wide, its component section covers only visual tokens, and its spec is still `alpha`.
4. Storybook's component manifest (D) and shadcn's registry item (E) are alternatives for the same job, but neither fits Prism's existing package-embedded catalog better. llms.txt (C) and MCP resources (F) are delivery layers, not component formats.

## Comparison table

| | A. DESIGN.md | B. Per-component `.llm.json` (Prism) | C. llms.txt | D. Storybook manifest / MCP | E. shadcn registry-item | F. MCP resources |
|---|---|---|---|---|---|---|
| Owner | Google Labs (`google-labs-code/design.md`) | Prism, in-house | Jeremy Howard / Answer.AI (llmstxt.org) | Storybook | shadcn/ui | MCP project |
| Status | Spec says `version: alpha`; components section "actively evolving" | Internal, `schemaVersion: 1` on the index | "v2.1 of the proposal", open for community input | Manifest schema "is not a public API and may change" | Published schema and docs; no stability label found | Versioned protocol spec (2025-06-18 read) |
| Granularity | System-wide (one file, one component section) | One file per component | Site or path level index of links | Per component, generated | Per registry item (component, block, hook, theme…) | Any URI-addressed resource |
| Props / API | No (only token properties: `backgroundColor`, `textColor`, `typography`, `rounded`, `padding`, `size`, `height`, `width`) | Yes, with types, defaults, required | No | Yes, extracted from TS | No props. Lists files, npm deps, registry deps, CSS vars | Not defined by MCP |
| Usage rules, do/don't | Yes, prose sections including "Do's and Don'ts" | Yes (`usage.when`, `avoid`, `guidelines`) | Only as free prose or links | Only what you write in JSDoc, story descriptions, MDX | Free-form `docs` markdown string | Not defined by MCP |
| Accessibility | Not a defined section (only a WCAG contrast lint on component colour pairs) | Yes (`accessibility` object) | Free prose | Only via JSDoc or MDX; a11y tests exist separately | Free-form `docs` | Not defined by MCP |
| Examples | Only via `@` references to HTML/JSX files | Yes, `examples[]` with code | Links to example files | Story snippets (first three in full) | Source files are the example | Not defined by MCP |
| Related components | Prose only | Yes (`relatedComponents`) | Links | Links in JSDoc | `registryDependencies` (install deps, not guidance) | Not defined by MCP |
| Generatable from CRD + TS props | Partly (prose from CRD; no props) | Yes | Index only | Props yes (from TS); prose needs JSDoc, stories | Skeleton yes; guidance only as `docs` text | Transport only |
| Validatable against code | Spec-level lint only (token refs, contrast); no link to React code | Yes: imports, prop names, example type-check | No validator in the spec | Props come from code, so they cannot drift; prose is unvalidated | JSON Schema for shape only | Protocol-level only |

## A. DESIGN.md

- **The article.** The zeroheight article (Nick Babich, dated Nov 26, 2026) says Google developed DESIGN.md and published a draft structure. It lists eight sections and says it is neither a replacement for coded components nor for full documentation. It calls it an "interpretation layer" and a map, and recommends keeping it short. https://zeroheight.com/blog/design-md-the-missing-layer-between-your-design-system-and-ai/
- **Primary source.** `google-labs-code/design.md` (Apache-2.0), "A format specification for describing a visual identity to coding agents". The spec is at `docs/spec.md`; its docs home is stitch.withgoogle.com/docs/design-md/specification. https://github.com/google-labs-code/design.md and https://raw.githubusercontent.com/google-labs-code/design.md/main/README.md
- **Correction to the article.** The article says eight sections. The repo README lists ten: Overview, Colors, Typography, Layout, Elevation & Depth, Shapes, Motion & Micro-interaction, Voice & Content Strategy, Components, Do's and Don'ts. Sections may be omitted, but those present must appear in this order. README section "Section Order". I did not check the git history to see when the two added sections arrived.
- **Format.** YAML front matter with tokens (colors, typography, rounded, spacing, motion, components) plus a Markdown body. README: "The tokens are the normative values. The prose provides context for how to apply them."
- **Status.** README: `version: <string> # optional, current: "alpha"`. `docs/spec.md` line 534 says "The components specification is actively evolving". https://raw.githubusercontent.com/google-labs-code/design.md/main/docs/spec.md
- **What the Components section can express.** Each component name maps to token properties from a fixed list (`backgroundColor`, `textColor`, `typography`, `rounded`, `padding`, `size`, `height`, `width`). Variants such as hover or pressed are separate entries (`button-primary-hover`). Unknown properties are accepted with a warning. The section can point at HTML or JSX files with `@components/button.html`. README "Component Tokens" and "Consumer Behavior for Unknown Content".
- **What it does not express.** There are no props, no import path and no event contract. There is no accessibility section. Related components and usage rules are prose only.
- **Tooling.** `npx @google/design.md lint` checks broken token references and contrast, and reports as JSON. There are also `diff`, `export` (to Tailwind or W3C DTCG tokens) and `spec` commands. README "CLI Reference" and "Linting Rules". Nothing in what I read connects the file to React props.
- **Fit.** Right for system-level rules ("one primary button per view", token use, layout). Wrong as the only per-component contract.

## B. Per-component `.llm.json` (Prism)

Shape, read from `/Users/l.c.kuehne/Desktop/Prism/prism/prism-fresh/shared-components/react/FilterChip/FilterChip.llm.json` and `.../SelectorCard/SelectorCard.llm.json`:

- Top-level keys in both: `name`, `description`, `category`, `import {package, namedExport}`, `options`, `props`, `usage {when, avoid, guidelines[]}`, `accessibility`, `examples[{name, code}]`, `relatedComponents[]`.
- `props` entries are `{type, required?, default?, description}`. `options` holds the enum-style variant switches (for example FilterChip `type`: menu or toggle). `accessibility` is a free-shaped object (FilterChip uses `toggle`, `menu`, `clear`, `announcements`; SelectorCard uses `controls`, `errors`, `note`).
- Observed drift: SelectorCard repeats `variant`, `textSize` and `control` in both `options` and `props`, with slightly different types.

How the build uses it (`/Users/l.c.kuehne/Desktop/Prism/prism/prism-fresh/packages/ui/build-catalog.cjs`):

- Lines 51-60: for every module exported from `dist/index.d.ts`, it requires `src/<module>.llm.json`. A missing file fails the build, except for modules on an explicit allow-list.
- Lines 62-70: it requires `name`, `description`, `category` and `examples[]`. It requires `import.package` to equal the package name and `import.namedExport` to be a real export.
- Lines 20-40, `validateExamples`: every import from the package in an example must be a real export. A default import is an error.
- Line 78: it then calls `validateCatalogTypes`. Lines 82-90: it writes `dist/catalog/components/<name>.json` and an `index.json` with `schemaVersion: 1`.

How `validate-catalog.cjs` checks it:

- Lines 38-53: every example is compiled as TSX against `dist/index.d.ts` in `strict` mode. Type errors fail the build; "cannot find name" (code 2304) is ignored inside examples, so undeclared variables like `method` pass.
- Lines 56-58: for each key in `props`, it generates `Pick<React.ComponentProps<typeof import(pkg).X>, "prop">`. A prop name that does not exist fails the build.
- Not validated (from reading the code): the prop `type` strings, `required`, `default`, the `options` object, and the `usage`, `accessibility` and `relatedComponents` fields. The related-component names are not checked against the exports.

How agents are pointed at it (`/Users/l.c.kuehne/Desktop/Prism/prism/prism-fresh/packages/ui/prism.instructions.md`):

- `applyTo: "**/*.{jsx,tsx}"`. It tells the agent to prefer `@metro-markets/ui`, read `dist/catalog/index.json`, open only the relevant `details` files, and fall back to the installed `.d.ts` if the catalog conflicts. It is a plain instructions file with front matter, in the shape Copilot uses for custom instructions. I did not verify Copilot's or Claude Code's loading rules for it in this pass.

Assessment: no external standard, but it is the only option here with per-component usage, accessibility and related-component fields, and the build ties it to the real package. Weakness: the prose fields and the prop `type`, `required` and `default` values are hand-typed copies of what the compiler knows.

## C. llms.txt (llmstxt.org)

- **What it is.** A Markdown file at `/llms.txt` or a subpath: an H1 title (the only required part), a blockquote summary, optional notes, then H2 sections holding link lists `[name](url): notes`. It also proposes `.md` copies of pages. https://llmstxt.org
- **Owner and status.** A community proposal by its author, "v2.1 of the proposal", "open for community input". It is not a standards-body spec.
- **Granularity.** A site or path index. It has no fields for props, accessibility or examples; content lives behind the links.
- **Generation and validation.** Easy to generate as an index. The page lists generator plugins (VitePress, Docusaurus and others). I saw no validator that checks it against code.
- **Fit.** Could serve as an index of the per-component files. Prism's `dist/catalog/index.json` already does this job inside the package, so it adds little unless you publish docs to a website.

## D. Storybook AI / MCP / manifests

- **Docs read (Storybook 11 docs).** https://storybook.js.org/docs/ai, https://storybook.js.org/docs/ai/reference/manifests, https://storybook.js.org/docs/ai/best-practices, https://storybook.js.org/docs/ai/skills/component-docs, https://storybook.js.org/docs/ai/reference/mcp-server
- **Components manifest.** It is generated from static analysis of the CSF stories plus prop type extraction from the component source. It holds names, descriptions, props and usage examples. It is served at `/manifests/components.json` in a built Storybook. A separate docs manifest is built from MDX files. (manifests page)
- **Stability.** The manifests page says "This manifest schema is not a public API and may change." The manifests page also notes `docgenServer` mode returns 404 for the JSON routes in dev, and says to read it from a built Storybook.
- **How prose gets in.** From JSDoc above the component and its props (with `@summary`), and from story JSDoc descriptions. Storybook says the agent sees the first three stories with snippets in full. (best-practices page)
- **What it can express.** Props, descriptions, story code and MDX docs. Accessibility and do/don't only if you write them in JSDoc, stories or MDX. The "component docs" skill page recommends descriptions that say when to use another component, and documenting accessibility props.
- **Delivery.** The default path is skills plus an `AGENTS.md` section. Storybook says "For most setups, we recommend skills." The MCP server (`@storybook/addon-mcp`) runs in the dev server at `/mcp`, so Storybook must be running. It has `docs-list`, `docs-show` and `docs-show-story` tools, and these need a components manifest. (mcp-server page)
- **Validation.** Props come from the TypeScript source, so they cannot drift. Prose is unvalidated. It requires Storybook and stories for every component. I did not check whether Prism has Storybook stories for every component; `prism.instructions.md` mentions "a newer Storybook", which suggests it has one.
- **Fit.** Strong for props and examples. It has no structured slot for usage rules or accessibility statements, so a CRD would have to be rendered into JSDoc or MDX.

## E. shadcn/ui registry-item

- **Source.** https://ui.shadcn.com/docs/registry/registry-item-json and the JSON Schema https://ui.shadcn.com/schema/registry-item.json
- **What it is.** An install manifest, not a usage description. The keys I read in the schema are `name`, `type`, `description`, `title`, `author`, `dependencies`, `devDependencies`, `registryDependencies`, `files`, `tailwind`, `cssVars`, `css`, `envVars`, `meta`, `docs`, `categories`, `extends` and a few theme fields.
- **Free-form fields.** `docs` is "a markdown string" and `meta` is an object of arbitrary key/values. Props and a11y statements would have to go into those, unstructured.
- **Strengths.** A published JSON Schema validates the shape. The shadcn docs state that the shadcn MCP server works with any compatible registry (https://ui.shadcn.com/docs/registry/mcp). The registry ships component source, so the "example" is the component itself.
- **Fit for Prism.** Prism is a published package (`@metro-markets/ui`), not copy-paste source. The core purpose of a registry item does not apply. I would not adopt it as the format. It is relevant only if you want shadcn-CLI/MCP compatibility.

## F. MCP resources (brief)

- **Source.** https://modelcontextprotocol.io/specification/2025-06-18/server/resources
- **What it is.** A way for a server to expose data by URI (`resources/list`, `resources/read`, URI templates, optional change notifications). The spec calls resources "application-driven": the host decides how they are used.
- **Relevance.** It is transport, not a format. A component file could be served as a resource, such as `prism://component/FilterChip`. In Claude Code and Copilot, a plain file in the repo or package is simpler. Not needed now. I did not verify how Claude Code or Copilot surface resources to the model.

## Recommendation for Prism and the CRD-to-component skill

Keep `.llm.json` as the per-component file and tighten how the skill fills it.

**Generate from the code (never from the CRD or by hand)**
- `props`: `type`, `required`, `default`. Today these are typed by hand and the build only checks that the prop name exists (`validate-catalog.cjs` lines 56-58). The skill should extract them from the TypeScript props, for example with the TS compiler API that the build already uses, and write them in. Storybook's manifest does the same extraction with React Component Meta (manifests page), which is evidence this is a solved problem.
- `import`, and `options` enum values (derive from union types).
- `examples`: compile-checked by the existing build. Generate them from the component's real stories or tests where possible. Otherwise have the skill write them and rely on the build to reject wrong ones. This catches wrong prop names and types, but not examples that compile yet show a wrong pattern.

**Generate from the CRD, then review**
- `description`, `usage.when`, `usage.avoid` (the CRD's usage guidance and "use X instead" statements), `usage.guidelines` (gotchas and numbered requirements that matter to a consumer), `accessibility` (the CRD's accessibility statements), `relatedComponents`.
- Keep the CRD requirement numbers out of the shipped JSON, or add an optional `source: "CRD-<id>#R12"` field. I propose this; Prism does not have it today. It would help traceability, but check that the consumer agent does not need it.
- Rule from the sources: the Storybook best-practices page and the zeroheight article both say to write decision rules ("use X for…, not Y") instead of descriptions. The skill should convert CRD statements into that form, and keep each file short.

**Add cheap checks (suggested, not existing)**
- Every `relatedComponents` name is an exported component.
- Every `required` prop and `default` in the JSON equals what the compiler reports.
- The `options` keys are real props.
- Fail on duplicate prop declarations between `options` and `props` (SelectorCard has some).
- A CRD-to-JSON check that every accessibility statement in the CRD appears in the JSON. This depends on how structured the CRD is, which I did not see.

**DESIGN.md**
- Complementary. Use it for system-level rules and token vocabulary ("one primary action per view", colour and spacing tokens). Component-specific guidance stays in `.llm.json`, which carries props and accessibility that DESIGN.md cannot express.
- Given the `alpha` status, treat DESIGN.md as optional, and do not make the skill depend on it. If Prism adopts it, point to the catalog with an `@` reference as the spec allows, for example `@dist/catalog/components/filterchip.json`. I did not test whether agents follow `@` references.

**Storybook, llms.txt, shadcn, MCP**
- Do not replace `.llm.json` with them. If Prism already publishes Storybook, its components manifest could become a second props source to cross-check the JSON. That is optional and unverified for Prism.

## Unverified or open

- Whether Claude Code and GitHub Copilot actually load `prism.instructions.md` (`applyTo` front matter) and then follow the `dist/catalog` pointer. I did not test agent behaviour, and found no primary evidence that any single format makes assistants "reuse correctly". The sources describe design intent, not measured results.
- The CRD structure. I did not read a CRD, so the mapping from CRD sections to JSON fields is a proposal.
- Whether Prism has Storybook with a components manifest enabled.
- The article's "about 1,000 lines" advice for DESIGN.md comes from the author's experience, not from a primary source.
- Copilot custom-instructions format and Claude Code `CLAUDE.md` and skills loading rules were not checked against their docs in this pass.
- shadcn: I saw no stability label on the registry-item schema, and did not read its registry MCP server details beyond one sentence.
- MCP spec read at version 2025-06-18; a newer revision may exist.
- DESIGN.md: I did not read the full `docs/spec.md`, only the README and grep hits from the spec. I did not check the commit history for when the ten-section list changed.
