/**
 * A small but realistic ConfigModel for engine tests, cut from the 2026
 * standard project template the demo hub uses (same company, role, folder and
 * workflow names, so test-library templates and personas resolve against it).
 *
 * Also exports a seeded PRNG and a random edit generator for property tests.
 * Everything here is deterministic: no clock, no Math.random.
 */
import { ALL_DOMAINS, emptyModel } from "../../src/lib/model/model";
import { emailKey, folderKey, joinPath, normalizeKey, parentPath, permissionKey, subjectKeyFor } from "../../src/lib/model/keys";
import { LEVEL_ACTIONS, PERMISSION_LEVELS } from "../../src/lib/model/permissions";
import type {
  ConfigModel,
  CustomAttribute,
  Domain,
  Edit,
  FolderNode,
  FolderPermission,
  Member,
  PermissionLevel,
  ProductAccess,
  ReviewCandidates,
  ReviewStep,
  ReviewWorkflow,
  SubjectType,
} from "../../src/lib/model/types";
import { recomputeInheritance } from "../../src/lib/engine/inheritance";

export const SAMPLE_CAPTURED_AT = "2026-10-01T08:00:00.000Z";

export const SAMPLE_FOLDER_PATHS = [
  "/Project Files",
  "/Project Files/01 Shared",
  "/Project Files/02 WIP",
  "/Project Files/02 WIP/Architecture",
  "/Project Files/03 Published",
  "/Project Files/Commercial",
  "/Project Files/Commercial/Contracts",
  "/Project Files/Owner Confidential",
  "/Project Files/Design Coordination",
  "/Project Files/Trade Partners",
  "/Plans",
  "/Plans/Issued for Construction",
];

export const SAMPLE_ROLES = [
  "Project Manager",
  "Project Engineer",
  "Architect",
  "Design Consultant",
  "Subcontractor",
  "Owner Representative",
  "Executive",
  "BIM Manager",
  "Document Controller",
  "Estimator",
];

export const SAMPLE_COMPANIES: Array<{ name: string; trade: string }> = [
  { name: "Northwind Construction", trade: "General Contractor" },
  { name: "Fabrikam Architects", trade: "Architecture" },
  { name: "Contoso Mechanical", trade: "HVAC Heating, Ventilating, & Air Conditioning" },
  { name: "Tailspin Development", trade: "Owner" },
];

/** Explicit grants: [path, subject type, subject name, level]. */
export const SAMPLE_PERMISSIONS: Array<[string, SubjectType, string, PermissionLevel]> = [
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
  ["/Project Files/Trade Partners", "ROLE", "Subcontractor", "VIEW_DOWNLOAD_UPLOAD"],
  ["/Plans", "GROUP", "Everyone", "VIEW_DOWNLOAD"],
  ["/Plans", "ROLE", "Document Controller", "MANAGE"],
];

const GC_STAFF: ProductAccess[] = [
  { key: "docs", access: "administrator" },
  { key: "build", access: "administrator" },
  { key: "cost", access: "member" },
];
const DESIGN_TEAM: ProductAccess[] = [
  { key: "docs", access: "member" },
  { key: "designCollaboration", access: "member" },
];
const TRADE: ProductAccess[] = [
  { key: "docs", access: "member" },
  { key: "build", access: "member" },
  { key: "cost", access: "none" },
];
const OWNER: ProductAccess[] = [
  { key: "docs", access: "member" },
  { key: "insight", access: "member" },
];

/** [name, email, company, roles, projectAdmin, products] */
export const SAMPLE_MEMBERS: Array<[string, string, string, string[], boolean, ProductAccess[]]> = [
  ["Avery Chen", "avery.chen@northwind.example", "Northwind Construction", ["Project Manager"], true, GC_STAFF],
  ["Morgan Patel", "morgan.patel@northwind.example", "Northwind Construction", ["Document Controller"], false, GC_STAFF],
  ["Pat Quinn", "pat.quinn@northwind.example", "Northwind Construction", ["Project Engineer"], false, GC_STAFF],
  ["Riley Brooks", "riley.brooks@northwind.example", "Northwind Construction", ["Estimator"], false, GC_STAFF],
  ["Sam Ortiz", "sam.ortiz@northwind.example", "Northwind Construction", ["Executive"], false, GC_STAFF],
  ["Taylor Kim", "taylor.kim@northwind.example", "Northwind Construction", ["BIM Manager"], false, GC_STAFF],
  ["Jordan Lee", "jordan.lee@fabrikam.example", "Fabrikam Architects", ["Architect"], false, DESIGN_TEAM],
  ["Casey Nguyen", "casey.nguyen@fabrikam.example", "Fabrikam Architects", ["Design Consultant"], false, DESIGN_TEAM],
  ["Drew Martin", "drew.martin@contoso.example", "Contoso Mechanical", ["Subcontractor"], false, TRADE],
  ["Jamie Rivera", "jamie.rivera@tailspin.example", "Tailspin Development", ["Owner Representative"], false, OWNER],
];

export function candidates(roles: string[] = [], users: string[] = [], companies: string[] = []): ReviewCandidates {
  return {
    roles: roles.map(normalizeKey),
    users: users.map(emailKey),
    companies: companies.map(normalizeKey),
  };
}

export function step(order: number, name: string, type: string, roles: string[], durationDays?: number): ReviewStep {
  const out: ReviewStep = { order, name, type, candidates: candidates(roles) };
  if (durationDays !== undefined) out.durationDays = durationDays;
  return out;
}

export function workflow(name: string, initiatorRoles: string[], steps: ReviewStep[]): ReviewWorkflow {
  return { key: normalizeKey(name), name, status: "ACTIVE", initiators: candidates(initiatorRoles), steps };
}

export function folderNode(path: string): FolderNode {
  const parent = parentPath(path);
  return { key: folderKey(path), path, name: path.split("/").pop() as string, parentKey: parent ? folderKey(parent) : null };
}

/** An explicit grant row (inheritedActions left for recomputeInheritance). */
export function explicitPermission(path: string, type: SubjectType, name: string, level: PermissionLevel): FolderPermission {
  const subjectKey = subjectKeyFor(type, name);
  return {
    key: permissionKey(folderKey(path), type, subjectKey),
    folderKey: folderKey(path),
    folderPath: path,
    subjectType: type,
    subjectKey,
    subjectName: name,
    actions: [...LEVEL_ACTIONS[level]],
    inheritedActions: [],
  };
}

function attribute(name: string, dataType: string, required: boolean, values?: string[]): CustomAttribute {
  const out: CustomAttribute = { key: normalizeKey(name), name, dataType, required };
  if (values) out.values = values;
  return out;
}

/** The sample project, with Autodesk-style inherited rows filled in. */
export function buildSampleModel(options: { domains?: Domain[]; projectName?: string } = {}): ConfigModel {
  const model = emptyModel(
    { kind: "project", workspace: "demo", projectId: "sample-project", projectName: options.projectName ?? "Sample Project" },
    options.domains ?? ALL_DOMAINS,
    SAMPLE_CAPTURED_AT,
  );

  model.project = {
    name: options.projectName ?? "Sample Project",
    type: "Commercial",
    classification: "production",
    status: "active",
    platform: "acc",
    jobNumber: "NW-2026-001",
    timezone: "America/New_York",
    products: [
      { key: "projectAdministration", status: "active" },
      { key: "docs", status: "active" },
      { key: "build", status: "active" },
      { key: "cost", status: "active" },
      { key: "designCollaboration", status: "active" },
      { key: "insight", status: "active" },
    ],
  };
  model.companies = SAMPLE_COMPANIES.map(({ name, trade }) => ({ key: normalizeKey(name), name, trade }));
  model.roles = SAMPLE_ROLES.map((name) => ({ key: normalizeKey(name), name }));
  model.members = SAMPLE_MEMBERS.map(
    ([name, email, companyName, roles, projectAdmin, products]): Member => ({
      key: emailKey(email),
      email,
      name,
      companyKey: normalizeKey(companyName),
      roleKeys: roles.map(normalizeKey),
      projectAdmin,
      products: structuredClone(products),
      status: "active",
    }),
  );
  model.folders = SAMPLE_FOLDER_PATHS.map(folderNode);
  model.permissions = SAMPLE_PERMISSIONS.map(([path, type, name, level]) => explicitPermission(path, type, name, level));

  model.reviews.workflows = [
    workflow("Drawing Approval", ["Architect", "Project Manager", "Document Controller"], [
      step(1, "Architect review", "REVIEWER", ["Architect", "Design Consultant"], 5),
      step(2, "PM approval", "APPROVER", ["Project Manager"], 3),
    ]),
    workflow("Design Review", ["Design Consultant", "Architect"], [
      step(1, "Consultant review", "REVIEWER", ["Design Consultant"], 7),
      step(2, "Owner Approval", "APPROVER", ["Owner Representative"], 5),
    ]),
  ];

  model.submittals = {
    managerMappings: [{ key: "ROLE|project manager", subjectType: "ROLE", subjectKey: "project manager", subjectName: "Project Manager" }],
    itemTypes: ["Shop Drawings", "Product Data", "Samples", "Mock-ups", "Warranties"].map((title) => ({
      key: normalizeKey(title),
      title,
      active: true,
    })),
    settings: { customIdentifier: { enabled: true, sequenceType: "global" }, defaultReviewDays: 10 },
  };

  model.forms.templates = ["Daily Report", "Safety Inspection", "Pre-Task Plan", "QA/QC Checklist"].map((name) => ({
    key: normalizeKey(name),
    name,
    type: name === "Daily Report" ? "daily-log" : "checklist",
    status: "active",
  }));

  model.assets = {
    categories: [
      { key: "mechanical", name: "Mechanical", parentKey: null },
      { key: "mechanical/ahu", name: "AHU", parentKey: "mechanical" },
      { key: "mechanical/vav box", name: "VAV Box", parentKey: "mechanical" },
      { key: "electrical", name: "Electrical", parentKey: null },
      { key: "electrical/panelboard", name: "Panelboard", parentKey: "electrical" },
    ],
    statusSets: [{ key: "default", name: "Default", statuses: ["Ordered", "Delivered", "Installed", "Commissioned"] }],
    customAttributes: [attribute("Manufacturer", "text", true), attribute("Warranty End", "date", false)],
  };

  model.locations.nodes = ["/Building A", "/Building A/Level 1", "/Building A/Level 2", "/Site"].map((path) => {
    const parent = parentPath(path);
    return { key: folderKey(path), name: path.split("/").pop() as string, path, parentKey: parent ? folderKey(parent) : null };
  });

  model.issues = {
    types: [
      { key: "quality", title: "Quality", active: true, subtypes: ["Workmanship", "Material"] },
      { key: "safety", title: "Safety", active: true, subtypes: ["Near Miss"] },
      { key: "design", title: "Design", active: true, subtypes: [] },
      { key: "punch list", title: "Punch List", active: true, subtypes: ["Finishes"] },
    ],
    customAttributes: [attribute("Cost Impact", "list", true, ["Yes", "No", "Unknown"]), attribute("Trade", "list", false, ["Mechanical", "Electrical"])],
    rootCauses: ["Design Error", "Coordination", "Workmanship", "Owner Change"],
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
        version: "1",
      },
      { key: "takeoff_types", entity: "takeoff_types", fields: ["id", "name", "classification1_id"], version: "1" },
      { key: "takeoff_packages", entity: "takeoff_packages", fields: ["id", "name"], version: "1" },
    ],
  };

  return recomputeInheritance(model);
}

// ---------------------------------------------------------------------------
// Seeded randomness and random edits (property tests)
// ---------------------------------------------------------------------------

export type Rand = () => number;

/** mulberry32: small, fast, good enough for test generation. */
export function mulberry32(seed: number): Rand {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function pick<T>(rand: Rand, items: readonly T[]): T {
  return items[Math.floor(rand() * items.length)];
}

function sample<T>(rand: Rand, items: readonly T[], max: number): T[] {
  const pool = [...items];
  const out: T[] = [];
  const count = Math.min(pool.length, 1 + Math.floor(rand() * max));
  for (let i = 0; i < count; i++) out.push(pool.splice(Math.floor(rand() * pool.length), 1)[0]);
  return out;
}

const SUBJECT_TYPES: SubjectType[] = ["ROLE", "COMPANY", "GROUP", "USER"];

/**
 * One random but valid edit against `model`. `serial` keeps generated names
 * unique. Every Edit variant can come out of this.
 */
export function randomEdit(model: ConfigModel, rand: Rand, serial: number): Edit {
  const folders = model.folders;
  const nonRoot = folders.filter((node) => node.parentKey !== null);
  const kind = pick(rand, [
    "set_permission",
    "set_permission",
    "set_permission",
    "set_permission",
    "add_folder",
    "remove_folder",
    "rename_folder",
    "upsert_member",
    "upsert_member",
    "remove_member",
    "add_role",
    "add_company",
    "upsert_review_workflow",
    "upsert_review_workflow",
    "remove_review_workflow",
    "set_submittal_managers",
    "upsert_custom_attribute",
    "remove_custom_attribute",
    "upsert_form_template",
    "upsert_issue_type",
    "set_data_schema",
    "replace_domain",
  ] as const);

  switch (kind) {
    case "set_permission": {
      // A third of the time, re-level an existing explicit grant (a modify).
      const explicit = model.permissions.filter((row) => row.actions.length > 0);
      if (explicit.length && rand() < 0.35) {
        const row = pick(rand, explicit);
        return {
          type: "set_permission",
          folderPath: row.folderPath,
          subjectType: row.subjectType,
          subjectKey: row.subjectKey,
          subjectName: row.subjectName,
          level: pick(rand, PERMISSION_LEVELS),
        };
      }
      const node = pick(rand, folders);
      const type = pick(rand, SUBJECT_TYPES);
      let subjectKey = "everyone";
      let subjectName = "Everyone";
      if (type === "ROLE" && model.roles.length) ({ key: subjectKey, name: subjectName } = pick(rand, model.roles));
      if (type === "COMPANY" && model.companies.length) ({ key: subjectKey, name: subjectName } = pick(rand, model.companies));
      if (type === "USER" && model.members.length) {
        const member = pick(rand, model.members);
        subjectKey = member.email;
        subjectName = member.name;
      }
      const effectiveType = subjectKey === "everyone" ? "GROUP" : type;
      return { type: "set_permission", folderPath: node.path, subjectType: effectiveType, subjectKey, subjectName, level: pick(rand, PERMISSION_LEVELS) };
    }
    case "add_folder":
      return { type: "add_folder", parentPath: pick(rand, folders).path, name: `Generated ${serial}` };
    case "remove_folder":
      if (!nonRoot.length) return randomEdit(model, rand, serial + 1);
      return { type: "remove_folder", path: pick(rand, nonRoot).path };
    case "rename_folder":
      if (!nonRoot.length) return randomEdit(model, rand, serial + 1);
      return { type: "rename_folder", path: pick(rand, nonRoot).path, name: `Renamed ${serial}` };
    case "upsert_member": {
      const existing = rand() < 0.5 && model.members.length ? pick(rand, model.members) : null;
      const email = existing?.email ?? `person.${serial}@generated.example`;
      return {
        type: "upsert_member",
        email,
        name: existing?.name ?? `Person ${serial}`,
        companyKey: model.companies.length ? pick(rand, model.companies).key : undefined,
        roleKeys: model.roles.length ? sample(rand, model.roles, 2).map((role) => role.key) : [],
        projectAdmin: rand() < 0.2,
        products: [
          { key: "docs", access: pick(rand, ["member", "administrator"] as const) },
          { key: "build", access: pick(rand, ["none", "member", "administrator"] as const) },
        ],
      };
    }
    case "remove_member":
      if (!model.members.length) return randomEdit(model, rand, serial + 1);
      return { type: "remove_member", email: pick(rand, model.members).email };
    case "add_role":
      return { type: "add_role", name: `Generated Role ${serial}` };
    case "add_company":
      return { type: "add_company", name: `Generated Company ${serial}`, trade: rand() < 0.5 ? "Concrete" : undefined };
    case "upsert_review_workflow": {
      const roles = model.roles.map((role) => role.name);
      const base = rand() < 0.7 && model.reviews.workflows.length ? structuredClone(pick(rand, model.reviews.workflows)) : null;
      const wf: ReviewWorkflow = base ?? workflow(`Generated Review ${serial}`, sample(rand, roles, 2), []);
      const mutation = Math.floor(rand() * 5);
      if (mutation === 0 || wf.steps.length === 0) {
        const order = (wf.steps.reduce((max, item) => Math.max(max, item.order), 0) || 0) + 1;
        wf.steps.push(step(order, `Generated step ${serial}`, pick(rand, ["REVIEWER", "APPROVER"]), sample(rand, roles, 2), 1 + Math.floor(rand() * 10)));
      } else if (mutation === 1) {
        const target = pick(rand, wf.steps);
        target.durationDays = 1 + Math.floor(rand() * 14);
      } else if (mutation === 2) {
        const target = pick(rand, wf.steps);
        target.candidates = candidates(sample(rand, roles, 3));
      } else if (mutation === 3) {
        wf.steps.splice(Math.floor(rand() * wf.steps.length), 1);
      } else {
        wf.status = wf.status === "ACTIVE" ? "INACTIVE" : "ACTIVE";
        wf.initiators = candidates(sample(rand, roles, 2));
      }
      return { type: "upsert_review_workflow", workflow: wf };
    }
    case "remove_review_workflow":
      if (!model.reviews.workflows.length) return randomEdit(model, rand, serial + 1);
      return { type: "remove_review_workflow", name: pick(rand, model.reviews.workflows).name };
    case "set_submittal_managers":
      return {
        type: "set_submittal_managers",
        mappings: sample(rand, model.roles, 2).map((role) => ({
          key: `ROLE|${role.key}`,
          subjectType: "ROLE" as const,
          subjectKey: role.key,
          subjectName: role.name,
        })),
      };
    case "upsert_custom_attribute": {
      const tool = pick(rand, ["issues", "assets"] as const);
      const existing = tool === "issues" ? model.issues.customAttributes : model.assets.customAttributes;
      const name = rand() < 0.5 && existing.length ? pick(rand, existing).name : `Generated Attribute ${serial}`;
      const isList = rand() < 0.5;
      return {
        type: "upsert_custom_attribute",
        tool,
        attribute: {
          key: normalizeKey(name),
          name,
          dataType: isList ? "list" : "text",
          required: rand() < 0.5,
          ...(isList ? { values: sample(rand, ["Yes", "No", "Unknown", "N/A"], 3) } : {}),
        },
      };
    }
    case "remove_custom_attribute": {
      const tool = pick(rand, ["issues", "assets"] as const);
      const existing = tool === "issues" ? model.issues.customAttributes : model.assets.customAttributes;
      if (!existing.length) return randomEdit(model, rand, serial + 1);
      return { type: "remove_custom_attribute", tool, name: pick(rand, existing).name };
    }
    case "upsert_form_template": {
      const existing = rand() < 0.5 && model.forms.templates.length ? pick(rand, model.forms.templates) : null;
      const name = existing?.name ?? `Generated Form ${serial}`;
      return { type: "upsert_form_template", template: { key: normalizeKey(name), name, type: "checklist", status: pick(rand, ["active", "inactive"]) } };
    }
    case "upsert_issue_type": {
      const existing = rand() < 0.5 && model.issues.types.length ? pick(rand, model.issues.types) : null;
      const title = existing?.title ?? `Generated Type ${serial}`;
      return {
        type: "upsert_issue_type",
        issueType: { key: normalizeKey(title), title, active: rand() < 0.8, subtypes: sample(rand, ["Rework", "Material", "Damage", "Missing"], 3) },
      };
    }
    case "set_data_schema": {
      const existing = rand() < 0.7 && model.takeoff.dataSchema.length ? pick(rand, model.takeoff.dataSchema) : null;
      const entity = existing?.entity ?? `generated_${serial}`;
      const pool = ["id", "name", "quantity", "unit", "classification_id", "classification1_id", "classification_system_id", "cost"];
      return { type: "set_data_schema", entity: { key: normalizeKey(entity), entity, fields: sample(rand, pool, 6), version: String(1 + Math.floor(rand() * 3)) } };
    }
    case "replace_domain":
      return randomDomainReplacement(model, rand, serial);
  }
}

/** replace_domain is the only editor for some entities; vary each of them. */
function randomDomainReplacement(model: ConfigModel, rand: Rand, serial: number): Edit {
  switch (pick(rand, ["locations", "companies", "submittals", "assets", "issues", "takeoff"] as const)) {
    case "locations": {
      const nodes = structuredClone(model.locations.nodes);
      if (rand() < 0.5 && nodes.length) nodes.splice(Math.floor(rand() * nodes.length), 1);
      else nodes.push({ key: folderKey(`/Generated ${serial}`), name: `Generated ${serial}`, path: `/Generated ${serial}`, parentKey: null });
      return { type: "replace_domain", domain: "locations", value: { nodes } };
    }
    case "companies": {
      const companies = structuredClone(model.companies);
      if (companies.length) pick(rand, companies).trade = pick(rand, ["Concrete", "Electrical", "Owner", undefined]);
      return { type: "replace_domain", domain: "companies", value: companies };
    }
    case "submittals": {
      const submittals = structuredClone(model.submittals);
      const roll = rand();
      if (roll < 0.33 && submittals.itemTypes.length) {
        const item = pick(rand, submittals.itemTypes);
        item.active = !item.active;
      } else if (roll < 0.66) {
        submittals.settings = { ...submittals.settings, defaultReviewDays: 5 + Math.floor(rand() * 10), [`flag${serial % 3}`]: rand() < 0.5 };
      } else {
        submittals.itemTypes.push({ key: normalizeKey(`Generated Item ${serial}`), title: `Generated Item ${serial}`, active: true });
      }
      return { type: "replace_domain", domain: "submittals", value: submittals };
    }
    case "assets": {
      const assets = structuredClone(model.assets);
      const roll = rand();
      if (roll < 0.33 && assets.statusSets.length) {
        const set = pick(rand, assets.statusSets);
        set.statuses = rand() < 0.5 ? [...set.statuses].reverse() : [...set.statuses, `Status ${serial}`];
      } else if (roll < 0.66 && assets.categories.length) {
        const roots = assets.categories.filter((category) => category.parentKey === null);
        const child = assets.categories.find((category) => category.parentKey !== null);
        if (child && roots.length) child.parentKey = pick(rand, roots).key;
      } else {
        assets.categories.push({ key: normalizeKey(`generated/${serial}`), name: `Generated ${serial}`, parentKey: null });
      }
      return { type: "replace_domain", domain: "assets", value: assets };
    }
    case "issues": {
      const issues = structuredClone(model.issues);
      if (rand() < 0.5 && issues.rootCauses.length) issues.rootCauses.splice(Math.floor(rand() * issues.rootCauses.length), 1);
      else issues.rootCauses.push(`Generated Cause ${serial}`);
      return { type: "replace_domain", domain: "issues", value: issues };
    }
    case "takeoff": {
      const takeoff = structuredClone(model.takeoff);
      if (takeoff.classificationSystems.length && rand() < 0.6) {
        const system = pick(rand, takeoff.classificationSystems);
        system.fields = sample(rand, ["classification_id", "classification_system_id", "classification_code", ...system.fields], 4);
      } else {
        takeoff.classificationSystems.push({ key: normalizeKey(`Generated System ${serial}`), name: `Generated System ${serial}`, fields: ["id"] });
      }
      return { type: "replace_domain", domain: "takeoff", value: takeoff };
    }
  }
}

/**
 * Project settings have no Edit (sandboxes inherit them), but a captured
 * project can still differ. Returns a copy with random compared and
 * never-compared project fields changed.
 */
export function randomProjectTweak(model: ConfigModel, rand: Rand): ConfigModel {
  const out = structuredClone(model);
  if (!out.project) return out;
  out.project.name = `Renamed ${Math.floor(rand() * 1000)}`;
  out.project.jobNumber = `JOB-${Math.floor(rand() * 1000)}`;
  const roll = rand();
  const products = out.project.products;
  if (roll < 0.33) {
    out.project.timezone = pick(rand, ["America/Chicago", "Europe/London", "America/New_York"]);
  } else if (roll < 0.66 && products.length) {
    const dropped = pick(rand, products).key;
    out.project.products = products.filter((product) => product.key !== dropped);
  } else {
    const status = pick(rand, ["active", "pending"]);
    const existing = products.find((product) => product.key === "takeoff");
    if (existing) existing.status = existing.status === status ? "inactive" : status;
    else products.push({ key: "takeoff", status });
  }
  if (rand() < 0.3) out.project.type = pick(rand, ["Healthcare", "Commercial", "Education"]);
  return out;
}

/** Convenience for tests that just need a path joined the way the engine does it. */
export const pathOf = joinPath;
