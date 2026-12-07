# Component change intents

Each journey targets exactly one shared component. Choose `create`, `update`, or `retire` before implementation. Shipped components change through a CRD amendment block (see the CRD how-to). Start a fresh journey record for each independent update or retirement, link the original component context and baseline, and resume the same record for revisions within that amendment.

## Create

Follow the standard handover, icon inventory, specification approval, candidate, preview, evidence, designer review, owner evidence approval and separate release decision. Record verified absence when no UI icons are required.

## Update

### Establish the baseline

Before changing the component, identify its current source contract and capture a reproducible pre-change source baseline and representative renders. Obtain owner approval of this baseline and the evidence plan. If a reliable pre-change implementation cannot be established, stop for resolution instead of inventing a baseline.

An update may fix a defect, alter appearance or behavior, add capability, change API, or refactor component internals. Documentation-only work is outside this flow unless it changes the component contract. For visual changes, use updated Figma context. For nonvisual changes, use the approved existing design/specification and state that appearance must remain unchanged.

Register every documented existing visual/interaction variant plus the approved new or changed states. Do not enumerate every prop combination. Changes to another component's public contract require a separate coordinated journey. Target-specific exports, stories, tests, documentation and generated package entries may be part of the target candidate; downstream application code remains separate.

### Assess consumers and regressions

Trace affected dependent components and consumer applications using accessible repository searches and project records. The owner confirms the complete inventory for the update and approves the expanded regression scope. Unresolved completeness or inaccessible dependency information blocks scope approval.

For each affected dependent component, run the approved regression scenarios and include applicable story or integration evidence. Do not edit its public contract in this journey; start a separate coordinated journey if that contract must change.

Each inventoried app must provide applicable build/type checks and affected-usage checks against the exact local component candidate, identifying its app revision. The source candidate fingerprint identifies the tested local path. Each maintainer chooses whether to consume the source path or generated package path; for generated output, freshness may be attested by that maintainer and the generated files are fingerprinted. Record the path method and attestation with the result. Do not create a portable package artifact, publish a prerelease, or substitute an older published package.

An owner may approve that an app needs no source migration, with a recorded compatibility rationale, but every inventoried app still must validate. Required app migrations live in separate app-repository work. They and their candidate-specific checks block component readiness until complete. If an app cannot access the candidate path or provide evidence, the journey remains blocked.

Bind each app result to the component source fingerprint and app revision. A new component candidate requires every app to revalidate. Changed app integration/build inputs require that app to revalidate. Preserve the owner-confirmed inventory throughout migration.

### Breaking changes

Removing props, changing defaults, or changing the public interaction contract is a breaking change. Before implementation, obtain owner approval of a compatibility assessment and migration plan. Complete required consumer migrations in separate work and validate each app against the exact candidate before readiness. Record merge/deployment status separately; do not claim deployment from test evidence.

## Retirement

Full component retirement is an explicit journey intent. Direct retirement is allowed after required migrations are complete unless project release policy requires prior deprecation. Maintain the owner-confirmed consumer inventory; an owner may confirm the inventory is empty, but unresolved completeness or an outstanding migration blocks readiness.

Before implementation, obtain designer approval of the migration plan and owner approval of the evidence plan, including every not-applicable baseline and its rationale. The plan identifies intended removal and migrations. Validate every inventoried app against the exact local candidate as described above; the designer does not review downstream outcomes.

Require minimal evidence that the target is removed from source and the candidate's public API. A separate broad catalog/story audit is not required by this workflow. After implementation, the designer gives candidate-bound confirmation that this removal evidence matches the approved migration plan. Owner evidence approval and the separate release decision remain required.

## Baseline applicability and approvals

Normal create/update evidence baselines remain in force. For retirement, assess applicable checks in migrated usage contexts. An inapplicable check is recorded as not applicable, never as a pass, and its rationale must be included in the owner-approved evidence plan before implementation. If the evidence scope changes, revise and reapprove the plan before treating a check as not applicable.

Create and update use complete candidate-bound variant review. Retirement uses its plan approval and candidate-bound removal confirmation instead of a current-component gallery. Owner tests-and-evidence approval and the separate release decision apply to every intent.
