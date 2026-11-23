# Demo security and data handling

This document applies only to the anonymous `demo` branch. The full application's Autodesk sign-in, hub-membership and release authorization controls remain on [`main`](https://github.com/autodesk-platform-services/forma-change-lab/tree/main); see its [security guide](https://github.com/autodesk-platform-services/forma-change-lab/blob/main/docs/SECURITY.md).

## Synthetic-only runtime

The demo request context always creates the local synthetic source and fixed demo actor. It does not read Autodesk sessions, inspect live-workspace cookies, or construct a live APS source. Query parameters, cookies and APS environment variables cannot switch the build to a live hub.

The Autodesk login, callback and logout route files are absent. The remaining APS and live-source modules are implementation reference and test fixtures, outside the demo application's runtime import graph. No Autodesk credential is required or intended for this build.

## Shared anonymous state

Visitors to one instance can view and modify its synthetic records without signing in. There is no private workspace per visitor and no production access-control guarantee. Approvals and actors illustrate the release workflow; they do not verify the identity of an anonymous visitor.

Use fictional names, email addresses, project information and other inputs. Do not enter credentials, real hub data or confidential customer information. A reset discards the shared synthetic records and audit history for that instance.

## Local storage and hosting

The Node process stores synthetic configuration, personas, tests, releases and audit evidence in SQLite. Start with a fresh, dedicated data directory; never point this anonymous build at a database from a live installation. Do not distribute runtime databases, `.env.local` files or secrets with the branch or build output.

The default data directory is `.data`. Read-only hosting requires a writable `DATA_DIR`; temporary storage may reset between instances. One persistent process is recommended for consistent state. See [Demo development and hosting](DEVELOPMENT.md#storage-and-hosting).

## Browser and deployment boundary

The proxy retains baseline frame, content-type, referrer and browser-permission headers. Server actions still use the synthetic request context and retain typed confirmations where the walkthrough requires them. These controls do not turn this anonymous sample into a private production service.

Validate the compiled demo and its synthetic boundary before hosting. Keep the full application's `main` branch and its Autodesk authorization controls separate from this publication.
