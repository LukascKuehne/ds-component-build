# Notice

`ds-component-build` bundles unmodified files from another project.

## The CRD design-system workflow kit

The folder `kit/` is a copy of https://github.com/nobody-wants-this/CRD-DS-workflow-starter at commit `13c946d650b756fbb84ff4ae2e8348f49cb210cc`, made by Cassie Groos and released under the MIT licence (`kit/LICENSE`). It provides the skills `ds-setup`, `ds-crd-write`, `ds-crd-review`, `ds-crd-update`, `ds-design-component` and `ds-simplify-prose`, the kit rules, the config template and the CRD and design documents.

The files are bundled as they are: the kit says its rules and skills are installed as is and never reworded. `kit.lock.json` records the commit and a hash of every file, and a test fails if any file differs.

Everything else in this repository (`skill/`, `ticket/`, `gallery/`, `bin/`, `test/`, `research/`) is by LukascKuehne under the MIT licence in `LICENSE`.
