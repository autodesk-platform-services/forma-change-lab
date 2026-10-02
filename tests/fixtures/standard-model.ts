/**
 * Test fixture: the demo hub's "2026 Standard Project Template", built exactly
 * as docs/ARCHITECTURE.md › Demo hub specifies, plus the four library personas
 * and the "Riverside Takeoff Pilot" new-classifications variant.
 *
 * Built independently of src/lib/sources/demo so the engine tests pin the
 * standard itself: if the demo hub drifts from the spec, its own tests catch
 * it; if the library drifts from the standard, these do.
 */
import { emailKey, folderKey, joinPath, normalizeKey, parentPath, pathLineage, permissionKey, subjectKeyFor } from "../../src/lib/model/keys";
import { cloneModel, emptyModel } from "../../src/lib/model/model";
import { LEVEL_ACTIONS, normalizeActions, unionActions } from "../../src/lib/model/permissions";
import type {
  Company,
  ConfigModel,
  FolderNode,
  FolderPermission,
  Member,
  Persona,
  PermissionLevel,
  ProductAccess,
  ReviewStep,
  ReviewWorkflow,
  SubjectType,
} from "../../src/lib/model/types";
import { LIBRARY_PERSONAS } from "../../src/lib/engine/library";

export const STANDARD_TEMPLATE_NAME = "2026 Standard Project Template";
const CAPTURED_AT = "2026-09-30T08:00:00.000Z";

// ---------------------------------------------------------------------------
// Companies and roles
// ---------------------------------------------------------------------------

const COMPANIES: Array<[string, string]> = [
  ["Northwind Construction", "General Contractor"],
  ["Fabrikam Architects", "Architecture"],
  ["Adatum Structural", "Structural Engineering"],
  ["Contoso Mechanical", "HVAC Heating, Ventilating, & Air Conditioning"],
  ["Litware Electrical", "Electrical"],
  ["Woodgrove Interiors", "Finishes | Drywall"],
  ["Tailspin Development", "Owner"],
  ["Proseware Commissioning", "Commissioning"],
];

export const ROLE_NAMES = [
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

// ---------------------------------------------------------------------------
// Members (fictional; .example domains)
// ---------------------------------------------------------------------------

const P = (key: string, access: ProductAccess["access"]): ProductAccess => ({ key, access });

const GC_ADMIN = [P("projectAdministration", "administrator"), P("docs", "administrator"), P("build", "administrator"), P("cost", "member"), P("insight", "member")];
const GC_STAFF = [P("docs", "member"), P("build", "member")];
const GC_COST = [P("docs", "member"), P("build", "member"), P("cost", "member")];
const DESIGN = [P("docs", "member"), P("designCollaboration", "member")];
const SUBCONTRACTOR = [P("docs", "member"), P("build", "member"), P("cost", "none")];
const OWNER = [P("docs", "member"), P("insight", "member")];

type MemberSeed = [name: string, company: string, roles: string[], products: ProductAccess[], admin?: boolean];

const DOMAINS_BY_COMPANY: Record<string, string> = {
  "Northwind Construction": "northwind.example",
  "Fabrikam Architects": "fabrikam.example",
  "Adatum Structural": "adatum.example",
  "Contoso Mechanical": "contoso.example",
  "Litware Electrical": "litware.example",
  "Woodgrove Interiors": "woodgrove.example",
  "Tailspin Development": "tailspin.example",
  "Proseware Commissioning": "proseware.example",
};

const MEMBERS: MemberSeed[] = [
  ["Avery Collins", "Northwind Construction", ["Project Manager"], GC_ADMIN, true],
  ["Morgan Reyes", "Northwind Construction", ["Project Manager"], GC_ADMIN, true],
  ["Jamie Patel", "Northwind Construction", ["Project Engineer"], GC_STAFF],
  ["Riley Chen", "Northwind Construction", ["Project Engineer"], GC_STAFF],
  ["Ethan Brooks", "Northwind Construction", ["Project Engineer"], GC_STAFF],
  ["Casey Nguyen", "Northwind Construction", ["Superintendent"], GC_STAFF],
  ["Drew Thompson", "Northwind Construction", ["Superintendent"], GC_STAFF],
  ["Leo Martin", "Northwind Construction", ["Superintendent"], GC_STAFF],
  ["Quinn Walker", "Northwind Construction", ["Document Controller"], GC_STAFF],
  ["Maya Singh", "Northwind Construction", ["Document Controller"], GC_STAFF],
  ["Taylor Brooks", "Northwind Construction", ["Safety Manager"], GC_STAFF],
  ["Zoe Turner", "Northwind Construction", ["Safety Manager"], GC_STAFF],
  ["Jordan Kim", "Northwind Construction", ["Estimator"], GC_COST],
  ["Aaron Wright", "Northwind Construction", ["Estimator"], GC_COST],
  ["Skyler Adams", "Northwind Construction", ["BIM Manager"], [...GC_STAFF, P("modelCoordination", "member"), P("designCollaboration", "member")]],
  ["Peyton Hayes", "Northwind Construction", ["Executive"], [...GC_COST, P("insight", "member")]],
  ["Elena Park", "Fabrikam Architects", ["Architect"], DESIGN],
  ["Marcus Webb", "Fabrikam Architects", ["Architect"], DESIGN],
  ["Priya Shah", "Fabrikam Architects", ["Design Consultant"], DESIGN],
  ["Tomas Novak", "Adatum Structural", ["Design Consultant"], DESIGN],
  ["Hannah Ito", "Adatum Structural", ["Design Consultant"], DESIGN],
  ["Luis Ortega", "Contoso Mechanical", ["Subcontractor"], SUBCONTRACTOR],
  ["Grace Lin", "Contoso Mechanical", ["Subcontractor"], SUBCONTRACTOR],
  ["Ben Carter", "Litware Electrical", ["Subcontractor"], SUBCONTRACTOR],
  ["Nina Rossi", "Woodgrove Interiors", ["Subcontractor"], SUBCONTRACTOR],
  ["Ivy Morales", "Proseware Commissioning", ["Subcontractor"], SUBCONTRACTOR],
  ["Olivia Grant", "Tailspin Development", ["Owner Representative"], OWNER],
  ["Samuel Price", "Tailspin Development", ["Owner Representative"], OWNER],
];

function memberEmail(name: string, company: string): string {
  return emailKey(`${name.toLowerCase().replace(/[^a-z]+/g, ".")}@${DOMAINS_BY_COMPANY[company]}`);
}

// ---------------------------------------------------------------------------
// Folders and explicit permissions
// ---------------------------------------------------------------------------

export const STANDARD_FOLDERS = [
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

type Grant = [path: string, subjectType: SubjectType, subject: string, level: PermissionLevel];

const STANDARD_GRANTS: Grant[] = [
  ["/Project Files", "ROLE", "Project Manager", "MANAGE"],
  ["/Project Files", "ROLE", "Document Controller", "MANAGE"],
  ["/Project Files/01 Shared", "GROUP", "Everyone", "VIEW_DOWNLOAD"],
  ["/Project Files/01 Shared", "ROLE", "Design Consultant", "VIEW_DOWNLOAD_UPLOAD"],
  ["/Project Files/02 WIP", "ROLE", "Architect", "EDIT"],
  ["/Project Files/02 WIP", "ROLE", "Design Consultant", "EDIT"],
  ["/Project Files/02 WIP", "ROLE", "BIM Manager", "EDIT"],
  ["/Project Files/02 WIP", "COMPANY", "Northwind Construction", "VIEW_DOWNLOAD"],
  ["/Project Files/03 Published", "GROUP", "Everyone", "VIEW_DOWNLOAD"],
  ["/Project Files/Commercial", "ROLE", "Estimator", "EDIT"],
  ["/Project Files/Commercial", "ROLE", "Executive", "VIEW_DOWNLOAD"],
  ["/Project Files/Commercial", "ROLE", "Subcontractor", "VIEW_DOWNLOAD"],
  ["/Project Files/Owner Confidential", "COMPANY", "Tailspin Development", "EDIT"],
  ["/Project Files/Owner Confidential", "ROLE", "Executive", "VIEW"],
  ["/Project Files/Design Coordination", "ROLE", "Architect", "VIEW_DOWNLOAD"],
  ["/Project Files/Design Coordination", "ROLE", "Design Consultant", "EDIT"],
  ["/Project Files/Design Coordination", "ROLE", "BIM Manager", "MANAGE"],
  ["/Project Files/Subcontractors", "ROLE", "Subcontractor", "VIEW"],
  ["/Project Files/Subcontractors/Mechanical", "COMPANY", "Contoso Mechanical", "EDIT"],
  ["/Project Files/Subcontractors/Electrical", "COMPANY", "Litware Electrical", "EDIT"],
  ["/Project Files/Subcontractors/Drywall", "COMPANY", "Woodgrove Interiors", "EDIT"],
  ["/Project Files/Trade Partners", "ROLE", "Subcontractor", "VIEW_DOWNLOAD_UPLOAD"],
  ["/Project Files/Safety", "ROLE", "Safety Manager", "MANAGE"],
  ["/Project Files/Safety", "GROUP", "Everyone", "VIEW_DOWNLOAD"],
  ["/Plans", "GROUP", "Everyone", "VIEW_DOWNLOAD"],
  ["/Plans", "ROLE", "Document Controller", "MANAGE"],
];

function folderNodes(paths: string[]): FolderNode[] {
  return paths.map((path) => {
    const parent = parentPath(path);
    return {
      key: folderKey(path),
      path,
      name: path.slice(path.lastIndexOf("/") + 1),
      parentKey: parent ? folderKey(parent) : null,
    };
  });
}

/**
 * Explicit rows plus what Autodesk reports for inheritance: `inheritedActions`
 * on explicit rows, and inherited-only rows (empty `actions`) on subfolders.
 * The engine must ignore both — they are here so the tests prove it does.
 */
export function buildPermissions(folders: FolderNode[], grants: Grant[]): FolderPermission[] {
  type Subject = { type: SubjectType; key: string; name: string };
  const explicit = new Map<string, Map<string, { subject: Subject; actions: string[] }>>();
  for (const [path, type, name, level] of grants) {
    const fk = folderKey(path);
    const subject: Subject = { type, key: subjectKeyFor(type, name), name };
    const rows = explicit.get(fk) ?? new Map();
    rows.set(`${type}|${subject.key}`, { subject, actions: [...LEVEL_ACTIONS[level]] });
    explicit.set(fk, rows);
  }

  const out: FolderPermission[] = [];
  for (const folder of folders) {
    const own = explicit.get(folder.key) ?? new Map();
    const inherited = new Map<string, { subject: Subject; actions: string[] }>();
    for (const ancestor of pathLineage(folder.path).slice(0, -1)) {
      for (const [id, row] of explicit.get(folderKey(ancestor)) ?? new Map()) {
        const prior = inherited.get(id);
        inherited.set(id, { subject: row.subject, actions: unionActions(prior?.actions ?? [], row.actions) });
      }
    }
    const ids = [...new Set([...own.keys(), ...inherited.keys()])].sort();
    for (const id of ids) {
      const subject = (own.get(id) ?? inherited.get(id))!.subject;
      out.push({
        key: permissionKey(folder.key, subject.type, subject.key),
        folderKey: folder.key,
        folderPath: folder.path,
        subjectType: subject.type,
        subjectKey: subject.key,
        subjectName: subject.name,
        actions: normalizeActions(own.get(id)?.actions ?? []),
        inheritedActions: normalizeActions(inherited.get(id)?.actions ?? []),
      });
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// Reviews, submittals, tools
// ---------------------------------------------------------------------------

function step(order: number, name: string, type: string, roles: string[], durationDays: number): ReviewStep {
  return { order, name, type, durationDays, candidates: { roles: roles.map(normalizeKey), users: [], companies: [] } };
}

function workflow(name: string, initiatorRoles: string[], steps: ReviewStep[]): ReviewWorkflow {
  return {
    key: normalizeKey(name),
    name,
    status: "ACTIVE",
    initiators: { roles: initiatorRoles.map(normalizeKey), users: [], companies: [] },
    steps,
  };
}

const WORKFLOWS: ReviewWorkflow[] = [
  workflow("Drawing Approval", ["Architect", "Project Manager", "Document Controller"], [
    step(1, "Architect review", "REVIEWER", ["Architect", "Design Consultant"], 5),
    step(2, "PM approval", "APPROVER", ["Project Manager"], 3),
  ]),
  workflow("Design Review", ["Design Consultant", "Architect"], [
    step(1, "Consultant review", "REVIEWER", ["Design Consultant"], 7),
    step(2, "Owner Approval", "APPROVER", ["Owner Representative"], 5),
  ]),
  workflow("Submittal Package Review", ["Project Engineer"], [step(1, "Architect review", "REVIEWER", ["Architect"], 10)]),
];

function pathNodes(paths: string[]) {
  return paths.map((path) => {
    const parent = parentPath(path);
    return { key: folderKey(path), name: path.slice(path.lastIndexOf("/") + 1), path, parentKey: parent ? folderKey(parent) : null };
  });
}

// ---------------------------------------------------------------------------
// Models
// ---------------------------------------------------------------------------

/** The 2026 Standard Project Template, every domain captured. Fresh copy per call. */
export function standardModel(): ConfigModel {
  const model = emptyModel({ kind: "template", workspace: "demo", projectName: STANDARD_TEMPLATE_NAME }, undefined, CAPTURED_AT);

  model.project = {
    name: STANDARD_TEMPLATE_NAME,
    type: "Commercial",
    classification: "template",
    status: "active",
    timezone: "America/Chicago",
    products: ["projectAdministration", "docs", "build", "cost", "designCollaboration", "modelCoordination", "insight", "takeoff"].map(
      (key) => ({ key, status: "activated" }),
    ),
  };

  model.companies = COMPANIES.map(([name, trade]): Company => ({ key: normalizeKey(name), name, trade }));
  model.roles = ROLE_NAMES.map((name) => ({ key: normalizeKey(name), name }));
  model.members = MEMBERS.map(([name, company, roles, products, admin]): Member => {
    const email = memberEmail(name, company);
    return {
      key: email,
      email,
      name,
      companyKey: normalizeKey(company),
      roleKeys: roles.map(normalizeKey),
      projectAdmin: admin === true,
      products: products.map((product) => ({ ...product })),
      status: "active",
    };
  });

  model.folders = folderNodes(STANDARD_FOLDERS);
  model.permissions = buildPermissions(model.folders, STANDARD_GRANTS);
  model.reviews = { workflows: structuredClone(WORKFLOWS) };

  model.submittals = {
    managerMappings: [{ key: "ROLE|project manager", subjectType: "ROLE", subjectKey: "project manager", subjectName: "Project Manager" }],
    itemTypes: ["Shop Drawings", "Product Data", "Samples", "Mock-ups", "Warranties"].map((title) => ({ key: normalizeKey(title), title, active: true })),
    settings: { customIdentifier: { enabled: true, sequenceType: "global" }, defaultReviewDays: 10 },
  };

  model.forms = {
    templates: ["Daily Report", "Safety Inspection", "Pre-Task Plan", "QA/QC Checklist", "Punch Walk"].map((name) => ({
      key: normalizeKey(name),
      name,
      status: "active",
    })),
  };

  model.assets = {
    categories: [
      { key: "mechanical", name: "Mechanical", parentKey: null },
      { key: "mechanical/ahu", name: "AHU", parentKey: "mechanical" },
      { key: "mechanical/vav box", name: "VAV Box", parentKey: "mechanical" },
      { key: "electrical", name: "Electrical", parentKey: null },
      { key: "electrical/panelboard", name: "Panelboard", parentKey: "electrical" },
      { key: "plumbing", name: "Plumbing", parentKey: null },
      { key: "plumbing/pump", name: "Pump", parentKey: "plumbing" },
    ],
    statusSets: [{ key: "default", name: "Default", statuses: ["Ordered", "Delivered", "Installed", "Commissioned"] }],
    customAttributes: [
      { key: "manufacturer", name: "Manufacturer", dataType: "text", required: true },
      { key: "warranty end", name: "Warranty End", dataType: "date", required: false },
    ],
  };

  model.locations = {
    nodes: pathNodes([
      "/Building A",
      ...[1, 2, 3, 4].map((n) => joinPath("/Building A", `Level ${n}`)),
      "/Building B",
      ...[1, 2].map((n) => joinPath("/Building B", `Level ${n}`)),
      "/Site",
    ]),
  };

  model.issues = {
    types: ["Quality", "Safety", "Design", "Commissioning", "Punch List"].map((title) => ({
      key: normalizeKey(title),
      title,
      active: true,
      subtypes: [],
    })),
    customAttributes: [
      { key: "cost impact", name: "Cost Impact", dataType: "list", required: true, values: ["Yes", "No", "Unknown"] },
      { key: "trade", name: "Trade", dataType: "list", required: false, values: ["Mechanical", "Electrical", "Drywall", "General"] },
    ],
    rootCauses: ["Design Error", "Coordination", "Workmanship", "Owner Change", "Unforeseen Condition"],
  };

  model.takeoff = {
    classificationSystems: [
      { key: "uniformat 2010", name: "UniFormat 2010", fields: ["classification1_id", "classification1_code", "classification1_name"] },
    ],
    dataSchema: [
      {
        key: "takeoff_items",
        entity: "takeoff_items",
        fields: ["id", "project_id", "package_id", "type_id", "name", "quantity", "unit", "classification1_id", "classification1_code"],
      },
      { key: "takeoff_types", entity: "takeoff_types", fields: ["id", "name", "classification1_id"] },
      { key: "takeoff_packages", entity: "takeoff_packages", fields: ["id", "name"] },
    ],
  };

  return model;
}

/** "Riverside Takeoff Pilot": the standard on the new Classifications schema. */
export function newClassificationsModel(): ConfigModel {
  const model = cloneModel(standardModel());
  model.source = { kind: "project", workspace: "demo", projectName: "Riverside Takeoff Pilot" };
  model.project = { ...model.project!, name: "Riverside Takeoff Pilot", classification: "production" };
  model.takeoff.classificationSystems = [
    {
      key: "forma classifications",
      name: "Forma Classifications",
      fields: ["classification_id", "classification_system_id", "classification_code"],
    },
  ];
  const items = model.takeoff.dataSchema.find((entity) => entity.entity === "takeoff_items")!;
  items.fields = [
    ...items.fields.filter((field) => field !== "classification1_id" && field !== "classification1_code"),
    "classification_id",
    "classification_system_id",
  ];
  return model;
}

// ---------------------------------------------------------------------------
// Personas
// ---------------------------------------------------------------------------

const PERSONA_TIME = "2026-09-15T09:00:00.000Z";

function persona(name: string): Persona {
  const spec = LIBRARY_PERSONAS.find((item) => item.name === name);
  if (!spec) throw new Error(`No library persona ${name}`);
  return {
    ...structuredClone(spec),
    id: `persona_${name.toLowerCase().replace(/[^a-z]+/g, "_")}`,
    createdAt: PERSONA_TIME,
    updatedAt: PERSONA_TIME,
  };
}

export function projectManagerPersona(): Persona {
  return persona("Project Manager");
}
export function architectPersona(): Persona {
  return persona("Architect");
}
export function subcontractorPmPersona(): Persona {
  return persona("Subcontractor PM");
}
export function ownerViewerPersona(): Persona {
  return persona("Owner Viewer");
}

/** The four seeded demo personas (ARCHITECTURE › Seeded demo story). */
export function standardPersonas(): Persona[] {
  return [projectManagerPersona(), architectPersona(), subcontractorPmPersona(), ownerViewerPersona()];
}

// ---------------------------------------------------------------------------
// Edited variants used by the tests
// ---------------------------------------------------------------------------

/** Set (or with NONE, remove) one explicit grant. Inherited bookkeeping is not recomputed — the engine ignores it. */
export function withGrant(model: ConfigModel, path: string, subjectType: SubjectType, subject: string, level: PermissionLevel): ConfigModel {
  const out = cloneModel(model);
  const fk = folderKey(path);
  const sk = subjectKeyFor(subjectType, subject);
  const key = permissionKey(fk, subjectType, sk);
  const index = out.permissions.findIndex((row) => row.key === key);
  const actions = [...LEVEL_ACTIONS[level]];
  if (index >= 0) {
    if (level === "NONE" && out.permissions[index].inheritedActions.length === 0) out.permissions.splice(index, 1);
    else out.permissions[index] = { ...out.permissions[index], actions };
  } else if (level !== "NONE") {
    const folder = out.folders.find((item) => item.key === fk);
    if (!folder) throw new Error(`Folder ${path} not found`);
    out.permissions.push({
      key,
      folderKey: fk,
      folderPath: folder.path,
      subjectType,
      subjectKey: sk,
      subjectName: subject,
      actions,
      inheritedActions: [],
    });
  }
  return out;
}

/**
 * The "Q4 Review workflow refresh" sandbox's two edits: Subcontractor drops
 * to View + Download on Trade Partners, and Design Review loses its Owner
 * Approval step.
 */
export function q4ReviewRefreshModel(): ConfigModel {
  const out = withGrant(standardModel(), "/Project Files/Trade Partners", "ROLE", "Subcontractor", "VIEW_DOWNLOAD");
  const design = out.reviews.workflows.find((item) => item.name === "Design Review")!;
  design.steps = design.steps.filter((item) => item.name !== "Owner Approval");
  return out;
}
