# Usage

Change Lab follows one lifecycle:

```text
Capture → Sandbox → Change → Test → Compare → Approve → Release → Verify (→ Rollback)
```

Everything works on one model of a project's configuration: project settings, companies, roles, members, folders, folder permissions, Reviews, Submittals, Forms, Assets, Locations, Issues and Takeoff. Change Lab keys that model by **names, not ids**: folders by path, roles and companies by name, members by email, workflows by name. Ids differ in every Forma project; a change built against one project has to apply to any other, so it is resolved to the target project's ids only at the moment it is written.

A domain that was not captured is **not captured**, never "empty". Diffs, tests and verification skip it rather than reporting everything in it as removed.

## A tour of the demo story

Open <http://localhost:8080> without signing in, or choose **Demo hub** in the header. The demo workspace seeds itself on first use with a fortnight of standards work on the synthetic hub "Northwind Builders (Demo)": 3 templates, 47 production projects, fictional people and `.example` email addresses. The story is built through the real services, so the hashes, test results and deployment outcomes are what Change Lab itself produced.

### CP-0024 "2027 Standard Project Permissions"

A model sandbox of the same name was cut from the pinned **Production baseline** snapshot of the 2026 Standard Project Template and edited into eight changes:

- `Architect gains Edit on /Project Files/Design Coordination`
- `Subcontractor loses Download on /Project Files/Commercial`
- `Estimator loses Edit on /Project Files/Commercial` (Edit → View + Download + Upload)
- `Folder /Project Files/05 Closeout added`, with Document Controller **Manage** and Everyone **View + Download** on it
- Submittal managers move from the Project Manager role to the Document Controller role (one mapping removed, one added)

The sandbox's test run passed 22 of 22. The 18 passing permission, structure, governance and workflow tests became the package's validation tests, the package was submitted (which sealed its content hash) and approved by someone other than its author.

Open **Change packages › CP-0024** to see the changes, the test run it was approved against, the integrity check and the approval trail.

### DEP-0007, paused at the gate

**Deployment monitor › DEP-0007** shows the rollout of CP-0024:

| Wave | Result |
| --- | --- |
| Sandbox | Passed. The package still matches the sandbox, and the validation tests pass on the sandbox model. |
| Pilot projects | 2 of 2 verified (Harbor Point Tower, Riverside Medical Center). |
| Wave 1 | 19 of 20 verified, 1 exception. |
| Enterprise rollout | 24 projects planned, not started. |

The exception is **Cedar Ridge Elementary**, which has no `/Project Files/Design Coordination` folder. The Architect permission on that folder could not be set, so Change Lab wrote nothing for it and reported: *Folder /Project Files/Design Coordination does not exist in this project, so the permission can't be set.* The deployment's policy allows 0 open exceptions per wave, so DEP-0007 paused at the gate after Wave 1.

From here you can try the three ways forward:

1. **Accept the exception.** Give a reason ("Cedar Ridge has no coordination folder by design"). The reason is kept in the release record, the gate re-evaluates and clears, and the Enterprise rollout can be promoted.
2. **Retry the project.** Useful after fixing the cause in Forma. In the demo hub the folder is still missing, so the retry ends in the same exception.
3. **Roll the project back.** See [Roll back](#roll-back).

If you then promote the Enterprise rollout (type `DEP-0007` to confirm), the deliberate drift in that wave shows up: Lakeside Logistics Hub and Summit Data Center have no "Design Review" workflow, and Bayview Clinic is still on the 2025 folder set, so blocker tests fail there and the gate pauses again. Old Mill Lofts has a direct user permission on Commercial; that fails a *major* (non-blocker) test, so it verifies with a noted failure.

### "Q4 Review workflow refresh": a sandbox with two failing tests

A second sandbox, still active, refreshes the review workflows: Drawing Approval gets a third "Owner sign-off" step and a longer first step, Design Review loses its "Owner Approval" step, Submittal Package Review gets shorter, and Subcontractor drops to View + Download on `/Project Files/Trade Partners`.

Its latest run failed exactly two tests:

- `Subcontractor PM can upload to /Project Files/Trade Partners`
- `Design Review contains Owner Approval`

Both are blockers, so this sandbox cannot be packaged until they are fixed or the tests are deliberately changed. Its workflow changes show as **manual**: the Reviews API is create-only, so an existing workflow cannot be edited through APS. That is the honest support level, not a defect.

### The Classifications scenario

Two snapshots compare Takeoff configuration: **Legacy classification configuration** (a project on "UniFormat 2010" with `classification1_id`) and **New classification configuration** (Riverside Takeoff Pilot, on the new Forma Classifications schema). The integration suite passes 4 of 4 on the legacy snapshot and fails 2 of 4 on the new one, including `ExecutiveTakeoff.pbix expects takeoff_items.classification1_id`. That is the point of integration tests: a configuration change that is valid in Forma can still break a report that reads it.

Reset the demo at any time with `npm run seed:demo`.

## Capture a baseline

**Configuration snapshots** captures one project into a snapshot: an immutable copy of its configuration with a SHA-256 hash over the canonical JSON, so reordering keys does not change it and editing a value does.

1. Choose the project and the domains to capture. The live workspace defaults to project settings, companies, roles, members, folders, permissions, Reviews and Submittals. Forms, Assets, Locations, Issues and Takeoff cost several extra requests per project, so they are opt-in per capture or in **Settings**.
2. Read the warnings after the capture. A domain Autodesk refused (401/403/404, or a BIM 360 project for Reviews and Submittals) is left out with a warning; it does not fail the whole capture. A folder walk that hit the **Capture folder limit** or **Capture folder depth** says so.
3. **Pin** the snapshot that represents your production standard. Pinned snapshots, and snapshots a sandbox, package, deployment or rollback refers to, cannot be deleted.

Capture as a **project administrator** of the project. Many Forma reads are filtered by the caller's own permissions, so a non-administrator captures only the folders and tool settings they can see.

Live captures are paced to Autodesk's rate limits. Folder permissions dominate: about 90 folders a minute. See [capture limits](LIMITATIONS.md#capture-limits).

## Build a sandbox

A sandbox is a baseline snapshot plus a working model. The proposed change is always recomputed as the difference between the two, never stored separately, so the change list cannot drift from what you edited.

Start from one of four sources:

| Source | Baseline |
| --- | --- |
| **Project** (*Create from project*) | A fresh capture of a production project. |
| **Template** (*Create from template*) | A fresh capture of a template project. A template is a standard, so its capture is stored as a baseline. |
| **Baseline** | An existing snapshot, reused as is (the demo story uses the pinned production baseline). |
| **Blank** | An empty model with the two user-facing roots, `/Project Files` and `/Plans`, plus the hub's roles and companies from a template capture, so your first edits are about the standard. |

Choosing permissions brings folders with it, and choosing members, permissions, Reviews or Submittals brings roles and companies, because those domains name them.

Then choose the kind:

- **Model sandbox** (the default). Nothing exists in Forma. Its first deployment wave re-checks the package against the sandbox and re-runs the tests on the sandbox model.
- **Real sandbox project.** Change Lab creates a Forma project named `[Change Lab] <sandbox name>` and, once Autodesk reports it active, adds you as its project administrator. It writes to Forma, so it asks for explicit confirmation. The first deployment wave then deploys to that project before any production project. Two things to know:
  - Only a **template** source clones content: Hub Admin copies the template into the new project. From any other source the new project starts empty, so the sandbox wave reports exceptions for changes that depend on folders or members it does not have. Use a template source for real sandbox projects.
  - Forma projects cannot be deleted or archived through APS. Archive sandbox projects yourself in **Hub Admin › Projects** when you are done.

## Edit

Open a sandbox to edit its working model. Every edit is all or nothing: if one edit in a batch is invalid, nothing is saved and the message says which one. Every edit also clears the sandbox's last test run, because that run no longer describes the model.

- **Permissions matrix.** Set the explicit level of a role, company, user or Everyone on a folder: View, View + Download, View + Download + Publish markups, View + Download + Upload, Edit or Manage. **None** removes the explicit row. Forma inherits downward and a subfolder can only add, so the matrix shows inherited access separately from what is set on the folder.
- **Folders.** Add, rename and remove folders. A rename is a remove plus an add, because folders are keyed by path.
- **Members.** Add or update a member by email with company, roles, project administrator flag and product access, or remove one.
- **Reviews.** Create a workflow, add or remove steps, change a step's duration and change who can initiate.
- **Submittals.** Set which roles, companies or users are submittal managers.
- **Other domains.** Add or remove Issues and Assets custom attributes, add roles and companies, and describe the data schema downstream integrations read.

To undo one change, **revert** it in the change list. Whatever it depends on comes with it: reverting an added folder also reverts the folders and permissions added beneath it. **Reset** returns the sandbox to its baseline and clears the edit log.

## Personas and View As

A persona is a kind of project member: a company, one or more roles, an optional email, a project administrator flag and product access ("Subcontractor PM", "Owner Viewer"). **A persona is never an Autodesk account.** View As is a simulation: it computes from the configuration what someone with that company and those roles would get. No one is impersonated, which is why a persona can be checked against a sandbox that only exists in Change Lab.

- **Test personas** lists them. *Derive product access* fills a persona's products from the most common access of matching members in a reference snapshot. *Add library personas* creates the four the test library is written against. Those use the demo hub's company names; in the live workspace, edit them to match your hub's companies and roles. A persona whose role or company does not exist in the model is flagged, so a test against it is explainable rather than silently passing.
- **Permission simulation** shows a persona's effective access on every captured folder, with the grants that produced it, nearest first. Against a sandbox it shows before → after. Effective access is the union of every matching explicit grant on the folder and its ancestors; a project administrator gets Manage everywhere.
- **View as role** opens from Test personas or Permission simulation. Choose a captured snapshot or sandbox and a project role. Role grants only includes that role, Everyone and folder inheritance. Select a captured member to add their company, all roles, individual grants, administrator status and product access. Tool access cannot be determined from the role alone; the preview shows member product-access counts and marks tool estimates separately. See [Role View As](ROLE-VIEW.md).
- **Tools** in the simulation are derived from product access (for example, Build member ⇒ Issues "Create / edit assigned", Submittals "Respond" or "Manage" for a submittal manager). Tool permission settings and item assignments were not captured; every estimate states this limit. Administrator member previews flag overrides and tool-specific exceptions for validation in Forma.

## Test

A test is one assertion with a suite and a severity:

| Suite | Nav item | Examples |
| --- | --- | --- |
| permissions | Regression tests | `Owner Viewer must never see /Project Files/Commercial` |
| structure | Regression tests | `Every project requires /Project Files/01 Shared, /02 WIP, /03 Published` |
| governance | Regression tests | `No user-level folder permissions`, `At most 2 managers on /Project Files/Commercial` |
| workflow | Workflow tests | `Architect can initiate Drawing Approval`, `Only Project Managers / Document Controllers administer Submittals` |
| integration | Integration tests | `ExecutiveTakeoff.pbix expects takeoff_items.classification1_id` |

Severity matters: only a failed **blocker** stops a package from being submitted or makes a deployed project an exception. Major and minor failures are reported but do not block. A disabled test is reported as skipped, and so is a test whose domain was not captured ("takeoff not captured").

Run tests against a sandbox's working model, a stored snapshot, or a project. A project run captures the project first with the default domains, so the run points at the exact state it judged. Run ids read like `2026.10.01.04`: the date and that day's sequence.

**Test library** holds 22 ready-made templates. Add any of them; they bind to personas by name.

## Compare and the change explorer

- **Compare** two snapshots to see what would have to change to turn one into the other: a template against a production project, last month's baseline against today's capture.
- **Change explorer** lists a sandbox's changes the way an administrator would write release notes, such as `Subcontractor loses Download on /Project Files/Commercial`. Each change carries:
  - **Support:** `api` (a verified write endpoint), `needs_validation` (an endpoint exists, but its behaviour for this case has not been proven) or `manual` (no write API; listed as a manual step and still verified). In the live workspace the level comes from the [write-support matrix](LIMITATIONS.md#write-support-matrix). The demo hub can write everything, so it uses each entity's default level; the Everyone grant in CP-0024, for example, is `api` in the demo and `manual` in a live hub.
  - **Risk:** for example high when a permission grants Manage, names a group subject or takes View away, when a folder is removed, or when a member's project administrator flag changes.
  - **Reversible:** whether a rollback could undo it.

## Package, submit, approve

1. **Change packages › New package.** Choose the sandbox, all of its changes or a subset, the validation tests every wave will re-run, and the deployment targets. Affected personas are filled in automatically from the personas whose simulated access the sandbox changes. A draft can still be edited.
2. **Submit.** Change Lab refuses unless:
   - the sandbox has a test run since its last edit;
   - no blocker test failed or errored in that run;
   - every packaged change still matches the sandbox.

   Submitting **seals** the package: a SHA-256 hash over the canonical JSON of its title, description, sandbox, baseline, changes, validation tests, targets and test run.
3. **Approvals.** Approvers approve, reject (final) or request changes (back to draft, seal removed). **Settings** decides how many approvals are needed and whether the author may approve their own package. The integrity check runs before every decision; an approver never signs off on content that differs from what was submitted.

An approved package is **immutable**. Its hash is checked again when a deployment is planned and before every wave and retry. To change an approved package, build a new one.

## Pilots, waves and the deployment monitor

1. **Pilot projects.** Pick the approved package and its first real projects. *Dry check* captures a project read-only and reports what the package would trip over (a missing folder, role or company) and what is already in place. Nothing is written. In the live workspace each check is real APS reads, so the page runs them on request.
2. **Release waves.** Plan the waves (pilot, wave, enterprise) and the gate policy. A project deploys in one wave only, a wave holds at most **Projects per wave** projects (Settings, default 50), and a package has one open deployment at a time. A **Sandbox** wave is always first: for a model sandbox it re-checks the package against the sandbox, and for a real sandbox project it deploys there.
3. **Deployment monitor.** Start a wave by typing the deployment id (for example `DEP-0007`). The wave runs in the background, one project at a time, and the page refreshes until it finishes.

For every project, Change Lab:

1. captures and saves a **pre-deploy snapshot** before the first write (the rollback target, preserved across retries);
2. skips changes that are already in their target state;
3. writes the rest, sequentially, never retrying a write;
4. captures a **post-deploy snapshot** and verifies every change against it;
5. runs the package's validation tests on that snapshot;
6. marks the project **verified** (every change in place, every enabled blocker passed), **exception** (with the reason) or **failed** (the project could not be processed).

A deployment is not done when the API returns 200; a project is only verified when the read-back shows every change in place. A manual change stays an exception ("Manual step pending") until someone makes it in Forma and the project is retried.

**The gate.** After a wave, open issues (unaccepted exceptions plus failures) are compared with the policy:

| Policy | Default | Effect |
| --- | --- | --- |
| Exceptions per wave | 0 (Settings) | More open issues than this pauses the deployment at the gate. |
| Halt on failure | on | The first failed project stops the wave and pauses the deployment. |
| Manual promotion | on | The next wave waits for a person to start it. Always required in live mode. |

At the gate:

- **Accept exception** records why a project may stay as it is; the gate re-evaluates and may clear.
- **Retry** runs one exception or failed project again (type the deployment id). It goes through the same integrity check as a wave and retains the original rollback baseline.
- **Pause** stops after the project in progress. **Resume** lifts a pause and never writes; continue a stopped wave by starting it again. Failed projects must be deliberately retried before resume or promotion.
- **Cancel** (type the deployment id) skips everything not yet started. Projects already deployed keep the change; plan a rollback if they should not.

The last wave completing marks the package **released**.

Run release execution in one Node process. A project already being deployed, retried or rolled back refuses an overlapping write. After a process restart, loading the interrupted deployment marks running projects failed, pauses the deployment and records recovery; it never repeats a write automatically. Inspect each project, then retry deliberately or cancel.

## Post-release validation

Some time after a release, **Post-release validation** captures every verified project of a deployment again and:

- re-verifies each package change against what Forma holds now;
- reports **drift**: anything the package touched that differs from the verified post-deploy snapshot (a hand edit, another tool);
- re-runs the package's validation tests.

By default it checks the verified projects. Include exceptions to check those projects too. **Validate again** preserves the original run's project selection, including exceptions. An enabled blocker skipped because its domain was not captured prevents verification. Validation only reads.

## Roll back

Rollback is **partial by design**. Forma does not allow undoing everything through APS, and Change Lab never overwrites someone's later edit.

1. **Plan** a rollback for chosen projects of a deployment. Change Lab captures each project now and, for every package change, compares three states: before the deployment, what the deployment wrote, and now. The plan lists, per project:
   - **Inverse changes** it will write, in reverse package order. For example, *Estimator gains Edit on /Project Files/Commercial* undoes the package's Estimator change.
   - **Blocked** changes and why: changed since the deployment ("won't overwrite a later edit"), or not reversible (an added folder, since Change Lab never deletes folders; a created review workflow; a setting with no write API).
   - **Unchanged** changes: already in their pre-deployment state, or never applied there.
2. **Execute** the plan by typing its id (for example `RB-0001`). Each project is captured again first; an inverse change whose starting point moved since planning is dropped and listed, not written. Every write is verified by read-back.

Each project ends **rolled back**, **partial** (something was blocked or did not verify) or **failed**. Rolling back a CP-0024 pilot in the demo restores the permissions and submittal managers and leaves `/Project Files/05 Closeout` in place, so it ends partial. A deployment becomes **rolled back**, and its package **rolled back**, only when every deployed project was fully restored.

After a process restart, an interrupted rollback preserves completed results and pre-rollback snapshots, fails incomplete work and records recovery. Inspect the projects and create a fresh plan; the application never resumes rollback writes automatically.

## Release history and audit

**Release history** is one timeline of packages, approvals, waves, project results, exceptions, retries, rollbacks and validations. It is read from the append-only audit log that every state change writes, with the actor and time from the request. Project entries record the `METHOD /path` of every write Autodesk was sent (never tokens or bodies) and link to the pre- and post-deploy snapshots.

## Settings

| Setting | Default | Range | Meaning |
| --- | --- | --- | --- |
| Required approvals | 1 | 1–10 | Distinct approvers a package needs. |
| Allow self-approval | on | on/off | Whether a package's author may approve it. Turn it off for the live workspace. |
| Projects per wave | 50 | 1–200 | The most projects one wave may contain. |
| Exceptions per wave | 0 | 0 to projects per wave | Default gate for new deployments. |
| Capture folder limit | 400 | 10–5000 | Folders a capture walks before it stops (with a warning). |
| Capture folder depth | 6 | 1–12 | Levels below each root a capture walks. |
| Default capture domains | see above | at least one | Domains a capture or project test run reads by default. |

Settings are per workspace. Every change is audited.

---

## Development

### Prerequisites

Before running the sample against a live hub, you need:

- Node.js 24, or Node.js 22.18 or later, and npm;
- an Autodesk Platform Services application configured as a **Traditional Web App**;
- the APS Client ID provisioned for the target Forma hub under **Hub Admin › Custom Integrations**; follow [Autodesk's provisioning steps](https://get-started.aps.autodesk.com/#provision-access-in-other-products);
- the callback `http://localhost:8080/` registered on the APS app, exactly; and
- an account that is a member of the hub, with project administrator rights on the projects you capture and deploy to, and Hub Admin rights to list every project and create sandbox projects.

Storage uses the built-in `node:sqlite`, so there is no native dependency to compile.

### Install dependencies

```bash
npm install
```

### Environment variables

Copy `.env.example` to `.env.local` and fill it in. `.env.local` is gitignored; keep it that way. The demo workspace runs with none of these set.

| Variable | Meaning |
| --- | --- |
| `APS_CLIENT_ID` / `APS_CLIENT_SECRET` | From <https://aps.autodesk.com/myapps>. The app must be a **Traditional Web App**. |
| `APS_CALLBACK_URL` | `http://localhost:8080/`, the bare origin. It must match a callback registered on the APS app character for character. Change Lab receives the callback on `/` and forwards it to the token exchange. |
| `FORMA_HUB_ID` | The hub ID. A leading `b.` (the Data Management form) is removed automatically. |
| `FORMA_REGION` | Optional: `US`, `EMEA` or `AUS`. Blank lets Autodesk route automatically. See [region notes](LIMITATIONS.md#regions). |
| `DATA_DIR` | Where the local store lives. Default `.data`. |

### Authentication and required scopes

Every live call uses the signed-in user's three-legged token, so Autodesk enforces that person's permissions on every read and write. Change Lab never uses an app-only token.

Scopes requested:

- `data:read`: folders, folder permissions, Reviews, Submittals, Forms, Assets, Locations, Issues, Takeoff
- `data:write`: folder permission, Reviews workflow, Submittals mapping, Assets and Locations writes
- `data:create`: folder creation
- `account:read`: Hub Admin reads (projects, templates, members, companies, roles)
- `account:write`: sandbox project creation and project membership changes
- `user-profile:read` and `openid`: who signed in, so releases record who did what

> If the scope list changes, existing consent does not include the new scopes. **Sign out and back in**, or the new calls return 403.

### Run locally

```bash
npm run dev
```

Open <http://localhost:8080>.

### Tests and validation

```bash
npm test            # 13 test files: engine, demo hub, live source with an injected fetch, services, seed, components
npm run typecheck
npm run build
npm run seed:demo   # reset the demo workspace and print CP-0024 and DEP-0007's state
```

Tests run the real source through Node's type stripping and use an in-memory SQLite store (`CHANGE_LAB_DB_FILE=":memory:"`), so they never touch `.data/` or Autodesk.
