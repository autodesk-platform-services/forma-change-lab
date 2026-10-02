/**
 * Resets the demo workspace and seeds the Change Lab story again.
 *
 *   npm run seed:demo
 *
 * Wipes every demo-workspace record (snapshots, sandboxes, packages,
 * deployments, audit trail) and regenerates the synthetic Northwind Builders
 * hub, then rebuilds the seeded story through the real services. The live
 * workspace is never touched. Safe to run while the dev server is up (the
 * store is SQLite in WAL mode); open pages pick up the new story on reload.
 *
 * Builds its own context rather than src/lib/context.ts, which reads request
 * cookies and so only works inside Next.js.
 */
import { resetDemoWorkspace, SEEDED_DEPLOYMENT_ID, SEEDED_PACKAGE_ID } from "../src/lib/services/seed";
import { getDeployment, waveCounts } from "../src/lib/services/deployments";
import { getPackage } from "../src/lib/services/packages";
import type { ServiceContext } from "../src/lib/services/context";
import { createDemoSource } from "../src/lib/sources/demo";

const ctx: ServiceContext = {
  workspace: "demo",
  actor: { id: "seed-script", name: "Demo seed script" },
  source: createDemoSource(),
};

const started = Date.now();
await resetDemoWorkspace(ctx);

const pkg = getPackage(ctx, SEEDED_PACKAGE_ID);
const deployment = getDeployment(ctx, SEEDED_DEPLOYMENT_ID);
console.log(`Demo workspace reseeded in ${((Date.now() - started) / 1000).toFixed(1)} s.`);
if (pkg) console.log(`  ${pkg.id} "${pkg.title}": ${pkg.status}, ${pkg.changes.length} changes`);
if (deployment) {
  console.log(`  ${deployment.id}: ${deployment.status}${deployment.pause ? ` — ${deployment.pause.message}` : ""}`);
  for (const wave of deployment.waves) {
    const c = waveCounts(wave);
    console.log(
      `    ${wave.name.padEnd(20)} ${wave.status.padEnd(24)} ${c.verified}/${c.total} verified` +
        (c.exceptions ? `, ${c.exceptions} exception${c.exceptions === 1 ? "" : "s"}` : ""),
    );
  }
}
