# Forma Change Lab — Architecture

> **Demo branch:** the canonical model and release engines are shared with the full sample, but request handling always selects the synthetic source. The live-source and OAuth architecture described below applies to [`main`](https://github.com/autodesk-platform-services/forma-change-lab/tree/main); OAuth routes and live-workspace selection are absent from this publication. See [the demo runtime boundary](DEVELOPMENT.md#anonymous-synthetic-boundary).

Forma Change Lab is the **pre-production and release-management system** for Autodesk Forma hub
configuration. It is where a proposed standard is built, tested, approved, rolled out in waves,
verified and, where APS allows, rolled back.

```text
Capture → Sandbox → Change → Test → Compare → Approve → Release → Verify (→ Rollback)
```

## Principles

1. **One canonical model.** Every capability operates on a `ConfigModel`
   ([`src/lib/model/types.ts`](../src/lib/model/types.ts)). Live capture and the demo hub both produce it;
   the engines only consume it.
2. **Natural keys, not ids.** Folders by path, roles and companies by name, members by email,
   workflows by name. Ids differ per project; a change captured in a sandbox must apply anywhere.
   Always build keys with [`src/lib/model/keys.ts`](../src/lib/model/keys.ts).
3. **Simulation, not impersonation.** "View As" computes access from configuration. No Autodesk
   account is ever impersonated.
4. **A deployment is not done when the API returns 200.** Every write is read back and verified.
5. **Honest support levels.** Each change is `api` (verified write endpoint), `needs_validation`
   (endpoint exists, behaviour unconfirmed) or `manual` (no write API — listed as a manual step and
   still verified). Never claim universal rollback.
6. **Two workspaces that never mix.** `demo` (synthetic hub, no Autodesk calls) and `live` (the
   configured hub, signed-in user only). Every stored record is scoped to one.
7. **Writes are deliberate.** Live writes happen only from a deployment wave or sandbox-project
   creation, after typed confirmation, sequentially, never retried automatically, and are audited.

## Stack and conventions

Same stack and idioms as Hub Lens and Risk Radar:

- Next.js 16 App Router, React 19, TypeScript strict, Tailwind CSS 4. Port **8080**.
- Server components for pages; server actions (`"use server"`) for mutations; client components only
  where interaction needs it. `import "server-only"` at the top of every module that touches the
  store, APS, or secrets.
- Persistence: Node's built-in `node:sqlite` ([`src/lib/db.ts`](../src/lib/db.ts)), one document
  table + sequences + append-only audit log ([`src/lib/store.ts`](../src/lib/store.ts)). Data in `.data/`.
- **Erasable TypeScript only** (`erasableSyntaxOnly`): no enums, no parameter properties, no
  namespaces. Tests run the real source through Node type stripping.
- Tests: `node:test` + `node:assert/strict` in `tests/*.test.ts`, run by `npm test`. Import app code
  with relative paths or `@/…` (the resolver in `scripts/resolve-ts.mjs` handles both and
  extensionless specifiers). Tests that touch the store set `process.env.CHANGE_LAB_DB_FILE = ":memory:"`
  **before** importing store modules.
- No new runtime dependencies without a strong reason. Charts are inline SVG / CSS (see Hub Lens
  `src/components/ui.tsx`).
- Comments explain *why* (Autodesk behaviour, safety reasoning), in the same voice as Hub Lens.

## Directory layout and ownership

```text
src/
  proxy.ts                     OAuth callback hand-off on "/", ?workspace= switch, security headers
  app/
    layout.tsx                 Shell: black header, grouped sidebar (20 workflows), workspace switch
    globals.css                Autodesk brand theme (from Hub Lens) + Change Lab tokens
    page.tsx                   Change Lab home
    api/aps/{login,callback,logout}   3-legged OAuth (callback registered as http://localhost:8080/)
    api/health                 Liveness
    api/deployments/[id]       JSON status for the live deployment monitor (polling)
    sandboxes/ snapshots/ changes/ personas/ simulate/ tests/ packages/ approvals/
    pilots/ waves/ deployments/ validation/ rollback/ history/ settings/
  components/                  Shared UI (ui.tsx, DiffList, PermissionMatrix, AccessTree, WaveTimeline…)
  lib/
    env.ts db.ts store.ts context.ts
    aps/                       auth, authorization, client (+ domain modules: admin, dm, permissions, reviews, submittals, tools)
    model/                     types.ts (THE contract), keys.ts, permissions.ts, model.ts
    engine/                    pure functions: diff, apply, edits, verify, simulate, assertions, library
    sources/                   types.ts (HubSource) · demo/ (synthetic hub) · live/ (APS capture + apply)
    services/                  orchestration: snapshots, sandboxes, personas, tests, packages,
                               deployments, rollbacks, validation, history, dashboard, settings, seed
scripts/seed-demo.ts           Reset and reseed the demo workspace
tests/                         node:test suites
docs/                          Public architecture, usage, security and endpoint documentation
```

## The model

Read [`src/lib/model/types.ts`](../src/lib/model/types.ts) in full before writing code. Highlights:

- `ConfigModel.domains` lists what was captured. A domain that is absent is "not captured", not
  "empty": diffs, tests and verification must skip (or mark `skipped`) rather than report removals.
- `FolderPermission.actions` = permissions set **explicitly** on that folder (what diffs, deploys,
  verifies). `inheritedActions` = what Autodesk reported as inherited; informational only.
- Permission levels ↔ action sets live in [`src/lib/model/permissions.ts`](../src/lib/model/permissions.ts).
  Compare **sets** (`atLeast`, `atMost`, `actionsEqual`), never ranks.
- `Change.id = changeId(entity, key)` — deterministic, so re-diffing yields the same ids.

## Engine (pure, no I/O) — `src/lib/engine/`

Signatures are fixed in the stub files; implement the bodies, keep the signatures.

### Entity registry (`entities.ts`)

One descriptor per `ChangeEntity`: domain, group label, how to list items (with key) from a model,
how to compare two items (returning field diffs), how to write/delete an item into a model, a label
builder, and the default `support` / `reversible` / `risk`. `diff`, `apply`, `verify` and
`lookupEntity` all go through it, so they can never disagree.

| Entity | Domain | Group | Key | Compared fields | Default support | Reversible | Risk |
| --- | --- | --- | --- | --- | --- | --- | --- |
| project | project | Project settings | `"project"` | `type`, `timezone`, enabled `products` (by key/status). **Never** name/jobNumber/status/classification (sandboxes differ by design) | manual | no | low |
| company | companies | Companies | normalizeKey(name) | trade | manual | no | low |
| role | roles | Roles | normalizeKey(name) | — | manual | no | low |
| member | members | Members | email | companyKey, roleKeys (set), projectAdmin, products (set of key:access) | api | yes | medium (high if projectAdmin changes) |
| folder | folders | Folder structure | folderKey(path) | — (a rename is remove + add) | add: api · remove: manual | add: no (Change Lab never deletes folders) · remove: no | add low · remove high |
| permission | permissions | Permissions | permissionKey(folderKey, type, subjectKey) | actions (as a set) | api | yes | high if CONTROL gained, a GROUP subject, or VIEW lost; else medium |
| reviewWorkflow | reviews | Reviews | normalizeKey(name) | status, description, initiators, steps (order, name, type, durationDays, candidates as sets), options | add: api (Reviews is **create-only**: POST workflows) · modify: manual · remove: manual | no (a created workflow can only be deactivated in the UI) | medium |
| submittalManager | submittals | Submittals | `${subjectType}\|${subjectKey}` | — | needs_validation | yes | medium |
| submittalItemType | submittals | Submittals | normalizeKey(title) | active | manual | no | low |
| submittalSettings | submittals | Submittals | `"settings"` | each top-level settings key | manual | no | low |
| formTemplate | forms | Forms | normalizeKey(name) | type, status | manual | no | low |
| assetCategory | assets | Assets | normalised category path | parentKey | needs_validation | no | low |
| assetStatusSet | assets | Assets | normalizeKey(name) | statuses (ordered) | manual | no | low |
| assetCustomAttribute | assets | Assets | normalizeKey(name) | dataType, required, values | needs_validation | no | low |
| location | locations | Locations | normalised path | — | needs_validation | no | low |
| issueType | issues | Issues | normalizeKey(title) | active, subtypes (set) | manual | no | low |
| issueCustomAttribute | issues | Issues | normalizeKey(name) | dataType, required, values | manual | no | low |
| issueRootCauses | issues | Issues | `"rootCauses"` | list (set) | manual | no | low |
| classificationSystem | takeoff | Takeoff | normalizeKey(name) | fields (set) | manual | no | medium |
| dataSchema | takeoff | Integrations | normalizeKey(entity) | fields (set), version | manual | no | high |

The live source refines support at runtime through `HubSource.supportFor()` using the endpoint
support documented in [`APS-ENDPOINTS.md`](APS-ENDPOINTS.md) and the conservative write-support
matrix in [`LIMITATIONS.md`](LIMITATIONS.md#write-support-matrix).

### Labels

Labels read like the release notes an admin would write:

- `Architect gains Edit on /Project Files/Design Coordination` (permission add, or modify that only gains)
- `Subcontractor loses Download on /Project Files/Commercial` (modify that only loses: list lost verbs by `ACTION_LABELS`)
- `Subcontractor changes from View + Download to Edit on /Project Files/Shared` (mixed)
- `Everyone loses explicit View + Download on /Project Files/Plans` (remove)
- `Folder /Project Files/05 Closeout added` · `Folder /Project Files/Old removed`
- `Jordan Lee (jordan.lee@fabrikam.example) added as Design Consultant` · `Jordan Lee: role Architect → Design Consultant` · `Jordan Lee gains Build administrator`
- `Review workflow "Design Review" added` · `Drawing Approval adds Owner Representative to step 3` ·
  `Drawing Approval: step 2 "Architect review" duration 5 → 7 days` · `Design Review removes step "Owner Approval"`
- `Submittal manager mapping added: Document Controller (role)` · `… removed: Project Manager (role)`
- `Takeoff items: field classification1_id removed` (dataSchema)

When a single modify touches several fields, prefer one change with `fields[]` and a label naming
the most important one plus "and N more".

### diff / apply / verify

- `diffModels(before, after)` compares only domains present in **both** models (and in
  `options.domains`). Output order: domain display order (`ALL_DOMAINS`), then key.
- `applyChanges(model, diffModels(model, target))` must produce a model whose diff against `target`
  is empty (property-test this). Never mutate inputs.
- `invertChanges` reverses order and swaps add↔remove / before↔after; it keeps `support` and sets
  `reversible` from the registry for the inverse op.
- `verifyChanges(changes, actual)` — one check per change: add/modify ⇒ the entity exists in
  `actual` and compares equal to `after` on the compared fields; remove ⇒ it no longer exists.
  `expected`/`actual` are short human strings ("Edit", "absent", "View + Download").
  If the change's domain is not in `actual.domains`, the check fails with actual "not captured".
- `applyEdit(model, edit)` implements every `Edit` variant. `set_permission` with level `NONE`
  removes the explicit row; folder `remove_folder` removes the subtree and its permissions;
  `rename_folder` rewrites the subtree's paths/keys and permission keys; edits referencing unknown
  folders/roles throw `Error("Folder /x not found")` style messages.

### Simulation (`simulate.ts`)

- A persona matches a permission subject when: ROLE ∈ persona roles (normalizeKey); COMPANY ==
  persona company; USER == persona email (if set); GROUP "everyone" always (every member is in it).
- Persona with `projectAdmin` ⇒ `MANAGE` on every folder (grant "Project administrator").
- Effective actions on a folder = union of explicit actions of all matching subjects on the folder
  **and every ancestor** (`pathLineage`). (Forma inherits downward; a subfolder can add, not remove.)
- `files` lists every captured folder in tree order with level + grants (nearest first).
- `tools`: derived from persona `products` (Forma product access). Map at least:
  `docs` → Files (per folder permissions) · `build` → Issues ("Create / edit assigned"), RFIs
  ("Create"), Submittals ("Respond", or "Manage" when a submittal manager), Forms ("Fill assigned"),
  Assets ("View / update"), Meetings/Daily logs · `cost` → Cost · `designCollaboration`,
  `modelCoordination`, `takeoff`, `insight`, `projectAdministration`. `none` ⇒ "No access";
  `administrator` ⇒ "Administer". `basis` must say it is simulated from product access because
  tool permission settings and item assignments are outside the captured model.
- `reviews`: `canInitiate` when the persona matches `initiators` (empty initiators ⇒ any member);
  list steps where the persona is a candidate.
- `submittals.isManager` when any manager mapping matches the persona.
- `warnings` for persona roles/company that do not exist in the model (a test against a role that
  isn't there should be explainable, not silently pass).

### Role preview (`role-view.ts`)

`engine/role-view.ts` creates an ephemeral persona for either a captured role (role + Everyone,
without company/email/products/admin assumptions) or a matching captured member (all accumulated
context). It preserves product-access distributions across matching members instead of choosing a
majority default. Uncaptured folder permissions suppress folder results; other capture gaps remain
explicit. Tools are unknown in role-only mode and estimates in member mode. Administrator members
with a captured member-level product receive an override/exception notice rather than ordinary
member capability summaries.

`services/role-view.ts` reads stored, workspace-scoped snapshots/sandboxes only; it neither captures
live data nor saves a persona or audit event. Sandbox comparison unions the captured role catalogues
so removed roles can still be evaluated. Missing baseline member context is reported without
substituting another identity. `RoleSimulation.tsx` serves `/simulate?mode=role`; saved-persona and
matrix modes keep their existing paths. See [ROLE-VIEW.md](ROLE-VIEW.md).

### Assertions (`assertions.ts`) and library (`library.ts`)

Each `Assertion` kind in types.ts gets an evaluator returning `TestResult` with `expected`,
`actual` and `evidence` (e.g. the grants that produced the access). Semantics:

- `folder_access`: effective level vs `level` with `op` (`at_least` ⇒ `atLeast`, `at_most` ⇒ `atMost`,
  `exactly` ⇒ `actionsEqual`, `none` ⇒ no VIEW and no PUBLISH). Missing folder ⇒ `fail` ("folder not found").
- `folder_exists` / `folder_absent`: every path.
- `no_direct_user_permissions`: no explicit USER rows except on `exceptPaths` (project admins excluded).
- `max_managers`: subjects with explicit CONTROL on the folder ≤ max.
- `tool_access`: persona product access compared on none < member < administrator.
- `member_role_count`: members holding the role within [min, max].
- `review_*`: by workflow name (normalizeKey). Missing workflow ⇒ `fail` (except `review_workflow_exists` with `expectActive` semantics).
- `submittal_managers_only`: every ROLE mapping ∈ roleNames, and no USER/COMPANY mappings.
- `custom_attribute_required` / `form_template_exists` / `issue_type_exists` / `location_exists` /
  `classification_system_exists`: presence (+ required flag).
- `schema_fields_present` / `schema_fields_absent`: against `takeoff.dataSchema` entity fields;
  message names the consumer: `ExecutiveTakeoff.pbix expects classification1_id`.
- A test whose domain is not captured ⇒ `skipped` with message "<domain> not captured".
- `runTests` evaluates enabled tests; disabled ⇒ `skipped`.

`TEST_LIBRARY` holds ~20 templates (suite in brackets), referencing personas by name
(`personaId: "persona:Owner Viewer"`):

- [permissions] Owner Viewer must never see /Project Files/Commercial · Subcontractor PM can upload to
  /Project Files/Trade Partners · Subcontractor PM has no access to /Project Files/Owner Confidential ·
  Architect can edit /Project Files/02 WIP · Project Manager manages /Project Files/Commercial ·
  Everyone can view /Project Files/03 Published (use a member persona)
- [structure] Every project requires /Project Files/01 Shared, /02 WIP, /03 Published · Commercial
  folder exists · No legacy /Project Files/Old Drawings folder
- [governance] No user-level folder permissions · At most 2 managers on /Project Files/Commercial ·
  At least one Document Controller · Issues require "Cost Impact"
- [workflow] Architect can initiate Drawing Approval · Design Review contains Owner Approval (role
  Owner Representative, present) · Drawing Approval steps ≤ 10 days · Only Project Managers / Document
  Controllers administer Submittals · Subcontractor PM can respond to Submittals (tool_access build ≥ member)
- [integration] ExecutiveTakeoff.pbix expects takeoff_items.classification1_id ·
  Cost dashboard expects takeoff_items.quantity, unit · No deprecated field takeoff_items.legacy_type_id ·
  Classification system "UniFormat 2010" exists

## Sources — `src/lib/sources/`

### Demo hub (`demo/`)

A deterministic synthetic hub, **"Northwind Builders (Demo)"**, persisted as `demoProject`
documents in the `demo` workspace (each document: `{ id, summary: ProjectSummary, model: ConfigModel }`).
`createDemoSource()` seeds the hub on first use; `applyChanges` really mutates the stored models
(via the engine's `applyChanges`), so deploy → verify → rollback work end to end. Use fictional
names only, `.example` email domains, and a seeded PRNG (no `Math.random`).

Content (keep these names — the seeded Change Lab story and the test library depend on them):

- **Companies:** Northwind Construction (General Contractor) · Fabrikam Architects (Architecture) ·
  Adatum Structural (Structural Engineering) · Contoso Mechanical (HVAC Heating, Ventilating, & Air
  Conditioning) · Litware Electrical (Electrical) · Woodgrove Interiors (Finishes | Drywall) ·
  Tailspin Development (Owner) · Proseware Commissioning (Commissioning).
- **Roles:** Project Manager · Project Engineer · Superintendent · Architect · Design Consultant ·
  Subcontractor · Owner Representative · Executive · BIM Manager · Document Controller ·
  Safety Manager · Estimator.
- **Members:** 25–40 per project, fictional people across the companies/roles; 2 project admins
  (Northwind PMs). Products: GC staff `build` administrator/member + `docs` + `cost` (PMs/Estimator);
  design team `docs` + `designCollaboration`; subcontractors `docs` + `build` member, `cost` none;
  owner `docs` + `insight` member.
- **Standard folders (2026 template):**
  `/Project Files` › `01 Shared`, `02 WIP` (› `Architecture`, `Structure`, `MEP`), `03 Published`,
  `04 Archive`, `Commercial` (› `Contracts`, `Change Orders`), `Owner Confidential`,
  `Design Coordination`, `Subcontractors` (› `Mechanical`, `Electrical`, `Drywall`), `Trade Partners`,
  `Safety`; and `/Plans` › `Issued for Construction`, `Superseded`.
- **Standard permissions (explicit):**
  - `/Project Files`: ROLE Project Manager MANAGE · ROLE Document Controller MANAGE
  - `/Project Files/01 Shared`: GROUP Everyone VIEW_DOWNLOAD · ROLE Design Consultant VIEW_DOWNLOAD_UPLOAD
  - `/Project Files/02 WIP`: ROLE Architect EDIT · ROLE Design Consultant EDIT · ROLE BIM Manager EDIT · COMPANY Northwind Construction VIEW_DOWNLOAD
  - `/Project Files/03 Published`: GROUP Everyone VIEW_DOWNLOAD
  - `/Project Files/Commercial`: ROLE Estimator EDIT · ROLE Executive VIEW_DOWNLOAD · ROLE Subcontractor VIEW_DOWNLOAD
  - `/Project Files/Owner Confidential`: COMPANY Tailspin Development EDIT · ROLE Executive VIEW
  - `/Project Files/Design Coordination`: ROLE Architect VIEW_DOWNLOAD · ROLE Design Consultant EDIT · ROLE BIM Manager MANAGE
  - `/Project Files/Subcontractors`: ROLE Subcontractor VIEW; `…/Mechanical`: COMPANY Contoso Mechanical EDIT; `…/Electrical`: COMPANY Litware Electrical EDIT; `…/Drywall`: COMPANY Woodgrove Interiors EDIT
  - `/Project Files/Trade Partners`: ROLE Subcontractor VIEW_DOWNLOAD_UPLOAD
  - `/Project Files/Safety`: ROLE Safety Manager MANAGE · GROUP Everyone VIEW_DOWNLOAD
  - `/Plans`: GROUP Everyone VIEW_DOWNLOAD · ROLE Document Controller MANAGE
  - plus inherited actions computed down the tree (fill `inheritedActions` like Autodesk would).
- **Reviews:** "Drawing Approval" — initiators roles Architect, Project Manager, Document Controller;
  steps: 1 "Architect review" REVIEWER (Architect, Design Consultant, 5 days), 2 "PM approval"
  APPROVER (Project Manager, 3 days). "Design Review" — initiators Design Consultant, Architect;
  steps: 1 "Consultant review" REVIEWER (Design Consultant, 7 days), 2 "Owner Approval" APPROVER
  (Owner Representative, 5 days). "Submittal Package Review" — initiators Project Engineer; 1 step
  REVIEWER (Architect, 10 days).
- **Submittals:** manager mappings ROLE Project Manager; item types Shop Drawings, Product Data,
  Samples, Mock-ups, Warranties; settings `{ customIdentifier: { enabled: true, sequenceType: "global" }, defaultReviewDays: 10 }`.
- **Forms:** Daily Report, Safety Inspection, Pre-Task Plan, QA/QC Checklist, Punch Walk.
- **Assets:** categories Mechanical › AHU, VAV Box; Electrical › Panelboard; Plumbing › Pump;
  status set "Default": Ordered, Delivered, Installed, Commissioned; custom attributes Manufacturer
  (text, required), Warranty End (date).
- **Locations:** Building A › Level 1–4, Building B › Level 1–2, Site.
- **Issues:** types Quality, Safety, Design, Commissioning, Punch List; custom attributes Cost Impact
  (list Yes/No/Unknown, required), Trade (list); root causes Design Error, Coordination,
  Workmanship, Owner Change, Unforeseen Condition.
- **Takeoff:** classification system "UniFormat 2010" (fields classification1_id, classification1_code,
  classification1_name); dataSchema `takeoff_items` (id, project_id, package_id, type_id, name,
  quantity, unit, classification1_id, classification1_code),
  `takeoff_types` (id, name, classification1_id), `takeoff_packages` (id, name).
- **Projects:** 3 templates — "2026 Standard Project Template" (exactly the standard above),
  "2025 Legacy Project Template" (no Trade Partners, no Owner Confidential, no Design Review),
  "Healthcare Project Template" (standard + `/Project Files/Infection Control`); 47 production
  projects (2 pilots + 20 wave 1 + 24 enterprise + "Riverside Takeoff Pilot") cut from the 2026
  standard with light, deterministic drift. Every project, templates included, has at least one
  member in every role. Required drift:
  - Pilots: "Harbor Point Tower", "Riverside Medical Center" — clean standard.
  - Wave 1 (20 named projects) — clean, **except** "Cedar Ridge Elementary", which has no
    `/Project Files/Design Coordination` folder (CP-0024's permission write there must fail → exception).
  - Enterprise (24 named projects) — mostly clean; "Lakeside Logistics Hub" and "Summit Data Center"
    lack the "Design Review" workflow; "Old Mill Lofts" has a direct USER permission on
    `/Project Files/Commercial`; "Bayview Clinic" is still on the 2025 legacy folder set.
  - "Riverside Takeoff Pilot" (in no rollout group) — a production project on the **new Classifications schema**:
    classification system "Forma Classifications" (fields classification_id, classification_system_id,
    classification_code), `takeoff_items` without classification1_id/classification1_code but with
    classification_id, classification_system_id.
- Project ids: deterministic UUID-shaped strings derived from the name (e.g. sha256 → 8-4-4-4-12).

Exported helpers beyond the stub: `DEMO_HUB_NAME`, `DEMO_PROJECT_GROUPS` (`{ pilots, wave1, enterprise }`
as project-id arrays, for the seed), and `demoProjectIdByName(name)`.

### Live source (`live/`)

`createLiveSource({accessToken, hubId, region, userId})` implements `HubSource` against APS using
`apsFetch`/`apsPaginate`/`mapLimit` from [`src/lib/aps/client.ts`](../src/lib/aps/client.ts). Endpoint
behavior and the sample's deliberately conservative support levels are summarized in
[`APS-ENDPOINTS.md`](APS-ENDPOINTS.md) and [`LIMITATIONS.md`](LIMITATIONS.md). Rules:

- **Capture** per domain; a failing domain adds a warning and is left out of `model.domains` — never
  fails the whole capture. Folder walk: user-facing roots only ("Project Files", "Plans"), BFS,
  `maxDepth` default 6, `maxFolders` default 400, `mapLimit` 4; permissions per folder with
  `mapLimit` 4. Record `requests`.
- Subject keys: ROLE/COMPANY/GROUP by normalised name, USER by email. Members' roleKeys from
  `roles[].name`; companyKey from `companyName`.
- **Apply** resolves natural keys to the target project's ids at apply time (folder path → URN via a
  fresh folder walk; role name → industry role id; company name → company id; email → project user
  id) and reports `failed` with a precise message when a key cannot be resolved ("Role
  'Subcontractor' does not exist in this project"). Batch permission writes per folder. Unsupported
  changes return `manual` with instructions. **Never** delete folders. **Never** retry a write.
- `supportFor(change)` returns the live support level per research (e.g. permission → api).

## Services — `src/lib/services/`

Services take a `ServiceContext` (`src/lib/services/context.ts`) — workspace, actor, source, clock —
and persist through `src/lib/store.ts`. They never import `next/*`, so the seed script and tests can
run them. They audit every state change with `appendAudit`.

Required API (exact names; pages call these):

```ts
// snapshots.ts
listSnapshots(ctx): Snapshot[]                       // newest first; fine to include models
getSnapshot(ctx, id): Snapshot | null
captureSnapshot(ctx, { projectId, domains, label?, kind?, pinned?, deploymentId? }): Promise<Snapshot>
saveModelAsSnapshot(ctx, { model, label, kind, projectId?, projectName?, pinned?, deploymentId? }): Snapshot
compareSnapshots(ctx, aId, bId): { a: Snapshot; b: Snapshot; changes: Change[] }
setSnapshotPinned(ctx, id, pinned): Snapshot
deleteSnapshot(ctx, id): void                        // refuses pinned or referenced snapshots

// sandboxes.ts
listSandboxes(ctx): Sandbox[]
getSandbox(ctx, id): Sandbox | null
createSandbox(ctx, { name, description, kind: "model" | "project", domains,
  source: { kind: "project" | "template" | "baseline" | "blank"; projectId?: string; snapshotId?: string },
  confirmProjectCreation?: boolean }): Promise<Sandbox>
applySandboxEdits(ctx, id, edits: Edit[]): Sandbox
revertSandboxChange(ctx, id, changeId): Sandbox      // restore one entity to its baseline state
resetSandbox(ctx, id): Sandbox
sandboxChanges(ctx, id): Change[]                    // diffModels(baseline.model, working), support via ctx.source.supportFor
archiveSandbox(ctx, id): Sandbox

// personas.ts
listPersonas(ctx): Persona[]
getPersona(ctx, id): Persona | null
savePersona(ctx, input: Omit<Persona, "id" | "createdAt" | "updatedAt"> & { id?: string }): Persona
deletePersona(ctx, id): void
simulate(ctx, { personaId, target: { kind: "sandbox" | "snapshot"; id: string }, baseline?: boolean }): SimulationResult
compareAccess(ctx, { personaId, sandboxId }): Array<{ path; before; after }>   // baseline vs working

// tests.ts
listTests(ctx, suite?): RegressionTest[]
getTest(ctx, id): RegressionTest | null
saveTest(ctx, input: Omit<RegressionTest, "id" | "createdAt" | "updatedAt"> & { id?: string }): RegressionTest
deleteTest(ctx, id): void
addTestFromLibrary(ctx, templateKey): RegressionTest
runTestSuite(ctx, { target: { kind: "sandbox" | "snapshot" | "project"; id: string }, suites?: TestSuite[],
  testIds?: string[], context?: TestRun["context"] }): Promise<TestRun>   // project ⇒ fresh capture first
listTestRuns(ctx, filter?: { targetId?: string; limit?: number }): TestRun[]
getTestRun(ctx, id): TestRun | null
nextTestRunId(ctx): string                           // "2026.10.01.04"

// settings.ts
getSettings(ctx): WorkspaceSettings                  // { requiredApprovals, allowSelfApproval, maxProjectsPerWave, maxExceptionsPerWave, captureMaxFolders, captureMaxDepth }
saveSettings(ctx, patch): WorkspaceSettings

// packages.ts
listPackages(ctx): ChangePackage[]
getPackage(ctx, id): ChangePackage | null
createPackage(ctx, { sandboxId, title, description, changeIds?: string[], validationTestIds: string[],
  deploymentTargets: string[], affectedPersonaIds?: string[] }): ChangePackage   // draft, "CP-0001"…
updateDraftPackage(ctx, id, patch): ChangePackage    // refuses unless status === "draft"
submitPackage(ctx, id): ChangePackage                // requires a test run on the sandbox; hashes content
decidePackage(ctx, id, { decision, comment }): ChangePackage   // approvals; immutable after approved
packageIntegrity(pkg): { ok: boolean; expected?: string; actual: string }

// deployments.ts
listDeployments(ctx): Deployment[]
getDeployment(ctx, id): Deployment | null
planDeployment(ctx, { packageId, waves: Array<{ name; kind; projectIds }>, policy? }): Deployment
startWave(ctx, deploymentId, waveIndex, { confirm: string }): Deployment   // confirm must equal the deployment id; runs in background, returns immediately
executeWave(ctx, deploymentId, waveIndex): Promise<Deployment>            // awaitable demo-only form (seed, tests)
acceptException(ctx, deploymentId, waveIndex, projectId, comment): Deployment
retryProject(ctx, deploymentId, waveIndex, projectId, input?: { confirm: string }): Promise<Deployment> // live requires deployment id
pauseDeployment(ctx, id) / resumeDeployment(ctx, id) / cancelDeployment(ctx, id): Deployment

// rollbacks.ts
listRollbacks(ctx): Rollback[]
getRollback(ctx, id): Rollback | null
planRollback(ctx, { deploymentId, projectIds }): Promise<Rollback>       // captures current state, computes inverse changes
executeRollback(ctx, id, { confirm: string }): Promise<Rollback>

// validation.ts
validateRelease(ctx, { deploymentId, projectIds?, previousValidationId? }): Promise<ReleaseValidation>  // re-capture + re-verify after release
listValidations(ctx): ReleaseValidation[]

// history.ts / dashboard.ts
releaseHistory(ctx): ReleaseHistoryEntry[]           // packages, deployments, rollbacks, validations + audit
homeSummary(ctx): HomeSummary                        // counts, lifecycle stage counts, metrics, recent activity

// seed.ts
ensureDemoSeeded(ctx): Promise<void>                 // idempotent; seeds the demo workspace story once
resetDemoWorkspace(ctx): Promise<void>
```

### Deployment execution (per project)

1. Capture and persist a **pre-deploy snapshot** before the first write (rollback target). Deliberate retries preserve this original snapshot.
2. Skip changes already in their `after` state (`noop`).
3. `source.applyChanges` (live: sequential, never retried).
4. Capture a **post-deploy snapshot** and `verifyChanges(package.changes, post)`.
5. Run the package's validation tests on the post model.
6. `verified` when every applicable change applied and verified and every enabled blocker test passed (an uncaptured domain cannot verify);
   `exception` otherwise (with the reason); `failed` when the project could not be processed.

After a wave: exceptions > `policy.maxExceptionsPerWave` ⇒ deployment `paused`; otherwise the next
wave waits for manual promotion (`requireManualPromotion`). Last wave done ⇒ `completed`, package
`released`. The "Sandbox" wave for a model sandbox re-runs the validation tests against the sandbox
model and confirms the package matches the sandbox diff.

Live waves always require manual promotion and typed confirmation. Deployments, retries and rollbacks share one project writer lock from capture through verification. These locks and the executor registry support **one Node process**. Reads recover interrupted executions without replaying writes: running deployment projects become failed and the deployment pauses; incomplete rollback work is failed and needs a fresh plan after inspection. Failed deployment projects block resume/promotion until deliberate retry or cancellation.

### Seeded demo story (`seed.ts`)

Seed through the real services so every record is consistent: 4 personas (Project Manager —
Northwind Construction / Project Manager, admin; Architect — Fabrikam Architects / Architect;
Subcontractor PM — Contoso Mechanical / Subcontractor; Owner Viewer — Tailspin Development /
Owner Representative), the whole test library, a pinned **"Production baseline YYYY.MM.DD"** snapshot
of the 2026 template, then:

- Sandbox **"2027 Standard Project Permissions"** (from the 2026 template) — only API-writable
  changes, because Reviews workflows cannot be edited through APS: Architect gains Edit on
  `/Project Files/Design Coordination`; Subcontractor loses Download on `/Project Files/Commercial`
  (VIEW_DOWNLOAD → VIEW); Estimator changes from Edit to View + Download + Upload on Commercial;
  Submittal managers Project Manager → Document Controller; new folder `/Project Files/05 Closeout`
  with Document Controller MANAGE and GROUP Everyone VIEW_DOWNLOAD. A passing test run → package
  **CP-0024** "2027 Standard Project Permissions" (bump the sequence so it is 0024) → approved →
  deployment **DEP-0007**: Sandbox passed, Pilot projects 2/2 verified, Wave 1 19 verified + 1
  exception (Cedar Ridge Elementary), Enterprise rollout planned (24 projects) and the deployment
  paused at the gate.
- Sandbox **"Q4 Review workflow refresh"** (active) with: Drawing Approval adds a step 3 "Owner
  sign-off" (APPROVER, Owner Representative, 3 days); Drawing Approval step 1 duration 5 → 7;
  Design Review removes step "Owner Approval"; Subcontractor lowered to VIEW_DOWNLOAD on
  `/Project Files/Trade Partners`. Its latest run has exactly two failures:
  `Subcontractor PM can upload to /Project Files/Trade Partners` and `Design Review contains Owner
  Approval`. Its workflow changes show as `manual` — the honest support level.
- Classifications scenario: snapshots "Legacy classification configuration" (a clean project) and
  "New classification configuration" (Riverside Takeoff Pilot), with integration runs: legacy PASS,
  new FAIL (`ExecutiveTakeoff.pbix expects classification1_id`).
- Audit entries spread over the previous two weeks (pass historic `at`).

## UI

Autodesk brand theme exactly as Hub Lens (`../forma-activity-console/docs/ARCHITECTURE.md` › UI
conventions; `src/app/globals.css`): black header with the white Autodesk mark and yellow titles,
off-white body, white cards with `#D5D5CB` borders, **Yellow `#FFFE00` as the action accent** (black
text on yellow, yellow fills carry a 1px `#D5D5CB` border), Blue/Teal for data, Artifakt Legend
headings / Artifakt Element body with Arial as the only fallback. Status colours: verified/pass →
teal tint; exception/warn → gold; failed/fail → `#D34612`-ish (the brand's visited-link red);
neutral → light gray.

Navigation (left sidebar, grouped; every item is a real page):

| Group | Items |
| --- | --- |
| Overview | Change Lab home `/` |
| Build | Sandboxes `/sandboxes` · Create from project `/sandboxes/new?from=project` · Create from template `/sandboxes/new?from=template` · Configuration snapshots `/snapshots` · Change explorer `/changes` |
| Test | Test personas `/personas` · Permission simulation `/simulate` · Regression tests `/tests/regression` · Workflow tests `/tests/workflow` · Integration tests `/tests/integration` · Test library `/tests/library` |
| Release | Change packages `/packages` · Approvals `/approvals` · Pilot projects `/pilots` · Release waves `/waves` · Deployment monitor `/deployments` · Post-release validation `/validation` · Rollback `/rollback` · Release history `/history` |
| Admin | Settings & connection `/settings` |

The header shows the workspace switch (Demo hub · Live hub) and sign-in state. The live workspace
without a session renders a sign-in gate on every page instead of data.

## Safety rules for live writes

- Only deployments (`startWave`, `retryProject`, `executeRollback`) and sandbox-project creation
  write to Forma. Each requires a typed confirmation and is audited with the request list.
- Writes are sequential per project, never retried, and capped at `maxProjectsPerWave` (default 50).
- Change Lab never deletes projects or folders.
- Approved packages are immutable; the content hash is re-checked before every wave.
