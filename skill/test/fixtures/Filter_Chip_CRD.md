---
id: filter-chip
name: Filter Chip
version: 0.4.0
format: 2
lifecycle: active
tier: core
composition: composite
category: forms
status:
  requirements: complete
  design_specs: complete
  implementation: not_started
  docs_guidance: complete
figma: https://www.figma.com/design/6eBMsT6rIV3rKJE07YLBXD/Core-Components--Chip--Copy-?node-id=33005-4017
docs_site:
related_crds:
  dependency: []
  precedent: []
last_updated: 2026-12-04
---

# CRD: Filter Chip

---

# 1 · Requirements

## Purpose

Lets shoppers narrow a list of results, such as SERP or PLP, by one property at a time. A row of
filter chips shows which filters are applied and lets the user change or remove each one in
place.

## Scope

**In scope:** toggle chips for on/off filters; menu chips that open a multi-select menu of
values; the menu itself, with its Apply and Reset actions.

**Out of scope:**

- A value the user typed, such as a search term → Input Chip
- A non-interactive status label, such as "New" → Badge / Tag
- Moving between views or categories → Tabs / Link

## Anatomy

- **Chip**: the clickable pill, made up of:
  - **Container**
  - **Leading icon** (optional)
  - **Colour swatch** (optional): a dot showing a colour value
  - **Label**
  - **Counter** (optional): how many more values are applied
  - **Trailing icon** (menu chips only): a **chevron**, or the **clear button** once a value is
    applied
- **Menu** (menu chips only): a popover on desktop, a bottom sheet on mobile web, made up of:
  - **Menu title** (bottom sheet only)
  - **Close button** (bottom sheet only)
  - **Option list**: one checkbox per value
  - **Apply button**
  - **Reset button**

## Functional requirements

* F1: A chip is a toggle chip or a menu chip.
* F2: Activating a toggle chip switches its filter on when off, and off when on.
* F3: Activating a menu chip's body opens its menu.
* F4: A chip shows a leading icon or a colour swatch, never both.
* F5: The option list allows several values to be selected at once.
* F6: Changes in the menu apply to the results only when the Apply button is activated.
* F7: Closing the menu any way other than the Apply button discards its unapplied changes.
* F8: The Reset button clears every option in the option list.
* F9: Activating the clear button removes every applied value of that filter.
* F10: A toggle chip has no trailing icon.
* F11: A menu chip shows the chevron when no value is applied, and the clear button when one
  or more are.
* F12: The label truncates with an ellipsis once the chip reaches its maximum width.
* F13: The counter and trailing icon stay fully visible when the label truncates.
* F14: A chip is the same width in its selected and unselected states, for the same content.
* F15: Activating the close button closes the menu.

## States

* S1: Default.
* S2: Hover.
* S3: Pressed.
* S4: Focus, on the chip body and, separately, on the clear button.
* S5: Open: a menu chip while its menu is shown.
* S6: Selected: a toggle chip that is on, or a menu chip with one or more applied values.
* S7: Selected-hover.
* [review] S8: Toggle chips and menu chips share one selected appearance: a stronger border
  and a bold label.

## Behaviour

* B1: Below the medium breakpoint, the menu shows as a bottom sheet.
* B2: At the medium breakpoint and above, the menu shows as a popover anchored to the chip.
* B3: The popover fades in when the menu opens and fades out when it closes.
* B4: The bottom sheet slides up from the bottom edge when the menu opens and slides down when
  it closes.
* B5: Under reduced motion, the menu appears and disappears without fading or sliding.
* B6: A long option list scrolls inside the menu; the Apply button and Reset button stay
  visible.

## Content

* C1: With no applied value, the label shows the filter's name.
* C2: With one or more applied values, the label shows the first applied value.
* C3: With more than one applied value, the counter shows "+" and the number of further applied
  values.
* C4: The menu title shows the filter's name.

## Accessibility

* A1: The clear button is its own focusable control, after the chip body in focus order.
* A2: The clear button's accessible name is "Remove filter: " followed by the label and, if
  shown, the counter's count as "and {n} more".
* A3: After the clear button removes a filter, focus moves to the chip body.
* A4: The chip announces nothing when results change; the page's results live region does.
* A5: A toggle chip sets `aria-pressed` to `true` when on and `false` when off.
* A6: A menu chip's body sets `aria-haspopup` to `dialog`.
* A7: A menu chip's body sets `aria-expanded` to `true` while the menu is shown and `false`
  otherwise.
* A8: Opening the menu moves focus to the first option in the option list.
* A9: Closing the menu, by any means, returns focus to the chip body.

## Integration

**Composition rules:**

* I1: The option list uses the Checkbox component for each value.
* I2: The Apply button and Reset button use the Button component.

**Children:** Checkbox (with label) and Button, in the component library (no CRDs yet)

**Used in:** the SERP and PLP filter row

## Ruled out

- A second size (the taller `stacked` variant): the single size already meets the minimum
  touch target.
- A checkmark on selected toggle chips: one selected look across the filter row.
- Applying menu changes when the menu closes: it makes the Apply button redundant and
  surprises users who meant to cancel.
- A disabled state: a filter with no matching results is hidden instead, so the row holds no
  dead controls.
- Compact label text for A&D: the chip already uses the small text size, and a smaller one is
  off the type scale.

## Open questions

| Question | Owner | By | Status |
|---|---|---|---|
| The MDS focus colour measures below the non-text contrast minimum on white. Will MDS darken it? | MDS owners, raised by the designer | Before build | Open |
| The counter falls below text contrast on the pressed fill. Which colour fixes it? | Designer | With the MDS focus answer | Open |

## Notes

- Hiding a filter with no matching results is the page's job, not the chip's.
- `Input / Select / Multiselect / Counter` in the component library is a close precedent for the
  menu chip's option list and counter.
- The filter row, not the chip, scrolls horizontally on mobile web when the chips don't fit.
  This belongs to a filter row CRD once one exists.

---

# 2 · Design specifications

## Properties in Figma

| Property | Type | Default | Options | Description |
|---|---|---|---|---|
| Type | Variant | menu | menu, toggle | |
| State | Variant | default | default, hover, pressed, focus, open, selected, selected-hover | Open exists for menu chips only |
| Label | Text | Label | | |
| Show leading icon | Boolean | true | | Never on together with Show colour swatch (F4) |
| Leading icon | Instance swap | DeliveryTruck | Ohmnicons icons | |
| Show colour swatch | Boolean | false | | |
| Show counter | Boolean | false | | |
| Counter | Text | +1 | | |
| Layout (menu) | Variant | popover | popover, bottom-sheet | Chosen by breakpoint in code (B1, B2), not by the consumer |

## Design decisions

* 2026-12-04: Toggle and menu chips are one component (F1): they sit in the same filter row and
  must read as one family.
* 2026-12-04: The chip owns its menu rather than reusing a general menu component: the filter
  menu's content is specific to filtering.
* 2026-12-04: Width is reserved for the bold label (F14), so neighbouring chips never shift
  when one is selected. Code-only: Figma shows the bold label without the reserved width.
* 2026-12-04: The Reset button waits for the Apply button (F8, F6): only the Apply button
  changes results, and the clear button already removes a filter in one step.
* 2026-12-04: Icons take the same colour as the label in every state, with no icon-specific
  tokens: an existing text colour does the job and keeps them in sync.
* 2026-12-04: The open state (S5) looks like hover with the chevron pointing up, so it stays
  distinct from selected.
* 2026-12-04: The focus ring (S4) uses the MDS focus colour although it fails non-text contrast
  on white: consistency with other MDS components; the fix is proposed to MDS.
* 2026-12-04: The counter keeps its secondary colour in every state for now: its contrast fix is
  bundled with the MDS focus colour fix.
* 2026-12-04: The colour swatch's fill comes from product data, not a token: product colours
  aren't part of the system.
* 2026-12-04: The bottom sheet gets a menu title and close button (F15): mobile has no Escape
  key and little outside area to tap.
* 2026-12-04: The popover's minimum width is a code-owned raw value: no width token exists and
  only this component needs one.
* 2026-12-04: The menu is announced as a dialog (A6), not a menu: it holds checkboxes and
  buttons, which a menu role doesn't allow.

---

# 3 · Implementation

## Implementation decisions

## Dev notes & deviations

---

# 4 · Documentation guidance

## Usage

**When to use:**

- To filter a list of results by one property, such as brand or delivery option.
- A toggle chip for a filter that is simply on or off; a menu chip for a filter with several
  values to choose from.

**When not to use:**

- To show something the user typed: use Input Chip.
- To label an item's status: use Badge / Tag.
- To switch between views or categories: use Tabs or Link.

**Patterns:**

- Applied filters move to the front of the row, so shoppers see what's active when the row
  scrolls.
- Show the colour swatch on a colour filter once a value is applied. With several colours
  applied, the swatch shows the first, beside the counter. No swatch while nothing is applied.

**Content:**

- A toggle chip's label names the filter, not an action: "Free delivery", not "Show free
  delivery".
- Labels and options use catalogue names exactly as they appear in product data.

## Gotchas

- Closing the menu without the Apply button throws away the user's ticks (F7).
- Turning on both the leading icon and the colour swatch breaks F4: turn one off.

---
