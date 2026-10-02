import assert from "node:assert/strict";
import test, { after } from "node:test";
import type { Change, ChangePackage, Deployment, Edit, FolderPermission, Sandbox } from "../src/lib/model/types";
import type { ServiceContext } from "../src/lib/services/context";
import type { ProjectSummary } from "../src/lib/sources/types";

// Must be set before the store is loaded: static imports would be hoisted
// above it, so everything that touches the store is imported dynamically.
process.env.CHANGE_LAB_DB_FILE = ":memory:";

const { createDemoSource } = await import("../src/lib/sources/demo");
const { closeDb } = await import("../src/lib/db");
const { deleteDoc, getDoc, listAudit, putDoc } = await import("../src/lib/store");
const { LEVEL_ACTIONS } = await import("../src/lib/model/permissions");
const { ALL_DOMAINS } = await import("../src/lib/model/model");
const { diffModels } = await import("../src/lib/engine/diff");
const { LIBRARY_PERSONAS } = await import("../src/lib/engine/library");
const settingsService = await import("../src/lib/services/settings");
const snapshotService = await import("../src/lib/services/snapshots");
const sandboxService = await import("../src/lib/services/sandboxes");
const personaService = await import("../src/lib/services/personas");
const testService = await import("../src/lib/services/tests");
const packages = await import("../src/lib/services/packages");
const deployments = await import("../src/lib/services/deployments");
const rollbacks = await import("../src/lib/services/rollbacks");
const validation = await import("../src/lib/services/validation");
const history = await import("../src/lib/services/history");
const dashboard = await import("../src/lib/services/dashboard");
const { claimProjectWrite } = await import("../src/lib/services/writes");

after(() => closeDb());

// A clock that ticks one second per read: ordered, distinct timestamps.
let tick = 0;
const clock = () => new Date(Date.UTC(2026, 9, 1, 9, 0, 0) + tick++ * 1000);

const source = createDemoSource({ now: clock });
const author: ServiceContext = { workspace: "demo", actor: { id: "author", name: "Avery Author" }, source, now: clock };
const approver: ServiceContext = { ...author, actor: { id: "approver", name: "Morgan Approver" } };

let projects: ProjectSummary[] = [];
let baselineId = "";
let pkgA: ChangePackage;
let depA: Deployment;

function id(name: string): string {
  const found = projects.find((project) => project.name === name);
  assert.ok(found, `demo hub has "${name}"`);
  return found.id;
}

function grant(folderPath: string, subjectName: string, level: keyof typeof LEVEL_ACTIONS): Edit {
  return {
    type: "set_permission",
    folderPath,
    subjectType: "ROLE",
    subjectKey: subjectName.toLowerCase(),
    subjectName,
    level,
  };
}

async function sandboxWith(name: string, edits: Edit[]): Promise<Sandbox> {
  const sandbox = await sandboxService.createSandbox(author, {
    name,
    description: `${name} (test)`,
    kind: "model",
    domains: ALL_DOMAINS,
    source: { kind: "baseline", snapshotId: baselineId },
  });
  return edits.length ? sandboxService.applySandboxEdits(author, sandbox.id, edits) : sandbox;
}

function change(pkg: ChangePackage, predicate: (change: Change) => boolean): Change {
  const found = pkg.changes.find(predicate);
  assert.ok(found, `package change; got ${pkg.changes.map((item) => item.label).join(" | ")}`);
  return found;
}

function result(deployment: Deployment, projectId: string) {
  for (const wave of deployment.waves) {
    const found = wave.results.find((candidate) => candidate.projectId === projectId);
    if (found) return found;
  }
  assert.fail(`no result for ${projectId}`);
}

/** Approved package from a sandbox with the given edits, all validation tests from `testIds`. */
async function approvedPackage(name: string, edits: Edit[], testIds: string[]): Promise<ChangePackage> {
  const sandbox = await sandboxWith(name, edits);
  await testService.runTestSuite(author, { target: { kind: "sandbox", id: sandbox.id } });
  const draft = packages.createPackage(author, {
    sandboxId: sandbox.id,
    title: name,
    description: "",
    validationTestIds: testIds,
    deploymentTargets: [],
  });
  packages.submitPackage(author, draft.id);
  return packages.decidePackage(approver, draft.id, { decision: "approved", comment: "" });
}

let closeoutTestId = "";
let ownerConfidentialTestId = "";
let noUserPermsTestId = "";

test("setup: projects, personas, tests, a baseline", async () => {
  projects = await source.listProjects({ includeTemplates: true });
  for (const persona of LIBRARY_PERSONAS) personaService.savePersona(author, persona);
  closeoutTestId = testService.saveTest(author, {
    name: "Closeout folder exists",
    description: "",
    suite: "structure",
    severity: "major",
    enabled: true,
    tags: [],
    assertion: { kind: "folder_exists", paths: ["/Project Files/05 Closeout"] },
  }).id;
  ownerConfidentialTestId = testService.saveTest(author, {
    name: "Owner Confidential exists",
    description: "",
    suite: "structure",
    severity: "blocker",
    enabled: true,
    tags: [],
    assertion: { kind: "folder_exists", paths: ["/Project Files/Owner Confidential"] },
  }).id;
  noUserPermsTestId = testService.saveTest(author, {
    name: "No user-level folder permissions",
    description: "",
    suite: "governance",
    severity: "major",
    enabled: true,
    tags: [],
    assertion: { kind: "no_direct_user_permissions", exceptPaths: [] },
  }).id;
  const baseline = await snapshotService.captureSnapshot(author, {
    projectId: id("2026 Standard Project Template"),
    domains: ALL_DOMAINS,
    kind: "baseline",
    label: "Production baseline (test)",
    pinned: true,
  });
  baselineId = baseline.id;
});

test("packages: drafts refuse empty content; submit needs a test run; content is sealed by hash", async () => {
  const empty = await sandboxWith("Nothing changed", []);
  assert.throws(
    () => packages.createPackage(author, { sandboxId: empty.id, title: "x", description: "", validationTestIds: [], deploymentTargets: [] }),
    /no changes/,
  );

  const sandbox = await sandboxWith("Closeout standard", [
    grant("/Project Files/Design Coordination", "Architect", "EDIT"),
    grant("/Project Files/Commercial", "Subcontractor", "VIEW"),
    { type: "add_folder", parentPath: "/Project Files", name: "05 Closeout" },
    grant("/Project Files/05 Closeout", "Document Controller", "MANAGE"),
  ]);
  const base = {
    sandboxId: sandbox.id,
    title: "Closeout standard",
    description: "Test package",
    validationTestIds: [closeoutTestId, ownerConfidentialTestId, noUserPermsTestId],
    deploymentTargets: [id("Harbor Point Tower")],
  };
  assert.throws(() => packages.createPackage(author, { ...base, changeIds: [] }), /at least one change/);
  assert.throws(() => packages.createPackage(author, { ...base, changeIds: ["chg_nope"] }), /no longer in sandbox/);
  assert.throws(() => packages.createPackage(author, { ...base, validationTestIds: ["test_nope"] }), /not found/);

  const draft = packages.createPackage(author, base);
  assert.match(draft.id, /^CP-\d{4}$/);
  assert.equal(draft.status, "draft");
  assert.equal(draft.changes.length, 4);
  assert.equal(packages.packageIntegrity(draft).ok, false, "a draft is not sealed");

  // Subset selection keeps diff order.
  const subset = packages.createPackage(author, { ...base, changeIds: [draft.changes[3].id, draft.changes[0].id] });
  assert.deepEqual(subset.changes.map((c) => c.id), [draft.changes[0].id, draft.changes[3].id]);

  assert.throws(() => packages.submitPackage(author, draft.id), /Run the tests/);
  const run = await testService.runTestSuite(author, { target: { kind: "sandbox", id: sandbox.id } });
  assert.equal(run.summary.failed, 0);

  const edited = packages.updateDraftPackage(author, draft.id, { title: "Closeout standard 2027" });
  assert.equal(edited.title, "Closeout standard 2027");

  pkgA = packages.submitPackage(author, draft.id);
  assert.equal(pkgA.status, "in_review");
  assert.equal(pkgA.testRunId, run.id);
  assert.deepEqual(pkgA.testSummary, run.summary);
  assert.ok(pkgA.contentHash);
  assert.deepEqual(packages.packageIntegrity(pkgA), { ok: true, expected: pkgA.contentHash, actual: pkgA.contentHash });
  assert.equal(sandboxService.getSandbox(author, sandbox.id)?.status, "packaged");
  assert.throws(() => packages.updateDraftPackage(author, draft.id, { title: "nope" }), /only drafts/);
});

test("packages: a failing blocker test refuses submission", async () => {
  const broken = await sandboxWith("Drops Owner Confidential", [{ type: "remove_folder", path: "/Project Files/Owner Confidential" }]);
  const run = await testService.runTestSuite(author, { target: { kind: "sandbox", id: broken.id } });
  assert.ok(run.results.some((r) => r.testId === ownerConfidentialTestId && r.status === "fail"));
  const draft = packages.createPackage(author, {
    sandboxId: broken.id,
    title: "Broken",
    description: "",
    validationTestIds: [],
    deploymentTargets: [],
  });
  assert.throws(() => packages.submitPackage(author, draft.id), /blocker test.*Owner Confidential exists/);
});

test("packages: tampering is detected, self-approval follows settings, approved is immutable", () => {
  const stored = getDoc<ChangePackage>("demo", "package", pkgA.id);
  assert.ok(stored);
  const tampered = structuredClone(stored);
  (tampered.changes[0].after as Record<string, unknown>).name = "Something else";
  putDoc("demo", "package", tampered);
  assert.equal(packages.packageIntegrity(packages.getPackage(author, pkgA.id) as ChangePackage).ok, false);
  assert.throws(() => packages.decidePackage(approver, pkgA.id, { decision: "approved", comment: "" }), /integrity check/);
  assert.ok(listAudit("demo", { entityId: pkgA.id }).some((entry) => entry.action === "package.integrity_fail"));
  putDoc("demo", "package", stored);
  assert.equal(packages.packageIntegrity(packages.getPackage(author, pkgA.id) as ChangePackage).ok, true);

  settingsService.saveSettings(author, { allowSelfApproval: false });
  assert.throws(() => packages.decidePackage(author, pkgA.id, { decision: "approved", comment: "" }), /self-approval is disabled/);
  assert.throws(() => packages.decidePackage(approver, pkgA.id, { decision: "rejected", comment: "" }), /Say why/);

  pkgA = packages.decidePackage(approver, pkgA.id, { decision: "approved", comment: "Looks right." });
  assert.equal(pkgA.status, "approved");
  assert.equal(pkgA.approvedBy, "Morgan Approver");
  assert.equal(pkgA.approvals.length, 1);
  assert.throws(() => packages.decidePackage(approver, pkgA.id, { decision: "approved", comment: "" }), /only packages in review/);
  assert.throws(() => packages.updateDraftPackage(author, pkgA.id, { title: "x" }), /immutable/);
  settingsService.saveSettings(author, { allowSelfApproval: true });
});

test("deployments: planning rules", () => {
  const pilots = [id("Harbor Point Tower"), id("Riverside Medical Center")];
  settingsService.saveSettings(author, { maxProjectsPerWave: 2 });
  assert.throws(
    () =>
      deployments.planDeployment(author, {
        packageId: pkgA.id,
        waves: [{ name: "Big", kind: "wave", projectIds: [...pilots, id("Cedar Ridge Elementary")] }],
      }),
    /limit is 2 per wave/,
  );
  settingsService.saveSettings(author, { maxProjectsPerWave: 50 });
  assert.throws(
    () =>
      deployments.planDeployment(author, {
        packageId: pkgA.id,
        waves: [
          { name: "Pilot projects", kind: "pilot", projectIds: pilots },
          { name: "Wave 1", kind: "wave", projectIds: [pilots[0]] },
        ],
      }),
    /in both Pilot projects and Wave 1/,
  );
  assert.throws(
    () => deployments.planDeployment(author, { packageId: "CP-9999", waves: [] }),
    /not found/,
  );

  depA = deployments.planDeployment(author, {
    packageId: pkgA.id,
    waves: [
      { name: "Pilot projects", kind: "pilot", projectIds: pilots },
      {
        name: "Wave 1",
        kind: "wave",
        projectIds: [id("Cedar Ridge Elementary"), id("Maple Grove Library"), id("Granite Falls Fire Station")],
      },
      { name: "Enterprise rollout", kind: "enterprise", projectIds: [id("Aspen Heights Residences"), id("Bluewater Marina Terminal")] },
    ],
  });
  assert.match(depA.id, /^DEP-\d{4}$/);
  assert.equal(depA.status, "planned");
  assert.equal(depA.packageHash, pkgA.contentHash);
  assert.deepEqual(depA.waves.map((wave) => [wave.name, wave.kind, wave.projectIds.length]), [
    ["Sandbox", "sandbox", 0],
    ["Pilot projects", "pilot", 2],
    ["Wave 1", "wave", 3],
    ["Enterprise rollout", "enterprise", 2],
  ]);
  assert.deepEqual(depA.policy, { maxExceptionsPerWave: 0, haltOnFailure: true, requireManualPromotion: true });
  assert.throws(
    () => deployments.planDeployment(author, { packageId: pkgA.id, waves: [{ name: "Again", kind: "wave", projectIds: pilots }] }),
    /already has an open deployment/,
  );
});

test("deployments: typed confirmation, wave order, background start refuses a double start", async () => {
  assert.throws(() => deployments.startWave(author, depA.id, 0, { confirm: "yes" }), new RegExp(`Type ${depA.id}`));
  assert.throws(() => deployments.startWave(author, depA.id, 1, { confirm: depA.id }), /hasn't finished/);

  const started = deployments.startWave(author, depA.id, 0, { confirm: depA.id });
  assert.equal(started.status, "running");
  assert.equal(started.waves[0].status, "running");
  assert.equal(deployments.isDeploymentRunning(author, depA.id), true);
  assert.throws(() => deployments.startWave(author, depA.id, 0, { confirm: depA.id }), /already running/);
  assert.equal(packages.getPackage(author, pkgA.id)?.status, "deploying");

  const done = await deployments.waitForDeployment(author, depA.id);
  assert.ok(done);
  assert.equal(done.waves[0].status, "passed");
  assert.equal(done.waves[0].results[0].status, "verified");
  assert.equal(deployments.deploymentGate(done).state, "awaiting_promotion");
});

test("deployments: pilot verified with read-back evidence", async () => {
  const deployment = await deployments.executeWave(author, depA.id, 1);
  const pilots = deployment.waves[1];
  assert.equal(pilots.status, "passed");
  for (const projectResult of pilots.results) {
    assert.equal(projectResult.status, "verified", projectResult.message);
    assert.equal(projectResult.apply.length, pkgA.changes.length);
    assert.ok(projectResult.apply.every((item) => item.status === "applied"));
    assert.ok(projectResult.verification.every((check) => check.ok));
    assert.equal(snapshotService.getSnapshot(author, projectResult.preSnapshotId as string)?.kind, "pre-deploy");
    assert.equal(snapshotService.getSnapshot(author, projectResult.postSnapshotId as string)?.kind, "post-deploy");
    const run = testService.getTestRun(author, projectResult.testRunId as string);
    assert.equal(run?.target.kind, "deployment");
    assert.equal(run?.context?.deploymentId, depA.id);
    assert.equal(run?.summary.failed, 0);
  }
  assert.equal(deployment.status, "running");
  assert.equal(deployments.deploymentGate(deployment).state, "awaiting_promotion");
  assert.equal(deployments.deploymentGate(deployment).nextWaveIndex, 2);
});

test("deployments: Cedar Ridge exception pauses the gate; retry, accept, promote, release", async () => {
  const cedar = id("Cedar Ridge Elementary");
  let deployment = await deployments.executeWave(author, depA.id, 2);
  const wave1 = deployment.waves[2];
  assert.equal(wave1.status, "passed_with_exceptions");
  const cedarResult = result(deployment, cedar);
  assert.equal(cedarResult.status, "exception");
  assert.match(cedarResult.message, /Design Coordination/);
  assert.equal(wave1.results.filter((r) => r.status === "verified").length, 2);
  assert.equal(deployment.status, "paused");
  assert.equal(deployment.pause?.reason, "gate");
  assert.throws(() => deployments.startWave(author, depA.id, 3, { confirm: depA.id }), /paused/);

  // A retry writes nothing new: what is in place is a noop, the missing folder still fails.
  const originalPreSnapshotId = cedarResult.preSnapshotId;
  deployment = await deployments.retryProject(author, depA.id, 2, cedar);
  const retried = result(deployment, cedar);
  assert.equal(retried.preSnapshotId, originalPreSnapshotId, "retry keeps the original rollback baseline");
  assert.equal(retried.status, "exception");
  assert.match(retried.message, /^Retried: /);
  assert.equal(retried.apply.filter((item) => item.status === "noop").length, 3);
  assert.equal(retried.apply.filter((item) => item.status === "failed").length, 1);
  assert.equal(deployment.status, "paused");
  await assert.rejects(deployments.retryProject(author, depA.id, 1, id("Harbor Point Tower")), /only exceptions and failures/);

  assert.throws(() => deployments.acceptException(author, depA.id, 2, cedar, "  "), /Say why/);
  deployment = deployments.acceptException(author, depA.id, 2, cedar, "Project team creates Design Coordination next week.");
  assert.equal(result(deployment, cedar).acceptance?.by, "Avery Author");
  assert.equal(deployment.status, "running", "an accepted exception counts as verified for the gate");
  assert.equal(deployment.pause, undefined);
  assert.equal(deployments.deploymentGate(deployment).state, "awaiting_promotion");

  deployment = await deployments.executeWave(author, depA.id, 3);
  assert.equal(deployment.waves[3].status, "passed");
  assert.equal(deployment.status, "completed");
  assert.ok(deployment.completedAt);
  assert.equal(packages.getPackage(author, pkgA.id)?.status, "released");
  assert.throws(() => deployments.startWave(author, depA.id, 3, { confirm: depA.id }), /completed/);
});

test("validation: verified projects re-verified; hand edits show up as drift", async () => {
  const clean = await validation.validateRelease(author, { deploymentId: depA.id });
  assert.match(clean.id, /^VAL-\d{4}$/);
  assert.equal(clean.status, "completed");
  assert.equal(clean.summary.total, 6, "verified projects only (the accepted exception is not re-validated by default)");
  assert.equal(clean.summary.verified, 6);
  assert.ok(clean.projects.every((project) => project.ok && project.drift.length === 0 && project.snapshotId));

  // Someone raises the Architect to Manage on Design Coordination by hand.
  const riverside = id("Riverside Medical Center");
  const architect = change(pkgA, (c) => c.entity === "permission" && c.key.includes("design coordination"));
  const handEdit: Change = {
    ...architect,
    before: architect.after,
    after: { ...(architect.after as FolderPermission), actions: LEVEL_ACTIONS.MANAGE },
  };
  const applied = await source.applyChanges(riverside, [handEdit]);
  assert.equal(applied[0].status, "applied");

  const drifted = await validation.validateRelease(author, { deploymentId: depA.id, projectIds: [riverside] });
  const project = drifted.projects[0];
  assert.equal(project.ok, false);
  assert.equal(project.drift.length, 1);
  assert.equal(project.drift[0].id, architect.id);
  assert.equal(project.checks.find((check) => check.changeId === architect.id)?.ok, false);
  assert.equal(drifted.summary.exceptions, 1);
  assert.deepEqual(
    validation.listValidations(author).map((item) => item.id),
    [drifted.id, clean.id],
  );
});

test("rollback: restores the pre-deploy state, never deletes folders, never overwrites a later edit", async () => {
  const harbor = id("Harbor Point Tower");
  const riverside = id("Riverside Medical Center");
  const plan = await rollbacks.planRollback(author, { deploymentId: depA.id, projectIds: [harbor, riverside] });
  assert.match(plan.id, /^RB-\d{4}$/);
  const [harborItem, riversideItem] = plan.items;

  const folderAdd = change(pkgA, (c) => c.entity === "folder");
  const architect = change(pkgA, (c) => c.entity === "permission" && c.key.includes("design coordination"));
  assert.equal(harborItem.status, "planned");
  assert.equal(harborItem.changes.length, 3, harborItem.changes.map((c) => c.label).join(" | "));
  assert.ok(harborItem.changes.some((c) => c.entity === "permission" && c.op === "remove"), "the added grant is removed");
  assert.deepEqual(harborItem.blocked.map((b) => b.changeId), [folderAdd.id]);
  assert.match(harborItem.blocked[0].reason, /never deletes folders/);
  // The inverse undoes later changes first.
  assert.equal(harborItem.changes[0].entity, "permission");

  const riversideBlocked = riversideItem.blocked.find((b) => b.changeId === architect.id);
  assert.ok(riversideBlocked, "the hand-edited grant is not overwritten");
  assert.match(riversideBlocked.reason, /Changed since the deployment/);
  assert.ok(!riversideItem.changes.some((c) => c.id === architect.id));

  await assert.rejects(rollbacks.executeRollback(author, plan.id, { confirm: "RB" }), /Type RB-/);
  const done = await rollbacks.executeRollback(author, plan.id, { confirm: plan.id });
  assert.equal(done.status, "partial");
  const executed = done.items[0];
  assert.equal(executed.status, "partial", "the folder stays, so Harbor Point is only partly rolled back");
  assert.ok(executed.preRollbackSnapshotId);
  assert.equal(snapshotService.getSnapshot(author, executed.preRollbackSnapshotId)?.kind, "pre-rollback");
  assert.equal(executed.verification.length, 3);
  assert.ok(executed.verification.every((check) => check.ok));
  await assert.rejects(rollbacks.executeRollback(author, plan.id, { confirm: plan.id }), /runs once/);

  // Everything but the blocked folder is back to the pre-deploy snapshot.
  const deployed = deployments.getDeployment(author, depA.id) as Deployment;
  const pre = snapshotService.getSnapshot(author, result(deployed, harbor).preSnapshotId as string);
  assert.ok(pre);
  const now = await source.capture(harbor, { domains: pre.domains });
  const touched = new Set(pkgA.changes.map((c) => c.id));
  const remaining = diffModels(pre.model, now.model).filter((c) => touched.has(c.id));
  assert.deepEqual(remaining.map((c) => c.id), [folderAdd.id]);

  assert.equal(deployed.status, "completed", "not every project was rolled back");
  assert.notEqual(result(deployed, harbor).status, "rolled_back", "a partial rollback is not reported as a rollback");
  assert.equal(packages.getPackage(author, pkgA.id)?.status, "released");
});

test("rollback: a fully reversible package rolls the deployment and the package back", async () => {
  const pkg = await approvedPackage(
    "Estimator read-only on Commercial",
    [grant("/Project Files/Commercial", "Estimator", "VIEW_DOWNLOAD")],
    [noUserPermsTestId],
  );
  const crescent = id("Crescent Bay Hotel");
  const planned = deployments.planDeployment(author, {
    packageId: pkg.id,
    waves: [{ name: "Pilot projects", kind: "pilot", projectIds: [crescent] }],
  });
  await deployments.executeWave(author, planned.id, 0);
  const deployed = await deployments.executeWave(author, planned.id, 1);
  assert.equal(deployed.status, "completed");
  assert.equal(result(deployed, crescent).status, "verified");
  assert.equal(packages.getPackage(author, pkg.id)?.status, "released");

  const plan = await rollbacks.planRollback(author, { deploymentId: planned.id, projectIds: [crescent] });
  assert.equal(plan.items[0].changes.length, 1);
  assert.equal(plan.items[0].blocked.length, 0);
  assert.match(plan.items[0].changes[0].label, /Estimator/);
  const done = await rollbacks.executeRollback(author, plan.id, { confirm: plan.id });
  assert.equal(done.status, "completed");
  assert.equal(done.items[0].status, "rolled_back");

  const after = deployments.getDeployment(author, planned.id) as Deployment;
  assert.equal(after.status, "rolled_back");
  assert.equal(after.waves[1].status, "rolled_back");
  assert.equal(result(after, crescent).status, "rolled_back");
  assert.equal(packages.getPackage(author, pkg.id)?.status, "rolled_back");

  const pre = snapshotService.getSnapshot(author, result(deployed, crescent).preSnapshotId as string);
  assert.ok(pre);
  const now = await source.capture(crescent, { domains: pre.domains });
  assert.deepEqual(diffModels(pre.model, now.model).filter((c) => c.id === pkg.changes[0].id), []);
});

test("deployments: pause, resume and cancel", async () => {
  const pkg = await approvedPackage(
    "Safety managers edit Safety",
    [grant("/Project Files/Safety", "Safety Manager", "EDIT")],
    [],
  );
  const planned = deployments.planDeployment(author, {
    packageId: pkg.id,
    waves: [{ name: "Pilot projects", kind: "pilot", projectIds: [id("Driftwood Commons")] }],
  });
  assert.throws(() => deployments.pauseDeployment(author, planned.id), /only a running deployment/);

  // The pause lands while the sandbox wave is in flight; the gate must not undo it.
  deployments.startWave(author, planned.id, 0, { confirm: planned.id });
  deployments.pauseDeployment(author, planned.id);
  let deployment = (await deployments.waitForDeployment(author, planned.id)) as Deployment;
  assert.equal(deployment.status, "paused");
  assert.equal(deployment.pause?.reason, "manual");
  assert.equal(deployment.waves[0].status, "passed");
  assert.throws(() => deployments.startWave(author, planned.id, 1, { confirm: planned.id }), /paused/);

  deployment = deployments.resumeDeployment(author, planned.id);
  assert.equal(deployment.status, "running");

  deployment = deployments.cancelDeployment(author, planned.id);
  assert.equal(deployment.status, "cancelled");
  assert.equal(deployment.waves[1].status, "skipped");
  assert.equal(deployment.waves[1].results[0].status, "skipped");
  assert.equal(packages.getPackage(author, pkg.id)?.status, "approved", "nothing was written, so the package can be planned again");
  assert.throws(() => deployments.cancelDeployment(author, planned.id), /can't be cancelled/);
});

test("deployments: automatic promotion runs every wave; halt on failure pauses at the first failed project", async () => {
  const auto = await approvedPackage(
    "Superintendents view Commercial",
    [grant("/Project Files/Commercial", "Superintendent", "VIEW")],
    [],
  );
  const chained = deployments.planDeployment(author, {
    packageId: auto.id,
    waves: [
      { name: "Pilot projects", kind: "pilot", projectIds: [id("Evergreen Research Campus")] },
      { name: "Wave 1", kind: "wave", projectIds: [id("Falcon Ridge Arena"), id("Glenview Courthouse")] },
    ],
    policy: { requireManualPromotion: false },
  });
  const finished = await deployments.executeWave(author, chained.id, 0);
  assert.equal(finished.status, "completed");
  assert.deepEqual(finished.waves.map((wave) => wave.status), ["passed", "passed", "passed"]);
  assert.equal(packages.getPackage(author, auto.id)?.status, "released");

  const halting = await approvedPackage(
    "Estimators view Safety",
    [grant("/Project Files/Safety", "Estimator", "VIEW")],
    [],
  );
  const planned = deployments.planDeployment(author, {
    packageId: halting.id,
    waves: [{ name: "Wave 1", kind: "wave", projectIds: ["no-such-project", id("Hawthorne Middle School")] }],
    projectNames: { "no-such-project": "Missing project" },
  });
  await deployments.executeWave(author, planned.id, 0);
  const halted = await deployments.executeWave(author, planned.id, 1);
  assert.equal(halted.status, "paused");
  assert.equal(halted.pause?.reason, "halt");
  assert.equal(halted.waves[1].status, "failed");
  assert.deepEqual(halted.waves[1].results.map((r) => r.status), ["failed", "pending"]);
  assert.match(halted.waves[1].results[0].message, /Pre-deploy capture failed.*Nothing was written/);
});

test("history and home summary describe the release work", () => {
  const timeline = history.releaseHistory(author);
  assert.ok(timeline.length > 10);
  const kinds = new Set(timeline.map((entry) => entry.kind));
  for (const kind of ["package", "approval", "deployment", "wave", "rollback", "validation"]) {
    assert.ok(kinds.has(kind as never), `history has ${kind}`);
  }
  assert.ok(!timeline.some((entry) => /^Captured "Pre-deploy/.test(entry.title)), "per-project evidence is folded away");
  assert.ok(history.releaseHistory(author, { includeEvidence: true }).length > timeline.length);
  assert.ok(timeline.find((entry) => entry.kind === "package")?.href?.startsWith("/packages/"));

  const summary = dashboard.homeSummary(author);
  assert.equal(summary.metrics.length, 7);
  const metric = (key: string) => summary.metrics.find((item) => item.key === key);
  assert.equal(metric("postDeploymentExceptions")?.value, "2", "Cedar Ridge exception + the halted missing project");
  assert.notEqual(metric("deploymentTime")?.value, "—");
  assert.match(metric("manualHoursAvoided")?.value ?? "", /h$/);
  assert.equal(summary.counts.awaitingApproval, 0);
  assert.equal(summary.lifecycle.length, 8);
});

test("deployment reads recover interrupted waves once, preserve evidence and pending projects, and stay scoped", async () => {
  const pkg = await approvedPackage("Restart recovery", [grant("/Project Files/Safety", "Architect", "VIEW")], []);
  const planned = deployments.planDeployment(author, {
    packageId: pkg.id,
    waves: [{ name: "Wave 1", kind: "wave", projectIds: [id("Hawthorne Middle School"), id("Ironwood Distribution Center")] }],
  });
  await deployments.executeWave(author, planned.id, 0);
  const stranded = deployments.getDeployment(author, planned.id) as Deployment;
  const pre = await snapshotService.captureSnapshot(author, {
    projectId: stranded.waves[1].projectIds[0], domains: ["folders", "permissions"], kind: "pre-deploy", deploymentId: planned.id,
  });
  stranded.waves[1].status = "running";
  stranded.waves[1].results[0].status = "running";
  stranded.waves[1].results[0].preSnapshotId = pre.id;
  putDoc("demo", "deployment", stranded);
  putDoc("live", "deployment", stranded);
  let writes = 0;
  const guarded = { ...author, source: { ...source, async applyChanges() { writes++; throw new Error("Recovery must never write"); } } };
  const recovered = deployments.getDeployment(guarded, stranded.id) as Deployment;
  assert.equal(recovered.status, "paused");
  assert.equal(recovered.pause?.reason, "halt");
  assert.deepEqual(recovered.waves[1].results.map((r) => r.status), ["failed", "pending"]);
  assert.equal(recovered.waves[1].results[0].preSnapshotId, pre.id);
  assert.match(recovered.waves[1].results[0].message, /Some writes may have completed/);
  assert.ok(recovered.waves[1].results[0].completedAt);
  deployments.getDeployment(guarded, stranded.id);
  deployments.listDeployments(guarded);
  assert.equal(writes, 0);
  assert.equal(listAudit("demo", { entityId: stranded.id }).filter((a) => a.action === "deployment.interrupted").length, 1);
  assert.equal(getDoc<Deployment>("live", "deployment", stranded.id)?.waves[1].results[0].status, "running", "demo recovery cannot mutate the live record");
  deleteDoc("live", "deployment", stranded.id);
});

test("a partially applied project can be retried and rolled back to the first pre-deploy state", async () => {
  const pkg = await approvedPackage("Retry rollback baseline", [
    grant("/Project Files/Safety", "Architect", "VIEW"),
    grant("/Project Files/Safety", "Estimator", "VIEW"),
  ], []);
  const projectId = id("Juniper Court Mixed Use");
  const planned = deployments.planDeployment(author, { packageId: pkg.id, waves: [{ name: "Pilot", kind: "pilot", projectIds: [projectId] }] });
  await deployments.executeWave(author, planned.id, 0);
  const partiallyWriting: ServiceContext = { ...author, source: { ...source, async applyChanges(target, changes) {
    assert.ok(result(deployments.getDeployment(author, planned.id)!, target).preSnapshotId, "the rollback baseline is persisted before the first write");
    const first = await source.applyChanges(target, changes.slice(0, 1));
    return [...first, ...changes.slice(1).map((change) => ({ changeId: change.id, label: change.label, status: "failed" as const, message: "Injected failure after first write" }))];
  } } };
  const partial = await deployments.executeWave(partiallyWriting, planned.id, 1);
  assert.equal(result(partial, projectId).status, "exception");
  assert.equal(result(partial, projectId).apply.filter((a) => a.status === "applied").length, 1);
  const preId = result(partial, projectId).preSnapshotId as string;
  const retried = await deployments.retryProject(author, planned.id, 1, projectId);
  assert.equal(result(retried, projectId).status, "verified");
  assert.equal(result(retried, projectId).preSnapshotId, preId);
  const rollback = await rollbacks.planRollback(author, { deploymentId: planned.id, projectIds: [projectId] });
  assert.equal(rollback.items[0].changes.length, 2, "the first successful write remains part of rollback after retry");
  await rollbacks.executeRollback(author, rollback.id, { confirm: rollback.id });
  const pre = snapshotService.getSnapshot(author, preId)!;
  const current = await source.capture(projectId, { domains: pre.domains });
  assert.deepEqual(diffModels(pre.model, current.model).filter((c) => pkg.changes.some((p) => p.id === c.id)), []);
});

test("live waves and project retries cannot bypass typed confirmation or manual promotion", async () => {
  const live: ServiceContext = { ...author, workspace: "live", source: { ...source, workspace: "live" } };
  await assert.rejects(deployments.executeWave(live, "DEP-9999", 0), /typed confirmation/);
  const stored = deployments.getDeployment(author, depA.id)!;
  putDoc("live", "deployment", stored);
  await assert.rejects(deployments.retryProject(live, stored.id, 2, stored.waves[2].projectIds[0]), /Type DEP-/);
  putDoc("live", "package", { ...pkgA, status: "approved" });
  deleteDoc("live", "deployment", stored.id);
  assert.throws(() => deployments.planDeployment(live, {
    packageId: pkgA.id, waves: [{ name: "Pilot", kind: "pilot", projectIds: [id("Harbor Point Tower")] }],
    policy: { requireManualPromotion: false },
  }), /Live waves require manual promotion/);
  deleteDoc("live", "package", pkgA.id);
});

test("approval quorum counts different account ids even when their display names match", async () => {
  const sandbox = await sandboxWith("Same-name approvals", [grant("/Project Files/Safety", "Architect", "VIEW")]);
  await testService.runTestSuite(author, { target: { kind: "sandbox", id: sandbox.id } });
  const draft = packages.createPackage(author, { sandboxId: sandbox.id, title: "Same-name approvals", description: "", validationTestIds: [], deploymentTargets: [] });
  settingsService.saveSettings(author, { requiredApprovals: 2 });
  packages.submitPackage(author, draft.id);
  settingsService.saveSettings(author, { requiredApprovals: 1 });
  const first = { ...approver, actor: { id: "sam-one", name: "Sam Lee" } };
  const second = { ...approver, actor: { id: "sam-two", name: "Sam Lee" } };
  const waiting = packages.decidePackage(first, draft.id, { decision: "approved", comment: "" });
  assert.equal(waiting.status, "in_review");
  assert.throws(() => packages.decidePackage(first, draft.id, { decision: "approved", comment: "" }), /already approved/);
  const approved = packages.decidePackage(second, draft.id, { decision: "approved", comment: "" });
  assert.equal(approved.status, "approved");
  assert.equal(packages.approvalState(author, approved).approvedBy.length, 2);
});

test("project write locks cover capture through read-back across deployments, retries and rollbacks", async () => {
  const firstPkg = await approvedPackage("Concurrent first writer", [grant("/Project Files/Safety", "Architect", "VIEW")], []);
  const secondPkg = await approvedPackage("Concurrent second writer", [grant("/Project Files/Safety", "Estimator", "VIEW")], []);
  const projectId = id("Maple Grove Library");
  const wave = [{ name: "Pilot", kind: "pilot" as const, projectIds: [projectId] }];
  const first = deployments.planDeployment(author, { packageId: firstPkg.id, waves: wave });
  const second = deployments.planDeployment(author, { packageId: secondPkg.id, waves: wave });
  await deployments.executeWave(author, first.id, 0);
  await deployments.executeWave(author, second.id, 0);
  let entered!: () => void;
  let unblock!: () => void;
  const atWrite = new Promise<void>((resolve) => { entered = resolve; });
  const mayWrite = new Promise<void>((resolve) => { unblock = resolve; });
  const blockedSource: ServiceContext = { ...author, source: { ...source, async applyChanges(target, changes) {
    entered();
    await mayWrite;
    return source.applyChanges(target, changes);
  } } };
  const firstRun = deployments.executeWave(blockedSource, first.id, 1);
  await atWrite;
  try {
    const refused = await deployments.executeWave(author, second.id, 1);
    assert.equal(result(refused, projectId).status, "failed");
    assert.match(result(refused, projectId).message, /already being written/);
    assert.equal(result(refused, projectId).preSnapshotId, undefined, "competing work cannot take a stale baseline");
    const retry = await deployments.retryProject(author, second.id, 1, projectId);
    assert.equal(result(retry, projectId).status, "failed");
    assert.match(result(retry, projectId).message, /already being written/);
    assert.throws(() => claimProjectWrite(author, `b.${projectId.toUpperCase()}`, "alias"), /already being written/);
    const releaseLive = claimProjectWrite({ ...author, workspace: "live" }, projectId, "other workspace");
    releaseLive();
  } finally {
    unblock();
  }
  await firstRun;
  const retry = await deployments.retryProject(author, second.id, 1, projectId);
  assert.equal(result(retry, projectId).status, "verified", "the lock releases after verification");

  const plan = await rollbacks.planRollback(author, { deploymentId: first.id, projectIds: [projectId] });
  let rollbackEntered!: () => void;
  let rollbackUnblock!: () => void;
  const atRollback = new Promise<void>((resolve) => { rollbackEntered = resolve; });
  const mayRollback = new Promise<void>((resolve) => { rollbackUnblock = resolve; });
  const guardedRollback: ServiceContext = { ...author, source: { ...source, async applyChanges(target, changes) {
    rollbackEntered();
    await mayRollback;
    return source.applyChanges(target, changes);
  } } };
  const rolling = rollbacks.executeRollback(guardedRollback, plan.id, { confirm: plan.id });
  await atRollback;
  try {
    assert.equal(rollbacks.getRollback(author, plan.id)?.status, "running", "active rollback reads must not recover it as interrupted");
    assert.ok(rollbacks.getRollback(author, plan.id)?.items[0].preRollbackSnapshotId, "pre-rollback evidence is persisted before writes");
    assert.throws(() => claimProjectWrite(author, projectId, "deployment retry"), /already being written by rollback/);
  } finally {
    rollbackUnblock();
  }
  assert.equal((await rolling).status, "completed");
  claimProjectWrite(author, projectId, "after rollback")();
});

test("rollback reads recover interrupted work once and allow a fresh plan without repeating writes", async () => {
  const pkg = await approvedPackage("Interrupted rollback", [grant("/Project Files/Safety", "Architect", "VIEW")], []);
  const projectId = id("Ironwood Distribution Center");
  const planned = deployments.planDeployment(author, { packageId: pkg.id, waves: [{ name: "Pilot", kind: "pilot", projectIds: [projectId] }] });
  await deployments.executeWave(author, planned.id, 0);
  await deployments.executeWave(author, planned.id, 1);
  const rollback = await rollbacks.planRollback(author, { deploymentId: planned.id, projectIds: [projectId] });
  rollback.status = "running";
  const before = await snapshotService.captureSnapshot(author, { projectId, domains: ["permissions", "folders"], kind: "pre-rollback", deploymentId: planned.id });
  rollback.items[0].preRollbackSnapshotId = before.id;
  putDoc("demo", "rollback", rollback);
  putDoc("live", "rollback", rollback);
  let writes = 0;
  const guarded = { ...author, source: { ...source, async applyChanges() { writes++; throw new Error("Recovery cannot write"); } } };
  const recovered = rollbacks.getRollback(guarded, rollback.id)!;
  assert.equal(recovered.status, "failed");
  assert.equal(recovered.items[0].status, "failed");
  assert.equal(recovered.items[0].preRollbackSnapshotId, before.id);
  assert.match(recovered.items[0].apply[0].message, /Some writes may have completed/);
  rollbacks.listRollbacks(guarded);
  assert.equal(writes, 0);
  assert.equal(listAudit("demo", { entityId: rollback.id }).filter((a) => a.action === "rollback.interrupted").length, 1);
  assert.equal(getDoc<{ status: string }>("live", "rollback", rollback.id)?.status, "running");
  deleteDoc("live", "rollback", rollback.id);
  const fresh = await rollbacks.planRollback(author, { deploymentId: planned.id, projectIds: [projectId] });
  assert.equal(fresh.items[0].changes.length, 1);
});

test("resuming an interrupted final project cannot release a failed outcome; deliberate retry resolves it", async () => {
  const pkg = await approvedPackage("Final-project restart", [grant("/Project Files/Safety", "Architect", "VIEW")], []);
  const projectId = id("Ironwood Distribution Center");
  const planned = deployments.planDeployment(author, { packageId: pkg.id, waves: [{ name: "Pilot", kind: "pilot", projectIds: [projectId] }] });
  await deployments.executeWave(author, planned.id, 0);
  const persisted = deployments.getDeployment(author, planned.id)!;
  persisted.waves[1].status = "running";
  persisted.waves[1].results[0].status = "running";
  putDoc("demo", "deployment", persisted);
  const recovered = deployments.getDeployment(author, planned.id)!;
  assert.equal(recovered.status, "paused");
  assert.equal(recovered.waves[1].status, "failed");
  assert.throws(() => deployments.resumeDeployment(author, planned.id), /Retry them deliberately or cancel/);
  assert.equal(packages.getPackage(author, pkg.id)?.status, "deploying");
  const retry = await deployments.retryProject(author, planned.id, 1, projectId);
  assert.equal(result(retry, projectId).status, "verified");
  assert.equal(deployments.resumeDeployment(author, planned.id).status, "completed");
  assert.equal(packages.getPackage(author, pkg.id)?.status, "released");
});

test("Validate again preserves the original project selection including exceptions and verifies its workspace/deployment", async () => {
  const projectIds = [id("Harbor Point Tower"), id("Riverside Medical Center"), id("Cedar Ridge Elementary")];
  const original = await validation.validateRelease(author, { deploymentId: depA.id, projectIds });
  const repeated = await validation.validateRelease(author, { deploymentId: depA.id, previousValidationId: original.id });
  assert.deepEqual(repeated.projects.map((p) => p.projectId), projectIds);
  assert.equal(repeated.summary.total, 3);
  assert.ok(repeated.projects.some((p) => p.projectId === id("Cedar Ridge Elementary")), "exceptions cannot silently disappear on repeat");
  await assert.rejects(validation.validateRelease({ ...author, workspace: "live" }, { deploymentId: depA.id, previousValidationId: original.id }), /Validation .* not found/);
  await assert.rejects(validation.validateRelease(author, { deploymentId: "another-deployment", previousValidationId: original.id }), /another deployment/);
});

test("an enabled blocker skipped for an uncaptured domain cannot verify a deployment or release", async () => {
  const requiredForm = testService.saveTest(author, {
    name: "Required Daily Report", description: "", suite: "governance", severity: "blocker", enabled: true, tags: [],
    assertion: { kind: "form_template_exists", name: "Daily Report" },
  });
  const pkg = await approvedPackage("Missing blocker domain", [grant("/Project Files/Safety", "Architect", "VIEW")], [requiredForm.id]);
  const projectId = id("Juniper Court Mixed Use");
  const planned = deployments.planDeployment(author, { packageId: pkg.id, waves: [{ name: "Pilot", kind: "pilot", projectIds: [projectId] }] });
  await deployments.executeWave(author, planned.id, 0);
  const unreadable: ServiceContext = { ...author, source: { ...source, async capture(target, options) {
    const captured = await source.capture(target, options);
    captured.model.domains = captured.model.domains.filter((domain) => domain !== "forms");
    return captured;
  } } };
  const deployed = await deployments.executeWave(unreadable, planned.id, 1);
  const project = result(deployed, projectId);
  assert.equal(project.testSummary?.skipped, 1);
  assert.equal(project.status, "exception");
  assert.match(project.message, /Blocker test could not run/);
  const readback = await validation.validateRelease(unreadable, { deploymentId: planned.id, projectIds: [projectId] });
  assert.equal(readback.projects[0].ok, false);
  assert.match(readback.projects[0].message, /Blocker test could not run/);
});
