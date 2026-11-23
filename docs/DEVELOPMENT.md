# Demo development and hosting

This guide applies to the Autodesk repository's `demo` branch. Its runtime comes from [the synthetic demo environment](https://github.com/rachermatt/forma-change-lab-demo/tree/82b4d345e2e5172ec4a7f2bdd096b099ec4bbb8d). For the full application's Autodesk sign-in, role checks and live-hub configuration, use the [main branch's setup guide](https://github.com/autodesk-platform-services/forma-change-lab/blob/main/docs/DEVELOPMENT.md).

## Run locally

Use Node.js 24, or Node.js 22.18 or later, with npm and an available port 8080.

```bash
git clone --branch demo --single-branch https://github.com/autodesk-platform-services/forma-change-lab.git
cd forma-change-lab
npm ci
npm run dev
```

Open <http://localhost:8080>. No `.env.local`, Autodesk account, APS credentials or callback registration is needed. The application creates and seeds a synthetic SQLite workspace on first use.

## Anonymous synthetic boundary

- Every request and server action uses the demo workspace, synthetic actor and `createDemoSource()`.
- Autodesk login, callback and logout routes are absent. Workspace cookies, query parameters and APS environment variables cannot select a live source.
- The full sample's APS adapter modules remain as implementation reference and test fixtures; they are not reachable from the demo application entry points.
- Visitors to the same process share mutable synthetic state. A demo reset affects that instance's visitors; this is not a separate workspace per person.

Use fictional inputs only. See [Demo security and data handling](SECURITY.md).

## Production build

```bash
npm run build
npm run start
```

Stop any development server using port 8080 before starting the production server.

## Storage and hosting

The demo is a Node server with writable SQLite storage, not a static export. One persistent Node process with a writable data volume provides a consistent walkthrough.

| Variable | Default | Purpose |
| --- | --- | --- |
| `DATA_DIR` | `.data` | Writable directory for the demo store. On read-only application filesystems, set this to writable storage, for example `/tmp/forma-change-lab-demo`. |
| `CHANGE_LAB_DB_FILE` | `DATA_DIR/change-lab.sqlite` | Optional database-file override for isolated verification. `DATA_DIR` must still be writable. |

For hosted environments, use the platform's environment settings to supply the writable data directory. Do not configure Autodesk client secrets, OAuth callbacks or hub IDs for this branch.

Temporary filesystems may lose state, and independent instances can seed different copies. The demo does not coordinate rollout locks or data across workers. A Git branch publication alone does not configure or deploy hosting.

## Validation

```bash
npm test
npm run typecheck
npm run build
```

Tests use synthetic fixtures and fake HTTP clients. Demo boundary tests cover the fixed workspace and absent OAuth routes. Before publication, also check a compiled build anonymously, including forged live-workspace cookies and query parameters, and verify the Autodesk `main` reference is unchanged.

## Reset the synthetic story

**This discards the demo instance's records and audit history.** Use the typed confirmation under **Demo settings → Reset the demo hub**, or deliberately run:

```bash
npm run seed:demo
```

It restores the seeded walkthrough. There are no live hub records in this build.
