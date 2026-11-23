# Known limitations

> **Demo branch:** all actions use fictional local data. Live API support and authorization limits below describe the full application on [`main`](https://github.com/autodesk-platform-services/forma-change-lab/tree/main). This runtime has no Autodesk sign-in, live-workspace selector or live API access. Visitors share the demo instance's state; see [Demo security](SECURITY.md).

Change Lab can prepare and test more configuration than it can write through APS. The live support
levels come from [`SUPPORT_NOTES`](../src/lib/sources/live/support.ts) and the
APS documentation and sample tests. An `api` badge identifies the implemented, documented write path;
it does not mean this installation has completed its live validation. The live source has been tested
with a fake APS service and still needs the checks below with a hub administrator present.

## Write-support matrix

- **`api`**: Change Lab uses a documented endpoint and checks the result by reading the project back.
- **`needs_validation`**: an endpoint exists, but the relevant behavior has not been proven on a
  sandbox project. Change Lab still attempts the write and verifies it.
- **`manual`**: Change Lab has no live write for this case. It lists the manual step and verifies
  the result on a later capture or retry.

The table mirrors every entry in `SUPPORT_NOTES`. An exact operation takes precedence over an
`any` fallback; a qualified case takes precedence over both. These are **live** support levels.
The synthetic demo can apply a wider range of changes and uses the engine's default levels.

| Entity | Operation / case | Support | What Change Lab does | Manual step | Research |
| --- | --- | --- | --- | --- | --- |
| `permission` | add | `api` | Docs permissions batch-create on the folder (batch-update when the subject already has an explicit row; for a subject that only inherits there: batch-update, falling back to batch-create). Writes are grouped per folder, parents first. | — | APS documentation and sample tests §3.4–3.5, §8 Apply; verification #12 |
| `permission` | modify | `api` | Docs permissions batch-update with the complete new action set (batch-update replaces, it does not merge). | — | APS documentation and sample tests §3.5 |
| `permission` | remove | `api` | Docs permissions batch-delete for the subject on that folder. Inherited, role, company and Everyone grants still apply. Project administrators are never written. | — | APS documentation and sample tests §3.6 |
| `permission` | any — Everyone (GROUP) | `manual` | GROUP subjects appear on read but are not a documented write subject type; the research says to treat Everyone as read-only until validated. | Files > select the folder > Permissions > Everyone | APS documentation and sample tests §8 NEEDS_VALIDATION #3; verification #16 |
| `folder` | add | `api` | Data Management POST folders (JSON:API, folders:autodesk.bim360:Folder) under the resolved parent. The new folder inherits the parent's permissions. | — | APS documentation and sample tests §3.7; verification #19 |
| `folder` | remove | `manual` | Change Lab never deletes or hides folders. Data Management can only soft-delete (hidden: true), and a deleted folder keeps its name reserved. | Files > select the folder > More > Delete | APS documentation and sample tests §3.8; ARCHITECTURE.md safety rules |
| `folder` | modify | `manual` | Folders have no compared fields; a rename is diffed as remove + add. Change Lab does not PATCH folders. | Files > select the folder > More > Rename | [ARCHITECTURE.md](ARCHITECTURE.md) entity table |
| `member` | add | `api` | Hub Admin POST projects/:id/users by email, with company, roles and products (Insight always included; administrative emails suppressed). | — | APS documentation and sample tests §3 U3 |
| `member` | modify | `api` | Hub Admin PATCH projects/:id/users/:userId with the fields that differ, then read back. | — | APS documentation and sample tests §3 U5 |
| `member` | modify — removes a role | `needs_validation` | The documented tutorial suggests PATCH MERGES roleIds instead of replacing them. Change Lab sends the full desired role list and reads the user back; if Autodesk kept a role, the change is reported as a manual step. | Project Admin > Members > select the member > Role | APS documentation and sample tests §3 U5; verification #11 |
| `member` | remove | `api` | Hub Admin DELETE projects/:id/users/:userId. Change Lab never removes the signed-in user. | — | APS documentation and sample tests §3 U6 |
| `reviewWorkflow` | add | `api` | Reviews POST workflows with candidates resolved to the target project's ids. Irreversible through APS: undoing it means deactivating it in the UI. | — | APS documentation and sample tests §3.1, §6 Apply |
| `reviewWorkflow` | modify | `manual` | The Reviews API is create-only: there is no PATCH, PUT or DELETE for workflows. | Reviews > Settings > Approval workflows > select the workflow > Edit | APS documentation and sample tests §1; verification W1 |
| `reviewWorkflow` | remove | `manual` | Workflows can't be deleted or deactivated through APS; a finalized workflow can only be deactivated in the UI. | Reviews > Settings > Approval workflows > select the workflow > Deactivate | APS documentation and sample tests §1; verification W1, O8 |
| `submittalManager` | add | `needs_validation` | Submittals POST settings/mappings (beta, May 2026). Needs Submittals Admin on the project; duplicate handling is undocumented, so Change Lab checks first. | — | APS documentation and sample tests §3.3; verification #1, #11 |
| `submittalManager` | remove | `needs_validation` | Submittals DELETE settings/mappings/:id (beta). Blocked while the role, company or user is the manager on any submittal item. | — | APS documentation and sample tests §3.4; verification #3 |
| `submittalManager` | modify | `manual` | Mappings have no PATCH; a change is a remove plus an add. | Submittals > Settings > Permissions | APS documentation and sample tests §5.7 |
| `submittalItemType` | any | `manual` | Item types can't be created or edited through APS. | Submittals > Settings > Item types | APS documentation and sample tests §1; verification #27 |
| `submittalSettings` | any | `manual` | Numbering, defaults and responses are UI-only, apart from the custom-identifier sequence type, which is a one-way change (Global → Spec) Change Lab never makes. | Submittals > Settings | APS documentation and sample tests §1, §3.6 |
| `formTemplate` | any | `manual` | The Forms API does not support creating or updating templates. | Forms > Templates | APS documentation and sample tests §1.2 |
| `assetCategory` | add | `needs_validation` | Assets POST categories under the resolved parent category (create only). | — | APS documentation and sample tests §3.2 |
| `assetCategory` | any | `manual` | Assets has no PATCH or DELETE for categories. | Assets > Settings > Categories | APS documentation and sample tests §5.4.4 |
| `assetStatusSet` | add | `needs_validation` | Assets POST status-step-sets with its statuses, in order (create only). | — | APS documentation and sample tests §3.2 |
| `assetStatusSet` | any | `manual` | Status sets and statuses have no PATCH or DELETE. | Assets > Settings > Status sets | APS documentation and sample tests §5.4.4 |
| `assetCustomAttribute` | add | `needs_validation` | Assets POST custom-attributes (data type is fixed at creation). | — | APS documentation and sample tests §3.2 |
| `assetCustomAttribute` | any | `manual` | Change Lab only creates asset attributes; there is no delete, and the data type can't change. | Assets > Settings > Custom attributes | APS documentation and sample tests §3.2 |
| `location` | add | `needs_validation` | Locations POST an Area node under the resolved parent, after its last sibling. | — | APS documentation and sample tests §3.3 |
| `location` | any | `manual` | Nodes can't be moved or reordered, and DELETE cascades and unlinks issues, assets and forms, so Change Lab never deletes locations. | Project Admin > Locations | APS documentation and sample tests §3.3, §5.4.6 |
| `issueType` | any | `manual` | There are no Issues configuration write endpoints. | Issues > Settings > Categories and types | APS documentation and sample tests §2.4 |
| `issueCustomAttribute` | any | `manual` | There are no Issues configuration write endpoints. | Issues > Settings > Custom fields | APS documentation and sample tests §2.4 |
| `issueRootCauses` | any | `manual` | There are no Issues configuration write endpoints. | Issues > Settings > Root causes | APS documentation and sample tests §2.4 |
| `classificationSystem` | any | `manual` | Change Lab captures classification systems but does not write them (legacy systems are deprecated; new trees are whole-tree imports). | Takeoff > Settings > Classifications | APS documentation and sample tests §2.6–2.7 |
| `dataSchema` | any | `manual` | Downstream data schemas are not a Forma setting. | Update the consuming report, semantic model or Data Connector extract | APS documentation and sample tests §5.4.11 |
| `project` | any | `manual` | Forma has no project PATCH (only the project image). | Hub Admin > Projects > select the project | APS documentation and sample tests §1 Not available |
| `company` | any | `manual` | Companies join a project with their first member; hub company writes are app-only and out of scope. | Project Admin > Companies | APS documentation and sample tests §1, §6 Apply |
| `role` | any | `manual` | Roles are hub-level and there is no role catalog API. | Hub Admin > Roles | APS documentation and sample tests §1 Not available |

## Rollback is partial

- **Folders are never deleted or hidden by Change Lab.** A folder created by a release stays in
  place after rollback. Renaming a folder is represented as remove plus add in the model; the live
  source lists the removal as manual. Change Lab never deletes projects either.
- **Reviews is create-only.** Added workflows cannot be undone through APS; edit or deactivate them
  in Reviews settings. An existing workflow's changes remain manual.
- **Everyone is read-only in the live source.** `GROUP` appears in captured permissions, but the
  documented write types are `USER`, `ROLE` and `COMPANY`. Changing Everyone is a manual step.
- **Submittal manager mappings are beta.** Adds and removals need Submittals Admin role `"4"`;
  deleting a mapping can be blocked by an item that still uses it. Change Lab does not reassign
  item data to make a mapping removable.
- **Member role removal needs validation.** `PATCH roleIds` may merge rather than replace. The
  writer sends the desired roles, reads the member back, and reports a manual step if an unwanted
  role remains. A rollback cannot promise to remove roles by PATCH.
- **Assets and Locations writes are limited to creates.** The live writer creates categories,
  status sets, custom attributes and Area nodes. Other changes stay manual; location deletion would
  cascade and unlink referenced objects, so Change Lab refuses it.
- **Forms and Issues configuration is manual.** RFIs configuration is outside the captured model
  and has no Change Lab writer. The existence of another APS endpoint does not make it supported
  here. Project settings, companies, roles and Submittals item types/settings are also manual.

Rollback compares the pre-deployment state, the deployed state and the current state. It blocks an
inverse change when someone has edited that configuration since deployment, then captures again
before execution. A plan can finish **partial** even when every allowed inverse write succeeded.
See [Roll back](USAGE.md#roll-back) and [`rollbacks.ts`](../src/lib/services/rollbacks.ts).

## Simulation and schema coverage

- **View As is a simulation, never impersonation.** Folder access is computed from the captured
  permissions and the persona's roles, company, products and administrator flag. Tool access is
  inferred from product access and default capabilities because tool permission templates are not
  exposed to this implementation. A customized template can grant less than the simulation shows.
  Check the tool's real settings before relying on it.
- **Role previews are scoped to a captured project configuration.** A role alone includes role and
  Everyone grants, not the company, individual grants, other roles, products or administrator status
  of every member. Select captured member context to include those fields. Product-access counts
  preserve variation; no majority default is presented as a universal role view. Tool templates and
  item visibility remain unverified, and administrator overrides can have tool-specific exceptions.
  Uncaptured folder permissions mean unknown access, never proof of no access. See [ROLE-VIEW.md](ROLE-VIEW.md).
- **Live Takeoff data schema is empty.** APS does not describe the fields downstream extracts or
  semantic models read. Capture stores classification system/tree names, with empty field lists and
  `takeoff.dataSchema: []`. Schema assertions can therefore fail for missing fields without proving
  a report has broken; compare a real extract or report schema. The demo Classifications scenario
  supplies synthetic schemas to demonstrate that test.
- **The model is not a complete copy of the Forma UI.** Forms captures template metadata rather than
  layout questions; Issues cannot reliably report whether custom fields are required; some Reviews
  settings are not exposed. Read the snapshot warnings.
- **Natural keys need stable names.** Case/spacing collisions are reported and only the first
  entity is kept (permission rows can be merged). Unresolved identities may remain `id:<value>`;
  those are less portable than a role/company name or member email.

Sources: [`tools.ts`](../src/lib/engine/tools.ts),
[`capture.ts`](../src/lib/sources/live/capture.ts), APS documentation and sample tests.

## Capture limits

The default folder walk stops at **400 folders** or **depth 6**, including the user-facing roots at
depth 1. Settings allow 10–5000 folders and depth 1–12. Only visible **Project Files** and **Plans**
roots are walked; hidden and tool/system folders are excluded. A stopped walk adds a warning, and
folders and permissions beyond that point are absent from the snapshot. Increase the limits and
capture again before treating a comparison as complete.

Capture uses the signed-in user's view. A non-administrator may see only some folders or settings.
Domains that fail, including a partial permission read, are omitted from `model.domains` with a
warning; omitted means **not captured**, never an empty domain. BIM 360 projects skip Reviews and
Submittals. When HQ project companies cannot be read, companies are derived from project members;
companies without members and some member-group ids can be missing. Collection pagination guards
reject excessive page counts instead of silently returning a partial list.

The assertion engine skips tests whose domain was not captured. During deployment and release
validation, an **enabled blocker** test skipped for that reason is treated as a problem: the project
becomes an exception saying the test could not run, rather than verified. Capture a complete domain
or resolve the missing access before treating that test as release evidence.

Live calls are paced by endpoint family at 90% of the configured request budget, shared by captures
in one process. Folder permission reads have a 100/minute budget, so a large capture reads about
**90 folders per minute** before retries and other requests. Four concurrent folder reads still
share that budget. Other apps using the same APS Client ID can exhaust it. Reads retry 429 and 5xx
responses up to four total attempts; writes are sent once. See
[`RATE_LIMITS`](../src/lib/aps/admin.ts), [`apsFetch`](../src/lib/aps/client.ts) and
[Troubleshooting](TROUBLESHOOTING.md#capture-and-deployment).

## Needs validation before shared live use

Start with sign-in and a read-only capture of a small ACC project, comparing every warning and
folder/permission count with the Forma UI. Then, only with the hub administrator present and on an
explicitly created Change Lab sandbox project, validate:

1. USER permission `subjectId` is the project user id, and COMPANY `subjectId` is the company id.
2. Inherited-only permissions use batch-update with fallback to batch-create; confirm batch size and
   partial failure behavior.
3. Role/company member-group ids resolve to the Reviews/Submittals `autodeskId` in each target project;
   confirm whether those ids are scoped per project.
4. HQ v1 project companies and HQ v2 industry roles accept the signed-in user's token on ACC projects.
5. Member PATCH role merge/replacement, partial product updates and the Insight product rule.
6. Whether adding a member by email from outside the hub also invites that person to the hub.
7. **Template-copy emails:** creating a project adds its creator as admin with
   `suppressAdministrativeEmails: true`, triggering member copying. It is undocumented whether
   copied template members receive invitations; use internal test accounts first.
8. Reviews creation as a project admin and name reuse when an inactive workflow already exists.
9. Submittals `users/me` permitted actions, duplicate mapping creation and blocked deletion behavior.
10. Assets and Locations creation, including where new nodes appear.
11. Region headers and routing on non-US hubs.

Treat this list as a live-hub validation plan. A passing synthetic test does not replace these
checks, and support levels should only change with evidence from the target hub and current Autodesk
Platform Services documentation.

## Regions

`FORMA_REGION` accepts `US`, `EMEA` or `AUS`; blank omits the hint. The implementation sends `Region`
on Hub Admin, HQ, Locations, Takeoff and Classifications calls, and `x-ads-region` on Issues calls.
It sends no region header on Data Management, Docs permissions, Reviews, Submittals, Forms or Assets.
Legacy HQ regional URLs are not selected automatically. Confirm routing for the target hub rather
than assuming every API accepts the same header or every supported Forma region is configured here.
See [Endpoint conventions](APS-ENDPOINTS.md#endpoint-conventions).

## Local storage and operations

- **`.data/` holds real hub snapshots and session tokens.** Treat the entire directory, SQLite WAL
  files, backups and history exports as sensitive. It is gitignored, which does not encrypt it or
  prevent someone with local filesystem access from reading it. See [Security](SECURITY.md).
- **The app needs one persistent Node process and writable SQLite storage.** Deployment execution
  and rollback execution are kept in in-process registries. Per-project write locks prevent
  overlapping deployment/retry/rollback only within that process; contention is refused, never
  queued or automatically retried. These are not a durable job queue or distributed locks, and the
  app is not designed for multiple independent server processes or serverless hosting. Deployment
  recovery pauses interrupted work; rollback recovery requires a fresh plan. Check actual project
  state before any retry, because some writes may already have completed.
- **Approval policy is local.** The default allows self-approval and requires one approver; turn
  self-approval off in live Settings when a separate reviewer is required. Stored live records are
  shared among signed-in members of the configured hub, rather than isolated by project or user.
- **Demo reset is destructive to demo records.** It wipes and reseeds the demo workspace, including
  its audit trail, while leaving live records and sessions alone. Do not delete `.data/` to reset
  only the demo; it also holds the live release evidence.

See [Usage](USAGE.md), [Security](SECURITY.md) and [Troubleshooting](TROUBLESHOOTING.md).
