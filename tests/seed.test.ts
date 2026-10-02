import assert from "node:assert/strict";
import test, { after } from "node:test";
import type { Deployment, TestRun } from "../src/lib/model/types";
import type { ServiceContext } from "../src/lib/services/context";

// Must be set before the store is loaded: static imports would be hoisted
// above it, so everything that touches the store is imported dynamically.
process.env.CHANGE_LAB_DB_FILE = ":memory:";

const { closeDb } = await import("../src/lib/db");
const { countDocs, listAudit } = await import("../src/lib/store");
const { createDemoSource, DEMO_PROJECT_GROUPS, demoProjectIdByName } = await import("../src/lib/sources/demo");
const seed = await import("../src/lib/services/seed");
const packages = await import("../src/lib/services/packages");
const deployments = await import("../src/lib/services/deployments");
const sandboxes = await import("../src/lib/services/sandboxes");
const snapshots = await import("../src/lib/services/snapshots");
const testService = await import("../src/lib/services/tests");
const personas = await import("../src/lib/services/personas");
const dashboard = await import("../src/lib/services/dashboard");
const history = await import("../src/lib/services/history");

after(() => closeDb());

const TODAY = new Date(Date.UTC(2026, 9, 1, 12, 0, 0));

const ctx: ServiceContext = {
  workspace: "demo",
  actor: { id: "demo-admin", name: "Demo Hub Admin" },
  source: createDemoSource(),
  now: () => TODAY,
};

function latestRunOn(targetId: string): TestRun {
  const run = testService.listTestRuns(ctx, { targetId })[0];
  assert.ok(run, `a test run on ${targetId}`);
  return run;
}

function waveByName(deployment: Deployment, name: string) {
  const wave = deployment.waves.find((candidate) => candidate.name === name);
  assert.ok(wave, `wave "${name}" in ${deployment.id}; got ${deployment.waves.map((w) => w.name).join(", ")}`);
  return wave;
}

test("ensureDemoSeeded is a no-op outside the demo workspace", async () => {
  await seed.ensureDemoSeeded({ ...ctx, workspace: "live" });
  assert.equal(countDocs("live", "package"), 0);
  assert.equal(countDocs("demo", "package"), 0);
});

test("parallel first requests seed the story exactly once", async () => {
  await Promise.all([seed.ensureDemoSeeded(ctx), seed.ensureDemoSeeded(ctx), seed.ensureDemoSeeded(ctx)]);
  assert.equal(personas.listPersonas(ctx).length, 4);
  assert.equal(packages.listPackages(ctx).length, 1);
  assert.equal(deployments.listDeployments(ctx).length, 1);
  const before = countDocs("demo", "snapshot");
  await seed.ensureDemoSeeded(ctx);
  assert.equal(countDocs("demo", "snapshot"), before, "second call changes nothing");
});

test("a pinned production baseline of the 2026 template", () => {
  const baseline = snapshots.listSnapshots(ctx).find((snapshot) => snapshot.label.startsWith("Production baseline "));
  assert.ok(baseline);
  assert.match(baseline.label, /^Production baseline \d{4}\.\d{2}\.\d{2}$/);
  assert.equal(baseline.pinned, true);
  assert.equal(baseline.kind, "baseline");
  assert.equal(baseline.projectId, demoProjectIdByName("2026 Standard Project Template"));
});

test("CP-0024 is approved, sealed and deploying", () => {
  const pkg = packages.getPackage(ctx, "CP-0024");
  assert.ok(pkg, "CP-0024 exists");
  assert.equal(pkg.title, "2027 Standard Project Permissions");
  assert.equal(pkg.status, "deploying");
  assert.ok(pkg.approvedAt && pkg.approvedBy);
  assert.equal(packages.packageIntegrity(pkg).ok, true);
  assert.equal(pkg.testSummary?.failed, 0, "the sandbox run passed");
  assert.ok(pkg.validationTestIds.length > 0);
  const labels = pkg.changes.map((change) => change.label).join(" | ");
  assert.ok(pkg.changes.some((c) => c.entity === "permission" && c.key.includes("design coordination") && c.key.includes("architect")), labels);
  assert.ok(pkg.changes.some((c) => c.entity === "permission" && c.key.includes("commercial") && c.key.includes("subcontractor")), labels);
  // Reviews workflows cannot be edited through APS, so CP-0024 carries none.
  assert.ok(!pkg.changes.some((c) => c.entity === "reviewWorkflow"), labels);
  assert.ok(pkg.changes.some((c) => c.entity === "permission" && c.key.includes("commercial") && c.key.includes("estimator")), labels);
  assert.ok(pkg.changes.every((c) => c.support !== "manual"), "every CP-0024 change is writable through APS");
  assert.ok(pkg.changes.some((c) => c.entity === "submittalManager" && c.op === "add"), labels);
  assert.ok(pkg.changes.some((c) => c.entity === "submittalManager" && c.op === "remove"), labels);
  assert.ok(pkg.changes.some((c) => c.entity === "folder" && c.op === "add" && c.key.endsWith("05 closeout")), labels);
  assert.ok(!pkg.changes.some((c) => c.key.includes("bim manager")), "BIM Manager was already MANAGE: no change");
  const sandbox = sandboxes.getSandbox(ctx, pkg.sandboxId);
  assert.equal(sandbox?.status, "packaged");
});

test("DEP-0007: sandbox passed, pilots 2/2, Wave 1 19 + Cedar Ridge exception, enterprise planned, paused at the gate", () => {
  const deployment = deployments.getDeployment(ctx, "DEP-0007");
  assert.ok(deployment, "DEP-0007 exists");
  assert.equal(deployment.packageId, "CP-0024");
  assert.equal(deployment.status, "paused");
  assert.equal(deployment.pause?.reason, "gate");
  assert.deepEqual(
    deployment.waves.map((wave) => wave.name),
    ["Sandbox", "Pilot projects", "Wave 1", "Enterprise rollout"],
  );

  const sandboxWave = waveByName(deployment, "Sandbox");
  assert.equal(sandboxWave.status, "passed");

  const pilots = waveByName(deployment, "Pilot projects");
  assert.equal(pilots.status, "passed");
  assert.deepEqual(pilots.results.map((r) => r.status), ["verified", "verified"]);
  for (const result of pilots.results) {
    assert.ok(result.preSnapshotId && result.postSnapshotId && result.testRunId, "pilot evidence recorded");
    assert.ok(result.verification.every((check) => check.ok));
  }

  const wave1 = waveByName(deployment, "Wave 1");
  assert.equal(wave1.status, "passed_with_exceptions");
  const verified = wave1.results.filter((r) => r.status === "verified");
  const exceptions = wave1.results.filter((r) => r.status === "exception");
  assert.equal(verified.length, 19, wave1.results.filter((r) => r.status !== "verified").map((r) => `${r.projectName}: ${r.message}`).join("\n"));
  assert.equal(exceptions.length, 1);
  assert.equal(exceptions[0].projectName, "Cedar Ridge Elementary");
  assert.match(exceptions[0].message, /Design Coordination/);

  const enterprise = waveByName(deployment, "Enterprise rollout");
  assert.equal(enterprise.status, "pending");
  assert.equal(enterprise.projectIds.length, 24);
  assert.deepEqual(enterprise.projectIds, DEMO_PROJECT_GROUPS.enterprise);
  assert.ok(enterprise.results.every((r) => r.status === "pending" && r.projectName !== r.projectId));

  assert.equal(deployments.deploymentGate(deployment).state, "paused");
});

test("Q4 Review workflow refresh: active, latest run has exactly the two expected failures", () => {
  const q4 = sandboxes.listSandboxes(ctx).find((sandbox) => sandbox.name === "Q4 Review workflow refresh");
  assert.ok(q4);
  assert.equal(q4.status, "active");
  assert.ok(q4.lastTestRunId);
  const run = testService.getTestRun(ctx, q4.lastTestRunId);
  assert.ok(run);
  const failed = run.results.filter((result) => result.status === "fail").map((result) => result.testName).sort();
  assert.deepEqual(failed, [
    "Design Review contains Owner Approval",
    "Subcontractor PM can upload to /Project Files/Trade Partners",
  ]);
  assert.equal(run.summary.failed, 2);
  assert.equal(run.summary.errored, 0);
});

test("Classifications scenario: legacy passes, new configuration fails ExecutiveTakeoff", () => {
  const all = snapshots.listSnapshots(ctx);
  const legacy = all.find((snapshot) => snapshot.label === "Legacy classification configuration");
  const next = all.find((snapshot) => snapshot.label === "New classification configuration");
  assert.ok(legacy && next);
  assert.equal(next.projectId, demoProjectIdByName("Riverside Takeoff Pilot"));
  const legacyRun = latestRunOn(legacy.id);
  const nextRun = latestRunOn(next.id);
  assert.deepEqual(legacyRun.suites, ["integration"]);
  assert.equal(legacyRun.summary.failed + legacyRun.summary.errored, 0, "legacy configuration passes");
  assert.ok(nextRun.summary.failed > 0, "new configuration fails");
  assert.ok(
    nextRun.results.some((result) => result.status === "fail" && /ExecutiveTakeoff\.pbix expects classification1_id/.test(result.message)),
    nextRun.results.map((result) => `${result.testName}: ${result.message}`).join("\n"),
  );
});

test("the audit trail is spread over the previous two weeks", () => {
  const entries = listAudit("demo", { limit: 5000 });
  assert.ok(entries.length > 50);
  const times = entries.map((entry) => Date.parse(entry.at));
  const earliest = Math.min(...times);
  const latest = Math.max(...times);
  assert.ok(earliest >= TODAY.getTime() - 15 * 86_400_000, "nothing older than two weeks");
  assert.ok(latest < TODAY.getTime(), "nothing in the future");
  assert.ok(latest - earliest > 7 * 86_400_000, "spread over more than a week");
});

test("home summary and history over the seeded story", () => {
  const summary = dashboard.homeSummary(ctx);
  assert.equal(summary.workspace, "demo");
  assert.equal(summary.activeDeployment?.id, "DEP-0007");
  assert.equal(summary.activeDeployment?.status, "paused");
  const wave1 = summary.activeDeployment?.waves.find((wave) => wave.name === "Wave 1");
  assert.deepEqual(wave1 && { verified: wave1.verified, exceptions: wave1.exceptions, total: wave1.total }, {
    verified: 19,
    exceptions: 1,
    total: 20,
  });
  assert.equal(summary.counts.packages, 1);
  assert.equal(summary.counts.personas, 4);
  assert.ok(summary.counts.projects >= 47, `projects: ${summary.counts.projects}`);
  assert.equal(summary.counts.templates, 3);
  assert.equal(summary.metrics.length, 7);
  for (const metric of summary.metrics) assert.ok(metric.hint.length > 20, `${metric.key} explains itself`);
  const obsolete = summary.metrics.find((metric) => metric.key === "obsoleteStandards");
  assert.equal(obsolete?.value, "25");
  const manual = summary.metrics.find((metric) => metric.key === "manualHoursAvoided");
  assert.match(manual?.label ?? "", /estimate/i);
  assert.match(manual?.hint ?? "", /Estimate/);
  assert.ok(summary.recent.length > 0);

  const timeline = history.releaseHistory(ctx);
  assert.ok(timeline.some((entry) => entry.kind === "approval" && entry.tone === "good"));
  assert.ok(timeline.some((entry) => entry.kind === "wave"));
  assert.ok(timeline.some((entry) => entry.kind === "deployment" && entry.tone === "warn"));
  for (let i = 1; i < timeline.length; i++) assert.ok(timeline[i - 1].at >= timeline[i].at, "newest first");
});

test("resetDemoWorkspace rebuilds the same story with the same numbers", async () => {
  await seed.resetDemoWorkspace(ctx);
  assert.equal(packages.listPackages(ctx).map((pkg) => pkg.id).join(), "CP-0024");
  const deployment = deployments.getDeployment(ctx, "DEP-0007");
  assert.equal(deployment?.status, "paused");
  assert.equal(personas.listPersonas(ctx).length, 4);
});
