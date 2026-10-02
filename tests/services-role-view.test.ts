import assert from "node:assert/strict";
import test, { after } from "node:test";
import type { ConfigModel, Persona, Sandbox, Snapshot, Workspace } from "../src/lib/model/types";
import type { ServiceContext } from "../src/lib/services/context";
import type { HubSource } from "../src/lib/sources/types";
import { architectPersona, standardModel, withGrant } from "./fixtures/standard-model";

// Import store-backed modules only after choosing the isolated database.
process.env.CHANGE_LAB_DB_FILE = ":memory:";
const { closeDb } = await import("../src/lib/db");
const { appendAudit, getDoc, listAudit, listDocs, putDoc } = await import("../src/lib/store");
const { canonicalJson, sha256 } = await import("../src/lib/model/keys");
const { modelStats } = await import("../src/lib/model/model");
const { loadRoleView } = await import("../src/lib/services/role-view");
after(() => closeDb());

const sourceReads: PropertyKey[] = [];
const blockedSource = new Proxy({} as HubSource, {
  get(_target, property) {
    sourceReads.push(property);
    throw new Error(`Stored role previews must not access the live source (${String(property)}).`);
  },
});
const ctx: ServiceContext = {
  workspace: "demo",
  actor: { id: "role-view-tester", name: "Role Preview Admin" },
  source: blockedSource,
  now: () => new Date("2026-10-01T09:00:00.000Z"),
};
const liveCtx: ServiceContext = { ...ctx, workspace: "live" };
let serial = 0;

function storedSnapshot(workspace: Workspace, model = standardModel(), id = `role-snapshot-${serial++}`, label = "Captured role access"): Snapshot {
  const copy = structuredClone(model);
  copy.source.workspace = workspace;
  const snapshot: Snapshot = {
    id,
    label,
    kind: "baseline",
    domains: [...copy.domains],
    model: copy,
    stats: modelStats(copy),
    hash: sha256(canonicalJson(copy)),
    pinned: false,
    createdAt: "2026-10-01T09:00:00.000Z",
    createdBy: ctx.actor.name,
    warnings: [...copy.warnings],
  };
  return putDoc(workspace, "snapshot", snapshot);
}

function storedSandbox(workspace: Workspace, baseline: Snapshot, working = baseline.model, id = `role-sandbox-${serial++}`): Sandbox {
  const copy = structuredClone(working);
  copy.source = { kind: "sandbox", workspace, sandboxId: id, snapshotId: baseline.id };
  return putDoc(workspace, "sandbox", {
    id,
    name: `Role access proposal ${id}`,
    description: "Captured configuration only",
    kind: "model",
    source: { kind: "baseline", workspace, snapshotId: baseline.id },
    domains: [...copy.domains],
    baselineSnapshotId: baseline.id,
    working: copy,
    status: "active",
    edits: [],
    createdAt: "2026-10-01T09:00:00.000Z",
    updatedAt: "2026-10-01T09:00:00.000Z",
    createdBy: ctx.actor.name,
  } satisfies Sandbox);
}

function firstSuperintendent(model: ConfigModel) {
  const member = model.members.find((entry) => entry.roleKeys.includes("superintendent"));
  assert.ok(member);
  return member;
}

test("role view scopes snapshots and sandbox baselines to the requested workspace", () => {
  const sharedId = "role-shared-snapshot";
  const demoModel = standardModel();
  demoModel.roles = [{ key: "demo foreman", name: "Demo Foreman" }];
  const liveModel = standardModel();
  liveModel.roles = [{ key: "live coordinator", name: "Live Coordinator" }];
  storedSnapshot("demo", demoModel, sharedId, "Demo capture");
  storedSnapshot("live", liveModel, sharedId, "Live capture");
  const demoView = loadRoleView(ctx, { target: { kind: "snapshot", id: sharedId } });
  const liveView = loadRoleView(liveCtx, { target: { kind: "snapshot", id: sharedId } });
  assert.equal(demoView.selectedRole?.name, "Demo Foreman");
  assert.equal(liveView.selectedRole?.name, "Live Coordinator");
  assert.equal(demoView.label, "Demo capture");
  assert.equal(liveView.label, "Live capture");
  assert.throws(() => loadRoleView(liveCtx, { target: { kind: "snapshot", id: storedSnapshot("demo").id } }), /Snapshot .* not found/);

  const demoOnlyBaseline = storedSnapshot("demo");
  const demoSandbox = storedSandbox("demo", demoOnlyBaseline);
  assert.throws(() => loadRoleView(liveCtx, { target: { kind: "sandbox", id: demoSandbox.id } }), /Sandbox .* not found/);
  const liveSandboxWithDemoReference = storedSandbox("live", demoOnlyBaseline);
  assert.throws(() => loadRoleView(liveCtx, { target: { kind: "sandbox", id: liveSandboxWithDemoReference.id } }), /baseline snapshot .* is missing/);
  assert.deepEqual(sourceReads, []);
});

test("stored snapshot role view selects a default or normalized role and captured member without live requests", () => {
  const snapshot = storedSnapshot("live");
  const defaultView = loadRoleView(liveCtx, { target: { kind: "snapshot", id: snapshot.id } });
  assert.equal(defaultView.selectedRole?.name, "Architect");
  assert.equal(defaultView.before, null);
  assert.equal(defaultView.baseline, undefined);
  assert.equal(defaultView.after?.simulation.modelLabel, snapshot.label);
  const member = firstSuperintendent(snapshot.model);
  const selected = loadRoleView(liveCtx, {
    target: { kind: "snapshot", id: snapshot.id },
    roleKey: "  SUPERINTENDENT ",
    memberKey: ` ${member.key.toUpperCase()} `,
  });
  assert.equal(selected.selectedRole?.key, "superintendent");
  assert.equal(selected.after?.mode, "member");
  assert.equal(selected.after?.persona.email, member.email);
  assert.equal(selected.after?.persona.companyName, "Northwind Construction");
  assert.deepEqual(sourceReads, []);
});

test("invalid role and member selections fail explicitly instead of silently using another identity", () => {
  const snapshot = storedSnapshot("demo");
  assert.throws(() => loadRoleView(ctx, {
    target: { kind: "snapshot", id: snapshot.id }, roleKey: "Uncaptured role",
  }), /not in this configuration's captured role catalogue/);
  const architect = snapshot.model.members.find((member) => member.roleKeys.includes("architect"))!;
  assert.throws(() => loadRoleView(ctx, {
    target: { kind: "snapshot", id: snapshot.id }, roleKey: "superintendent", memberKey: architect.key,
  }), /does not have the Superintendent role/);
  assert.throws(() => loadRoleView(ctx, {
    target: { kind: "snapshot", id: "missing-role-snapshot" },
  }), /Snapshot .* not found/);
  const noRoles = standardModel();
  noRoles.domains = noRoles.domains.filter((domain) => domain !== "roles");
  const limited = storedSnapshot("demo", noRoles);
  const empty = loadRoleView(ctx, { target: { kind: "snapshot", id: limited.id } });
  assert.deepEqual(empty.roles, []);
  assert.equal(empty.selectedRole, null);
  assert.equal(empty.after, null);
  assert.throws(() => loadRoleView(ctx, {
    target: { kind: "snapshot", id: limited.id }, memberKey: firstSuperintendent(limited.model).key,
  }), /Choose a captured role before selecting member context/);
});

test("sandbox role view compares baseline grants with the working copy and supports viewing the baseline alone", () => {
  const path = "/Project Files/Owner Confidential";
  const baseline = storedSnapshot("demo");
  baseline.warnings.push("Baseline member capture was truncated.");
  putDoc("demo", "snapshot", baseline);
  const working = withGrant(baseline.model, path, "ROLE", "Superintendent", "EDIT");
  const sandbox = storedSandbox("demo", baseline, working);
  const result = loadRoleView(ctx, { target: { kind: "sandbox", id: sandbox.id }, roleKey: "superintendent" });
  assert.equal(result.before?.simulation.files.find((file) => file.path === path)?.level, "NONE");
  assert.equal(result.after?.simulation.files.find((file) => file.path === path)?.level, "EDIT");
  assert.equal(result.label, `${sandbox.name} (working copy)`);
  assert.equal(result.baselineLabel, baseline.label);
  assert.equal(result.before?.simulation.modelLabel, baseline.label);
  assert.ok(result.warnings.includes("Baseline capture: Baseline member capture was truncated."));
  const baselineOnly = loadRoleView(ctx, { target: { kind: "sandbox", id: sandbox.id }, view: "baseline", roleKey: "superintendent" });
  assert.equal(baselineOnly.after?.simulation.files.find((file) => file.path === path)?.level, "NONE");
  assert.equal(baselineOnly.before, null);
  assert.equal(baselineOnly.baseline, undefined);
  assert.equal(baselineOnly.label, baseline.label);
  assert.ok(baselineOnly.warnings.includes("Baseline member capture was truncated."));
});

test("a role removed from the working copy remains selectable from the union catalog for access-loss comparison", () => {
  const path = "/Project Files/Owner Confidential";
  const baseline = storedSnapshot("demo", withGrant(standardModel(), path, "ROLE", "Superintendent", "VIEW"));
  const working = structuredClone(baseline.model);
  working.roles = working.roles.filter((role) => role.key !== "superintendent");
  working.members = working.members.filter((member) => !member.roleKeys.includes("superintendent"));
  working.permissions = working.permissions.filter((permission) => permission.subjectKey !== "superintendent");
  const sandbox = storedSandbox("demo", baseline, working);
  const result = loadRoleView(ctx, { target: { kind: "sandbox", id: sandbox.id }, roleKey: "superintendent" });
  assert.equal(result.selectedRole?.name, "Superintendent");
  assert.ok(result.roles.some((role) => role.key === "superintendent"));
  assert.equal(result.before?.simulation.files.find((file) => file.path === path)?.level, "VIEW");
  assert.equal(result.after?.simulation.files.find((file) => file.path === path)?.level, "NONE");
  assert.equal(result.after?.members.length, 0);
  assert.ok(result.after?.warnings.some((warning) => /Role "Superintendent" does not exist/.test(warning)));
});

test("a new working-copy member has no substituted baseline identity or fabricated before access", () => {
  const baseline = storedSnapshot("demo");
  const working = structuredClone(baseline.model);
  const added = structuredClone(firstSuperintendent(working));
  added.key = added.email = "new.superintendent@example.invalid";
  added.name = "New Superintendent";
  working.members.push(added);
  const sandbox = storedSandbox("demo", baseline, working);
  const result = loadRoleView(ctx, {
    target: { kind: "sandbox", id: sandbox.id }, roleKey: "superintendent", memberKey: added.key,
  });
  assert.equal(result.after?.persona.email, added.email);
  assert.equal(result.before, null);
  assert.ok(result.warnings.some((warning) => /Baseline comparison unavailable:.*selected member does not have/.test(warning)));
});

test("uncaptured baseline members leave current member preview available with an explicit comparison warning", () => {
  const baselineModel = standardModel();
  baselineModel.domains = baselineModel.domains.filter((domain) => domain !== "members");
  const baseline = storedSnapshot("demo", baselineModel);
  const working = standardModel();
  const member = firstSuperintendent(working);
  const sandbox = storedSandbox("demo", baseline, working);
  const result = loadRoleView(ctx, {
    target: { kind: "sandbox", id: sandbox.id }, roleKey: "superintendent", memberKey: member.key,
  });
  assert.equal(result.after?.persona.email, member.email);
  assert.equal(result.before, null);
  assert.ok(result.warnings.some((warning) => /Baseline comparison unavailable: Members were not captured/.test(warning)));
});

test("role previews leave personas, snapshots, sandboxes and audit history unchanged", () => {
  const baseline = storedSnapshot("demo");
  const sandbox = storedSandbox("demo", baseline);
  const persona = architectPersona();
  putDoc("demo", "persona", persona);
  appendAudit("demo", { action: "test.fixture", entityType: "test", summary: "Before role preview", at: "2026-10-01T09:00:00.000Z" });
  const before = {
    personas: listDocs<Persona>("demo", "persona"),
    snapshots: listDocs<Snapshot>("demo", "snapshot"),
    sandboxes: listDocs<Sandbox>("demo", "sandbox"),
    audit: listAudit("demo"),
  };
  loadRoleView(ctx, { target: { kind: "sandbox", id: sandbox.id }, roleKey: "superintendent" });
  loadRoleView(ctx, {
    target: { kind: "snapshot", id: baseline.id }, roleKey: "superintendent", memberKey: firstSuperintendent(baseline.model).key,
  });
  assert.deepEqual(listDocs<Persona>("demo", "persona"), before.personas);
  assert.deepEqual(listDocs<Snapshot>("demo", "snapshot"), before.snapshots);
  assert.deepEqual(listDocs<Sandbox>("demo", "sandbox"), before.sandboxes);
  assert.deepEqual(listAudit("demo"), before.audit);
  assert.deepEqual(getDoc<Persona>("demo", "persona", persona.id), persona);
  assert.deepEqual(sourceReads, []);
});
