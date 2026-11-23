# Forma Change Lab Demo

## Objective

Explore configuration testing and controlled releases in a fictional Forma hub. This `demo` branch is anonymous and synthetic-only: no Autodesk account, credentials or live API calls are required. Deployments and rollbacks change only the demo database.

The full application, including Autodesk sign-in and authorization checks, remains on [`main`](https://github.com/autodesk-platform-services/forma-change-lab/tree/main).

## Demo

Explore the [Forma Change Lab Product Tour](https://product-tours.autodesk.com/psl/zlh0u59).

[![Forma Change Lab application preview](thumbnail.png)](https://product-tours.autodesk.com/psl/zlh0u59)

## Quick getting started

With **Node.js 24** and **npm** installed:

```bash
git clone --branch demo --single-branch https://github.com/autodesk-platform-services/forma-change-lab.git
cd forma-change-lab
npm install
npm run dev
```

Open <http://localhost:8080>. The synthetic hub is seeded automatically. There is no live-workspace selector or Autodesk OAuth route, and cookies or `?workspace=live` cannot enable live access.

For runtime storage and hosting notes, see [Demo development and hosting](docs/DEVELOPMENT.md). Visitors to one instance share its synthetic state; use fictional information only.

## Documentation

- [Usage and walkthroughs](docs/USAGE.md) · [Role View As](docs/ROLE-VIEW.md)
- [Limitations and supported changes](docs/LIMITATIONS.md) · [Security](docs/SECURITY.md) · [Troubleshooting](docs/TROUBLESHOOTING.md)
- [Architecture](docs/ARCHITECTURE.md) · [Component conventions](docs/COMPONENTS.md)
- [Full application and live setup](https://github.com/autodesk-platform-services/forma-change-lab/blob/main/docs/DEVELOPMENT.md)

This branch imports the demo environment from [`rachermatt/forma-change-lab-demo` at `82b4d345`](https://github.com/rachermatt/forma-change-lab-demo/tree/82b4d345e2e5172ec4a7f2bdd096b099ec4bbb8d).

## Contribution guidelines

See [CONTRIBUTING.md](CONTRIBUTING.md) for development conventions, validation and pull requests.

## License

[MIT](LICENSE).

## Author

[Autodesk Platform Services](https://github.com/autodesk-platform-services).
