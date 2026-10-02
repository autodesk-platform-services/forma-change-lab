# Forma Change Lab

![platforms](https://img.shields.io/badge/platform-windows%20%7C%20macOS%20%7C%20linux-lightgray.svg)
[![Node.js](https://img.shields.io/badge/Node.js-22.18%2B%20%7C%2024-blue.svg)](https://nodejs.org)
[![npm](https://img.shields.io/badge/npm-10%2B-blue.svg)](https://www.npmjs.com/)
[![license](https://img.shields.io/:license-mit-green.svg)](LICENSE)
[![Autodesk Forma](https://img.shields.io/badge/Autodesk%20Forma-Hub%20Admin%20%7C%20Docs%20%7C%20Reviews%20%7C%20Submittals-lightblue.svg)](https://aps.autodesk.com/)
![Next.js](https://img.shields.io/badge/Next.js-16-black.svg)
![React](https://img.shields.io/badge/React-19-blue.svg)
![TypeScript](https://img.shields.io/badge/TypeScript-5.9-blue.svg)

Forma Change Lab is a local sample application for Autodesk Forma hub administrators who manage project standards. It provides a controlled workflow for capturing configuration, building a proposed standard in a sandbox, testing access and governance rules, reviewing an immutable change package, deploying approved changes in waves, verifying every project by reading it back, and planning rollback where the Autodesk Platform Services APIs allow it.

```text
Capture → Sandbox → Change → Test → Compare → Approve → Release → Verify (→ Rollback)
```

The sample treats hub configuration like code: it uses one canonical model, natural keys instead of project-specific IDs, deterministic diffs, hashed change packages, explicit approvals, and post-write verification. A fully synthetic demo workspace is included, so the complete workflow can be explored without Autodesk credentials or live API calls.

![Forma Change Lab application preview](thumbnail.png)

## Usage

The header switches between two isolated workspaces:

- **Demo hub:** a synthetic hub with templates and production projects. It makes no Autodesk calls and includes a seeded release story so the end-to-end workflow can be explored safely.
- **Live hub:** the Forma hub configured with `FORMA_HUB_ID`. Live pages remain behind an Autodesk three-legged OAuth sign-in and hub-membership check.

The left navigation follows the release lifecycle:

- **Build:** capture snapshots, create and edit sandboxes, compare configurations, and inspect proposed changes.
- **Test:** define personas, simulate folder access, and run regression, workflow, and integration assertions.
- **Release:** create change packages, collect approvals, select pilots, plan waves, monitor deployment, validate results, and prepare rollback.
- **Admin:** review release history and configure connection, capture, approval, and wave settings.

Only deployment waves, deliberate project retries, rollback execution, and sandbox-project creation can write to a live hub. Each action requires typed confirmation. Writes are sequential, are not retried automatically, and are recorded in the local audit log. Unsupported changes remain visible as manual steps and are still included in verification.

See the [usage guide](docs/USAGE.md) for a detailed walkthrough and [known limitations](docs/LIMITATIONS.md) before connecting the sample to a live hub.

## Development

### Prerequisites

- Node.js 24, or Node.js 22.18 or later, with npm.
- For the demo workspace: no Autodesk credentials are required.
- For the live workspace: an APS **Traditional Web App**, provisioned access to the target Forma hub under **Hub Admin › Custom Integrations**, and an Autodesk account that belongs to that hub.
- A registered OAuth callback of exactly `http://localhost:8080/`.
- Project administrator access on projects that will be captured or changed. Hub administrator access is needed to list all projects and create sandbox projects.

### Steps to build and run the sample locally

```bash
git clone https://github.com/autodesk-platform-services/forma-change-lab.git
cd forma-change-lab
npm install
cp .env.example .env.local
```

For demo-only use, leave the APS values in `.env.local` blank. For live use, set `APS_CLIENT_ID`, `APS_CLIENT_SECRET`, and `FORMA_HUB_ID`, and keep `APS_CALLBACK_URL=http://localhost:8080/`.

```bash
npm run dev
```

Open <http://localhost:8080>. Keep `.env.local` private; it is excluded from version control.

### Tests and validation

```bash
npm test
npm run typecheck
npm run build
npm run seed:demo
```

The test suite uses synthetic fixtures and a fake HTTP client for the live-source tests; it does not call Autodesk endpoints. `npm run seed:demo` resets only the demo workspace.

### Deployment and operating limits

Forma Change Lab is designed as a local sample with one persistent Node.js process and writable SQLite storage. It is not designed for serverless deployment or multiple independent workers. The `.data/` directory can contain OAuth sessions and captured hub configuration; protect it and its backups, and never commit it.

Before performing live writes, validate the proposed change in the demo workspace and then in an explicitly created sandbox project with a hub administrator present. Review the [write-support matrix](docs/LIMITATIONS.md#write-support-matrix), [security guidance](docs/SECURITY.md), and [troubleshooting guide](docs/TROUBLESHOOTING.md).

### Documentation

- [Usage and walkthroughs](docs/USAGE.md)
- [Known limitations and write-support matrix](docs/LIMITATIONS.md)
- [Security](docs/SECURITY.md)
- [Troubleshooting](docs/TROUBLESHOOTING.md)
- [APS endpoints used by the sample](docs/APS-ENDPOINTS.md)
- [Architecture](docs/ARCHITECTURE.md)
- [Component conventions](docs/COMPONENTS.md)
- [Role preview behavior](docs/ROLE-VIEW.md)

## License

This sample is licensed under the terms of the [MIT License](LICENSE).
