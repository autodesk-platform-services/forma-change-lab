# Security

Change Lab runs locally and stores hub configuration on the operator's computer. Autodesk enforces
the signed-in user's rights on live requests; Change Lab's local records use a hub-membership gate
and workspace isolation. The controls below describe the implementation, not a completed security
assessment or live validation.

## Secrets and sign-in

- Put APS settings in `.env.local`, which is ignored by Git. Keep it readable only by the operator
  (for example `chmod 600 .env.local`). Never paste its values into chat, commit them, or include
  them in screenshots, logs, exports or handoff ZIPs. Client-secret access stays in `server-only`
  modules; it is used for the server's OAuth token exchange.
- **Rotate the client secret in the APS developer portal if it was ever pasted anywhere**, including
  a chat or issue. Remove the old secret from local configuration and replace it before shared use.
  Deleting the message or excluding `.env.local` from a ZIP does not revoke the exposed credential.
- Sign-in uses the three-legged authorization-code flow for a Traditional Web App. The authorize
  URL includes a random 24-byte `state`, stored server-side, consumed once and valid for 15 minutes.
  It is bound to a matching `HttpOnly`, `SameSite=Lax` browser cookie, compared before one-time
  consumption and cleared on a valid callback. Missing, unknown, expired or mismatched state is
  rejected before code exchange. The registered callback is
  **`http://localhost:8080/`**, including the trailing slash; `src/proxy.ts` forwards the root callback
  to the internal callback handler, and token exchange uses `APS_CALLBACK_URL` verbatim.
- Before creating a session, Change Lab asks Data Management for the user's hubs and requires a
  match with `FORMA_HUB_ID`. It repeats the membership check after **30 minutes** on session access.
  A failed check removes the local session; network failure cannot grant access. This is a hub
  membership check, not a separate Hub Admin or project admin authorization check.

Sources: [`auth.ts`](../src/lib/aps/auth.ts),
[`authorization.ts`](../src/lib/aps/authorization.ts), [`callback route`](../src/app/api/aps/callback/route.ts).

## Sessions and local data

The `change_lab_session` cookie is an opaque random session id. It is `HttpOnly`, `SameSite=Lax`,
scoped to `/`, and lasts up to 14 days. `Secure` is enabled when the configured callback starts with
`https://`; the local HTTP callback does not set it. Access and refresh tokens remain server-side in
SQLite rather than being delivered in the browser cookie. Tokens refresh when less than one minute
of validity remains, and newly returned refresh tokens replace the previous ones. Invalid grants
remove the local session. Sign-out deletes the local session and cookie; it does not revoke the APS
grant upstream.

A stable Autodesk user id is required before a session is persisted, so the release actor and
approval quorum use the account identity rather than a display name or temporary session id.
Live session lookup also rejects a legacy session with no stable user id. In the explicitly selected
demo workspace, the shell may read a stored identity locally, but it never refreshes its token or
re-checks Autodesk membership. That local identity is not a grant to use the live workspace.

The default database is `.data/change-lab.sqlite`, with WAL sidecar files. It contains tokens, user
profile details, snapshots, sandboxes, personas, tests, packages, deployments, rollbacks and audit
evidence. The application creates a new data directory with mode `700`, but it does not encrypt the
database or harden permissions on an existing directory. Protect it with the computer's access
controls and disk protection; keep backups and exports private. `DATA_DIR` and the developer/test
override `CHANGE_LAB_DB_FILE` can place the database elsewhere, so check the configured location
before copying files or removing data.

Production output-file tracing excludes `.data/**/*`, `.env*`, `**/*.sqlite*` and `work/**/*` via
[`next.config.ts`](../next.config.ts), keeping those runtime data/secrets paths out of traced
deployment dependencies. Git ignores and build exclusions do not protect an arbitrary manual ZIP;
check the files being distributed, including any custom storage location.

Stored live records are shared by members admitted to the configured hub. They are not protected
by per-project local access checks, so someone who cannot read a project directly in Autodesk may
still see an already captured snapshot in the local workspace. Use this installation with the
intended hub administrators and protect access to the local server.

Sources: [`db.ts`](../src/lib/db.ts), [`store.ts`](../src/lib/store.ts),
[`context.ts`](../src/lib/context.ts), [known limitations](LIMITATIONS.md#local-storage-and-operations).

## Live calls and confirmations

Every live call uses the signed-in user's token. The source never obtains an app-only token or
sends one for writes. Requested scopes are `data:read`, `data:write`, `data:create`, `account:read`,
`account:write`, `user-profile:read` and `openid`. Scopes do not replace the user's project/tool
permissions; Autodesk can still refuse an operation.

The live source checks the project's `accountId` against the configured hub before lookup, capture,
apply and template cloning, and refuses a missing or mismatched account id. Request handling only
allows HTTPS requests to the exact APS or User Profile origins, including pagination links, so a
returned link cannot forward the bearer token to an unrelated server.

Live writes are limited to starting/promoting a deployment wave, retrying a project, executing a
rollback and creating a real sandbox project. The browser form and server action require a typed
confirmation: the deployment id, rollback id, or **`create project`** for sandbox-project creation.
Model edits, package approvals, captures, dry checks and validation only change local records or
read Autodesk. Cancel also requires the deployment id and leaves completed writes in place.

Writes run sequentially. `apsFetch` sends POST, PATCH and DELETE once and never retries them
automatically, including after a 429 or 5xx response. GET/HEAD calls can retry up to four attempts.
If a write response is lost, Autodesk may already have applied it; inspect and recapture before an
explicit retry. Permission batch-update falling back to batch-create is a different operation for
an inherited-only subject, not a resend of the failed request. The app never deletes or hides folders
or deletes projects, and does not remove the signed-in user from a project.

A per-workspace, per-project write lock covers deployment, retry and rollback from baseline capture
through final read-back. A concurrent writer for the same project is refused, rather than queued or
replayed, and needs a deliberate retry after the first operation finishes. The lock and execution
registries are in memory and protect one Node process; they are not distributed locks.

Sources: [`client.ts`](../src/lib/aps/client.ts),
[`live apply`](../src/lib/sources/live/apply.ts),
[`sandbox actions`](../src/app/sandboxes/actions.ts),
[`deployment actions`](../src/app/deployments/actions.ts),
[`rollback actions`](../src/app/rollback/actions.ts), [`write locks`](../src/lib/services/writes.ts).

## Release integrity and audit

Submitting a package seals a SHA-256 hash of its canonical content: title, description, sandbox,
baseline snapshot, changes, validation test ids, deployment targets and test run id. Approval,
deployment planning, waves and retries re-check the hash. Approved content is immutable through
the services. Each project is captured before and after deployment; verification checks the
read-back and validation tests before the project is marked verified.

Services record state changes with workspace, actor, time, entity and detail in the audit log.
Deployment and rollback project results record the attempted write's `METHOD /path` and snapshot
references, without request tokens or write bodies. History exports contain project and actor
metadata and should be treated as sensitive. The application appends live audit entries, but the
SQLite file is not a tamper-proof external ledger, and the package hash is not a digital signature.
Someone with database write access can alter both data and evidence. Resetting the demo explicitly
deletes its documents, sequences and audit trail; it leaves the live workspace alone.

Live deployments require manual wave promotion even if a submitted policy disables it. An
interrupted background wave is recovered on deployment read: in-flight projects become failed and
the deployment pauses, with an audit entry. No request is automatically repeated; the operator
must inspect any completed writes before a typed project retry. The original pre-deployment
snapshot remains the rollback baseline across retries.

Failed projects block resume and promotion until they are deliberately retried or the deployment
is cancelled. An enabled blocker validation test skipped because its domain was not captured also
prevents the project from being marked verified; it becomes an exception saying the test could not
run. Repeated release validation preserves the previous run's selected projects, including
exceptions, and checks that the previous validation belongs to the current workspace/deployment.

Rollback reads recover a stored running rollback with no local executor by marking unfinished
items failed, retaining completed evidence, and recording a `rollback.interrupted` audit entry.
No inverse write is repeated automatically. The pre-rollback snapshot reference is persisted before
writes; after interruption, the operator inspects the projects and creates a fresh rollback plan.

Sources: [`packages.ts`](../src/lib/services/packages.ts),
[`deployments.ts`](../src/lib/services/deployments.ts),
[`rollbacks.ts`](../src/lib/services/rollbacks.ts),
[`validation.ts`](../src/lib/services/validation.ts), [`audit.ts`](../src/lib/services/audit.ts).

## Workspaces and response headers

Documents and sequences are keyed by workspace, and audit queries are scoped to workspace.
Server actions obtain the current request's service context; a supplied record id from another
workspace is not found. The demo source contains synthetic data and makes no Autodesk calls.
Live requests require a hub-verified session. The workspace cookie selects demo/live, but is not
itself an authorization credential.

The request proxy sets these headers on matched responses:

| Header | Value |
| --- | --- |
| `X-Frame-Options` | `DENY` |
| `X-Content-Type-Options` | `nosniff` |
| `Referrer-Policy` | `strict-origin-when-cross-origin` |
| `Permissions-Policy` | `camera=(), microphone=(), geolocation=()` |

Static framework/image assets and the named favicon/logo are outside the proxy matcher. The app
does not add a Content Security Policy or HSTS header, and the authorization flow has no PKCE
implementation. These controls should be reviewed before hosting the local sample for shared use.

Sources: [`proxy.ts`](../src/proxy.ts), [`context.ts`](../src/lib/context.ts),
[`store.ts`](../src/lib/store.ts). See [Troubleshooting](TROUBLESHOOTING.md) for recovery steps.
