# Project initialization

Prepare component and code context for a CRD-driven build without starting a component journey. This is an agent-guided `init` stage, not a separate executable. The repository's own setup (`ds-setup`) has already filled `.claude/design-system.config.md`; read it and do not repeat its work.

1. **Read the config.** Take paths, the component folder, the token and icon packages, and the accessibility standard from `.claude/design-system.config.md`. Never guess a value it holds; if one is empty, ask.
2. **Inspect the code side.** Find the component folder (config § Repo → `component_code_dir`), the Storybook setup, the test runner and the token and icon packages the project consumes. Read any existing component and its story and tests to learn the conventions in use.
3. **Check the toolchain.** The review gallery needs Storybook (React, Vite) and `@playwright/test` with Chromium; builds need Node 20+. If anything is missing, explain the plan and the files it changes, and ask before installing.
4. **Check the tokens.** Components consume the published token package, in step with the Figma libraries (config § Figma → `token_files`). A token the package lacks is the designer's decision (config § Paths → `token_conventions`): recommend a tier and name with the reason, never invent one.
5. **Propose conventions.** Summarize file structure, props, styling, exports, stories and tests as `components/CONVENTIONS.md` only when the repository has none, show it and ask before writing. Preserve existing guidance.
6. **Report.** Link the documents and examples, list unresolved gaps and declined changes. Initialization is complete only when the code conventions are documented or the designer has declined, with the gaps noted in the journey record.
