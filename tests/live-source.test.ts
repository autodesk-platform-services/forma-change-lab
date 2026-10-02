import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { setApsPacing } from "../src/lib/aps/admin";
import { folderCreateBody } from "../src/lib/aps/dm";
import { changeId, folderKey, permissionKey, subjectKeyFor } from "../src/lib/model/keys";
import { ALL_DOMAINS } from "../src/lib/model/model";
import { LEVEL_ACTIONS, normalizeActions, type PermissionLevel } from "../src/lib/model/permissions";
import type { Change, ChangeEntity, Domain, FolderPermission, ReviewWorkflow, SubjectType } from "../src/lib/model/types";
import { createLiveSource } from "../src/lib/sources/live";
import { SUPPORT_NOTES, supportFor } from "../src/lib/sources/live/support";
import {
  COMPANIES,
  FOLDERS,
  HUB_ID,
  NEW_FOLDER_URN,
  PROJECT_ID,
  ROLES,
  USERS,
  adminProject,
  contentsPath,
  folderPermissions,
  hubFixture,
  json,
  permissionsPath,
  type FakeAps,
  type FakeRequest,
} from "./fixtures/aps-responses";

// Pacing is process-wide and real-time; a test suite must never wait on it.
setApsPacing(false);

const P = PROJECT_ID;
const enc = encodeURIComponent;

function source() {
  return createLiveSource({
    accessToken: "test-token",
    hubId: `b.${HUB_ID}`,
    hubName: "Northwind Builders",
    region: "US",
    userId: USERS.pat.autodeskId,
    timing: { pollIntervalMs: 1, pollTimeoutMs: 500 },
  });
}

function installed(t: { after: (fn: () => void) => void }, fake: FakeAps): FakeAps {
  fake.install();
  t.after(() => fake.uninstall());
  return fake;
}

function change(partial: Partial<Change> & { entity: ChangeEntity; op: Change["op"]; key: string; domain: Domain }): Change {
  const base: Change = {
    id: changeId(partial.entity, partial.key),
    domain: partial.domain,
    entity: partial.entity,
    op: partial.op,
    key: partial.key,
    label: `${partial.entity} ${partial.op} ${partial.key}`,
    group: "Test",
    before: null,
    after: null,
    support: "api",
    reversible: true,
    risk: "medium",
  };
  return { ...base, ...partial };
}

function permissionChange(
  op: Change["op"],
  folderPath: string,
  subjectType: SubjectType,
  subject: string,
  before: PermissionLevel | PermissionLevel[] | null,
  after: PermissionLevel | null,
): Change {
  const fk = folderKey(folderPath);
  const subjectKey = subjectKeyFor(subjectType, subject);
  const key = permissionKey(fk, subjectType, subjectKey);
  const row = (level: PermissionLevel | PermissionLevel[] | null): FolderPermission | null =>
    level === null
      ? null
      : {
          key,
          folderKey: fk,
          folderPath,
          subjectType,
          subjectKey,
          subjectName: subject,
          actions: normalizeActions(Array.isArray(level) ? level.flatMap((l) => LEVEL_ACTIONS[l]) : LEVEL_ACTIONS[level]),
          inheritedActions: [],
        };
  return change({
    entity: "permission",
    domain: "permissions",
    op,
    key,
    before: row(before),
    after: row(after),
    label: `${subject} ${op} on ${folderPath}`,
  });
}

function folderAdd(folderPath: string): Change {
  const name = folderPath.split("/").pop() as string;
  const parent = folderPath.slice(0, folderPath.lastIndexOf("/"));
  return change({
    entity: "folder",
    domain: "folders",
    op: "add",
    key: folderKey(folderPath),
    after: { key: folderKey(folderPath), path: folderPath, name, parentKey: folderKey(parent) },
    label: `Folder ${folderPath} added`,
  });
}

function echoBatch(request: FakeRequest) {
  const items = request.body as Array<{ subjectId: string; subjectType: string; actions: string[] }>;
  return json({ results: items.map((item) => ({ subjectId: item.subjectId, subjectType: item.subjectType, actions: item.actions })) });
}

function allowPermissionWrites(fake: FakeAps, urn: string) {
  fake.on("POST", `${permissionsPath(urn)}:batch-create`, echoBatch);
  fake.on("POST", `${permissionsPath(urn)}:batch-update`, echoBatch);
  fake.on("POST", `${permissionsPath(urn)}:batch-delete`, { status: 200 });
}

const VD = normalizeActions(LEVEL_ACTIONS.VIEW_DOWNLOAD);
const MANAGE = normalizeActions(LEVEL_ACTIONS.MANAGE);

// ---------------------------------------------------------------------------
// Capture
// ---------------------------------------------------------------------------

test("capture normalises an APS-shaped project into the canonical model", async (t) => {
  const fake = installed(t, hubFixture());
  const result = await source().capture(P, { domains: ALL_DOMAINS });
  const model = result.model;

  assert.deepEqual(model.domains, ALL_DOMAINS);
  assert.equal(model.source.workspace, "live");
  assert.equal(model.source.projectName, "Harbor Point Tower");
  assert.equal(model.project?.platform, "acc");
  assert.deepEqual(model.project?.products.map((p) => p.key), ["build", "docs", "insight", "projectAdministration"]);

  // Only the user-facing roots; system folders and the hidden duplicate are dropped.
  assert.deepEqual(
    model.folders.map((folder) => folder.path),
    [
      "/Project Files",
      "/Project Files/01 Shared",
      "/Project Files/02 WIP",
      "/Project Files/02 WIP/Architecture",
      "/Project Files/02 WIP/Structure",
      "/Project Files/Commercial",
      "/Project Files/Design Coordination",
      "/Plans",
    ],
  );
  assert.equal(model.folders.find((f) => f.path === "/Project Files/02 WIP/Architecture")?.parentKey, "/project files/02 wip");
  assert.equal(model.folders[0].id, FOLDERS.projectFiles.urn);
  // links.next is followed through an empty middle page.
  assert.equal(fake.calls.filter((call) => call.path === contentsPath(FOLDERS.wip.urn)).length, 3);
  assert.ok(!fake.calls.some((call) => call.path.includes("co.SYS")), "system folders are never walked");

  const byKey = new Map(model.permissions.map((row) => [row.key, row]));
  const everyone = byKey.get("/project files/01 shared|GROUP|everyone");
  assert.ok(everyone, "GROUP Everyone is captured by normalised name");
  assert.deepEqual(everyone.actions, VD);
  assert.equal(everyone.subjectId, PROJECT_ID);

  const admin = byKey.get("/project files|USER|pat.admin@northwind.example");
  assert.ok(admin, "USER rows are keyed by lower-cased email");
  assert.deepEqual(admin.actions, [], "project administrators never carry explicit actions");
  assert.deepEqual(admin.inheritedActions, MANAGE);

  const controller = byKey.get("/project files|ROLE|document controller");
  assert.deepEqual(controller?.actions, MANAGE, "unstable action order is normalised");
  assert.equal(controller?.subjectId, ROLES.documentController.id);

  const inheritedOnly = byKey.get("/project files/01 shared|ROLE|project manager");
  assert.deepEqual(inheritedOnly?.actions, []);
  assert.deepEqual(inheritedOnly?.inheritedActions, MANAGE);

  const contoso = byKey.get("/project files/commercial|COMPANY|contoso mechanical");
  assert.deepEqual(contoso?.actions, normalizeActions(LEVEL_ACTIONS.VIEW_DOWNLOAD_UPLOAD));
  assert.deepEqual(contoso?.inheritedActions, normalizeActions(LEVEL_ACTIONS.EDIT));

  const alex = byKey.get("/project files/commercial|USER|alex.lee@fabrikam.example");
  assert.deepEqual(alex?.actions, ["VIEW", "COLLABORATE"], "the unknown SHARE verb is dropped");
  assert.ok(result.warnings.some((w) => /unknown action verb\(s\) SHARE/.test(w)));

  const architectDc = byKey.get("/project files/design coordination|ROLE|architect");
  assert.deepEqual(architectDc?.inheritedActions, [], "a missing inheritActions defaults to []");

  const pat = model.members.find((m) => m.key === "pat.admin@northwind.example");
  assert.deepEqual(pat?.roleKeys, ["project manager"]);
  assert.equal(pat?.companyKey, "northwind construction");
  assert.equal(pat?.projectAdmin, true);
  assert.equal(pat?.autodeskId, USERS.pat.autodeskId);
  assert.deepEqual(pat?.products.map((p) => `${p.key}:${p.access}`), [
    "build:administrator",
    "docs:administrator",
    "insight:administrator",
    "projectAdministration:administrator",
  ]);
  assert.equal(model.members.find((m) => m.key === USERS.casey.email)?.status, "pending");

  const architect = model.roles.find((role) => role.key === "architect");
  assert.equal(architect?.id, ROLES.architect.id);
  assert.equal(architect?.groupId, ROLES.architect.group);
  assert.deepEqual(model.companies.map((c) => [c.key, c.groupId, c.trade]), [
    ["contoso mechanical", COMPANIES.contoso.group, "HVAC"],
    ["fabrikam architects", COMPANIES.fabrikam.group, "Architecture"],
    ["northwind construction", COMPANIES.northwind.group, "General Contractor"],
  ]);

  const drawing = model.reviews.workflows.find((w) => w.key === "drawing approval") as ReviewWorkflow;
  assert.deepEqual(drawing.initiators, { roles: ["architect", "project manager"], users: [], companies: [] });
  assert.deepEqual(
    drawing.steps.map((step) => [step.order, step.name, step.type, step.durationDays]),
    [
      [1, "Architect review", "REVIEWER", 5],
      [2, "PM approval", "APPROVER", 3],
    ],
  );
  assert.deepEqual(drawing.steps[0].candidates, {
    roles: ["design consultant"],
    users: ["alex.lee@fabrikam.example", "id:QZH2T4QCKRCHUUAK"],
    companies: ["fabrikam architects"],
  });
  assert.deepEqual(drawing.steps[1].options, { dueDateType: "WORKDAY" });
  assert.deepEqual(drawing.options?.copyFilesOptions, {
    enabled: true,
    allowOverride: true,
    condition: "ANY",
    includeMarkups: false,
    disableOverrideMarkupSetting: false,
    folderPath: "/Project Files/01 Shared",
  });
  assert.deepEqual(drawing.options?.customApprovalStatuses, [{ label: "Approved with comments", value: "APPROVED" }]);
  assert.deepEqual(drawing.options?.additionalOptions, {
    initiatorEditPermissions: ["APPROVERS", "REVIEWER_ASSIGNMENTS_AND_DURATION"],
  });
  assert.ok(result.warnings.some((w) => w.startsWith('Review workflow "Drawing Approval": 1 candidate(s)')));
  const legacy = model.reviews.workflows.find((w) => w.key === "legacy approval");
  assert.equal(legacy?.status, "INACTIVE");
  assert.deepEqual(legacy?.options?.additionalOptions, { initiatorEditPermissions: ["REVIEWER_ASSIGNMENTS_AND_DURATION"] });

  assert.deepEqual(model.submittals.managerMappings.map((m) => m.key), ["ROLE|project manager", "USER|id:ZZZZ9999ZZZZ"]);
  assert.ok(result.warnings.some((w) => /Submittals: 1 manager mapping/.test(w)));
  assert.deepEqual(model.submittals.itemTypes.map((i) => [i.title, i.active]), [
    ["Attic Stock", false],
    ["Shop Drawings", true],
  ]);
  assert.deepEqual(model.submittals.settings.customIdentifier, { sequenceType: "global" });
  assert.equal(model.submittals.settings.defaultReviewDays, 10);

  assert.deepEqual(model.forms.templates.map((f) => f.name), ["Daily Report", "Safety Inspection"]);
  assert.deepEqual(model.assets.categories.map((c) => [c.key, c.parentKey]), [
    ["/electrical", null],
    ["/mechanical", null],
    ["/mechanical/ahu", "/mechanical"],
    ["/mechanical/vav box", "/mechanical"],
  ]);
  assert.deepEqual(model.assets.statusSets[0].statuses, ["Ordered", "Delivered", "Installed"]);
  assert.deepEqual(model.assets.customAttributes.map((a) => [a.name, a.required, a.values ?? null]), [
    ["Manufacturer", true, null],
    ["Voltage", false, ["110 V", "220 V"]],
  ]);
  assert.deepEqual(model.locations.nodes.map((n) => n.path), [
    "/Building A",
    "/Building A/Level 1",
    "/Building B",
    "/Building B/Level 1",
  ]);
  assert.deepEqual(model.issues.types.map((type) => [type.title, type.subtypes]), [
    ["Quality", ["Defect"]],
    ["Safety", []],
  ]);
  assert.deepEqual(model.issues.customAttributes.map((a) => [a.name, a.values]), [["Cost Impact", ["Yes", "No"]]]);
  assert.deepEqual(model.issues.rootCauses, ["Coordination", "Design Error"]);
  assert.deepEqual(model.takeoff.classificationSystems.map((s) => s.name), ["UniFormat 2010"]);
  assert.deepEqual(model.takeoff.dataSchema, []);
  assert.ok(result.warnings.some((w) => w.startsWith("Takeoff: APS exposes no description")));

  assert.equal(result.requests, fake.calls.length, "every request is counted");
  assert.equal(fake.writes().length, 0, "capture never writes");
  for (const call of fake.calls) assert.equal(call.headers.authorization, "Bearer test-token");
  const adminCall = fake.calls.find((call) => call.path === `/construction/admin/v1/projects/${P}/users`);
  assert.equal(adminCall?.headers.region, "US", "Hub Admin calls carry the Region header");
  assert.equal(adminCall?.url.searchParams.get("filter[status]"), "active,pending");
  assert.equal(result.stats.folders, 8);
});

test("a failing domain becomes a warning and is left out of model.domains", async (t) => {
  const fake = installed(t, hubFixture());
  fake.on(
    "GET",
    `/construction/reviews/v1/projects/${P}/workflows`,
    json({ code: "ERR_NOT_ALLOWED", detail: "The user is not allowed to view workflows." }, 403),
  );
  fake.on("GET", `/construction/forms/v1/projects/${P}/form-templates`, json({ detail: "Unauthorized" }, 401));
  fake.on("GET", `/construction/locations/v2/projects/${P}/trees/default/nodes`, json({ detail: "App is not authorized" }, 403));
  fake.on("GET", permissionsPath(FOLDERS.commercial.urn), json({ detail: "Forbidden" }, 403));

  const result = await source().capture(P, { domains: ["folders", "permissions", "reviews", "forms", "locations", "issues"] });
  assert.deepEqual(result.model.domains, ["folders", "issues"]);
  assert.ok(result.warnings.some((w) => /^Reviews not captured: 403 /.test(w)), result.warnings.join("\n"));
  assert.ok(result.warnings.some((w) => /^Forms not captured: 401 /.test(w)));
  assert.ok(result.warnings.some((w) => /^Locations not captured: 403 App is not authorized/.test(w)));
  assert.ok(result.warnings.some((w) => /^Permissions not captured: reading \/Project Files\/Commercial failed: 403/.test(w)));
  assert.deepEqual(result.model.permissions, [], "a partial permission set is never kept");
  assert.equal(result.model.folders.length, 8);
});

test("BIM 360 projects skip Reviews and Submittals without calling them", async (t) => {
  const fake = installed(t, hubFixture({ platform: "bim360" }));
  const result = await source().capture(P, { domains: ["project", "reviews", "submittals", "forms"] });
  assert.deepEqual(result.model.domains, ["project", "forms"]);
  assert.ok(result.warnings.includes("Reviews not captured: BIM 360 projects are not supported by the Reviews API"));
  assert.ok(result.warnings.includes("Submittals not captured: BIM 360 projects are not supported by the Submittals API"));
  assert.ok(!fake.calls.some((call) => call.path.includes("/reviews/") || call.path.includes("/submittals/")));
});

test("the folder walk warns when it truncates by count or depth", async (t) => {
  installed(t, hubFixture());
  const byCount = await source().capture(P, { domains: ["folders"], maxFolders: 3 });
  assert.deepEqual(byCount.model.folders.map((f) => f.path), ["/Project Files", "/Project Files/01 Shared", "/Plans"]);
  assert.ok(byCount.warnings.some((w) => /stopped at 3 folders \(captureMaxFolders\)/.test(w)), byCount.warnings.join("\n"));
  assert.deepEqual(byCount.model.domains, ["folders"]);

  const byDepth = await source().capture(P, { domains: ["folders"], maxDepth: 2 });
  assert.ok(!byDepth.model.folders.some((f) => f.path.startsWith("/Project Files/02 WIP/")));
  assert.ok(byDepth.warnings.some((w) => /stopped at depth 2 \(captureMaxDepth\)/.test(w)), byDepth.warnings.join("\n"));
});

test("a non-admin view of topFolders (no Project Files root) fails the folder domains only", async (t) => {
  const fake = installed(t, hubFixture());
  fake.on("GET", `/project/v1/hubs/b.${HUB_ID}/projects/b.${P}/topFolders`, json({ data: [] }));
  const result = await source().capture(P, { domains: ["folders", "permissions", "members"] });
  assert.deepEqual(result.model.domains, ["members"]);
  assert.ok(result.warnings.some((w) => w.startsWith("Folders not captured: topFolders returned 0 folder(s)")));
  assert.ok(result.warnings.some((w) => w.startsWith("Permissions not captured: the folder walk failed")));
});

// ---------------------------------------------------------------------------
// Apply
// ---------------------------------------------------------------------------

test("permission changes become batch-create / batch-update / batch-delete per folder", async (t) => {
  const fake = installed(t, hubFixture());
  allowPermissionWrites(fake, FOLDERS.commercial.urn);
  allowPermissionWrites(fake, FOLDERS.designCoordination.urn);
  // The inherit-only subject: update is rejected, so create is used instead.
  fake.on(
    "POST",
    `${permissionsPath(FOLDERS.designCoordination.urn)}:batch-update`,
    json({ detail: "The subject has no permission assigned on this folder" }, 422),
  );

  const commercial = FOLDERS.commercial.path;
  const changes = [
    permissionChange("add", commercial, "ROLE", "Document Controller", null, "VIEW_DOWNLOAD"),
    permissionChange("modify", commercial, "ROLE", "Estimator", "EDIT", "VIEW_DOWNLOAD_UPLOAD"),
    permissionChange("remove", commercial, "USER", USERS.alex.email, "VIEW", null),
    permissionChange("add", commercial, "ROLE", "Subcontractor", null, "VIEW"),
    permissionChange("add", FOLDERS.designCoordination.path, "ROLE", "Design Consultant", null, "EDIT"),
    permissionChange("modify", FOLDERS.shared.path, "GROUP", "Everyone", "VIEW_DOWNLOAD", "VIEW"),
    change({
      entity: "folder",
      domain: "folders",
      op: "remove",
      key: "/project files/old drawings",
      before: { key: "/project files/old drawings", path: "/Project Files/Old Drawings", name: "Old Drawings", parentKey: "/project files" },
    }),
    change({ entity: "reviewWorkflow", domain: "reviews", op: "modify", key: "drawing approval", before: {}, after: {} }),
  ];

  const results = await source().applyChanges(P, changes);
  assert.equal(results.length, changes.length);
  assert.deepEqual(results.map((r) => r.changeId), changes.map((c) => c.id), "one result per change, in order");
  assert.deepEqual(results.map((r) => r.status), ["applied", "applied", "applied", "failed", "applied", "manual", "manual", "manual"]);
  assert.equal(results[3].message, "Role 'Subcontractor' does not exist in this project");
  assert.match(results[4].message, /batch-update was rejected with 422/);
  assert.match(results[5].message, /^Apply in Forma: Files > select the folder > Permissions > Everyone\./);
  assert.match(results[6].message, /never deletes or hides folders/);

  const writes = fake.writes();
  const commercialPath = permissionsPath(FOLDERS.commercial.urn);
  const dcPath = permissionsPath(FOLDERS.designCoordination.urn);
  assert.deepEqual(
    writes.map((w) => `${w.method} ${w.path}`),
    [
      `POST ${commercialPath}:batch-create`,
      `POST ${commercialPath}:batch-update`,
      `POST ${commercialPath}:batch-delete`,
      `POST ${dcPath}:batch-update`,
      `POST ${dcPath}:batch-create`,
    ],
  );
  assert.deepEqual(writes[0].body, [
    { subjectId: ROLES.documentController.id, subjectType: "ROLE", actions: VD, autodeskId: ROLES.documentController.group },
  ]);
  assert.deepEqual(writes[1].body, [
    {
      subjectId: ROLES.estimator.id,
      subjectType: "ROLE",
      actions: normalizeActions(LEVEL_ACTIONS.VIEW_DOWNLOAD_UPLOAD),
      autodeskId: ROLES.estimator.group,
    },
  ]);
  assert.deepEqual(writes[2].body, [{ subjectId: USERS.alex.id, subjectType: "USER", autodeskId: USERS.alex.autodeskId }]);
  assert.deepEqual(writes[4].body, [
    {
      subjectId: ROLES.designConsultant.id,
      subjectType: "ROLE",
      actions: normalizeActions(LEVEL_ACTIONS.EDIT),
      autodeskId: ROLES.designConsultant.group,
    },
  ]);
  for (const write of writes) assert.equal(write.headers["content-type"], "application/json");
  assert.equal(results[0].request, `POST /bim360/docs/v1/projects/${P}/folders/${enc(FOLDERS.commercial.urn)}/permissions:batch-create`);
  assert.equal(results[4].request, `POST ${dcPath}:batch-create`, "the audit trail names the call that succeeded");
  assert.equal(results[3].request, undefined);
});

test("manual changes produce no requests at all", async (t) => {
  const fake = installed(t, hubFixture());
  const results = await source().applyChanges(P, [
    change({ entity: "formTemplate", domain: "forms", op: "add", key: "punch walk", after: { key: "punch walk", name: "Punch Walk" } }),
    change({ entity: "issueType", domain: "issues", op: "modify", key: "quality", before: {}, after: {} }),
    change({ entity: "project", domain: "project", op: "modify", key: "project", before: {}, after: {} }),
    change({ entity: "location", domain: "locations", op: "remove", key: "/building a", before: { path: "/Building A" } }),
    change({ entity: "reviewWorkflow", domain: "reviews", op: "remove", key: "drawing approval", before: {} }),
  ]);
  assert.deepEqual(results.map((r) => r.status), ["manual", "manual", "manual", "manual", "manual"]);
  assert.ok(results.every((r) => r.message.startsWith("Apply in Forma: ") && r.request === undefined));
  assert.equal(fake.calls.length, 0);
});

test("refusals: project admins, ineffective reductions, non-Forma levels and unknown subjects", async (t) => {
  const fake = installed(t, hubFixture());
  const commercial = FOLDERS.commercial.path;
  const results = await source().applyChanges(P, [
    permissionChange("remove", FOLDERS.projectFiles.path, "USER", USERS.pat.email, "MANAGE", null),
    permissionChange("modify", commercial, "COMPANY", "Contoso Mechanical", "VIEW_DOWNLOAD_UPLOAD", "VIEW_DOWNLOAD"),
    permissionChange("add", commercial, "ROLE", "Architect", null, "UPLOAD_ONLY"),
    permissionChange("add", commercial, "COMPANY", "Tailspin Development", null, "VIEW"),
    permissionChange("add", commercial, "USER", "nobody@elsewhere.example", null, "VIEW"),
    permissionChange("add", "/Project Files/Missing", "ROLE", "Architect", null, "VIEW"),
    permissionChange("remove", FOLDERS.wip.path, "ROLE", "Estimator", "EDIT", null),
    permissionChange("modify", FOLDERS.wip.path, "ROLE", "Architect", "VIEW", "EDIT"),
  ]);
  assert.deepEqual(results.map((r) => r.status), ["skipped", "failed", "failed", "failed", "failed", "failed", "noop", "noop"]);
  assert.match(results[0].message, /project administrator/);
  assert.match(results[1].message, /inherits Edit on \/Project Files\/Commercial from a parent folder/);
  assert.match(results[2].message, /not a Forma permission level/);
  assert.equal(results[3].message, "Company 'Tailspin Development' is not on this project");
  assert.equal(results[4].message, "nobody@elsewhere.example is not a member of this project");
  assert.equal(results[5].message, "Folder /Project Files/Missing does not exist in this project");
  assert.match(results[7].message, /already has Edit/);
  assert.equal(fake.writes().length, 0);
});

test("folder add posts a JSON:API folder under the resolved parent; grants then target the new URN", async (t) => {
  const fake = installed(t, hubFixture());
  fake.on("POST", `/data/v1/projects/b.${P}/folders`, (request) => {
    const body = request.body as { data: { attributes: { name: string } } };
    return json({ jsonapi: { version: "1.0" }, data: { type: "folders", id: NEW_FOLDER_URN, attributes: { name: body.data.attributes.name } } }, 201);
  });
  fake.on("GET", permissionsPath(NEW_FOLDER_URN), json(folderPermissions(NEW_FOLDER_URN)));
  allowPermissionWrites(fake, NEW_FOLDER_URN);

  const results = await source().applyChanges(P, [
    folderAdd("/Project Files/05 Closeout"),
    permissionChange("add", "/Project Files/05 Closeout", "ROLE", "Document Controller", null, "MANAGE"),
    folderAdd("/Project Files/Commercial"),
    folderAdd("/Project Files/Nowhere/Child"),
  ]);
  assert.deepEqual(results.map((r) => r.status), ["applied", "applied", "noop", "failed"]);
  assert.equal(results[3].message, "Parent folder /Project Files/Nowhere does not exist in this project");

  const writes = fake.writes();
  assert.equal(writes.length, 2);
  assert.equal(writes[0].path, `/data/v1/projects/b.${P}/folders`);
  assert.equal(writes[0].headers["content-type"], "application/vnd.api+json");
  assert.deepEqual(writes[0].body, folderCreateBody(FOLDERS.projectFiles.urn, "05 Closeout"));
  assert.deepEqual(writes[0].body, {
    jsonapi: { version: "1.0" },
    data: {
      type: "folders",
      attributes: {
        name: "05 Closeout",
        extension: { type: "folders:autodesk.bim360:Folder", version: "1.0", data: { description: "Created by Forma Change Lab" } },
      },
      relationships: { parent: { data: { type: "folders", id: FOLDERS.projectFiles.urn } } },
    },
  });
  assert.equal(writes[1].path, `${permissionsPath(NEW_FOLDER_URN)}:batch-create`);
  assert.deepEqual(writes[1].body, [
    { subjectId: ROLES.documentController.id, subjectType: "ROLE", actions: MANAGE, autodeskId: ROLES.documentController.group },
  ]);
  assert.equal(results[0].request, `POST /data/v1/projects/b.${P}/folders`);
});

test("dry run resolves everything and writes nothing", async (t) => {
  const fake = installed(t, hubFixture());
  const commercial = FOLDERS.commercial.path;
  const results = await source().applyChanges(
    P,
    [
      folderAdd("/Project Files/05 Closeout"),
      permissionChange("add", "/Project Files/05 Closeout", "ROLE", "Document Controller", null, "MANAGE"),
      permissionChange("add", commercial, "ROLE", "Document Controller", null, "VIEW_DOWNLOAD"),
      permissionChange("modify", commercial, "ROLE", "Estimator", "EDIT", "VIEW"),
      permissionChange("add", commercial, "ROLE", "Subcontractor", null, "VIEW"),
      permissionChange("add", FOLDERS.designCoordination.path, "ROLE", "Design Consultant", null, "EDIT"),
      change({
        entity: "member",
        domain: "members",
        op: "remove",
        key: USERS.casey.email,
        before: { key: USERS.casey.email, email: USERS.casey.email, name: USERS.casey.name, roleKeys: [], projectAdmin: false, products: [] },
      }),
      change({ entity: "formTemplate", domain: "forms", op: "add", key: "punch walk", after: {} }),
    ],
    { dryRun: true },
  );
  assert.equal(fake.writes().length, 0, "no POST/PATCH/DELETE in a dry run");
  assert.deepEqual(results.map((r) => r.status), ["skipped", "skipped", "skipped", "skipped", "failed", "skipped", "skipped", "manual"]);
  assert.match(results[0].message, new RegExp(`^dry run: POST /data/v1/projects/b\\.${P}/folders — create "05 Closeout"`));
  assert.match(results[1].message, /^dry run: POST .*\{new folder \/Project Files\/05 Closeout\}\/permissions:batch-create/);
  assert.match(results[2].message, /^dry run: POST .*permissions:batch-create — Document Controller → View \+ Download on \/Project Files\/Commercial$/);
  assert.match(results[3].message, /^dry run: POST .*permissions:batch-update/);
  assert.match(results[5].message, /falls back to batch-create/);
  assert.match(results[6].message, new RegExp(`^dry run: DELETE /construction/admin/v1/projects/${P}/users/${USERS.casey.id}`));
  assert.equal(results[4].message, "Role 'Subcontractor' does not exist in this project");
});

test("member add, modify with merged roles, and refused self-removal", async (t) => {
  const fake = installed(t, hubFixture());
  const usersPath = `/construction/admin/v1/projects/${P}/users`;
  fake.on("POST", usersPath, (request) => json({ id: "aa11bb22-0000-4000-8000-000000000001", ...(request.body as object) }, 201));
  fake.on("PATCH", `${usersPath}/${USERS.dana.id}`, (request) => json({ id: USERS.dana.id, ...(request.body as object) }));
  // Read-back after the PATCH: Autodesk merged the roles instead of replacing them.
  fake.on(
    "GET",
    `${usersPath}/${USERS.dana.id}`,
    json({ id: USERS.dana.id, roleIds: [ROLES.estimator.id, ROLES.architect.id], roles: [] }),
  );
  fake.on("DELETE", `${usersPath}/${USERS.casey.id}`, { status: 204 });

  const member = (email: string, name: string, roleKeys: string[], companyKey: string) => ({
    key: email,
    email,
    name,
    roleKeys,
    companyKey,
    projectAdmin: false,
    products: [
      { key: "docs", access: "member" },
      { key: "build", access: "member" },
      { key: "capitalPlanning", access: "member" },
    ],
  });
  const dana = member(USERS.dana.email, USERS.dana.name, ["estimator"], "northwind construction");
  const results = await source().applyChanges(P, [
    change({
      entity: "member",
      domain: "members",
      op: "add",
      key: "jordan.lee@fabrikam.example",
      after: member("Jordan.Lee@fabrikam.example", "Jordan Lee", ["architect"], "fabrikam architects"),
    }),
    change({ entity: "member", domain: "members", op: "modify", key: USERS.dana.email, before: dana, after: { ...dana, roleKeys: ["architect"] } }),
    change({ entity: "member", domain: "members", op: "remove", key: USERS.casey.email, before: member(USERS.casey.email, USERS.casey.name, [], "") }),
    change({
      entity: "member",
      domain: "members",
      op: "remove",
      key: USERS.pat.email.toLowerCase(),
      before: member(USERS.pat.email, USERS.pat.name, [], ""),
    }),
  ]);
  assert.deepEqual(results.map((r) => r.status), ["applied", "manual", "applied", "failed"]);
  assert.match(results[0].message, /administrative emails suppressed/);
  assert.match(results[1].message, /Autodesk kept Estimator/);
  assert.match(results[1].message, /Project Admin > Members > Dana Cho/);
  assert.equal(results[3].message, "Change Lab will not remove the signed-in user from a project");

  const writes = fake.writes();
  assert.deepEqual(writes.map((w) => `${w.method} ${w.path}`), [
    `POST ${usersPath}`,
    `PATCH ${usersPath}/${USERS.dana.id}`,
    `DELETE ${usersPath}/${USERS.casey.id}`,
  ]);
  assert.deepEqual(writes[0].body, {
    email: "jordan.lee@fabrikam.example",
    companyId: COMPANIES.fabrikam.id,
    roleIds: [ROLES.architect.id],
    products: [
      { key: "build", access: "member" },
      { key: "docs", access: "member" },
      { key: "insight", access: "member" },
      { key: "projectAdministration", access: "none" },
    ],
    suppressAdministrativeEmails: true,
  });
  assert.deepEqual(writes[1].body, { roleIds: [ROLES.architect.id] }, "only the differing field is patched");
  assert.equal(writes[0].headers.region, "US");
});

test("ordering within a run: removed members, dry-run members and unknown product lists", async (t) => {
  const fake = installed(t, hubFixture());
  const usersPath = `/construction/admin/v1/projects/${P}/users`;
  fake.on("DELETE", `${usersPath}/${USERS.alex.id}`, { status: 204 });
  fake.on("PATCH", `${usersPath}/${USERS.dana.id}`, (request) => json({ id: USERS.dana.id, ...(request.body as object) }));
  allowPermissionWrites(fake, FOLDERS.commercial.urn);
  const person = (email: string, roleKeys: string[], products: Array<{ key: string; access: "member" }>) => ({
    key: email.toLowerCase(),
    email,
    name: email,
    roleKeys,
    projectAdmin: false,
    products,
  });

  // The member is removed first (domain order), then their USER grant: the
  // grant removal falls back to the row the folder still reports.
  const results = await source().applyChanges(P, [
    change({ entity: "member", domain: "members", op: "remove", key: USERS.alex.email, before: person(USERS.alex.email, ["architect"], []) }),
    change({
      entity: "member",
      domain: "members",
      op: "modify",
      key: USERS.dana.email,
      before: person(USERS.dana.email, ["estimator"], []),
      after: person(USERS.dana.email, ["estimator", "architect"], []),
    }),
    permissionChange("remove", FOLDERS.commercial.path, "USER", USERS.alex.email, "VIEW", null),
  ]);
  assert.deepEqual(results.map((r) => r.status), ["applied", "applied", "applied"]);
  const writes = fake.writes();
  assert.deepEqual(writes.map((w) => `${w.method} ${w.path}`), [
    `DELETE ${usersPath}/${USERS.alex.id}`,
    `PATCH ${usersPath}/${USERS.dana.id}`,
    `POST ${permissionsPath(FOLDERS.commercial.urn)}:batch-delete`,
  ]);
  assert.deepEqual(writes[1].body, { roleIds: [ROLES.architect.id, ROLES.estimator.id].sort() }, "an empty product list is never sent");
  assert.deepEqual(writes[2].body, [{ subjectId: USERS.alex.id, subjectType: "USER", autodeskId: USERS.alex.autodeskId }]);

  const dry = installed(t, hubFixture());
  const planned = await source().applyChanges(
    P,
    [
      change({ entity: "member", domain: "members", op: "add", key: "jordan.lee@fabrikam.example", after: person("jordan.lee@fabrikam.example", ["architect"], [{ key: "docs", access: "member" }]) }),
      permissionChange("add", FOLDERS.commercial.path, "USER", "jordan.lee@fabrikam.example", null, "VIEW"),
    ],
    { dryRun: true },
  );
  assert.deepEqual(planned.map((r) => r.status), ["skipped", "skipped"]);
  assert.equal(dry.writes().length, 0);
});

test("review workflow add resolves candidates to the target project's ids", async (t) => {
  const fake = installed(t, hubFixture());
  fake.on("POST", `/construction/reviews/v1/projects/${P}/workflows`, (request) =>
    json({ id: "9e609369-e950-4097-b7d3-e6cf1c3c5419", status: "ACTIVE", ...(request.body as object) }, 201),
  );
  const workflow: ReviewWorkflow = {
    key: "design review",
    name: "Design Review",
    status: "ACTIVE",
    initiators: { roles: ["architect"], users: [], companies: [] },
    steps: [
      {
        order: 1,
        name: "Consultant review",
        type: "REVIEWER",
        durationDays: 7,
        candidates: { roles: ["design consultant"], users: [USERS.alex.email], companies: [] },
      },
      {
        order: 2,
        name: "Owner Approval",
        type: "APPROVER",
        durationDays: 5,
        candidates: { roles: ["project manager"], users: [], companies: ["contoso mechanical"] },
        options: { dueDateType: "WORKDAY" },
      },
    ],
    options: { copyFilesOptions: { enabled: true, allowOverride: true, folderPath: "/Project Files/01 Shared" } },
  };
  const results = await source().applyChanges(P, [
    change({ entity: "reviewWorkflow", domain: "reviews", op: "add", key: "design review", after: workflow }),
    change({
      entity: "reviewWorkflow",
      domain: "reviews",
      op: "add",
      key: "drawing approval",
      after: { ...workflow, key: "drawing approval", name: "Drawing Approval" },
    }),
  ]);
  assert.deepEqual(results.map((r) => r.status), ["applied", "failed"]);
  assert.match(results[1].message, /already exists here \(ACTIVE\) with different steps/);
  const [post] = fake.writes();
  assert.equal(post.path, `/construction/reviews/v1/projects/${P}/workflows`);
  assert.deepEqual(post.body, {
    name: "Design Review",
    steps: [
      { name: "Initiator", type: "INITIATOR", candidates: { users: [], roles: [{ autodeskId: ROLES.architect.group }], companies: [] } },
      {
        name: "Consultant review",
        type: "REVIEWER",
        duration: 7,
        candidates: { users: [{ autodeskId: USERS.alex.autodeskId }], roles: [{ autodeskId: ROLES.designConsultant.group }], companies: [] },
      },
      {
        name: "Owner Approval",
        type: "APPROVER",
        duration: 5,
        dueDateType: "WORKDAY",
        candidates: { users: [], roles: [{ autodeskId: ROLES.projectManager.group }], companies: [{ autodeskId: COMPANIES.contoso.group }] },
      },
    ],
    copyFilesOptions: { enabled: true, allowOverride: true, folderUrn: FOLDERS.shared.urn },
  });
});

test("submittal manager mappings: pre-flight, idempotency, in-use check", async (t) => {
  const fake = installed(t, hubFixture());
  const S = `/construction/submittals/v2/projects/${P}`;
  fake.on("POST", `${S}/settings/mappings`, (request) => json({ id: "new-mapping", ...(request.body as object) }, 201));
  fake.on("GET", `${S}/items`, json({ results: [], pagination: { limit: 1, offset: 0, totalResults: 0 } }));
  fake.on("DELETE", `${S}/settings/mappings/eeb77e82-931a-4434-a423-b1bdef156632`, { status: 204 });
  const mapping = (subjectType: "ROLE" | "USER" | "COMPANY", subjectKey: string, subjectName: string) => ({
    key: `${subjectType}|${subjectKey}`,
    subjectType,
    subjectKey,
    subjectName,
  });
  const results = await source().applyChanges(P, [
    change({ entity: "submittalManager", domain: "submittals", op: "add", key: "ROLE|document controller", after: mapping("ROLE", "document controller", "Document Controller") }),
    change({ entity: "submittalManager", domain: "submittals", op: "remove", key: "ROLE|project manager", before: mapping("ROLE", "project manager", "Project Manager") }),
    change({ entity: "submittalManager", domain: "submittals", op: "add", key: "ROLE|project manager", after: mapping("ROLE", "project manager", "Project Manager") }),
  ]);
  assert.deepEqual(results.map((r) => r.status), ["applied", "applied", "noop"]);
  const writes = fake.writes();
  assert.deepEqual(writes.map((w) => `${w.method} ${w.path}`), [
    `POST ${S}/settings/mappings`,
    `DELETE ${S}/settings/mappings/eeb77e82-931a-4434-a423-b1bdef156632`,
  ]);
  assert.deepEqual(writes[0].body, { userType: "3", autodeskId: ROLES.documentController.group, submittalsRole: "1" });

  const nonAdmin = installed(t, hubFixture());
  nonAdmin.on("GET", `${S}/users/me`, json({ id: "X", roles: ["2"], permittedActions: [] }));
  const [refused] = await source().applyChanges(P, [
    change({ entity: "submittalManager", domain: "submittals", op: "add", key: "ROLE|estimator", after: mapping("ROLE", "estimator", "Estimator") }),
  ]);
  assert.equal(refused.status, "failed");
  assert.match(refused.message, /not a Submittals administrator/);
  assert.equal(nonAdmin.writes().length, 0);
});

test("BIM 360 or inactive targets get no writes", async (t) => {
  const fake = installed(t, hubFixture({ platform: "bim360" }));
  const results = await source().applyChanges(P, [
    permissionChange("add", FOLDERS.commercial.path, "ROLE", "Document Controller", null, "VIEW"),
    folderAdd("/Project Files/05 Closeout"),
  ]);
  assert.ok(results.every((r) => r.status === "failed" && /writes only to Forma \(ACC\) projects/.test(r.message)));
  assert.equal(fake.writes().length, 0);

  const archived = installed(t, hubFixture());
  archived.on("GET", `/construction/admin/v1/projects/${P}`, json(adminProject({ status: "archived" })));
  const [blocked] = await source().applyChanges(P, [folderAdd("/Project Files/05 Closeout")]);
  assert.match(blocked.message, /is archived, not active/);
  assert.equal(archived.writes().length, 0);
});

test("no code path deletes folders or projects", async (t) => {
  const fake = installed(t, hubFixture());
  fake.on("DELETE", `/construction/admin/v1/projects/${P}/users/${USERS.casey.id}`, { status: 204 });
  await source().applyChanges(P, [
    change({
      entity: "folder",
      domain: "folders",
      op: "remove",
      key: "/project files/commercial",
      before: { key: "/project files/commercial", path: "/Project Files/Commercial", name: "Commercial", parentKey: "/project files" },
    }),
    change({ entity: "folder", domain: "folders", op: "modify", key: "/project files/02 wip", before: {}, after: {} }),
    change({ entity: "project", domain: "project", op: "remove", key: "project", before: {} }),
    change({ entity: "location", domain: "locations", op: "remove", key: "/building a", before: { path: "/Building A" } }),
    change({ entity: "assetCategory", domain: "assets", op: "remove", key: "/mechanical", before: {} }),
    change({
      entity: "member",
      domain: "members",
      op: "remove",
      key: USERS.casey.email,
      before: { key: USERS.casey.email, email: USERS.casey.email, name: "Casey", roleKeys: [], projectAdmin: false, products: [] },
    }),
  ]);
  for (const call of fake.writes()) {
    assert.ok(!/^\/(data|project)\/v1\//.test(call.path) || call.method === "POST", `${call.method} ${call.path} touches folders`);
    assert.ok(!/\/projects\/[^/]+$/.test(call.path) || call.method !== "DELETE", `${call.method} ${call.path} deletes a project`);
  }
  assert.deepEqual(fake.writes().map((w) => w.method), ["DELETE"]);
  assert.match(fake.writes()[0].path, /\/users\//);

  // And statically: the only DELETE requests in the live write path are a
  // project member and a submittal manager mapping; nothing PATCHes folders.
  const roots = ["src/lib/aps", "src/lib/sources/live"];
  const deletes: string[] = [];
  for (const root of roots) {
    for (const file of readdirSync(root)) {
      if (!file.endsWith(".ts")) continue;
      const text = readFileSync(path.join(root, file), "utf8");
      for (const match of text.matchAll(/method: "(DELETE|PATCH)"/g)) deletes.push(`${file}:${match[1]}`);
      if (file === "dm.ts") assert.ok(!/hidden:\s*true[^;]*body|method: "PATCH"/.test(text), "dm.ts never PATCHes folders");
    }
  }
  assert.deepEqual(deletes.sort(), ["admin.ts:DELETE", "admin.ts:PATCH", "submittals.ts:DELETE"]);
});

test("asset and location creates resolve their parents", async (t) => {
  const fake = installed(t, hubFixture());
  fake.on("POST", `/construction/assets/v1/projects/${P}/categories`, (request) => json({ id: "13", ...(request.body as object) }, 201));
  fake.on("POST", `/construction/locations/v2/projects/${P}/trees/default/nodes`, (request) => json({ id: "n3", ...(request.body as object) }, 201));
  fake.on("POST", `/construction/assets/v1/projects/${P}/status-step-sets`, (request) => json({ id: "set2", ...(request.body as object) }, 201));
  const results = await source().applyChanges(P, [
    change({ entity: "assetCategory", domain: "assets", op: "add", key: "/mechanical/pump", after: { key: "/mechanical/pump", name: "Pump", parentKey: "/mechanical" } }),
    change({ entity: "location", domain: "locations", op: "add", key: "/building a/level 2", after: { key: "/building a/level 2", name: "Level 2", path: "/Building A/Level 2", parentKey: "/building a" } }),
    change({ entity: "assetStatusSet", domain: "assets", op: "add", key: "commissioning", after: { key: "commissioning", name: "Commissioning", statuses: ["Planned", "Done"] } }),
    change({ entity: "assetCategory", domain: "assets", op: "add", key: "/mechanical/ahu", after: { key: "/mechanical/ahu", name: "AHU", parentKey: "/mechanical" } }),
  ]);
  assert.deepEqual(results.map((r) => r.status), ["applied", "applied", "applied", "noop"]);
  const writes = fake.writes();
  assert.deepEqual(writes[0].body, { name: "Pump", parentId: "10" });
  assert.deepEqual(writes[1].body, { parentId: "n1", name: "Level 2", type: "Area" });
  assert.equal(writes[1].url.searchParams.get("targetNodeId"), "n11");
  assert.equal(writes[1].url.searchParams.get("insertOption"), "After");
  assert.deepEqual(writes[2].body, { name: "Commissioning", values: [{ label: "Planned" }, { label: "Done" }] });
});

test("pacing spaces requests in a rate-limit group and every request is counted", async (t) => {
  const fake = installed(t, hubFixture());
  const { createApsClient } = await import("../src/lib/aps/admin");
  setApsPacing(true);
  t.after(() => setApsPacing(false));
  const client = createApsClient({ accessToken: "test-token" });
  const started = Date.now();
  // permissions.read is 100 rpm: starts are at least 300 ms apart (twice the average rate).
  for (let index = 0; index < 3; index++) await client.request("permissions.read", permissionsPath(FOLDERS.projectFiles.urn));
  assert.ok(Date.now() - started >= 590, `3 paced requests took ${Date.now() - started} ms`);
  assert.equal(client.requests, 3);
  assert.equal(fake.calls.length, 3);
});

// ---------------------------------------------------------------------------
// Support levels
// ---------------------------------------------------------------------------

test("supportFor follows the research", () => {
  const perm = permissionChange("add", "/Project Files", "ROLE", "Architect", null, "VIEW");
  assert.equal(supportFor(perm), "api");
  assert.equal(supportFor(permissionChange("remove", "/Project Files", "USER", "a@b.example", "VIEW", null)), "api");
  assert.equal(supportFor(permissionChange("add", "/Project Files", "GROUP", "Everyone", null, "VIEW")), "manual");
  assert.equal(supportFor(folderAdd("/Project Files/X")), "api");
  assert.equal(supportFor(change({ entity: "folder", domain: "folders", op: "remove", key: "/x" })), "manual");
  const m = { key: "a@b.example", email: "a@b.example", name: "A", roleKeys: ["architect", "estimator"], projectAdmin: false, products: [] };
  assert.equal(supportFor(change({ entity: "member", domain: "members", op: "add", key: m.key, after: m })), "api");
  assert.equal(supportFor(change({ entity: "member", domain: "members", op: "remove", key: m.key, before: m })), "api");
  assert.equal(
    supportFor(change({ entity: "member", domain: "members", op: "modify", key: m.key, before: m, after: { ...m, roleKeys: [...m.roleKeys, "bim manager"] } })),
    "api",
  );
  assert.equal(
    supportFor(change({ entity: "member", domain: "members", op: "modify", key: m.key, before: m, after: { ...m, roleKeys: ["architect"] } })),
    "needs_validation",
  );
  assert.equal(supportFor(change({ entity: "reviewWorkflow", domain: "reviews", op: "add", key: "x" })), "api");
  assert.equal(supportFor(change({ entity: "reviewWorkflow", domain: "reviews", op: "modify", key: "x" })), "manual");
  assert.equal(supportFor(change({ entity: "reviewWorkflow", domain: "reviews", op: "remove", key: "x" })), "manual");
  assert.equal(supportFor(change({ entity: "submittalManager", domain: "submittals", op: "add", key: "ROLE|x" })), "needs_validation");
  assert.equal(supportFor(change({ entity: "submittalManager", domain: "submittals", op: "remove", key: "ROLE|x" })), "needs_validation");
  for (const entity of ["assetCategory", "assetCustomAttribute", "assetStatusSet", "location"] as const) {
    assert.equal(supportFor(change({ entity, domain: entity === "location" ? "locations" : "assets", op: "add", key: "x" })), "needs_validation");
    assert.equal(supportFor(change({ entity, domain: entity === "location" ? "locations" : "assets", op: "modify", key: "x" })), "manual");
  }
  for (const entity of ["formTemplate", "issueType", "issueCustomAttribute", "issueRootCauses", "submittalItemType", "dataSchema", "role", "company", "project"] as const) {
    assert.equal(supportFor(change({ entity, domain: "forms", op: "add", key: "x" })), "manual", entity);
  }
  assert.ok(SUPPORT_NOTES.every((note) => note.summary && note.source), "every note explains itself and cites research");
  assert.ok(SUPPORT_NOTES.filter((note) => note.support === "manual").every((note) => note.manualStep), "manual notes say where");
});

// ---------------------------------------------------------------------------
// Projects
// ---------------------------------------------------------------------------

test("listProjects maps summaries, adds templates on request and flags sandboxes", async (t) => {
  const fake = installed(t, hubFixture());
  const path = `/construction/admin/v1/accounts/${HUB_ID}/projects`;
  fake.on("GET", path, (request) => {
    if (request.url.searchParams.get("filter[classification]") === "template") {
      return json({
        pagination: { limit: 200, offset: 0, totalResults: 1 },
        results: [adminProject({ id: "t-1", name: "2026 Standard Project Template", type: "Template Project", classification: "template" })],
      });
    }
    return json({
      pagination: { limit: 200, offset: 0, totalResults: 2 },
      results: [adminProject(), adminProject({ id: "s-1", name: "[Change Lab] Permissions 2027", status: "active" })],
    });
  });
  const live = source();
  assert.equal(live.workspace, "live");
  assert.equal(live.label, "Northwind Builders");
  const projects = await live.listProjects({ includeTemplates: true });
  assert.deepEqual(projects.map((p) => [p.name, p.classification, p.isSandbox ?? false]), [
    ["[Change Lab] Permissions 2027", "production", true],
    ["2026 Standard Project Template", "template", false],
    ["Harbor Point Tower", "production", false],
  ]);
  assert.equal((await live.listProjects()).length, 2);
  assert.equal(await live.getProject("b.missing-project"), null);
  assert.equal((await live.getProject(`b.${P}`))?.name, "Harbor Point Tower");
});

test("createProject posts from a template, polls the project, then adds the creator as admin", async (t) => {
  const fake = installed(t, hubFixture());
  const NEW = "3e354e66-ac8b-41dd-9bc1-93fc182c25dd";
  fake.on("GET", "/construction/admin/v1/projects/t-1", json(adminProject({ id: "t-1", classification: "template" })));
  fake.on("POST", `/construction/admin/v1/accounts/${HUB_ID}/projects`, (request) =>
    json(
      {
        ...(request.body as object),
        id: NEW,
        status: "pending",
        jobId: "5d3bc131-c0dc-4222-9a2a-351363f437fa",
        products: [{ key: "docs", status: "activating" }, { key: "build", status: "activating" }],
      },
      202,
    ),
  );
  let polls = 0;
  fake.on("GET", `/construction/admin/v1/projects/${NEW}`, () => {
    polls++;
    return polls < 2
      ? json(adminProject({ id: NEW, name: "[Change Lab] Sandbox", status: "pending", products: [{ key: "docs", status: "activating" }] }))
      : json(adminProject({ id: NEW, name: "[Change Lab] Sandbox", status: "active" }));
  });
  fake.on("GET", "/userinfo", json({ sub: USERS.pat.autodeskId, email: USERS.pat.email, name: USERS.pat.name }));
  fake.on("GET", `/construction/admin/v1/projects/${NEW}/users`, json({ pagination: { totalResults: 0 }, results: [] }));
  fake.on("POST", `/construction/admin/v1/projects/${NEW}/users`, (request) => json({ id: "u-1", ...(request.body as object) }, 201));

  const summary = await source().createProject({ name: "[Change Lab] Sandbox", templateProjectId: "b.t-1" });
  assert.equal(summary.id, NEW);
  assert.equal(summary.status, "active");
  assert.equal(summary.isSandbox, true);
  assert.equal(polls, 2);
  const writes = fake.writes();
  assert.deepEqual(writes.map((w) => `${w.method} ${w.path}`), [
    `POST /construction/admin/v1/accounts/${HUB_ID}/projects`,
    `POST /construction/admin/v1/projects/${NEW}/users`,
  ]);
  assert.deepEqual(writes[0].body, { name: "[Change Lab] Sandbox", type: "Demonstration Project", template: { projectId: "t-1" } });
  const added = writes[1].body as { email: string; suppressAdministrativeEmails: boolean; products: Array<{ key: string; access: string }> };
  assert.equal(added.email, USERS.pat.email);
  assert.equal(added.suppressAdministrativeEmails, true);
  assert.ok(added.products.every((p) => p.access === "administrator"));
  assert.ok(added.products.some((p) => p.key === "projectAdministration") && added.products.some((p) => p.key === "insight"));
});

test("live project reads and writes reject another hub before touching project domains", async (t) => {
  const fake = installed(t, hubFixture());
  fake.on("GET", `/construction/admin/v1/projects/${P}`, json(adminProject({ accountId: "another-hub" })));
  await assert.rejects(source().getProject(P), /configured hub/);
  await assert.rejects(source().capture(P, { domains: ALL_DOMAINS }), /configured hub/);
  await assert.rejects(source().applyChanges(P, [folderAdd("/Project Files/Blocked")]), /configured hub/);
  await assert.rejects(source().createProject({ name: "[Change Lab] Blocked", templateProjectId: P }), /configured hub/);
  assert.equal(fake.writes().length, 0);
  assert.ok(fake.calls.every((request) => request.path === `/construction/admin/v1/projects/${P}`));
});

test("live project hub verification fails closed when Autodesk omits the account id", async (t) => {
  const fake = installed(t, hubFixture());
  fake.on("GET", `/construction/admin/v1/projects/${P}`, json(adminProject({ accountId: undefined })));
  await assert.rejects(source().applyChanges(P, [folderAdd("/Project Files/Blocked")]), /hub could not be verified/);
  assert.equal(fake.writes().length, 0);
});

test("APS bearer tokens are never sent to foreign or insecure pagination origins", async (t) => {
  const fake = installed(t, hubFixture());
  const { apsFetch } = await import("../src/lib/aps/client");
  for (const url of ["https://example.invalid/next", "http://developer.api.autodesk.com/next", "https://developer.api.autodesk.com.evil.invalid/next"]) {
    await assert.rejects(apsFetch({ accessToken: "test-token" }, url), /permitted Autodesk origins/);
  }
  assert.equal(fake.calls.length, 0);
});

test("APS writes are sent exactly once even after 429 or 503 responses", async (t) => {
  const fake = installed(t, hubFixture());
  const { apsFetch } = await import("../src/lib/aps/client");
  for (const method of ["POST", "PATCH", "DELETE"]) {
    for (const status of [429, 503]) {
      const path = `/write-test/${method}/${status}`;
      fake.on(method, path, json({ detail: "Injected failure" }, status));
      await assert.rejects(apsFetch({ accessToken: "test-token" }, path, { method, body: {} }), new RegExp(String(status)));
      assert.equal(fake.calls.filter((call) => call.method === method && call.path === path).length, 1);
    }
  }
  assert.equal(fake.writes().length, 6);
});
