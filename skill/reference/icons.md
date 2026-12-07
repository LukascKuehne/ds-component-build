# Design-system icon handover

Before implementation, identify each UI icon's exact identity, design slot, state-specific artwork, package export and import subpath. Check the dependency actually consumed by the component, not a local Figma download, placeholder or generic substitute. Illustrations and photography are not UI icons for this gate.

From the project root, record an inventory using the component journey CLI's `icon-inventory` action:

```json
{
  "packageRoot": ".",
  "packageName": "@your-org/icons",
  "channel": "staging",
  "requirements": [
    {
      "identity": "Search",
      "slot": "Search button",
      "state": "default",
      "exportName": "IconSearchBaseIcon",
      "subpath": "./react"
    }
  ]
}
```

`packageRoot` is the project-relative directory containing the consuming package's `package.json`. Confirm the configured published release channel before recording it; `channel` is the registry dist-tag, not a version range. Use `.` for a package's root export. Specify the actual exported name and subpath for every state; the names above are illustrative. If the design has no UI icons, record `{"requirements":[],"noIcons":true}` only after verifying that absence.

The helper loads exports resolved from the consuming package's installed dependency and reports missing names with their slots and states. If any are missing, stop implementation and ask the designer to add those exact icons to the design system. Designer confirmation does not authorize implementation:

1. Record `icon-confirm` with `{"confirmed":true,"by":"Designer name"}`.
2. Ask the maintainer for dependency-update permission; record `icon-permission` with `{"approved":true}` or `{"approved":false}`. A decline leaves dependencies untouched and the gate blocked.
3. Only after approval, run `icon-refresh` with `{}`. It asks pnpm for the newest version of the recorded dist-tag and installs that exact published version, then verifies every required export. The result reports the installed version and changed manifest/lockfile paths. A registry, install, conflict, or verification failure remains blocked and reports the cause.

The refresh requires a Git worktree and root `pnpm-lock.yaml`. Existing icon-dependency edits or changes made to the dependency after inventory require guidance. Unrelated manifest and lockfile edits are checked for preservation; conflicts restore their pre-install contents and stop. A package-manager failure may still require an install to restore the previous `node_modules` state; do not treat installed files alone as approval. A failed exact-icon check may be retried after the published package is corrected.

The standalone seam is `node .claude/skills/ds-component-build/scripts/icons.mjs <action> --change <change-directory> --data '<JSON>'` (`status` omits `--data`). It reads and writes `component-journey.json`; operational refresh errors are persisted and return a nonzero exit status. The journey helper applies this gate to creation and to updates or retirement that affect shared icon dependencies or usages.
