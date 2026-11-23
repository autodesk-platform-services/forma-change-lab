# Troubleshooting

> **Demo branch:** Autodesk sign-in and live API troubleshooting below is reference material for [`main`](https://github.com/autodesk-platform-services/forma-change-lab/tree/main). This runtime uses only synthetic data. For local setup and writable storage, see [Demo development and hosting](DEVELOPMENT.md).

Use the demo workspace first to separate a local setup problem from an Autodesk connection
problem. Live validation still needs the hub administrator present; do not test a write on a real
production project to diagnose sign-in or capture.

## Setup and sign-in

| Symptom | Likely cause | What to do |
| --- | --- | --- |
| OAuth reports `redirect_uri_mismatch`, or the callback is rejected. | The registered callback and `APS_CALLBACK_URL` differ. | Register **`http://localhost:8080/`**, including the trailing slash, on the APS Traditional Web App. Use that exact value in `.env.local` and restart. The registered callback is the bare root; `/api/aps/callback` is the internal handler, reached through the proxy. |
| Sign-in says the configuration is incomplete. | An APS variable or hub id is missing, or the region is invalid. | Check the variable names against `.env.example` without sharing their values. Settings lists configuration problems. `FORMA_REGION` accepts `US`, `EMEA` or `AUS`, or leave it blank. Restart after changing `.env.local`. |
| The account belongs to the hub, but Forma calls return 401/403. | The APS Client ID may not be provisioned for this hub. | Ask the hub administrator to add the app under **Hub Admin › Custom Integrations**. Developer portal registration alone is insufficient. Then sign in again. See the provisioning link in [main's live setup](https://github.com/autodesk-platform-services/forma-change-lab/blob/main/docs/DEVELOPMENT.md#configure-a-live-hub). |
| Callback says **not a member of this hub** or **Access denied**. | Data Management did not return the configured hub in this account's hub list. | Sign in with a member of the target hub and check `FORMA_HUB_ID`. The app normalizes the `b.` prefix. A hub administrator can add the account. An Autodesk account alone does not grant hub access. |
| Callback says `state` did not match a pending sign-in. | The link is old, has already been used, its 15-minute state expired, or it is opened in a different browser context. | Start again with **Sign in with Autodesk** in the same browser. Do not reuse or share the old callback URL. |
| Live pages ask for sign-in again. | The local session was removed, token refresh was rejected, or hub membership could no longer be confirmed. | Sign in again and check the connection. A network failure during the membership re-check also denies access. If membership was removed, ask the hub administrator to restore it. |
| Demo still shows a stored user name, but live pages require sign-in. | Demo reads identity locally; a legacy session may lack a stable Autodesk user id, or its live token/membership is invalid. | Sign in again for live access. Demo does not refresh tokens or call Autodesk to validate the stored label. |
| New domains or writes return 403 after adding scopes in code. | The existing grant lacks the new scopes. | Sign out and sign in again to obtain fresh consent. Refreshing the existing token does not replace consent. |
| Reviews, Submittals, Forms, Assets, Locations, Issues or Takeoff returns 403 while the project list works. | These domains need user context and project/tool rights; listing hub projects is a different permission. | Use the signed-in user's live workspace, with project admin rights on that project and access to the relevant product. Submittal mapping writes additionally require Submittals Admin role `"4"`. Do not substitute an app-only token. Read the domain's warning and APS documentation and sample tests. |
| API requests fail on a non-US hub. | Region hints or legacy HQ routing may not match that service. | Set the appropriate supported `FORMA_REGION`, restart, and repeat a read-only capture with the admin. Issues uses `x-ads-region`; several other services receive `Region`, and some receive no region header. Non-US routing remains a live validation item; see [Regions](LIMITATIONS.md#regions). |
| `npm run dev` or `npm start` reports `EADDRINUSE` on 8080. | Another server uses the OAuth port, including Forma Risk Radar. | Check `lsof -nP -iTCP:8080 -sTCP:LISTEN` and stop the server you recognize. Both app scripts use 8080. Avoid changing only the port: callback registration and environment values would also need to match. |
| Node cannot import `node:sqlite` or strip TypeScript. | An unsupported Node version is running. | Use Node 24, or Node 22.18 or later, and reinstall dependencies if needed. Check `node --version`. |
| SQLite cannot create or open the database. | `DATA_DIR` or `CHANGE_LAB_DB_FILE` points to an unwritable location. | Check the configured location and operator's permissions. The default is `.data/change-lab.sqlite`. Stop the app before moving or backing up the database and its sidecar files. Keep live release evidence private. |
| A link to a snapshot, package or deployment says **not found**. | The record belongs to the other workspace or has been removed. | Switch to the workspace that created it. Demo and live records are deliberately scoped separately. |

## Capture and deployment

| Symptom | Likely cause | What to do |
| --- | --- | --- |
| A snapshot has fewer folders or permissions than expected. | Folder/depth limits stopped the walk, or the caller can only see part of the project. | Read all warnings, compare counts with the Forma UI as a project admin, raise **Capture folder limit/depth** in Settings, and capture again. Depth 1 is the root. Only Project Files and Plans are walked. |
| A domain shows **not captured**. | Its read failed, the product is unavailable, or a partial permission read was rejected. | Fix the warning's cause and capture again. An omitted domain is skipped by comparison/tests rather than treated as empty. BIM 360 projects deliberately skip Reviews and Submittals. |
| Companies or workflow candidates are incomplete or appear as `id:<value>`. | HQ reads were refused or target member-group ids could not be resolved. | Capture members, roles, companies and permissions together, and review the HQ warning. The fallback derives companies from members, so companies without members may be missing. Confirm ids in the sandbox validation plan. |
| Capture is slow or receives 429. | Folder permission reads have a small rate budget, or another app shares the Client ID. | Let the paced capture finish, reduce the captured domains/project size, or wait for the shared budget to recover. Reads retry 429/5xx up to four total attempts; repeated failures add warnings. A 400-folder permission capture can take several minutes. |
| A write receives 429, 5xx or a connection error. | Autodesk refused it or the response was lost after processing. | Inspect the recorded result and the actual project, then recapture or validate before deciding to retry. Writes are never retried automatically; an explicit project retry requires the deployment id typed again. |
| A project has a **manual step pending** exception. | This change has no supported live writer. | Make the listed change in the Forma UI, then explicitly retry the project so read-back can verify it. See the [write-support matrix](LIMITATIONS.md#write-support-matrix). |
| A removed member role remains after PATCH. | Autodesk may merge `roleIds` instead of replacing the list. | Remove the role in Project Admin › Members, then retry. Change Lab reports this as manual after read-back; repeatedly sending the same PATCH will not prove replacement behavior. |
| Submittal mapping removal is blocked. | A submittal item may still reference the role, company or user as manager. | Review affected items in Submittals with the admin and reassign managers deliberately in the UI. The pre-check can miss hidden/void/draft items; Autodesk's delete response is authoritative. |
| Creating a template sandbox times out or shows activation failed. | Product activation or template copying has not completed, or one product failed. | Inspect **Hub Admin › Projects**. Do not submit the same creation form again without checking: the project may already exist and another submit would create a second one. The code polls the project, not the returned job id. |
| A created sandbox cannot be captured. | Adding the creator as project admin failed or project activation is incomplete. | Check activation, then add the signed-in user as project administrator in Hub Admin › Projects › Members. The app can return the existing project even if that follow-up step failed. |
| A wave remains **running** after a server restart. | Its background promise was held in the previous process; this is not a durable job queue. | See [Interrupted waves](#interrupted-waves). Keep the server running during a wave and avoid multiple independent app processes. |
| A project is already being written by another operation. | Its deployment, retry or rollback holds the project's write lock. | Wait for that operation to finish, inspect its result, then retry deliberately. The lock covers baseline capture through verification; rejected writes are not queued. Use one Node process. |
| A rollback becomes **failed** or **partial** after a restart. | Its running execution was interrupted and its write outcome may be unknown. | Inspect the retained evidence and real projects, then create a fresh rollback plan. See [Interrupted rollbacks](#interrupted-rollbacks). |
| A project reports **Blocker test could not run**. | An enabled blocker test was skipped because its required domain was not captured. | Read the capture warning, restore access or capture the required domain, then rerun the check. A skipped blocker cannot establish that the project is verified. |
| **Validate again** includes exception projects. | The previous validation explicitly included those projects. | This is expected: repeating validation preserves its recorded project selection. Start a new validation from the deployment if a different selection is needed. |
| A Takeoff schema test reports fields missing. | The live source cannot discover the downstream data schema. | Inspect the warning and compare with an actual extract or semantic model. Live `takeoff.dataSchema` is empty; the demo schema is synthetic. |
| A package cannot be submitted or deployed. | Its sandbox was edited after the last run, blocker tests failed, the sealed content changed, or a gate is open. | Read the refusal, re-run tests after edits, and resolve the blocker or open gate. Do not edit sealed content in the database; create a new package for a changed standard. |

## Interrupted waves

Deployment reads detect a stored running wave/project with no executor in this Node process. They
mark in-flight project results **failed**, keep pending results **pending**, recompute the wave and
pause the deployment with a recovery reason. A `deployment.interrupted` audit entry records this
once. Recovery only updates local records; it does not call Autodesk or repeat writes.

1. Open the deployment monitor and read the recovered project result and history. Some writes may
   have completed before the process stopped, so inspect the actual project and stored snapshots.
2. Deliberately retry each interrupted failed project after checking it, typing the deployment id.
   The retry re-captures and skips changes already in place, while keeping the original pre-deploy
   snapshot as the rollback baseline.
3. **Resume** the deployment, then start any remaining pending wave work with the typed confirmation.
   Failed projects block resume and promotion. If the interrupted project was the final project,
   retry it first; resume can then close the release. Resuming with open exceptions is an explicit,
   audited override, so review those exceptions before using it.

Do not repair this by changing status fields in SQLite or launching another app process. The
recovery check assumes one persistent Node process; a second independent process has no knowledge
of the first process's executor. See [`deployments.ts`](../src/lib/services/deployments.ts).

## Interrupted rollbacks

Rollback get/list detects a stored running rollback without a local executor. It marks unfinished
items failed with an unknown-outcome warning, retains completed item evidence, sets the overall
rollback to failed or partial, and appends `rollback.interrupted` once. It does not call Autodesk or
repeat any inverse write. The pre-rollback snapshot reference was saved before writing.

Inspect the current configuration and retained snapshots, then create a **fresh rollback plan**
for the projects that still need work. The new plan captures the current state and excludes changes
that no longer match the deployed state. Do not try to execute the interrupted plan again or edit
its status in SQLite. See [`rollbacks.ts`](../src/lib/services/rollbacks.ts).

## Reset the demo

Choose **Demo hub**, then **Settings & connection › Reset demo** and type the phrase shown by the
form. Or run this from the project folder:

```bash
npm run seed:demo
```

This wipes and reseeds demo snapshots, sandboxes, tests, packages, deployments, settings and its
audit trail. It restores CP-0024, DEP-0007 paused at the gate, and the Q4 sandbox's two failing tests.
It does not reset the live workspace or call Autodesk. Avoid resetting while a demo wave is running.
Deleting `.data/` is a full local data loss, including live snapshots, tokens and release history;
it is not the demo reset command.

See [Usage](USAGE.md), [Limitations](LIMITATIONS.md) and [Security](SECURITY.md).
