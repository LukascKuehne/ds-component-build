# Kit additions for the repository's CLAUDE.md

The starter kit's rules (`.claude/CLAUDE.kit.md`) are installed as they are and never reworded. They say "No tracker" and tell Claude to skip skills that are not in the starter, including `ds-ticket` and `ds-ready-for-dev`. This package adds both jobs, so the repository's own `CLAUDE.md` says where they apply, in the section the kit leaves for the repository's notes, the same way a repository records that publish gates apply to it.

Add this block below the kit's import line, with the designer's yes. `ds-component-build doctor` checks for its heading.

```markdown
## Workflow kit additions (ds-component-build)

Installed beside the starter kit. These lines override the starter rules where they say so.

- **Tickets are in use** when config § Tracker → `tracker` is filled in. Then the starter rule
  "No tracker" does not apply: `ds-ticket` raises the items when work starts and moves them
  forward at each hand-off. With `tracker` empty, skip ticket steps as the starter says.
- **Ready for dev is checked by `ds-component-build`** (its gate) where a skill hands over to
  `ds-ready-for-dev`. Awarding the ready-for-dev mark in Figma stays with config § Roles →
  `ready_for_dev_awarder`.
- **Building a component in code is `ds-component-build`**, from a CRD that is ready for dev.
```
