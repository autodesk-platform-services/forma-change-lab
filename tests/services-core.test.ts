import assert from "node:assert/strict";
import test, { after } from "node:test";
import type { Change, ChangePackage, Deployment, Edit, Rollback, Sandbox, Snapshot } from "../src/lib/model/types";
import type { ServiceContext } from "../src/lib/services/context";
import type { ProjectSummary } from "../src/lib/sources/types";

// Must be set before the store is loaded: static imports would be hoisted
// above it, so everything that touches the store is imported dynamically.
process.env.CHANGE_LAB_DB_FILE = ":memory:";

const { createDemoSource } = await import("../src/lib/sources/demo");
const { closeDb } = await import("../src/lib/db");
const { getDoc, listAudit, putDoc } = await import("../src/lib/store");
const { canonicalJson, folderKey, sha256 } = await import("../src/lib/model/keys");
const { ALL_DOMAINS } = await import("../src/lib/model/model");
const { TEST_LIBRARY } = await import("../src/lib/engine/library");
const settingsService = await import("../src/lib/services/settings");
const snapshotService = await import("../src/lib/services/snapshots");
const sandboxService = await import("../src/lib/services/sandboxes");
const personaService = await import("../src/lib/services/personas");
const testService = await import("../src/lib/services/tests");

after(() => closeDb());

// A clock that ticks one second per read: records get distinct, ordered
// timestamps, and every run id lands on 2026-10-01.
let tick = 0;
const clock = () => new Date(Date.UTC(2026, 9, 1, 9, 0, 0) + tick++ * 1000);

const ctx: ServiceContext = {
  workspace: "demo",
  actor: { id: "tester", name: "Test Admin" },
  source: createDemoSource(),
  now: clock,
};

const SANDBOX_NAME = "2027 Standard Project Permissions";

// Shared across the (sequential) tests below.
let projects: ProjectSummary[] = [];
let templateCapture: Snapshot;
let sandbox: Sandbox;

function project(name: string): ProjectSummary {
  const found = projects.find((candidate) => candidate.name === name);
  assert.ok(found, `demo hub has "${name}"`);
  return found;
}

function role(name: string, folderPath: string, level: Extract<Edit, { type: "set_permission" }>["level"]): Edit {
  return {
    type: "set_permission",
    folderPath,
    subjectType: "ROLE",
    subjectKey: name.toLowerCase(),
    subjectName: name,
    level,
  };
}

function findChange(changes: Change[], predicate: (change: Change) => boolean, what: string): Change {
  const change = changes.find(predicate);
  assert.ok(change, `expected a change for ${what}; got: ${changes.map((item) => item.label).join(" | ")}`);
  return change;
}

test("settings: defaults per workspace, range validation, audited saves", () => {
  const demo = settingsService.getSettings(ctx);
  assert.deepEqual(
    { ...demo, defaultDomains: undefined },
    {
      requiredApprovals: 1,
      allowSelfApproval: true,
      maxProjectsPerWave: 50,
      maxExceptionsPerWave: 0,
      captureMaxFolders: 400,
      captureMaxDepth: 6,
      defaultDomains: undefined,
    },
  );
  assert.deepEqual(demo.defaultDomains, ALL_DOMAINS);
  assert.deepEqual(settingsService.getSettings({ ...ctx, workspace: "live" }).defaultDomains, [
    "project",
    "companies",
    "roles",
    "members",
    "folders",
    "permissions",
    "reviews",
    "submittals",
  ]);

  assert.throws(() => settingsService.saveSettings(ctx, { maxProjectsPerWave: 0 }), /Projects per wave/);
  assert.throws(() => settingsService.saveSettings(ctx, { maxExceptionsPerWave: 60 }), /Exceptions per wave/);
  assert.throws(() => settingsService.saveSettings(ctx, { requiredApprovals: 1.5 }), /whole number/);
  assert.throws(() => settingsService.saveSettings(ctx, { defaultDomains: [] }), /at least one/);

  const saved = settingsService.saveSettings(ctx, { requiredApprovals: 2, defaultDomains: ["folders", "project"] });
  assert.equal(saved.requiredApprovals, 2);
  assert.deepEqual(saved.defaultDomains, ["project", "folders"], "domains are kept in display order");
  assert.equal(settingsService.getSettings(ctx).requiredApprovals, 2);
  assert.equal(listAudit("demo", { entityType: "settings" })[0]?.action, "settings.update");

  settingsService.saveSettings(ctx, { requiredApprovals: 1, defaultDomains: ALL_DOMAINS });
  assert.deepEqual(settingsService.getSettings(ctx).defaultDomains, ALL_DOMAINS);
});

test("captureSnapshot: default label, canonical hash, newest first", async () => {
  projects = await ctx.source.listProjects({ includeTemplates: true });
  const template = project("2026 Standard Project Template");

  templateCapture = await snapshotService.captureSnapshot(ctx, { projectId: template.id, domains: [] });
  assert.equal(templateCapture.label, "2026 Standard Project Template capture 2026.10.01");
  assert.equal(templateCapture.kind, "capture");
  assert.equal(templateCapture.projectId, template.id);
  assert.equal(templateCapture.hash, sha256(canonicalJson(templateCapture.model)));
  assert.equal(snapshotService.snapshotIntegrity(templateCapture).ok, true);
  assert.deepEqual(templateCapture.domains, ALL_DOMAINS, "empty domains mean the workspace defaults");
  assert.ok(templateCapture.stats.folders > 10 && templateCapture.stats.permissions > 10);

  const tampered = structuredClone(templateCapture);
  tampered.model.folders.pop();
  assert.equal(snapshotService.snapshotIntegrity(tampered).ok, false);

  const labelled = await snapshotService.captureSnapshot(ctx, {
    projectId: template.id,
    domains: ["folders", "permissions"],
    label: "Folders only",
  });
  assert.deepEqual(labelled.domains, ["folders", "permissions"]);
  assert.deepEqual(
    snapshotService.listSnapshots(ctx).map((snapshot) => snapshot.id).slice(0, 2),
    [labelled.id, templateCapture.id],
  );
  assert.equal(listAudit("demo", { entityId: templateCapture.id })[0]?.action, "snapshot.capture");
});

test("createSandbox from a template: baseline capture, sandbox working model, guarded names and projects", async () => {
  const template = project("2026 Standard Project Template");
  sandbox = await sandboxService.createSandbox(ctx, {
    name: SANDBOX_NAME,
    description: "Next year's permission standard",
    kind: "model",
    domains: ["folders", "permissions", "reviews", "submittals"],
    source: { kind: "template", projectId: template.id },
  });

  assert.equal(sandbox.status, "active");
  assert.deepEqual(sandbox.domains, ["companies", "roles", "folders", "permissions", "reviews", "submittals"]);
  const baseline = snapshotService.getSnapshot(ctx, sandbox.baselineSnapshotId);
  assert.ok(baseline);
  assert.equal(baseline.kind, "baseline");
  assert.equal(sandbox.source.kind, "template");
  assert.equal(sandbox.working.source.kind, "sandbox");
  assert.equal(sandbox.working.source.sandboxId, sandbox.id);
  assert.equal(sandbox.working.source.snapshotId, baseline.id);
  assert.deepEqual(sandboxService.sandboxChanges(ctx, sandbox.id), []);

  await assert.rejects(
    sandboxService.createSandbox(ctx, {
      name: "  2027 standard project   permissions ",
      description: "",
      kind: "model",
      domains: [],
      source: { kind: "blank" },
    }),
    /already exists/,
  );
  await assert.rejects(
    sandboxService.createSandbox(ctx, {
      name: "Unconfirmed project sandbox",
      description: "",
      kind: "project",
      domains: [],
      source: { kind: "template", projectId: template.id },
    }),
    /Confirm project creation/,
  );
  await assert.rejects(
    sandboxService.createSandbox(ctx, {
      name: "No project chosen",
      description: "",
      kind: "model",
      domains: [],
      source: { kind: "project" },
    }),
    /Choose the project/,
  );
});

test("applySandboxEdits: ordered, logged, all-or-nothing, limited to the sandbox's domains", () => {
  const updated = sandboxService.applySandboxEdits(ctx, sandbox.id, [
    role("Architect", "/Project Files/Design Coordination", "EDIT"),
    role("Subcontractor", "/Project Files/Commercial", "VIEW"),
    { type: "add_folder", parentPath: "/Project Files", name: "05 Closeout" },
    role("Document Controller", "/Project Files/05 Closeout", "MANAGE"),
  ]);
  assert.equal(updated.edits.length, 4);
  for (const entry of updated.edits) {
    assert.ok(entry.summary.length > 0);
    assert.equal(entry.by, "Test Admin");
  }
  assert.ok(updated.working.folders.some((folder) => folder.path === "/Project Files/05 Closeout"));

  assert.throws(
    () =>
      sandboxService.applySandboxEdits(ctx, sandbox.id, [
        role("Estimator", "/Project Files/01 Shared", "VIEW"),
        role("Estimator", "/Project Files/Does Not Exist", "VIEW"),
      ]),
    /Edit 2 of 2/,
  );
  assert.throws(
    () =>
      sandboxService.applySandboxEdits(ctx, sandbox.id, [
        { type: "upsert_form_template", template: { key: "punch walk", name: "Punch Walk" } },
      ]),
    /doesn't include Forms/,
  );

  sandbox = sandboxService.getSandbox(ctx, sandbox.id) as Sandbox;
  assert.equal(sandbox.edits.length, 4, "a failed batch stores nothing");
  assert.ok(
    !sandbox.working.permissions.some(
      (permission) => permission.folderPath === "/Project Files/01 Shared" && permission.subjectKey === "estimator",
    ),
  );
  assert.equal(listAudit("demo", { entityId: sandbox.id })[0]?.action, "sandbox.edit");
});

test("sandboxChanges: readable labels, source support levels", () => {
  const changes = sandboxService.sandboxChanges(ctx, sandbox.id);
  assert.ok(changes.length >= 4, `expected at least 4 changes, got ${changes.length}`);
  for (const change of changes) {
    assert.ok(change.label.trim().length > 0);
    assert.doesNotMatch(change.label, /undefined|\[object/);
    assert.ok(["api", "needs_validation", "manual"].includes(change.support));
    assert.equal(change.support, ctx.source.supportFor(change));
  }
  const architect = findChange(
    changes,
    (change) => change.entity === "permission" && /Architect/.test(change.label) && /Design Coordination/.test(change.label),
    "Architect on Design Coordination",
  );
  assert.match(architect.label, /Edit/);
  findChange(
    changes,
    (change) => change.entity === "folder" && change.op === "add" && change.key === folderKey("/Project Files/05 Closeout"),
    "the 05 Closeout folder",
  );
});

test("revertSandboxChange: restores one entity, and what would dangle without it", () => {
  const before = sandboxService.sandboxChanges(ctx, sandbox.id);
  const subcontractor = findChange(
    before,
    (change) => change.entity === "permission" && /Subcontractor/.test(change.label) && /Commercial/.test(change.label),
    "Subcontractor on Commercial",
  );
  sandboxService.revertSandboxChange(ctx, sandbox.id, subcontractor.id);
  let after = sandboxService.sandboxChanges(ctx, sandbox.id);
  assert.ok(!after.some((change) => change.id === subcontractor.id));
  assert.equal(after.length, before.length - 1);

  // Reverting the folder also takes the permission added on it.
  const closeout = findChange(
    after,
    (change) => change.entity === "folder" && change.key === folderKey("/Project Files/05 Closeout"),
    "the 05 Closeout folder",
  );
  sandboxService.revertSandboxChange(ctx, sandbox.id, closeout.id);
  after = sandboxService.sandboxChanges(ctx, sandbox.id);
  assert.ok(!after.some((change) => /05 Closeout/.test(change.label)), after.map((change) => change.label).join(" | "));
  assert.ok(after.some((change) => /Architect/.test(change.label)), "unrelated changes stay");

  assert.throws(() => sandboxService.revertSandboxChange(ctx, sandbox.id, subcontractor.id), /no longer in this sandbox/);
  assert.equal(listAudit("demo", { entityId: sandbox.id })[0]?.action, "sandbox.revert");

  // Put the folder back for the test runs below.
  sandbox = sandboxService.applySandboxEdits(ctx, sandbox.id, [
    { type: "add_folder", parentPath: "/Project Files", name: "05 Closeout" },
    role("Document Controller", "/Project Files/05 Closeout", "MANAGE"),
  ]);
});

test("personas: validation, simulation on working vs baseline, access comparison", () => {
  const architect = personaService.savePersona(ctx, {
    name: "Architect",
    description: "Design lead at the architect",
    companyName: "Fabrikam Architects",
    roleNames: ["Architect"],
    projectAdmin: false,
    products: [
      { key: "docs", access: "member" },
      { key: "designCollaboration", access: "member" },
    ],
  });
  personaService.savePersona(ctx, {
    name: "Project Manager",
    description: "",
    companyName: "Northwind Construction",
    roleNames: ["Project Manager"],
    projectAdmin: true,
    products: [
      { key: "docs", access: "administrator" },
      { key: "build", access: "administrator" },
      { key: "cost", access: "member" },
    ],
  });
  personaService.savePersona(ctx, {
    name: "Subcontractor PM",
    description: "",
    companyName: "Contoso Mechanical",
    roleNames: ["Subcontractor"],
    projectAdmin: false,
    products: [
      { key: "docs", access: "member" },
      { key: "build", access: "member" },
      { key: "cost", access: "none" },
    ],
  });
  personaService.savePersona(ctx, {
    name: "Owner Viewer",
    description: "",
    companyName: "Tailspin Development",
    roleNames: ["Owner Representative"],
    projectAdmin: false,
    products: [
      { key: "docs", access: "member" },
      { key: "insight", access: "member" },
    ],
  });
  assert.deepEqual(
    personaService.listPersonas(ctx).map((persona) => persona.name),
    ["Architect", "Owner Viewer", "Project Manager", "Subcontractor PM"],
  );

  const base = { description: "", projectAdmin: false, products: [] };
  assert.throws(
    () => personaService.savePersona(ctx, { ...base, name: " architect ", companyName: "Fabrikam Architects", roleNames: ["Architect"] }),
    /already exists/,
  );
  assert.throws(
    () => personaService.savePersona(ctx, { ...base, name: "Nobody", companyName: "Fabrikam Architects", roleNames: [" "] }),
    /at least one role/,
  );
  assert.throws(
    () => personaService.savePersona(ctx, { ...base, name: "Nobody", companyName: "  ", roleNames: ["Architect"] }),
    /company/,
  );
  assert.throws(
    () =>
      personaService.savePersona(ctx, {
        ...base,
        name: "Nobody",
        companyName: "Fabrikam Architects",
        roleNames: ["Architect"],
        email: "not-an-email",
      }),
    /not an email/,
  );

  const renamed = personaService.savePersona(ctx, { ...architect, description: "Updated" });
  assert.equal(renamed.id, architect.id);
  assert.equal(renamed.createdAt, architect.createdAt);
  assert.notEqual(renamed.updatedAt, architect.updatedAt);

  const dc = "/Project Files/Design Coordination";
  const working = personaService.simulate(ctx, { personaId: architect.id, target: { kind: "sandbox", id: sandbox.id } });
  const baseline = personaService.simulate(ctx, {
    personaId: architect.id,
    target: { kind: "sandbox", id: sandbox.id },
    baseline: true,
  });
  assert.equal(working.files.find((file) => file.path === dc)?.level, "EDIT");
  assert.equal(baseline.files.find((file) => file.path === dc)?.level, "VIEW_DOWNLOAD");
  assert.match(working.modelLabel, /working/);
  assert.match(baseline.modelLabel, /baseline/);

  const onSnapshot = personaService.simulate(ctx, {
    personaId: architect.id,
    target: { kind: "snapshot", id: templateCapture.id },
  });
  assert.equal(onSnapshot.modelLabel, templateCapture.label);

  const diff = personaService.compareAccess(ctx, { personaId: architect.id, sandboxId: sandbox.id });
  assert.ok(
    diff.some((row) => row.path === dc && row.before === "VIEW_DOWNLOAD" && row.after === "EDIT"),
    JSON.stringify(diff),
  );
  assert.throws(() => personaService.simulate(ctx, { personaId: "missing", target: { kind: "sandbox", id: sandbox.id } }), /not found/);
});

test("tests: library, custom tests, runs on sandbox / snapshot / project, run ids and history", async () => {
  assert.ok(TEST_LIBRARY.length > 0, "the test library is populated");
  const failures: string[] = [];
  for (const template of TEST_LIBRARY) {
    try {
      testService.addTestFromLibrary(ctx, template.key);
    } catch (error) {
      failures.push(`${template.key}: ${(error as Error).message}`);
    }
  }
  assert.deepEqual(failures, [], "every library template resolves against the four personas");
  assert.throws(() => testService.addTestFromLibrary(ctx, TEST_LIBRARY[0].key), /already in your tests/);
  assert.throws(() => testService.addTestFromLibrary(ctx, "no-such-template"), /no library test/);
  assert.ok(testService.listLibrary(ctx).every((entry) => entry.testId));

  const closeout = testService.saveTest(ctx, {
    name: "Closeout folder exists",
    description: "",
    suite: "structure",
    assertion: { kind: "folder_exists", paths: ["/Project Files/05 Closeout"] },
    severity: "major",
    enabled: true,
    tags: ["closeout", "closeout", " "],
  });
  assert.deepEqual(closeout.tags, ["closeout"]);
  assert.throws(
    () =>
      testService.saveTest(ctx, {
        name: "Ghost persona",
        description: "",
        suite: "permissions",
        assertion: { kind: "folder_access", personaId: "persona_missing", folderPath: "/Project Files", op: "none", level: "NONE" },
        severity: "minor",
        enabled: true,
        tags: [],
      }),
    /existing persona/,
  );
  const allTests = testService.listTests(ctx);
  assert.equal(allTests.length, TEST_LIBRARY.length + 1);
  assert.ok(testService.listTests(ctx, "structure").every((item) => item.suite === "structure"));

  const sandboxRun = await testService.runTestSuite(ctx, { target: { kind: "sandbox", id: sandbox.id } });
  assert.equal(sandboxRun.id, "2026.10.01.01");
  assert.equal(sandboxRun.results.length, allTests.length);
  assert.equal(sandboxRun.summary.total, allTests.length);
  assert.equal(sandboxRun.target.label, SANDBOX_NAME);
  assert.equal(sandboxRun.triggeredBy, "Test Admin");
  assert.equal(sandboxRun.results.find((result) => result.testId === closeout.id)?.status, "pass");
  assert.equal(sandboxService.getSandbox(ctx, sandbox.id)?.lastTestRunId, sandboxRun.id);

  const snapshotRun = await testService.runTestSuite(ctx, {
    target: { kind: "snapshot", id: templateCapture.id },
    suites: ["structure"],
  });
  assert.equal(snapshotRun.id, "2026.10.01.02");
  assert.deepEqual(snapshotRun.suites, ["structure"]);
  assert.ok(snapshotRun.results.every((result) => result.suite === "structure"));
  assert.equal(snapshotRun.snapshotId, templateCapture.id);
  assert.equal(snapshotRun.results.find((result) => result.testId === closeout.id)?.status, "fail");

  const harbor = project("Harbor Point Tower");
  const projectRun = await testService.runTestSuite(ctx, {
    target: { kind: "project", id: harbor.id },
    testIds: [closeout.id],
  });
  assert.equal(projectRun.id, "2026.10.01.03");
  assert.equal(projectRun.target.label, "Harbor Point Tower");
  assert.equal(projectRun.results.length, 1);
  assert.ok(projectRun.snapshotId);
  assert.equal(snapshotService.getSnapshot(ctx, projectRun.snapshotId)?.kind, "capture");

  await assert.rejects(testService.runTestSuite(ctx, { target: { kind: "sandbox", id: sandbox.id }, testIds: [] }), /No tests match/);
  await assert.rejects(testService.runTestSuite(ctx, { target: { kind: "sandbox", id: sandbox.id }, testIds: ["nope"] }), /not found/);

  assert.deepEqual(
    testService.listTestRuns(ctx).map((run) => run.id),
    ["2026.10.01.03", "2026.10.01.02", "2026.10.01.01"],
  );
  assert.deepEqual(testService.listTestRuns(ctx, { targetId: sandbox.id }).map((run) => run.id), ["2026.10.01.01"]);
  assert.equal(testService.listTestRuns(ctx, { limit: 2 }).length, 2);
  assert.equal(testService.getTestRun(ctx, sandboxRun.id)?.summary.total, allTests.length);
  assert.equal(testService.nextTestRunId({ ...ctx, now: () => new Date("2026-10-02T08:00:00Z") }), "2026.10.02.01");

  // Editing the sandbox makes its last run stale.
  sandboxService.applySandboxEdits(ctx, sandbox.id, [role("Estimator", "/Project Files/01 Shared", "VIEW_DOWNLOAD")]);
  assert.equal(sandboxService.getSandbox(ctx, sandbox.id)?.lastTestRunId, undefined);

  // Personas used by tests, and tests a live package validates with, can't be deleted.
  const owner = personaService.listPersonas(ctx).find((persona) => persona.name === "Owner Viewer");
  assert.ok(owner);
  assert.throws(() => personaService.deletePersona(ctx, owner.id), /used by/);

  putDoc<ChangePackage>("demo", "package", {
    id: "CP-9001",
    title: "Fixture",
    description: "",
    status: "draft",
    sandboxId: sandbox.id,
    baselineSnapshotId: sandbox.baselineSnapshotId,
    changes: [],
    affectedPersonaIds: [],
    validationTestIds: [closeout.id],
    deploymentTargets: [],
    requiredApprovals: 1,
    approvals: [],
    createdAt: clock().toISOString(),
    createdBy: "Test Admin",
  });
  assert.throws(() => testService.deleteTest(ctx, closeout.id), /validates CP-9001/);
  const spare = testService.saveTest(ctx, { ...closeout, id: undefined, name: "Spare", libraryKey: undefined });
  testService.deleteTest(ctx, spare.id);
  assert.equal(testService.getTest(ctx, spare.id), null);
});

test("deleteSnapshot: refuses pinned and referenced snapshots", async () => {
  const template = project("2026 Standard Project Template");
  const capture = () => snapshotService.captureSnapshot(ctx, { projectId: template.id, domains: ["folders"] });

  assert.throws(() => snapshotService.deleteSnapshot(ctx, sandbox.baselineSnapshotId), /baseline of sandbox "2027 Standard/);

  const pinned = await capture();
  snapshotService.setSnapshotPinned(ctx, pinned.id, true);
  assert.throws(() => snapshotService.deleteSnapshot(ctx, pinned.id), /pinned/);
  snapshotService.setSnapshotPinned(ctx, pinned.id, false);
  snapshotService.deleteSnapshot(ctx, pinned.id);
  assert.equal(snapshotService.getSnapshot(ctx, pinned.id), null);
  assert.equal(listAudit("demo", { entityId: pinned.id })[0]?.action, "snapshot.delete");

  // The fixture package CP-9001 uses the sandbox baseline; give another one a package of its own.
  const packaged = await capture();
  const fixture = getDoc<ChangePackage>("demo", "package", "CP-9001");
  assert.ok(fixture);
  putDoc<ChangePackage>("demo", "package", {
    ...fixture,
    id: "CP-9002",
    baselineSnapshotId: packaged.id,
  });
  assert.throws(() => snapshotService.deleteSnapshot(ctx, packaged.id), /baseline of package CP-9002/);

  const pre = await capture();
  const post = await capture();
  putDoc<Deployment>("demo", "deployment", {
    id: "DEP-9001",
    packageId: "CP-9002",
    packageTitle: "Fixture",
    packageHash: "x",
    status: "running",
    policy: { maxExceptionsPerWave: 0, haltOnFailure: false, requireManualPromotion: true },
    waves: [
      {
        index: 0,
        name: "Pilot projects",
        kind: "pilot",
        projectIds: [template.id],
        status: "running",
        results: [
          {
            projectId: template.id,
            projectName: template.name,
            status: "verified",
            preSnapshotId: pre.id,
            postSnapshotId: post.id,
            apply: [],
            verification: [],
            message: "",
          },
        ],
      },
    ],
    createdAt: clock().toISOString(),
    createdBy: "Test Admin",
  });
  assert.throws(() => snapshotService.deleteSnapshot(ctx, pre.id), /deployment DEP-9001/);
  assert.throws(() => snapshotService.deleteSnapshot(ctx, post.id), /deployment DEP-9001/);

  const preRollback = await capture();
  putDoc<Rollback>("demo", "rollback", {
    id: "RB-9001",
    deploymentId: "DEP-9001",
    packageId: "CP-9002",
    status: "planned",
    items: [
      {
        projectId: template.id,
        projectName: template.name,
        changes: [],
        blocked: [],
        status: "planned",
        apply: [],
        verification: [],
        preRollbackSnapshotId: preRollback.id,
      },
    ],
    createdAt: clock().toISOString(),
    createdBy: "Test Admin",
  });
  assert.throws(() => snapshotService.deleteSnapshot(ctx, preRollback.id), /RB-9001/);

  // Test runs don't pin their captures.
  const projectRun = testService.listTestRuns(ctx).find((run) => run.target.kind === "project");
  assert.ok(projectRun?.snapshotId);
  snapshotService.deleteSnapshot(ctx, projectRun.snapshotId);
  assert.throws(() => snapshotService.deleteSnapshot(ctx, "snap_missing"), /not found/);
});

test("compareSnapshots: diff between two captures with source support levels", async () => {
  const legacy = await snapshotService.captureSnapshot(ctx, {
    projectId: project("2025 Legacy Project Template").id,
    domains: [],
  });
  const { a, b, changes } = snapshotService.compareSnapshots(ctx, legacy.id, templateCapture.id);
  assert.equal(a.id, legacy.id);
  assert.equal(b.id, templateCapture.id);
  assert.ok(changes.length > 0);
  assert.ok(changes.some((change) => change.entity === "folder" && /Trade Partners/.test(change.label)));
  for (const change of changes) assert.equal(change.support, ctx.source.supportFor(change));
});

test("createSandbox from a baseline, blank, and as a real (demo) project", async () => {
  const before = snapshotService.listSnapshots(ctx).length;
  const fromBaseline = await sandboxService.createSandbox(ctx, {
    name: "Reuse the template capture",
    description: "",
    kind: "model",
    domains: ["reviews"],
    source: { kind: "baseline", snapshotId: templateCapture.id },
  });
  assert.equal(fromBaseline.baselineSnapshotId, templateCapture.id);
  assert.equal(snapshotService.listSnapshots(ctx).length, before, "a baseline source reuses the snapshot");
  assert.deepEqual(fromBaseline.domains, ["companies", "roles", "reviews"]);
  assert.deepEqual(fromBaseline.working.domains, ["companies", "roles", "reviews"]);
  assert.equal(fromBaseline.working.folders.length, 0, "domains outside the sandbox are left out");

  const blank = await sandboxService.createSandbox(ctx, {
    name: "Blank standard",
    description: "",
    kind: "model",
    domains: ["folders", "permissions"],
    source: { kind: "blank" },
  });
  assert.equal(snapshotService.getSnapshot(ctx, blank.baselineSnapshotId)?.kind, "sandbox");
  assert.deepEqual(blank.working.folders.map((folder) => folder.path).sort(), ["/Plans", "/Project Files"]);
  assert.ok(blank.working.roles.length >= 12, "hub roles copied from a template capture");
  assert.ok(blank.working.companies.some((company) => company.name === "Fabrikam Architects"));
  assert.ok(blank.working.roles.every((item) => item.id === undefined), "template ids are not carried over");
  assert.deepEqual(sandboxService.sandboxChanges(ctx, blank.id), []);
  const withFolder = sandboxService.applySandboxEdits(ctx, blank.id, [
    { type: "add_folder", parentPath: "/Project Files", name: "01 Shared" },
  ]);
  assert.equal(sandboxService.sandboxChanges(ctx, withFolder.id).length, 1);

  const healthcare = project("Healthcare Project Template");
  const real = await sandboxService.createSandbox(ctx, {
    name: "Healthcare pilot",
    description: "",
    kind: "project",
    domains: ["folders", "permissions"],
    source: { kind: "template", projectId: healthcare.id },
    confirmProjectCreation: true,
  });
  assert.ok(real.sandboxProjectId);
  assert.equal(real.sandboxProjectName, "[Change Lab] Healthcare pilot");
  assert.equal(real.working.source.projectId, real.sandboxProjectId);
  assert.ok(listAudit("demo", { entityId: real.id }).some((entry) => entry.action === "sandbox.project_create"));
});

test("resetSandbox and archiveSandbox", () => {
  const reset = sandboxService.resetSandbox(ctx, sandbox.id);
  assert.deepEqual(reset.edits, []);
  assert.deepEqual(sandboxService.sandboxChanges(ctx, sandbox.id), []);
  assert.equal(reset.working.source.sandboxId, sandbox.id);

  const archived = sandboxService.archiveSandbox(ctx, sandbox.id);
  assert.equal(archived.status, "archived");
  assert.throws(() => sandboxService.applySandboxEdits(ctx, sandbox.id, [role("Architect", "/Project Files", "VIEW")]), /archived/);
  assert.equal(sandboxService.listSandboxes(ctx).length, 4);
});

test("audit: every core-service entry carries the context actor and clock", () => {
  const core = new Set(["settings", "snapshot", "sandbox", "persona", "test", "testRun"]);
  const entries = listAudit("demo").filter((entry) => core.has(entry.entityType));
  assert.ok(entries.length > 20);
  for (const entry of entries) {
    assert.equal(entry.actorName, "Test Admin");
    assert.equal(entry.actorId, "tester");
    assert.ok(entry.at.startsWith("2026-10-01T"), entry.at);
  }
});
