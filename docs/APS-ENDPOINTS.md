# APS endpoints the code calls

> **Demo branch reference only:** this synthetic runtime calls none of the Autodesk endpoints below. They describe the full application's adapters on [`main`](https://github.com/autodesk-platform-services/forma-change-lab/tree/main). Demo application entry points cannot reach those adapters.

This is the inventory of the implemented live source and sign-in flow as of **2026-10-01**, derived
from [`src/lib/aps/`](../src/lib/aps/) and [`src/lib/sources/live/`](../src/lib/sources/live/). It includes
**46 method/path pairs**, counting the browser authorization redirect and token exchange once each.
It excludes endpoints mentioned only in research, local Next.js routes and the synthetic demo.
Live behavior still needs validation with a hub administrator; the inventory is not proof that an
endpoint has been exercised against Autodesk from this app.

## Endpoint conventions

- Unless a full URL is shown, paths are relative to **`https://developer.api.autodesk.com`**.
- `{hubId}` and `{projectId}` are bare GUIDs except on Data Management, which uses `b.` for both.
  Path segments, including folder URNs, are URL-encoded by the code. The tables show their readable
  placeholder form. Candidate ids are re-resolved in the target project rather than copied blindly.
- Every live request uses the signed-in user's **three-legged token**. No app-only token, `User-Id`
  or `x-user-id` impersonation header is used. OAuth token exchange uses the application's Basic
  credentials rather than a bearer token.
- The scope column records the implemented scope mapping supported by the repository's
  APS documentation and sample tests, not an additional permission grant. Actual user,
  project and tool rights still apply. `auth.ts` requests all seven scopes: `data:read`, `data:write`,
  `data:create`, `account:read`, `account:write`, `user-profile:read` and `openid`.
- **WRITE** marks a configuration mutation. Writes are sent once by `apsFetch`, run sequentially by
  the live writer, and require confirmation in the release/sandbox flow. An explicit project retry
  is a new user-approved operation. GET/HEAD may retry 429/5xx up to four total attempts.
- Pagination requests use the same endpoint with changing offset/cursor/page parameters. DM child
  listings also follow the response's `next` link; that is pagination of the listed endpoint.
  Requests, including pagination, are restricted to the exact HTTPS APS and User Profile origins.
  The live source rejects a project's missing or mismatched `accountId` before lookup, capture,
  apply or template cloning.

Region behavior is implemented in [`admin.ts`](../src/lib/aps/admin.ts),
[`client.ts`](../src/lib/aps/client.ts) and [`tools.ts`](../src/lib/aps/tools.ts):

| Family | Header sent when `FORMA_REGION` is set |
| --- | --- |
| Hub Admin, HQ, Locations, Takeoff, Classifications | `Region` |
| Issues | `x-ads-region` |
| Data Management, Docs permissions, Reviews, Submittals, Forms, Assets | None |

`FORMA_REGION` accepts `US`, `EMEA` or `AUS`. Legacy HQ regional path variants are not selected by
the code. Some region behavior remains unvalidated; see [Regions](LIMITATIONS.md#regions).

## Authentication and hub membership

| Method | Path / URL | Purpose | Scope / credential | Code |
| --- | --- | --- | --- | --- |
| GET (browser redirect) | `/authentication/v2/authorize` | Start authorization-code consent with `response_type=code`, configured callback, requested scopes and random state. | Requested grant: all scopes listed above; no bearer token. | [`auth.ts`](../src/lib/aps/auth.ts): `buildAuthorizeUrl`; [`endpoints.ts`](../src/lib/aps/endpoints.ts) |
| POST (token exchange) | `/authentication/v2/token` | Exchange authorization code, or refresh the user token. This does not modify project configuration. | App Basic credentials; authorization-code grant or existing refresh token. Refresh supplies the requested scope list. | [`auth.ts`](../src/lib/aps/auth.ts): `postToken`, `exchangeCode`, `refresh` |
| GET | `https://api.userprofile.autodesk.com/userinfo` | Read signed-in identity for session/audit and the email used to add the sandbox creator as admin. A stable user id is required to persist a session. | `user-profile:read`; `openid` is also requested by the flow. | [`auth.ts`](../src/lib/aps/auth.ts): `fetchUserInfo`; [`admin.ts`](../src/lib/aps/admin.ts): `getUserProfile` |
| GET | `/project/v1/hubs` | Admit only members of the configured hub; repeat membership check after 30 minutes on session access. | `data:read` | [`authorization.ts`](../src/lib/aps/authorization.ts): `verifyHubAccess` |

The registered callback is **`http://localhost:8080/`**. The proxy forwards the root query to the
local `/api/aps/callback`; that local route is not an APS endpoint. Token exchange sends
`APS_CALLBACK_URL` verbatim as `redirect_uri`.

## Hub Admin and HQ

| Method | Path | Purpose | Scope | Code |
| --- | --- | --- | --- | --- |
| GET | `/construction/admin/v1/accounts/{hubId}/projects` | List projects; a separate `filter[classification]=template` pass includes templates. Page size 200. | `account:read` | [`admin.ts`](../src/lib/aps/admin.ts): `listAdminProjects`; [`live/index.ts`](../src/lib/sources/live/index.ts): `listProjects` |
| **POST — WRITE** | `/construction/admin/v1/accounts/{hubId}/projects` | Create a real Change Lab sandbox, optionally from `template.projectId`. | `account:write` | [`admin.ts`](../src/lib/aps/admin.ts): `createAdminProject`; [`live/index.ts`](../src/lib/sources/live/index.ts): `createProject` |
| GET | `/construction/admin/v1/projects/{projectId}` | Read project settings/platform; look up projects and poll sandbox activation. | `account:read` | [`admin.ts`](../src/lib/aps/admin.ts): `getAdminProject`; [`capture.ts`](../src/lib/sources/live/capture.ts), [`live/index.ts`](../src/lib/sources/live/index.ts) |
| GET | `/construction/admin/v1/projects/{projectId}/users` | Capture members, join natural keys to ids, and resolve write targets. Explicit `filter[status]=active,pending`; page size 200. | `account:read` | [`admin.ts`](../src/lib/aps/admin.ts): `listProjectUsers`; [`capture.ts`](../src/lib/sources/live/capture.ts), [`apply.ts`](../src/lib/sources/live/apply.ts), [`live/index.ts`](../src/lib/sources/live/index.ts) |
| **POST — WRITE** | `/construction/admin/v1/projects/{projectId}/users` | Add a member by email, or add the sandbox creator as admin. Sends `suppressAdministrativeEmails: true`; creator addition triggers template member copying. | `account:write` | [`admin.ts`](../src/lib/aps/admin.ts): `addProjectUser`; [`apply.ts`](../src/lib/sources/live/apply.ts), [`live/index.ts`](../src/lib/sources/live/index.ts): `addCreatorAsAdmin` |
| GET | `/construction/admin/v1/projects/{projectId}/users/{userId}` | Read a single member back after PATCH. | `account:read` | [`admin.ts`](../src/lib/aps/admin.ts): `getProjectUser`; [`apply.ts`](../src/lib/sources/live/apply.ts) |
| **PATCH — WRITE** | `/construction/admin/v1/projects/{projectId}/users/{userId}` | Update changed company, roles or products; role replacement semantics need validation. | `account:write` | [`admin.ts`](../src/lib/aps/admin.ts): `updateProjectUser`; [`apply.ts`](../src/lib/sources/live/apply.ts) |
| **DELETE — WRITE** | `/construction/admin/v1/projects/{projectId}/users/{userId}` | Remove a project member; the writer protects the signed-in user. | `account:write` | [`admin.ts`](../src/lib/aps/admin.ts): `removeProjectUser`; [`apply.ts`](../src/lib/sources/live/apply.ts) |
| GET | `/construction/admin/v1/accounts/{hubId}/companies` | Hub company directory/trades for capture and target resolution; `filter[status]=all`, page size 200. | `account:read` | [`admin.ts`](../src/lib/aps/admin.ts): `listAccountCompanies`; [`capture.ts`](../src/lib/sources/live/capture.ts), [`apply.ts`](../src/lib/sources/live/apply.ts) |
| GET | `/hq/v1/accounts/{hubId}/projects/{projectId}/companies` | Project companies and `member_group_id` joins; page size 100. Three-legged acceptance needs validation; capture can fall back to members. | `account:read` | [`admin.ts`](../src/lib/aps/admin.ts): `listProjectCompaniesHq`; [`capture.ts`](../src/lib/sources/live/capture.ts), [`apply.ts`](../src/lib/sources/live/apply.ts) |
| GET | `/hq/v2/accounts/{hubId}/projects/{projectId}/industry_roles` | Role names/ids and `member_group_id` joins. ACC compatibility and three-legged behavior need validation. | `account:read` | [`admin.ts`](../src/lib/aps/admin.ts): `listIndustryRoles`; [`capture.ts`](../src/lib/sources/live/capture.ts), [`apply.ts`](../src/lib/sources/live/apply.ts) |

Sandbox creation polls the project for up to 60 seconds by default, every 3 seconds; it does not poll
the returned job id or retry creation. Template-copy invitation behavior remains unvalidated even
with administrative emails suppressed. Sources: APS documentation and sample tests and
[live validation plan](LIMITATIONS.md#needs-validation-before-shared-live-use).

## Data Management folders

| Method | Path | Purpose | Scope | Code |
| --- | --- | --- | --- | --- |
| GET | `/project/v1/hubs/b.{hubId}/projects/b.{projectId}/topFolders` | Find visible Project Files/Plans roots; system roots are filtered out. | `data:read` | [`dm.ts`](../src/lib/aps/dm.ts): `listTopFolders`; [`capture.ts`](../src/lib/sources/live/capture.ts): `walkFolders` |
| GET | `/data/v1/projects/b.{projectId}/folders/{folderUrn}/contents` | Walk visible child folders with `filter[type]=folders`, `page[number]=0`, `page[limit]=200`, then linked pages. | `data:read` | [`dm.ts`](../src/lib/aps/dm.ts): `listChildFolders`; [`capture.ts`](../src/lib/sources/live/capture.ts) |
| **POST — WRITE** | `/data/v1/projects/b.{projectId}/folders` | Create a folder under the resolved existing parent; JSON:API content type and `folders:autodesk.bim360:Folder` extension. | `data:create` | [`dm.ts`](../src/lib/aps/dm.ts): `createFolder`; [`apply.ts`](../src/lib/sources/live/apply.ts) |

Change Lab sends no folder PATCH or DELETE. See APS documentation and sample tests.

## Docs folder permissions

| Method | Path | Purpose | Scope | Code |
| --- | --- | --- | --- | --- |
| GET | `/bim360/docs/v1/projects/{projectId}/folders/{folderUrn}/permissions` | Read explicit and inherited rows, without pagination; also resolve target subjects. | `data:read` | [`permissions.ts`](../src/lib/aps/permissions.ts): `getFolderPermissions`; [`capture.ts`](../src/lib/sources/live/capture.ts), [`apply.ts`](../src/lib/sources/live/apply.ts) |
| **POST — WRITE** | `/bim360/docs/v1/projects/{projectId}/folders/{folderUrn}/permissions:batch-create` | Create explicit USER/ROLE/COMPANY grants, including fallback when an inherited-only subject needs creation. | `data:write` | [`permissions.ts`](../src/lib/aps/permissions.ts): `batchCreatePermissions`; [`apply.ts`](../src/lib/sources/live/apply.ts) |
| **POST — WRITE** | `/bim360/docs/v1/projects/{projectId}/folders/{folderUrn}/permissions:batch-update` | Replace a subject's full explicit action set; also attempted for inherited-only subjects. | `data:write` | [`permissions.ts`](../src/lib/aps/permissions.ts): `batchUpdatePermissions`; [`apply.ts`](../src/lib/sources/live/apply.ts) |
| **POST — WRITE** | `/bim360/docs/v1/projects/{projectId}/folders/{folderUrn}/permissions:batch-delete` | Remove explicit actions; inherited/other grants continue to apply. | `data:write` | [`permissions.ts`](../src/lib/aps/permissions.ts): `batchDeletePermissions`; [`apply.ts`](../src/lib/sources/live/apply.ts) |

Write bodies are bare JSON arrays. GROUP/Everyone and project-admin rows are never written.
Batch size, partial failures and inherited-only fallback still need live validation.

## Reviews

| Method | Path | Purpose | Scope | Code |
| --- | --- | --- | --- | --- |
| GET | `/construction/reviews/v1/projects/{projectId}/workflows` | Capture definitions in separate ACTIVE and INACTIVE passes; page size 50. | `data:read` | [`reviews.ts`](../src/lib/aps/reviews.ts): `listWorkflows`; [`capture.ts`](../src/lib/sources/live/capture.ts): `captureReviews` |
| **POST — WRITE** | `/construction/reviews/v1/projects/{projectId}/workflows` | Create a new workflow with candidates resolved in the target project. | `data:write` | [`reviews.ts`](../src/lib/aps/reviews.ts): `createWorkflow`; [`apply.ts`](../src/lib/sources/live/apply.ts) |

Reviews is create-only; no edit, deactivate or delete request is sent. The source skips BIM 360
projects. The signed-in user needs the project's relevant admin rights.
See APS documentation and sample tests.

## Submittals

| Method | Path | Purpose | Scope | Code |
| --- | --- | --- | --- | --- |
| GET | `/construction/submittals/v2/projects/{projectId}/settings/mappings` | Capture manager mappings and check duplicates, optionally filtered by Autodesk ids; page size 50. | `data:read` | [`submittals.ts`](../src/lib/aps/submittals.ts): `listManagerMappings`; [`capture.ts`](../src/lib/sources/live/capture.ts), [`apply.ts`](../src/lib/sources/live/apply.ts) |
| **POST — WRITE (beta)** | `/construction/submittals/v2/projects/{projectId}/settings/mappings` | Create a manager mapping (`submittalsRole="1"`) for a user, company or role. | `data:write` | [`submittals.ts`](../src/lib/aps/submittals.ts): `createManagerMapping`; [`apply.ts`](../src/lib/sources/live/apply.ts) |
| **DELETE — WRITE (beta)** | `/construction/submittals/v2/projects/{projectId}/settings/mappings/{mappingId}` | Remove the mapping; Autodesk can block it while an item references the manager. | `data:write` | [`submittals.ts`](../src/lib/aps/submittals.ts): `deleteManagerMapping`; [`apply.ts`](../src/lib/sources/live/apply.ts) |
| GET | `/construction/submittals/v2/projects/{projectId}/item-types` | Capture item type definitions; page size 50. | `data:read` | [`submittals.ts`](../src/lib/aps/submittals.ts): `listSubmittalItemTypes`; [`capture.ts`](../src/lib/sources/live/capture.ts) |
| GET | `/construction/submittals/v2/projects/{projectId}/metadata` | Capture numbering/defaults/responses metadata. | `data:read` | [`submittals.ts`](../src/lib/aps/submittals.ts): `getSubmittalMetadata`; [`capture.ts`](../src/lib/sources/live/capture.ts) |
| GET | `/construction/submittals/v2/projects/{projectId}/users/me` | Preflight Submittals roles/permitted actions before mapping writes. | `data:read` | [`submittals.ts`](../src/lib/aps/submittals.ts): `getSubmittalsMe`; [`apply.ts`](../src/lib/sources/live/apply.ts) |
| GET | `/construction/submittals/v2/projects/{projectId}/items` | Check visible items using `filter[manager]`, `filter[managerType]`, `limit=1` before mapping removal. | `data:read` | [`submittals.ts`](../src/lib/aps/submittals.ts): `countItemsManagedBy`; [`apply.ts`](../src/lib/sources/live/apply.ts) |

Mapping writes need Submittals Admin role `"4"` and remain `needs_validation`. The source skips BIM
360 projects. It does not write numbering, item types or item data.
See APS documentation and sample tests.

## Forms, Assets and Locations

| Method | Path | Purpose | Scope | Code |
| --- | --- | --- | --- | --- |
| GET | `/construction/forms/v1/projects/{projectId}/form-templates` | Capture accessible template metadata; offset pages of 200, results under `data`. | `data:read` | [`tools.ts`](../src/lib/aps/tools.ts): `listFormTemplates`; [`capture.ts`](../src/lib/sources/live/capture.ts) |
| GET | `/construction/assets/v1/projects/{projectId}/categories` | Capture the full category tree without pagination or active filtering. | `data:read` | [`tools.ts`](../src/lib/aps/tools.ts): `listAssetCategories`; [`capture.ts`](../src/lib/sources/live/capture.ts), [`apply.ts`](../src/lib/sources/live/apply.ts) |
| **POST — WRITE** | `/construction/assets/v1/projects/{projectId}/categories` | Create a category under the resolved parent. | `data:write` + `data:create` | [`tools.ts`](../src/lib/aps/tools.ts): `createAssetCategory`; [`apply.ts`](../src/lib/sources/live/apply.ts) |
| GET | `/construction/assets/v1/projects/{projectId}/status-step-sets` | Capture status sets/values with cursor pages of 200. | `data:read` | [`tools.ts`](../src/lib/aps/tools.ts): `listStatusStepSets`; [`capture.ts`](../src/lib/sources/live/capture.ts) |
| **POST — WRITE** | `/construction/assets/v1/projects/{projectId}/status-step-sets` | Create a set with its ordered statuses. | `data:write` + `data:create` | [`tools.ts`](../src/lib/aps/tools.ts): `createStatusStepSet`; [`apply.ts`](../src/lib/sources/live/apply.ts) |
| GET | `/construction/assets/v1/projects/{projectId}/custom-attributes` | Capture custom attribute definitions with cursor pages of 200. | `data:read` | [`tools.ts`](../src/lib/aps/tools.ts): `listAssetCustomAttributes`; [`capture.ts`](../src/lib/sources/live/capture.ts) |
| **POST — WRITE** | `/construction/assets/v1/projects/{projectId}/custom-attributes` | Create an attribute with its fixed data type. | `data:write` + `data:create` | [`tools.ts`](../src/lib/aps/tools.ts): `createAssetCustomAttribute`; [`apply.ts`](../src/lib/sources/live/apply.ts) |
| GET | `/construction/locations/v2/projects/{projectId}/trees/default/nodes` | Capture a flat location tree, offset pages of 10000. | `data:read` | [`tools.ts`](../src/lib/aps/tools.ts): `listLocationNodes`; [`capture.ts`](../src/lib/sources/live/capture.ts), [`apply.ts`](../src/lib/sources/live/apply.ts) |
| **POST — WRITE** | `/construction/locations/v2/projects/{projectId}/trees/default/nodes` | Create an Area node; optionally `targetNodeId={lastSiblingId}&insertOption=After`. | `data:write` | [`tools.ts`](../src/lib/aps/tools.ts): `createLocationNode`; [`apply.ts`](../src/lib/sources/live/apply.ts) |

All these calls need user context. Forms has no writer here. Assets and Locations creates remain
`needs_validation`; no corresponding update/delete request is sent by Change Lab.
See APS documentation and sample tests.

## Issues, Takeoff and Classifications

| Method | Path | Purpose | Scope | Code |
| --- | --- | --- | --- | --- |
| GET | `/construction/issues/v1/projects/{projectId}/issue-types` | Capture categories and subtypes with `include=subtypes`, offset pages of 100. | `data:read` | [`tools.ts`](../src/lib/aps/tools.ts): `listIssueTypes`; [`capture.ts`](../src/lib/sources/live/capture.ts) |
| GET | `/construction/issues/v1/projects/{projectId}/issue-attribute-definitions` | Capture custom field definitions, offset pages of 200. | `data:read` | [`tools.ts`](../src/lib/aps/tools.ts): `listIssueAttributeDefinitions`; [`capture.ts`](../src/lib/sources/live/capture.ts) |
| GET | `/construction/issues/v1/projects/{projectId}/issue-root-cause-categories` | Capture root causes with `include=rootcauses`, offset pages of 100. | `data:read` | [`tools.ts`](../src/lib/aps/tools.ts): `listRootCauseCategories`; [`capture.ts`](../src/lib/sources/live/capture.ts) |
| GET | `/construction/takeoff/v1/projects/{projectId}/classification-systems` | Capture legacy classification names, pages of 200. A 409 selects the migrated path below. | `data:read` | [`tools.ts`](../src/lib/aps/tools.ts): `listLegacyClassificationSystems`; [`capture.ts`](../src/lib/sources/live/capture.ts): `captureTakeoff` |
| GET | `/construction/takeoff/v1/projects/{projectId}/assigned-structures` | Read trees assigned to migrated Takeoff projects, pages of 5. | `data:read` | [`tools.ts`](../src/lib/aps/tools.ts): `listAssignedStructures`; [`capture.ts`](../src/lib/sources/live/capture.ts) |
| GET | `/construction/classifications/v1/projects/{projectId}/trees/{treeId}` | Read the assigned classification tree's name/metadata. | `data:read` | [`tools.ts`](../src/lib/aps/tools.ts): `getClassificationTree`; [`capture.ts`](../src/lib/sources/live/capture.ts) |

These are read-only in Change Lab. It does not fetch a downstream Takeoff data schema or write
classification trees; live schema arrays are empty and capture warns about it. RFIs is not a
captured domain and has no calls in this source. See [Limitations](LIMITATIONS.md#simulation-and-schema-coverage).

## Request handling and verification

[`createApsClient`](../src/lib/aps/admin.ts) counts requests and paces them by endpoint family at
90% of the configured per-minute budget. Offset and cursor collectors throw if page safeguards are
exceeded rather than using a silently truncated collection. Folder depth/count limits deliberately
truncate with warnings. [`capture.ts`](../src/lib/sources/live/capture.ts) leaves failed domains
uncaptured; [`apply.ts`](../src/lib/sources/live/apply.ts) records attempted write paths in results.

The deployment service captures before and after writes and verifies every packaged change by
read-back. A per-workspace, per-project lock covers baseline capture through final verification for
deployment, retry and rollback; contention is refused without automatic replay. Rollback uses the
same writer after checking for subsequent edits. Execution registries and locks require one Node
process; restart recovery updates local records without automatically resending requests. Neither a successful
HTTP response nor the endpoint's presence in this table proves a project's configuration is correct.
See [Security](SECURITY.md), [Troubleshooting](TROUBLESHOOTING.md) and the
[write-support matrix](LIMITATIONS.md#write-support-matrix).
