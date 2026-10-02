import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";

// The source half of this file uses the store; it must open an in-memory
// database. Static imports are hoisted, so the store-backed modules are loaded
// with a dynamic import() below, after this line has run.
process.env.CHANGE_LAB_DB_FILE = ":memory:";

import {
  buildDemoHub,
  DEMO_DRIFT_PROJECTS,
  DEMO_ENTERPRISE_NAMES,
  DEMO_HUB_NAME,
  DEMO_PILOT_NAMES,
  DEMO_PROJECT_GROUPS,
  DEMO_REFERENCE_DATE,
  DEMO_TAKEOFF_PILOT_NAME,
  DEMO_TEMPLATE_NAMES,
  DEMO_WAVE1_NAMES,
  demoProjectIdByName,
} from "../src/lib/sources/demo/hub";
import { recomputeInheritance } from "../src/lib/engine/inheritance";
import { changeId, folderKey, normalizeKey, permissionKey, subjectKeyFor } from "../src/lib/model/keys";
import { ALL_DOMAINS } from "../src/lib/model/model";
import { LEVEL_ACTIONS, levelFromActions, normalizeActions, type PermissionLevel } from "../src/lib/model/permissions";
import type {
  Change,
  ChangeSupport,
  ConfigModel,
  FolderNode,
  FolderPermission,
  Member,
  ReviewWorkflow,
  SubjectType,
} from "../src/lib/model/types";
import type { HubSource } from "../src/lib/sources/types";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

const hub = buildDemoHub();
const byName = new Map(hub.projects.map((project) => [project.summary.name, project]));

function model(name: string): ConfigModel {
  const project = byName.get(name);
  assert.ok(project, `project ${name} exists`);
  return project.model;
}

function folderPaths(m: ConfigModel): string[] {
  return m.folders.map((folder) => folder.path);
}

function explicitRows(m: ConfigModel): FolderPermission[] {
  return m.permissions.filter((row) => row.actions.length > 0);
}

/** "path|TYPE|subject|LEVEL" for every explicit grant, sorted. */
function grantSet(m: ConfigModel): string[] {
  return explicitRows(m)
    .map((row) => `${row.folderPath}|${row.subjectType}|${row.subjectName}|${levelFromActions(row.actions)}`)
    .sort();
}

/** Drops ids so models from different projects compare on content. */
function withoutIds(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(withoutIds);
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value)) {
      if (key === "id" || key === "subjectId" || key === "autodeskId") continue;
      out[key] = withoutIds(item);
    }
    return out;
  }
  return value;
}

const STANDARD_FOLDERS = [
  "/Project Files",
  "/Project Files/01 Shared",
  "/Project Files/02 WIP",
  "/Project Files/02 WIP/Architecture",
  "/Project Files/02 WIP/Structure",
  "/Project Files/02 WIP/MEP",
  "/Project Files/03 Published",
  "/Project Files/04 Archive",
  "/Project Files/Commercial",
  "/Project Files/Commercial/Contracts",
  "/Project Files/Commercial/Change Orders",
  "/Project Files/Owner Confidential",
  "/Project Files/Design Coordination",
  "/Project Files/Subcontractors",
  "/Project Files/Subcontractors/Mechanical",
  "/Project Files/Subcontractors/Electrical",
  "/Project Files/Subcontractors/Drywall",
  "/Project Files/Trade Partners",
  "/Project Files/Safety",
  "/Plans",
  "/Plans/Issued for Construction",
  "/Plans/Superseded",
];

const STANDARD_GRANTS = [
  "/Project Files|ROLE|Project Manager|MANAGE",
  "/Project Files|ROLE|Document Controller|MANAGE",
  "/Project Files/01 Shared|GROUP|Everyone|VIEW_DOWNLOAD",
  "/Project Files/01 Shared|ROLE|Design Consultant|VIEW_DOWNLOAD_UPLOAD",
  "/Project Files/02 WIP|ROLE|Architect|EDIT",
  "/Project Files/02 WIP|ROLE|Design Consultant|EDIT",
  "/Project Files/02 WIP|ROLE|BIM Manager|EDIT",
  "/Project Files/02 WIP|COMPANY|Northwind Construction|VIEW_DOWNLOAD",
  "/Project Files/03 Published|GROUP|Everyone|VIEW_DOWNLOAD",
  "/Project Files/Commercial|ROLE|Estimator|EDIT",
  "/Project Files/Commercial|ROLE|Executive|VIEW_DOWNLOAD",
  "/Project Files/Commercial|ROLE|Subcontractor|VIEW_DOWNLOAD",
  "/Project Files/Owner Confidential|COMPANY|Tailspin Development|EDIT",
  "/Project Files/Owner Confidential|ROLE|Executive|VIEW",
  "/Project Files/Design Coordination|ROLE|Architect|VIEW_DOWNLOAD",
  "/Project Files/Design Coordination|ROLE|Design Consultant|EDIT",
  "/Project Files/Design Coordination|ROLE|BIM Manager|MANAGE",
  "/Project Files/Subcontractors|ROLE|Subcontractor|VIEW",
  "/Project Files/Subcontractors/Mechanical|COMPANY|Contoso Mechanical|EDIT",
  "/Project Files/Subcontractors/Electrical|COMPANY|Litware Electrical|EDIT",
  "/Project Files/Subcontractors/Drywall|COMPANY|Woodgrove Interiors|EDIT",
  "/Project Files/Trade Partners|ROLE|Subcontractor|VIEW_DOWNLOAD_UPLOAD",
  "/Project Files/Safety|ROLE|Safety Manager|MANAGE",
  "/Project Files/Safety|GROUP|Everyone|VIEW_DOWNLOAD",
  "/Plans|GROUP|Everyone|VIEW_DOWNLOAD",
  "/Plans|ROLE|Document Controller|MANAGE",
].sort();

const ROLES = [
  "Project Manager",
  "Project Engineer",
  "Superintendent",
  "Architect",
  "Design Consultant",
  "Subcontractor",
  "Owner Representative",
  "Executive",
  "BIM Manager",
  "Document Controller",
  "Safety Manager",
  "Estimator",
];

const productions = hub.projects.filter((project) => project.summary.classification === "production");
const templates = hub.projects.filter((project) => project.summary.classification === "template");

// ---------------------------------------------------------------------------
// Generator
// ---------------------------------------------------------------------------

describe("demo hub generator", () => {
  test("3 templates and 47 production projects in the named groups", () => {
    assert.equal(hub.hubName, DEMO_HUB_NAME);
    assert.equal(hub.hubName, "Northwind Builders (Demo)");
    assert.equal(hub.projects.length, 50);
    assert.deepEqual(templates.map((project) => project.summary.name), [...DEMO_TEMPLATE_NAMES]);
    assert.deepEqual(DEMO_TEMPLATE_NAMES, [
      "2026 Standard Project Template",
      "2025 Legacy Project Template",
      "Healthcare Project Template",
    ]);
    assert.equal(DEMO_TEMPLATE_NAMES.standard, "2026 Standard Project Template");
    assert.equal(productions.length, 47);

    assert.equal(DEMO_PROJECT_GROUPS.pilots.length, 2);
    assert.equal(DEMO_PROJECT_GROUPS.wave1.length, 20);
    assert.equal(DEMO_PROJECT_GROUPS.enterprise.length, 24);
    assert.deepEqual(DEMO_PILOT_NAMES, ["Harbor Point Tower", "Riverside Medical Center"]);
    assert.ok(DEMO_WAVE1_NAMES.includes("Cedar Ridge Elementary"));
    for (const name of ["Lakeside Logistics Hub", "Summit Data Center", "Old Mill Lofts", "Bayview Clinic"]) {
      assert.ok(DEMO_ENTERPRISE_NAMES.includes(name), name);
    }

    // Groups are ids, in name order; together with the takeoff pilot they are every production project.
    assert.deepEqual(DEMO_PROJECT_GROUPS.pilots, DEMO_PILOT_NAMES.map(demoProjectIdByName));
    assert.deepEqual(DEMO_PROJECT_GROUPS.wave1, DEMO_WAVE1_NAMES.map(demoProjectIdByName));
    assert.deepEqual(DEMO_PROJECT_GROUPS.enterprise, DEMO_ENTERPRISE_NAMES.map(demoProjectIdByName));
    const grouped = [...DEMO_PROJECT_GROUPS.pilots, ...DEMO_PROJECT_GROUPS.wave1, ...DEMO_PROJECT_GROUPS.enterprise];
    const takeoffPilot = demoProjectIdByName(DEMO_TAKEOFF_PILOT_NAME);
    assert.ok(!grouped.includes(takeoffPilot), "Riverside Takeoff Pilot is in no rollout group");
    assert.deepEqual(new Set([...grouped, takeoffPilot]), new Set(productions.map((project) => project.summary.id)));
  });

  test("ids are UUID-shaped, unique, and derived from the name", () => {
    const ids = hub.projects.map((project) => project.summary.id);
    assert.equal(new Set(ids).size, ids.length);
    for (const project of hub.projects) {
      assert.match(project.summary.id, UUID);
      assert.equal(project.summary.id, demoProjectIdByName(project.summary.name));
      assert.equal(project.model.source.projectId, project.summary.id);
      assert.equal(project.model.source.workspace, "demo");
      assert.equal(project.model.source.kind, project.summary.classification === "template" ? "template" : "project");
      assert.deepEqual(project.model.domains, ALL_DOMAINS);
      assert.equal(project.summary.memberCount, project.model.members.length);
      for (const folder of project.model.folders) assert.match(folder.id ?? "", /^urn:adsk\.wipprod:fs\.folder:co\.[\w-]{22}$/);
    }
    // Folder URNs differ per project, as in Forma.
    assert.notEqual(model("Harbor Point Tower").folders[0].id, model("Riverside Medical Center").folders[0].id);
  });

  test("deterministic: two builds are identical, dates come from the reference date", () => {
    assert.deepEqual(buildDemoHub(), hub);
    assert.deepEqual(buildDemoHub(DEMO_REFERENCE_DATE), hub);
    for (const project of hub.projects) {
      assert.equal(project.model.capturedAt, DEMO_REFERENCE_DATE);
      assert.ok(Date.parse(project.summary.createdAt ?? "") < Date.parse(DEMO_REFERENCE_DATE));
      assert.ok(Date.parse(project.summary.updatedAt ?? "") <= Date.parse(DEMO_REFERENCE_DATE));
    }
    const shifted = buildDemoHub("2027-01-01T00:00:00.000Z");
    assert.equal(shifted.projects[0].model.capturedAt, "2027-01-01T00:00:00.000Z");
    assert.deepEqual(shifted.projects[5].model.permissions, hub.projects[5].model.permissions);
  });

  test("companies and roles carry the documented names", () => {
    const standard = model("2026 Standard Project Template");
    assert.deepEqual(
      standard.companies.map((company) => `${company.name} (${company.trade})`),
      [
        "Northwind Construction (General Contractor)",
        "Fabrikam Architects (Architecture)",
        "Adatum Structural (Structural Engineering)",
        "Contoso Mechanical (HVAC Heating, Ventilating, & Air Conditioning)",
        "Litware Electrical (Electrical)",
        "Woodgrove Interiors (Finishes | Drywall)",
        "Tailspin Development (Owner)",
        "Proseware Commissioning (Commissioning)",
      ],
    );
    assert.deepEqual(standard.roles.map((role) => role.name), ROLES);
  });

  test("2026 template is exactly the standard folders and explicit permissions", () => {
    const standard = model("2026 Standard Project Template");
    assert.deepEqual(folderPaths(standard), STANDARD_FOLDERS);
    assert.deepEqual(grantSet(standard), STANDARD_GRANTS);
    assert.equal(standard.project?.classification, "template");
  });

  test("inheritedActions are filled the way recomputeInheritance computes them", () => {
    for (const project of hub.projects) {
      assert.deepEqual(recomputeInheritance(project.model).permissions, project.model.permissions, project.summary.name);
    }
    const harbor = model("Harbor Point Tower");
    const inherited = harbor.permissions.find(
      (row) => row.key === permissionKey(folderKey("/Project Files/01 Shared"), "ROLE", "project manager"),
    );
    assert.ok(inherited, "PM shows up on 01 Shared through inheritance");
    assert.deepEqual(inherited.actions, []);
    assert.deepEqual(inherited.inheritedActions, normalizeActions(LEVEL_ACTIONS.MANAGE));
  });

  test("templates: legacy lacks Trade Partners, Owner Confidential and Design Review; healthcare adds Infection Control", () => {
    const legacy = model("2025 Legacy Project Template");
    assert.ok(!folderPaths(legacy).includes("/Project Files/Trade Partners"));
    assert.ok(!folderPaths(legacy).includes("/Project Files/Owner Confidential"));
    assert.ok(folderPaths(legacy).includes("/Project Files/Old Drawings"));
    assert.ok(!legacy.reviews.workflows.some((workflow) => workflow.name === "Design Review"));
    assert.ok(legacy.reviews.workflows.some((workflow) => workflow.name === "Drawing Approval"));

    const healthcare = model("Healthcare Project Template");
    assert.deepEqual(folderPaths(healthcare).filter((path) => !STANDARD_FOLDERS.includes(path)), ["/Project Files/Infection Control"]);
    for (const path of STANDARD_FOLDERS) assert.ok(folderPaths(healthcare).includes(path), path);
  });

  test("pilots and wave 1 (except Cedar Ridge) are the clean 2026 standard", () => {
    const standard = model("2026 Standard Project Template");
    const clean = [...DEMO_PILOT_NAMES, ...DEMO_WAVE1_NAMES].filter((name) => name !== "Cedar Ridge Elementary");
    for (const name of clean) {
      const m = model(name);
      assert.deepEqual(folderPaths(m), STANDARD_FOLDERS, name);
      assert.deepEqual(grantSet(m), STANDARD_GRANTS, name);
      for (const domain of ["reviews", "submittals", "forms", "assets", "locations", "issues", "takeoff"] as const) {
        assert.deepEqual(withoutIds(m[domain]), withoutIds(standard[domain]), `${name} ${domain}`);
      }
      assert.equal(m.project?.classification, "production");
    }
  });

  test("Cedar Ridge Elementary has no /Project Files/Design Coordination", () => {
    const cedar = model("Cedar Ridge Elementary");
    assert.equal(DEMO_DRIFT_PROJECTS.missingDesignCoordination, "Cedar Ridge Elementary");
    assert.ok(!folderPaths(cedar).includes("/Project Files/Design Coordination"));
    assert.ok(!cedar.permissions.some((row) => row.folderPath === "/Project Files/Design Coordination"));
    assert.deepEqual(
      grantSet(cedar),
      STANDARD_GRANTS.filter((item) => !item.startsWith("/Project Files/Design Coordination|")),
    );
  });

  test("Lakeside Logistics Hub and Summit Data Center lack Design Review; every other production project has it", () => {
    for (const project of productions) {
      const has = project.model.reviews.workflows.some((workflow) => workflow.key === normalizeKey("Design Review"));
      const lacks = ["Lakeside Logistics Hub", "Summit Data Center"].includes(project.summary.name);
      assert.equal(has, !lacks, project.summary.name);
      assert.ok(project.model.reviews.workflows.some((workflow) => workflow.name === "Drawing Approval"));
    }
  });

  test("standard review workflows match the documented steps", () => {
    const workflows = new Map(model("Harbor Point Tower").reviews.workflows.map((workflow) => [workflow.name, workflow]));
    const drawing = workflows.get("Drawing Approval") as ReviewWorkflow;
    assert.deepEqual(drawing.initiators.roles, ["architect", "project manager", "document controller"]);
    assert.deepEqual(
      drawing.steps.map((step) => [step.order, step.name, step.type, step.durationDays, step.candidates.roles]),
      [
        [1, "Architect review", "REVIEWER", 5, ["architect", "design consultant"]],
        [2, "PM approval", "APPROVER", 3, ["project manager"]],
      ],
    );
    const design = workflows.get("Design Review") as ReviewWorkflow;
    assert.deepEqual(design.initiators.roles, ["design consultant", "architect"]);
    assert.deepEqual(
      design.steps.map((step) => [step.order, step.name, step.type, step.durationDays, step.candidates.roles]),
      [
        [1, "Consultant review", "REVIEWER", 7, ["design consultant"]],
        [2, "Owner Approval", "APPROVER", 5, ["owner representative"]],
      ],
    );
    const submittal = workflows.get("Submittal Package Review") as ReviewWorkflow;
    assert.deepEqual(submittal.initiators.roles, ["project engineer"]);
    assert.deepEqual(submittal.steps.map((step) => [step.type, step.durationDays, step.candidates.roles]), [["REVIEWER", 10, ["architect"]]]);
  });

  test("Old Mill Lofts has a direct USER permission on /Project Files/Commercial; nobody else has one", () => {
    for (const project of hub.projects) {
      const users = explicitRows(project.model).filter((row) => row.subjectType === "USER");
      if (project.summary.name !== "Old Mill Lofts") {
        assert.equal(users.length, 0, project.summary.name);
        continue;
      }
      assert.equal(users.length, 1);
      assert.equal(users[0].folderPath, "/Project Files/Commercial");
      assert.ok(project.model.members.some((member) => member.key === users[0].subjectKey), "the grantee is a member");
    }
  });

  test("Bayview Clinic is on the 2025 legacy folder set", () => {
    const bayview = model("Bayview Clinic");
    assert.deepEqual(folderPaths(bayview), folderPaths(model("2025 Legacy Project Template")));
    assert.deepEqual(grantSet(bayview), grantSet(model("2025 Legacy Project Template")));
    assert.ok(!folderPaths(bayview).includes("/Project Files/Trade Partners"));
    assert.ok(folderPaths(bayview).includes("/Project Files/Old Drawings"));
  });

  test("Riverside Takeoff Pilot is on the new Classifications schema; everyone else on the legacy one", () => {
    for (const project of hub.projects) {
      const takeoff = project.model.takeoff;
      const items = takeoff.dataSchema.find((entity) => entity.entity === "takeoff_items");
      assert.ok(items, project.summary.name);
      if (project.summary.name === DEMO_TAKEOFF_PILOT_NAME) {
        assert.deepEqual(takeoff.classificationSystems.map((system) => system.name), ["Forma Classifications"]);
        assert.deepEqual(takeoff.classificationSystems[0].fields, ["classification_id", "classification_system_id", "classification_code"]);
        assert.ok(!items.fields.includes("classification1_id"));
        assert.ok(!items.fields.includes("classification1_code"));
        assert.ok(items.fields.includes("classification_id"));
        assert.ok(items.fields.includes("classification_system_id"));
      } else {
        assert.deepEqual(takeoff.classificationSystems.map((system) => system.name), ["UniFormat 2010"]);
        assert.deepEqual(items.fields, ["id", "project_id", "package_id", "type_id", "name", "quantity", "unit", "classification1_id", "classification1_code"]);
      }
    }
  });

  test("every project has at least one member in every role, and 2 Northwind PM admins", () => {
    for (const project of hub.projects) {
      const { members, roles, companies } = project.model;
      const name = project.summary.name;
      for (const role of ROLES) {
        assert.ok(members.some((member) => member.roleKeys.includes(normalizeKey(role))), `${name}: ${role}`);
      }
      const admins = members.filter((member) => member.projectAdmin);
      assert.equal(admins.length, 2, name);
      for (const admin of admins) {
        assert.equal(admin.companyKey, "northwind construction");
        assert.deepEqual(admin.roleKeys, ["project manager"]);
        assert.equal(admin.products.find((product) => product.key === "projectAdministration")?.access, "administrator");
      }
      if (project.summary.classification === "production") {
        assert.ok(members.length >= 25 && members.length <= 40, `${name} has ${members.length} members`);
      }
      const emails = members.map((member) => member.email);
      assert.equal(new Set(emails).size, emails.length, `${name}: unique emails`);
      const roleKeys = new Set(roles.map((role) => role.key));
      const companyKeys = new Set(companies.map((company) => company.key));
      for (const member of members) {
        assert.match(member.email, /^[a-z.-]+@[a-z]+\.example$/);
        assert.equal(member.key, member.email);
        assert.notEqual(member.name, "Jordan Lee");
        assert.ok(companyKeys.has(member.companyKey ?? ""), `${name}: ${member.companyKey}`);
        for (const key of member.roleKeys) assert.ok(roleKeys.has(key), `${name}: ${key}`);
      }
    }
  });

  test("the seeded personas find a matching member in every project", () => {
    const personas: Array<[string, string]> = [
      ["northwind construction", "project manager"],
      ["fabrikam architects", "architect"],
      ["contoso mechanical", "subcontractor"],
      ["tailspin development", "owner representative"],
    ];
    for (const project of hub.projects) {
      for (const [company, role] of personas) {
        assert.ok(
          project.model.members.some((member) => member.companyKey === company && member.roleKeys.includes(role)),
          `${project.summary.name}: ${company} / ${role}`,
        );
      }
    }
  });

  test("product access follows company and role", () => {
    const access = (member: Member, key: string) => member.products.find((product) => product.key === key)?.access ?? "none";
    for (const project of hub.projects) {
      for (const member of project.model.members) {
        const company = member.companyKey;
        if (["contoso mechanical", "litware electrical", "woodgrove interiors", "proseware commissioning"].includes(company ?? "")) {
          assert.equal(access(member, "docs"), "member");
          assert.equal(access(member, "build"), "member");
          assert.equal(access(member, "cost"), "none");
        } else if (company === "tailspin development") {
          assert.equal(access(member, "docs"), "member");
          assert.equal(access(member, "insight"), "member");
          assert.equal(access(member, "build"), "none");
        } else if (company === "fabrikam architects" || company === "adatum structural") {
          assert.equal(access(member, "docs"), "member");
          assert.equal(access(member, "designCollaboration"), "member");
          assert.equal(access(member, "cost"), "none");
        } else {
          assert.equal(company, "northwind construction");
          assert.notEqual(access(member, "build"), "none");
          assert.notEqual(access(member, "docs"), "none");
          const costRole = member.roleKeys.includes("project manager") || member.roleKeys.includes("estimator");
          assert.equal(access(member, "cost") !== "none", costRole, `${member.name} cost`);
          if (member.roleKeys.includes("project manager")) assert.equal(access(member, "build"), "administrator");
        }
      }
    }
  });

  test("tool configuration matches the documented standard", () => {
    const m = model("Harbor Point Tower");
    assert.deepEqual(
      m.submittals.managerMappings.map((mapping) => [mapping.key, mapping.subjectName]),
      [["ROLE|project manager", "Project Manager"]],
    );
    assert.deepEqual(m.submittals.itemTypes.map((item) => item.title), ["Shop Drawings", "Product Data", "Samples", "Mock-ups", "Warranties"]);
    assert.deepEqual(m.submittals.settings, { customIdentifier: { enabled: true, sequenceType: "global" }, defaultReviewDays: 10 });
    assert.deepEqual(m.forms.templates.map((template) => template.name), ["Daily Report", "Safety Inspection", "Pre-Task Plan", "QA/QC Checklist", "Punch Walk"]);
    assert.deepEqual(m.assets.categories.map((category) => category.name), ["Mechanical", "AHU", "VAV Box", "Electrical", "Panelboard", "Plumbing", "Pump"]);
    assert.equal(m.assets.categories.find((category) => category.name === "AHU")?.parentKey, m.assets.categories[0].key);
    assert.deepEqual(m.assets.statusSets[0].statuses, ["Ordered", "Delivered", "Installed", "Commissioned"]);
    assert.deepEqual(m.assets.customAttributes.map((attribute) => [attribute.name, attribute.dataType, attribute.required]), [
      ["Manufacturer", "text", true],
      ["Warranty End", "date", false],
    ]);
    assert.deepEqual(m.locations.nodes.map((node) => node.path), [
      "/Building A",
      "/Building A/Level 1",
      "/Building A/Level 2",
      "/Building A/Level 3",
      "/Building A/Level 4",
      "/Building B",
      "/Building B/Level 1",
      "/Building B/Level 2",
      "/Site",
    ]);
    assert.deepEqual(m.issues.types.map((type) => type.title), ["Quality", "Safety", "Design", "Commissioning", "Punch List"]);
    const costImpact = m.issues.customAttributes.find((attribute) => attribute.name === "Cost Impact");
    assert.deepEqual([costImpact?.dataType, costImpact?.required, costImpact?.values], ["list", true, ["Yes", "No", "Unknown"]]);
    assert.ok(m.issues.customAttributes.some((attribute) => attribute.name === "Trade" && attribute.dataType === "list"));
    assert.deepEqual(m.issues.rootCauses, ["Design Error", "Coordination", "Workmanship", "Owner Change", "Unforeseen Condition"]);
    assert.deepEqual(
      m.takeoff.dataSchema.map((entity) => [entity.entity, entity.fields]),
      [
        ["takeoff_items", ["id", "project_id", "package_id", "type_id", "name", "quantity", "unit", "classification1_id", "classification1_code"]],
        ["takeoff_types", ["id", "name", "classification1_id"]],
        ["takeoff_packages", ["id", "name"]],
      ],
    );
  });
});

// ---------------------------------------------------------------------------
// DemoSource (store-backed)
// ---------------------------------------------------------------------------

function row(path: string, subjectType: SubjectType, subjectName: string, level: PermissionLevel, subject = subjectName): FolderPermission {
  const subjectKey = subjectKeyFor(subjectType, subject);
  return {
    key: permissionKey(folderKey(path), subjectType, subjectKey),
    folderKey: folderKey(path),
    folderPath: path,
    subjectType,
    subjectKey,
    subjectName,
    actions: normalizeActions(LEVEL_ACTIONS[level]),
    inheritedActions: [],
  };
}

function permissionChange(
  op: Change["op"],
  path: string,
  subjectType: SubjectType,
  subjectName: string,
  from: PermissionLevel | null,
  to: PermissionLevel | null,
): Change {
  const before = from ? row(path, subjectType, subjectName, from) : null;
  const afterRow = to ? row(path, subjectType, subjectName, to) : null;
  const key = (afterRow ?? before)?.key as string;
  return {
    id: changeId("permission", key),
    domain: "permissions",
    entity: "permission",
    op,
    key,
    label: `${subjectName} ${op} ${to ?? "none"} on ${path}`,
    group: "Permissions",
    before,
    after: afterRow,
    support: "api",
    reversible: true,
    risk: "medium",
  };
}

function entityChange(
  entity: Change["entity"],
  domain: Change["domain"],
  op: Change["op"],
  key: string,
  after: unknown,
  support: ChangeSupport,
  label: string,
): Change {
  return {
    id: changeId(entity, key),
    domain,
    entity,
    op,
    key,
    label,
    group: domain,
    before: null,
    after: op === "remove" ? null : after,
    ...(op === "remove" ? { before: after } : {}),
    support,
    reversible: true,
    risk: "low",
  };
}

function folderAdd(path: string): Change {
  const parts = path.split("/");
  const parent = parts.slice(0, -1).join("/");
  const node: FolderNode = { key: folderKey(path), path, name: parts[parts.length - 1], parentKey: folderKey(parent) };
  return entityChange("folder", "folders", "add", node.key, node, "api", `Folder ${path} added`);
}

describe("demo source", () => {
  let source: HubSource;
  let resetDemoHub: () => void;
  let closeDb: () => void;
  const harbor = demoProjectIdByName("Harbor Point Tower");
  const cedar = demoProjectIdByName("Cedar Ridge Elementary");
  const standardTemplate = demoProjectIdByName("2026 Standard Project Template");

  before(async () => {
    const demo = await import("../src/lib/sources/demo/index");
    const db = await import("../src/lib/db");
    source = demo.createDemoSource();
    resetDemoHub = demo.resetDemoHub;
    closeDb = db.closeDb;
    assert.equal(source.workspace, "demo");
    assert.equal(source.label, "Demo hub · Northwind Builders");
  });

  after(() => closeDb?.());

  test("seeds on first use; templates only when asked", async () => {
    const projects = await source.listProjects();
    assert.equal(projects.length, 47);
    assert.ok(projects.every((project) => project.classification === "production"));
    const all = await source.listProjects({ includeTemplates: true });
    assert.equal(all.length, 50);
    assert.deepEqual(all.slice(0, 3).map((project) => project.classification), ["template", "template", "template"]);
    assert.equal((await source.getProject(harbor))?.name, "Harbor Point Tower");
    assert.equal(await source.getProject("not-a-project"), null);
  });

  test("capture picks domains and stamps a fresh source", async () => {
    const result = await source.capture(harbor, { domains: ["folders", "permissions"] });
    assert.deepEqual(result.model.domains, ["folders", "permissions"]);
    assert.equal(result.model.members.length, 0);
    assert.equal(result.model.project, null);
    assert.deepEqual(result.model.source, { kind: "project", workspace: "demo", projectId: harbor, projectName: "Harbor Point Tower" });
    assert.notEqual(result.model.capturedAt, DEMO_REFERENCE_DATE);
    assert.equal(result.stats.folders, 22);
    assert.equal(result.stats.permissions, result.model.permissions.length);
    assert.ok(result.requests >= 22 * 2, `requests ${result.requests}`);
    assert.deepEqual(result.warnings, []);

    const template = await source.capture(standardTemplate, { domains: ALL_DOMAINS });
    assert.equal(template.model.source.kind, "template");
    assert.deepEqual(withoutIds(template.model.reviews), withoutIds(model("2026 Standard Project Template").reviews));

    const truncated = await source.capture(harbor, { domains: ["folders", "permissions"], maxFolders: 5 });
    assert.equal(truncated.model.folders.length, 5);
    assert.equal(truncated.warnings.length, 1);
    const kept = new Set(truncated.model.folders.map((folder) => folder.key));
    assert.ok(truncated.model.permissions.every((permission) => kept.has(permission.folderKey)));

    await assert.rejects(source.capture("not-a-project", { domains: ["folders"] }), /not in the demo hub/);
  });

  test("createProject from a template copies it under a new id; blank has roots, roles and companies only", async () => {
    const created = await source.createProject({ name: "Sandbox - 2027 Permissions", templateProjectId: standardTemplate });
    assert.equal(created.id, demoProjectIdByName("Sandbox - 2027 Permissions"));
    assert.equal(created.classification, "production");
    assert.equal(created.isSandbox, true);
    assert.ok((await source.listProjects()).some((project) => project.id === created.id));

    const copy = (await source.capture(created.id, { domains: ALL_DOMAINS })).model;
    const original = model("2026 Standard Project Template");
    assert.deepEqual(folderPaths(copy), folderPaths(original));
    assert.deepEqual(grantSet(copy), grantSet(original));
    assert.deepEqual(copy.members.map((member) => member.email), original.members.map((member) => member.email));
    assert.equal(copy.project?.name, "Sandbox - 2027 Permissions");
    assert.notEqual(copy.folders[0].id, original.folders[0].id, "folders get the new project's URNs");
    assert.equal(copy.permissions.find((permission) => permission.subjectType === "GROUP")?.subjectId, created.id);

    const blank = await source.createProject({ name: "Blank sandbox", type: "Office" });
    const empty = (await source.capture(blank.id, { domains: ALL_DOMAINS })).model;
    assert.deepEqual(folderPaths(empty), ["/Project Files", "/Plans"]);
    assert.equal(empty.roles.length, 12);
    assert.equal(empty.companies.length, 8);
    assert.equal(empty.members.length, 0);
    assert.equal(empty.permissions.length, 0);
    assert.equal(empty.project?.type, "Office");
    assert.equal(blank.memberCount, 0);

    await assert.rejects(source.createProject({ name: "blank sandbox" }), /already exists/);
    await assert.rejects(source.createProject({ name: "X", templateProjectId: "nope" }), /not in the demo hub/);
  });

  test("applyChanges: applied, then noop on the second run, persisted", async () => {
    const change = permissionChange("modify", "/Project Files/Design Coordination", "ROLE", "Architect", "VIEW_DOWNLOAD", "EDIT");
    const [first] = await source.applyChanges(harbor, [change]);
    assert.equal(first.status, "applied", first.message);
    assert.equal(first.changeId, change.id);
    assert.match(
      first.request ?? "",
      new RegExp(`^POST /bim360/docs/v1/projects/${harbor}/folders/urn:adsk\\.wipprod:fs\\.folder:co\\.[\\w-]+/permissions:batch-update$`),
    );

    const after = (await source.capture(harbor, { domains: ["permissions"] })).model;
    const written = after.permissions.find((permission) => permission.key === change.key);
    assert.equal(levelFromActions(written?.actions ?? []), "EDIT");
    assert.ok(written?.subjectId, "the target project's role id is stamped on the row");

    const [second] = await source.applyChanges(harbor, [change]);
    assert.equal(second.status, "noop", second.message);
  });

  test("applyChanges: a folder that doesn't exist fails with the folder path", async () => {
    const change = permissionChange("modify", "/Project Files/Design Coordination", "ROLE", "Architect", "VIEW_DOWNLOAD", "EDIT");
    const [result] = await source.applyChanges(cedar, [change]);
    assert.equal(result.status, "failed");
    assert.equal(result.message, "Folder /Project Files/Design Coordination not found in this project");
  });

  test("applyChanges: unresolvable roles, companies and parents fail; manual is reported, not applied", async () => {
    const memberAfter: Member = {
      key: "jordan.lee@globex.example",
      email: "jordan.lee@globex.example",
      name: "Jordan Lee",
      companyKey: "globex glazing",
      roleKeys: ["design consultant"],
      projectAdmin: false,
      products: [{ key: "docs", access: "member" }],
    };
    const workflow: ReviewWorkflow = {
      key: "commissioning review",
      name: "Commissioning Review",
      status: "ACTIVE",
      initiators: { roles: ["project engineer"], users: [], companies: [] },
      steps: [{ order: 1, name: "CxA review", type: "REVIEWER", durationDays: 5, candidates: { roles: ["commissioning agent"], users: [], companies: [] } }],
    };
    const changes: Change[] = [
      permissionChange("add", "/Project Files/01 Shared", "ROLE", "Commissioning Agent", null, "VIEW"),
      permissionChange("add", "/Project Files/01 Shared", "COMPANY", "Globex Glazing", null, "VIEW"),
      entityChange("role", "roles", "add", "commissioning agent", { key: "commissioning agent", name: "Commissioning Agent" }, "manual", "Role Commissioning Agent added"),
      folderAdd("/Project Files/Nope/Child"),
      entityChange("member", "members", "add", memberAfter.key, memberAfter, "api", "Jordan Lee added"),
      entityChange("reviewWorkflow", "reviews", "add", workflow.key, workflow, "needs_validation", "Review workflow added"),
      permissionChange("remove", "/Project Files/01 Shared", "ROLE", "Estimator", "VIEW", null),
    ];
    const results = await source.applyChanges(harbor, changes);
    assert.deepEqual(results.map((result) => result.changeId), changes.map((change) => change.id));
    assert.deepEqual(results.map((result) => result.status), ["failed", "failed", "manual", "failed", "failed", "failed", "noop"]);
    assert.equal(results[0].message, "Role 'Commissioning Agent' does not exist in this project");
    assert.equal(results[1].message, "Company 'Globex Glazing' does not exist in this project");
    assert.match(results[2].message, /^Apply in Forma: /);
    assert.equal(results[3].message, "Parent folder /Project Files/Nope not found in this project");
    assert.equal(results[4].message, "Company 'Globex Glazing' does not exist in this project");
    assert.equal(results[5].message, "Role 'Commissioning Agent' does not exist in this project");

    const after = (await source.capture(harbor, { domains: ["roles", "folders", "members", "reviews"] })).model;
    assert.ok(!after.roles.some((role) => role.key === "commissioning agent"), "manual changes are not applied");
    assert.ok(!after.members.some((member) => member.key === memberAfter.key));
    assert.ok(!after.reviews.workflows.some((item) => item.key === workflow.key));
  });

  test("applyChanges: sequential — a new folder, then a grant on it, then a member", async () => {
    const member: Member = {
      key: "jordan.lee@fabrikam.example",
      email: "jordan.lee@fabrikam.example",
      name: "Jordan Lee",
      companyKey: "fabrikam architects",
      roleKeys: ["design consultant"],
      projectAdmin: false,
      products: [{ key: "docs", access: "member" }, { key: "designCollaboration", access: "member" }],
    };
    const changes = [
      folderAdd("/Project Files/05 Closeout"),
      permissionChange("add", "/Project Files/05 Closeout", "ROLE", "Document Controller", null, "MANAGE"),
      entityChange("member", "members", "add", member.key, member, "api", "Jordan Lee added as Design Consultant"),
      entityChange("folder", "folders", "remove", folderKey("/Project Files/04 Archive"), { key: folderKey("/Project Files/04 Archive"), path: "/Project Files/04 Archive", name: "04 Archive", parentKey: folderKey("/Project Files") }, "manual", "Folder /Project Files/04 Archive removed"),
    ];
    const before = await source.getProject(harbor);
    const results = await source.applyChanges(harbor, changes);
    assert.deepEqual(results.map((result) => result.status), ["applied", "applied", "applied", "manual"], JSON.stringify(results));
    assert.equal(results[0].request, `POST /data/v1/projects/b.${harbor}/folders`);
    assert.match(results[1].request ?? "", /permissions:batch-create$/);
    assert.equal(results[2].request, `POST /construction/admin/v1/projects/${harbor}/users`);
    assert.match(results[3].message, /never deletes folders/);

    const after = (await source.capture(harbor, { domains: ["folders", "permissions", "members"] })).model;
    const paths = folderPaths(after);
    assert.ok(paths.includes("/Project Files/04 Archive"), "folders are never deleted");
    // Tree order: the new folder sits among /Project Files' children, before /Plans.
    assert.ok(paths.indexOf("/Project Files/05 Closeout") < paths.indexOf("/Plans"));
    assert.match(after.folders.find((folder) => folder.path === "/Project Files/05 Closeout")?.id ?? "", /^urn:adsk\.wipprod:fs\.folder:co\./);
    const grantRow = after.permissions.find((permission) => permission.key === changes[1].key);
    assert.equal(levelFromActions(grantRow?.actions ?? []), "MANAGE");
    assert.ok(after.members.some((item) => item.key === member.key && item.id));
    assert.equal((await source.getProject(harbor))?.memberCount, (before?.memberCount ?? 0) + 1);
  });

  test("dry run validates without writing", async () => {
    const change = permissionChange("modify", "/Project Files/Commercial", "ROLE", "Subcontractor", "VIEW_DOWNLOAD", "VIEW");
    const [result] = await source.applyChanges(harbor, [change], { dryRun: true });
    assert.equal(result.status, "skipped");
    const after = (await source.capture(harbor, { domains: ["permissions"] })).model;
    assert.equal(levelFromActions(after.permissions.find((permission) => permission.key === change.key)?.actions ?? []), "VIEW_DOWNLOAD");
  });

  test("unknown project: every change fails, nothing throws", async () => {
    const change = permissionChange("modify", "/Project Files/Commercial", "ROLE", "Subcontractor", "VIEW_DOWNLOAD", "VIEW");
    const results = await source.applyChanges("not-a-project", [change, change]);
    assert.deepEqual(results.map((result) => result.status), ["failed", "failed"]);
  });

  test("supportFor returns the change's support", () => {
    const change = permissionChange("modify", "/Project Files/Commercial", "ROLE", "Subcontractor", "VIEW_DOWNLOAD", "VIEW");
    assert.equal(source.supportFor(change), "api");
    assert.equal(source.supportFor({ ...change, support: "needs_validation" }), "needs_validation");
  });

  test("resetDemoHub regenerates the hub and drops created projects", async () => {
    resetDemoHub();
    const all = await source.listProjects({ includeTemplates: true });
    assert.equal(all.length, 50);
    assert.equal(await source.getProject(demoProjectIdByName("Blank sandbox")), null);
    const restored = (await source.capture(harbor, { domains: ALL_DOMAINS })).model;
    const original = model("Harbor Point Tower");
    assert.deepEqual(folderPaths(restored), folderPaths(original));
    assert.deepEqual(restored.permissions, original.permissions);
    assert.deepEqual(restored.members, original.members);
  });
});
