# Development and live setup

## Prerequisites

- Node.js 24, or Node.js 22.18 or later, with npm. Change Lab uses Node's built-in `node:sqlite` and runs TypeScript tests through Node's type stripping.
- An available local port **8080**, as configured in [`package.json`](../package.json).

The synthetic demo needs no Autodesk credentials or `.env.local` file. For a walkthrough, see [Usage](USAGE.md).

## Run the demo

From the repository root:

```bash
npm install
npm run dev
```

Open <http://localhost:8080> and select **Demo hub**. The demo is seeded automatically and makes no Autodesk calls. Its deployments change synthetic projects so you can try deploy, verify and rollback. Demo and live records remain separate.

If port 8080 is occupied, stop the other application before starting Change Lab. See [Troubleshooting](TROUBLESHOOTING.md).

## Configure a live hub

For live use, prepare:

1. An APS **Traditional Web App**, with its Client ID provisioned for the target hub under **Hub Admin → Custom Integrations**. See [Provision access in other products](https://get-started.aps.autodesk.com/#provision-access-in-other-products).
2. The target Forma hub ID and an Autodesk account that belongs to it. Capturing and deploying requires the relevant project administrator permissions; listing all projects and creating sandbox projects requires Hub Admin access.
3. The callback **`http://localhost:8080/`** registered on the APS app, including the trailing slash.

Create the local configuration:

```bash
cp .env.example .env.local
```

Fill in these entries using [`.env.example`](../.env.example) as the template:

| Variable | Value |
| --- | --- |
| `APS_CLIENT_ID` | The provisioned APS app's Client ID. |
| `APS_CLIENT_SECRET` | The APS app's client secret. |
| `APS_CALLBACK_URL` | `http://localhost:8080/` exactly. |
| `FORMA_HUB_ID` | The hub/account GUID without the Data Management `b.` prefix. |
| `FORMA_REGION` | Optional: `US`, `EMEA` or `AUS`; otherwise leave blank. |
| `DATA_DIR` | Optional local data directory; defaults to `.data`. |

Keep `.env.local` private and out of commits, screenshots and shared archives. It is ignored by Git. See [Security](SECURITY.md) for secret handling, local storage and access limits.

Restart the development server, open <http://localhost:8080>, select **Live hub**, then sign in with Autodesk.

**Callback detail:** the registered URL is the bare root. [`src/proxy.ts`](../src/proxy.ts) forwards the OAuth response to the internal callback handler; do not register `/api/aps/callback` instead. If this APS app is also used by Hub Lens, register each application's callback separately.

Perform live validation on a sandbox project with the hub administrator present. Read the [write-support matrix](LIMITATIONS.md#write-support-matrix) and [live-call controls](SECURITY.md#live-calls-and-confirmations) before a deployment.

## Authentication and required scopes

Every live call uses the signed-in user's three-legged token, so Autodesk enforces that person's permissions on every read and write. Change Lab never uses an app-only token.

Scopes requested:

- `data:read`: folders, folder permissions, Reviews, Submittals, Forms, Assets, Locations, Issues, Takeoff
- `data:write`: folder permission, Reviews workflow, Submittals mapping, Assets and Locations writes
- `data:create`: folder creation
- `account:read`: Hub Admin reads (projects, templates, members, companies, roles)
- `account:write`: sandbox project creation and project membership changes
- `user-profile:read` and `openid`: who signed in, so releases record who did what

> If the scope list changes, existing consent does not include the new scopes. **Sign out and back in**, or the new calls return 403.

## Operating limits

Run one persistent Node.js process with writable SQLite storage. Serverless deployments and multiple independent workers are not supported. The `.data/` directory can contain OAuth sessions and captured hub configuration; protect it and its backups. See [Security](SECURITY.md) and [local storage and operations](LIMITATIONS.md#local-storage-and-operations).

## Checks

Run from the repository root:

```bash
npm test
npm run typecheck
npm run build
```

The test suite covers the engines, demo hub, services, seeded story, components and live-source adapters. Live-source tests inject a fake `fetch`; the suite does not call Autodesk.

To run the production build locally after a successful build:

```bash
npm run start
```

Stop the development server first because both commands use port 8080.

## Reset demo data

**Destructive for the demo workspace:** this command deletes its records and audit history, then restores the seeded story. It leaves the live workspace untouched. Use it only when you intend to discard local demo work.

```bash
npm run seed:demo
```

## Further reading

- [Architecture and code conventions](ARCHITECTURE.md), [component conventions](COMPONENTS.md) and [contribution guidelines](../CONTRIBUTING.md).
- [APS endpoints](APS-ENDPOINTS.md), [known limitations](LIMITATIONS.md) and the [support-level implementation](../src/lib/sources/live/support.ts).
