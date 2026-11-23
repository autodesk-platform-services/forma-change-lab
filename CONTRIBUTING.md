# Contributing

> **Demo branch:** keep the synthetic-only request context and absent OAuth routes intact. The full application's live sign-in and authorization controls are maintained separately on [`main`](https://github.com/autodesk-platform-services/forma-change-lab/tree/main).

## Set up

Follow [Demo development and hosting](docs/DEVELOPMENT.md) to run the synthetic demo. Read the [architecture](docs/ARCHITECTURE.md) and [component conventions](docs/COMPONENTS.md) before changing code.

## Make a change

- Keep changes focused, and update the relevant documentation when behavior or setup changes.
- Keep the change engines pure; services take an explicit `ServiceContext`. Protect workspace isolation between demo and live records.
- Preserve the shared model contract in `src/lib/model/types.ts`. Extend it with optional fields rather than renaming or removing existing fields.
- Use erasable TypeScript: no enums, parameter properties or namespaces. Keep secrets and store access in `server-only` modules.
- Preserve typed confirmations, sequential execution, audit evidence and read-back verification for live writes. Do not add automatic write retries, app-only writes, or live project/folder deletion.
- Keep support levels aligned with the [implementation](src/lib/sources/live/support.ts) and [APS endpoint documentation](docs/APS-ENDPOINTS.md). A proposed support-level change needs supporting evidence.

## Validate

Run the checks appropriate to your change and report the results. For code changes, run:

```bash
npm test
npm run typecheck
npm run build
```

Add regression coverage for behavior changes and fixes. For interface changes, check the affected forms and navigation in the demo browser. For documentation changes, verify commands, relative links and examples against the implementation.

Use synthetic fixtures for automated checks. Perform deliberate live validation on a sandbox project with the hub administrator present. Read the [live-call controls](https://github.com/autodesk-platform-services/forma-change-lab/blob/main/docs/SECURITY.md#live-calls-and-confirmations) before making live requests.

## Describe a pull request

Explain the problem, the resulting behavior and how you validated it. Include screenshots when they help review a UI change. Identify relevant API support limits or unverified live behavior, and update the corresponding guide rather than expanding the README with implementation details.

## Report an issue

Include reproduction steps, expected and actual results, runtime versions, and whether the issue occurs in the demo or live workspace. Prefer a reproducible synthetic example. Check [Troubleshooting](docs/TROUBLESHOOTING.md) and [Known limitations](docs/LIMITATIONS.md) first.

Remove credentials, access/refresh tokens, live hub data and personal information from logs, screenshots and attachments. Never share `.env.local` or the local SQLite database. See [Security](docs/SECURITY.md) for handling secrets and captured data.
