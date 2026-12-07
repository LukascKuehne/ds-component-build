# Evidence baseline

Every candidate has evidence for every approved requirement and scenario, and for all baseline categories below. Record the check's actual method, result and evidence reference. A missing, failed, invalidated or not-run check blocks readiness.

| Category | Evidence |
| --- | --- |
| `behavior` | Approved behavior and error scenarios; automate where feasible. |
| `visual` | Rendered output compared with the approved Figma reference. |
| `visual-review` | The designer's human assessment of the visual comparison. |
| `responsive` | The agreed responsive behavior. |
| `zoom` | Actual browser zoom to 200%, not just a resized viewport. |
| `integration` | The consuming example and relevant properties and interactions. |
| `accessibility-automated` | Feasible automated accessibility checks. |
| `accessibility-human` | The designer's personal keyboard, focus, screen-reader, labels, errors, zoom and reflow evaluation. |

## Test levels

Every scenario has an approved test level, registered with `specify` and recorded with each `check`:

| Level | Use for |
| --- | --- |
| `unit` | Logic and markup that a DOM emulation such as jsdom proves: props, state, ARIA attributes, callbacks. |
| `browser` | Anything that depends on a real browser: focus, positioning, layout, overflow, scrolling, animation, CSS states and visibility. |
| `human` | Judgment only a person can make, such as visual parity or screen-reader experience. |

A `unit` pass does not cover a `browser` scenario. Name tests after their scenario ID so coverage can be traced. In one overlay-component journey, all jsdom tests passed while focus and the drawer were broken in real browsers.

When behavior is absent, verify and record its absence before passing its check. If the absence or check cannot be verified, it is missing, not a pass. Ask a specialist to support the designer when the owner determines it is needed; do not substitute the skill's assessment for the designer's evaluation.

For 200% zoom, record how actual browser zoom was set and observed. If the available browser cannot establish real zoom, ask the designer to perform it or report the check missing. For visual comparison, retain links to both the approved design reference and the candidate render, plus the designer's assessment.

Complete [candidate-bound designer review](designer-review.md) for every approved variant and record one final designer approval. This is separate from owner tests-and-evidence approval. Zoom simulation and pixel comparisons are assistance only; unresolved requested changes, missing interactive stories or stale review progress block readiness and release.

## Guide the designer

Give the designer the preview and the approved scenarios. Ask them to record the environment, what they did and the result for each check; do not enter a human pass for them.

1. **Visual and responsive:** Compare each required state with the approved Figma design. Resize the available space and inspect the documented responsive behavior; record differences and the designer's assessment.
2. **Keyboard and focus:** Without a mouse, tab to and through the component, exercise its documented keyboard interactions, and check that focus is visible and follows the intended order. For an element without interaction, verify it does not receive unexpected focus.
3. **Screen reader:** With an available screen reader, navigate to the component and exercise its states. Record the announced name, role and state, whether instructions and errors are understandable, and whether state or error changes are announced.
4. **Zoom and reflow:** Set the browser's page zoom to 200% using its zoom control, then inspect text, controls and documented resizing behavior in the supported space. Record the browser and observed zoom; restore the previous zoom afterward.

If the designer cannot perform a check, arrange support or record the check as missing. Automated results do not replace these observations.
