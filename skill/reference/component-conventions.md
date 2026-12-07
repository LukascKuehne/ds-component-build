# Component conventions

Find the package that owns the component and its authoritative source directory; in a monorepo, distinguish generated package output from source. Ask the designer when ownership is unclear. Look for an existing `COMPONENTS.md` or equivalent conventions documentation in that package, and for `DESIGN.md`, token sources and any machine-readable scan alongside it.

Read the conventions and three or four representative components, including their styles, tests and stories when present. Include a comparable input and an existing control the new component could compose. Check file layout and exports, React and prop patterns, styling and real token names, composition, tests, stories and documentation. Record paths and distinguish established patterns, mixed conventions, exceptions and unknowns; do not turn an exception into a rule.

When conventions or design documentation is missing or stale, explain the gaps and offer the skill's [project initialization](init.md). If the designer declines, record the inspected examples and unresolved gaps with the journey record instead of claiming the conventions are documented or current.

Link the conventions source and representative examples from the technical design. Report conflicts between documented guidance, current source, Figma and requirements; ask for a decision when the choice affects the component. Before build, revisit the referenced source and any relevant changes rather than assuming a previous scan is still current.

## Geometry checklist for overlays and positioned components

Designs rarely state these rules, and a past overlay review found two of them missing. Write a scenario, or an explicit out-of-scope note, for each:

- Where the element sits relative to its trigger, and whether it may ever cover the trigger.
- What happens when neither preferred side has room: flip, shift, limit height and scroll, or switch presentation.
- How decorative parts such as arrows align with the trigger, including after the viewport shifts the element.
- Behavior near every viewport edge and at the smallest supported width.
- Scrollbars and overflow during open and close transitions, not only in the settled state.
