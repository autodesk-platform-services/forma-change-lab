/**
 * The demo hub: "Northwind Builders (Demo)".
 *
 * A synthetic Forma hub generated from code, so Change Lab can be explored —
 * and its whole release story (deploy → verify → rollback) exercised — without
 * an Autodesk account. Everything here is fictional: company and people names,
 * `.example` email domains, ids.
 *
 * Determinism matters more than variety. The seeded Change Lab story and the
 * built-in test library refer to these projects, folders, roles and workflows
 * BY NAME, and the story only reads right if every build produces the same hub:
 * Cedar Ridge Elementary has to fail the Design Coordination write, Old Mill
 * Lofts has to trip the "no user-level permissions" rule, and so on. So:
 * - randomness comes only from a seeded PRNG keyed by the project name (adding
 *   a project never reshuffles the others);
 * - no clock reads: dates are offsets from a fixed reference date;
 * - ids are UUID-shaped hashes of names, so a project keeps its id across
 *   resets and other modules can compute it (demoProjectIdByName).
 *
 * The content follows docs/ARCHITECTURE.md › Demo hub exactly; drift is limited
 * to the named exceptions listed there.
 */

import { emailKey, folderKey, normalizeKey, normalizePath, parentPath, permissionKey, sha256, subjectKeyFor } from "../../model/keys";
import { ALL_DOMAINS, cloneModel, emptyModel } from "../../model/model";
import { LEVEL_ACTIONS, normalizeActions, type PermissionLevel } from "../../model/permissions";
import type {
  AssetsConfig,
  Company,
  ConfigModel,
  FolderNode,
  FolderPermission,
  FormTemplate,
  IssuesConfig,
  LocationNode,
  Member,
  ProductAccess,
  ProductAccessLevel,
  ProductKey,
  ProjectSettings,
  ReviewCandidates,
  ReviewWorkflow,
  Role,
  SubjectType,
  SubmittalSettings,
  TakeoffConfig,
} from "../../model/types";
import { recomputeInheritance } from "../../engine/inheritance";
import type { ProjectSummary } from "../types";
import { emailLocalPart, FIRST_NAMES, LAST_NAMES } from "./people";

export const DEMO_HUB_NAME = "Northwind Builders (Demo)";

/** Fixed "today" for generated dates (createdAt, updatedAt, capturedAt). */
export const DEMO_REFERENCE_DATE = "2026-09-15T12:00:00.000Z";

// ---------------------------------------------------------------------------
// Names the seed and the test library depend on
// ---------------------------------------------------------------------------

const TEMPLATE_STANDARD = "2026 Standard Project Template";
const TEMPLATE_LEGACY = "2025 Legacy Project Template";
const TEMPLATE_HEALTHCARE = "Healthcare Project Template";

/**
 * The three template projects. A list in hub order that is also addressable by
 * name: `DEMO_TEMPLATE_NAMES.standard` is the 2026 template every production
 * project was cut from. The named aliases are non-enumerable, so the value
 * still spreads, maps and compares like a plain array.
 */
export const DEMO_TEMPLATE_NAMES = Object.defineProperties([TEMPLATE_STANDARD, TEMPLATE_LEGACY, TEMPLATE_HEALTHCARE], {
  standard: { value: TEMPLATE_STANDARD },
  legacy: { value: TEMPLATE_LEGACY },
  healthcare: { value: TEMPLATE_HEALTHCARE },
  // defineProperties can't widen its return type to include the aliases it adds.
}) as unknown as readonly string[] & { readonly standard: string; readonly legacy: string; readonly healthcare: string };

export const DEMO_PILOT_NAMES: string[] = ["Harbor Point Tower", "Riverside Medical Center"];

export const DEMO_WAVE1_NAMES: string[] = [
  "Cedar Ridge Elementary",
  "Maple Grove Library",
  "Granite Falls Fire Station",
  "Willow Creek Apartments",
  "Pine Hollow Community Center",
  "Eastgate Medical Office",
  "Northshore Parking Structure",
  "Oakmont High School Addition",
  "Silver Lake Senior Living",
  "Ironwood Distribution Center",
  "Meadowbrook Townhomes",
  "Copper Canyon Retail Plaza",
  "Foxglove Hotel Renovation",
  "Brookside Water Treatment Plant",
  "Highland Transit Station",
  "Juniper Court Mixed Use",
  "Stonebridge Office Park",
  "Elm Street Police Precinct",
  "Redwood Science Building",
  "Clearwater Aquatic Center",
];

export const DEMO_ENTERPRISE_NAMES: string[] = [
  "Lakeside Logistics Hub",
  "Summit Data Center",
  "Old Mill Lofts",
  "Bayview Clinic",
  "Aspen Heights Residences",
  "Bluewater Marina Terminal",
  "Crescent Bay Hotel",
  "Driftwood Commons",
  "Evergreen Research Campus",
  "Falcon Ridge Arena",
  "Glenview Courthouse",
  "Hawthorne Middle School",
  "Ivy Lane Assisted Living",
  "Kingsbridge Rail Depot",
  "Lantern Square Offices",
  "Mariner Point Condominiums",
  "Orchard Valley Winery",
  "Prairie Wind Substation",
  "Quarry Hill Cold Storage",
  "Rosewood Performing Arts Center",
  "Sandstone University Library",
  "Thornbury Bridge Rehabilitation",
  "Union Square Parking Garage",
  "Westfield Manufacturing Plant",
];

/** Production project on the new Classifications schema. In no rollout group. */
export const DEMO_TAKEOFF_PILOT_NAME = "Riverside Takeoff Pilot";

/** The projects that deliberately differ from the 2026 standard, and how. */
export const DEMO_DRIFT_PROJECTS = {
  /** No /Project Files/Design Coordination: CP-0024's permission write there fails. */
  missingDesignCoordination: "Cedar Ridge Elementary",
  /** No "Design Review" workflow. */
  missingDesignReview: ["Lakeside Logistics Hub", "Summit Data Center"],
  /** A direct USER grant on /Project Files/Commercial. */
  directUserPermission: "Old Mill Lofts",
  /** Still on the 2025 legacy folder set. */
  legacyFolders: "Bayview Clinic",
  /** New Classifications schema in Takeoff. */
  newClassifications: DEMO_TAKEOFF_PILOT_NAME,
} as const;

/** Deterministic UUID-shaped string (8-4-4-4-12) from sha256(seed). */
export function demoUuid(seed: string): string {
  const hex = sha256(seed);
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

/** A demo project's id: UUID-shaped, from sha256(name). Same across resets. */
export function demoProjectIdByName(name: string): string {
  return demoUuid(name);
}

/** Rollout groups as project ids, in hub order (the seed builds its waves from these). */
export const DEMO_PROJECT_GROUPS: { pilots: string[]; wave1: string[]; enterprise: string[] } = {
  pilots: DEMO_PILOT_NAMES.map(demoProjectIdByName),
  wave1: DEMO_WAVE1_NAMES.map(demoProjectIdByName),
  enterprise: DEMO_ENTERPRISE_NAMES.map(demoProjectIdByName),
};

// ---------------------------------------------------------------------------
// Hub-level vocabulary: companies, roles, products
// ---------------------------------------------------------------------------

const GC = "Northwind Construction";
const ARCHITECT_FIRM = "Fabrikam Architects";
const STRUCTURAL_FIRM = "Adatum Structural";
const MECHANICAL_SUB = "Contoso Mechanical";
const ELECTRICAL_SUB = "Litware Electrical";
const DRYWALL_SUB = "Woodgrove Interiors";
const OWNER = "Tailspin Development";
const COMMISSIONING = "Proseware Commissioning";

export const DEMO_COMPANIES: Array<{ name: string; trade: string; domain: string }> = [
  { name: GC, trade: "General Contractor", domain: "northwind.example" },
  { name: ARCHITECT_FIRM, trade: "Architecture", domain: "fabrikam.example" },
  { name: STRUCTURAL_FIRM, trade: "Structural Engineering", domain: "adatum.example" },
  { name: MECHANICAL_SUB, trade: "HVAC Heating, Ventilating, & Air Conditioning", domain: "contoso.example" },
  { name: ELECTRICAL_SUB, trade: "Electrical", domain: "litware.example" },
  { name: DRYWALL_SUB, trade: "Finishes | Drywall", domain: "woodgrove.example" },
  { name: OWNER, trade: "Owner", domain: "tailspin.example" },
  { name: COMMISSIONING, trade: "Commissioning", domain: "proseware.example" },
];

export const DEMO_ROLE_NAMES: string[] = [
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

/**
 * Display name for a company or role key, for messages where only the key is
 * known (member roleKeys, review candidates). Keys the hub doesn't know are
 * title-cased: "commissioning agent" -> "Commissioning Agent".
 */
export function demoDisplayName(kind: "company" | "role", key: string): string {
  const names = kind === "company" ? DEMO_COMPANIES.map((company) => company.name) : DEMO_ROLE_NAMES;
  return (
    names.find((name) => normalizeKey(name) === normalizeKey(key)) ??
    key.replace(/(^|\s)(\S)/g, (_, space: string, letter: string) => space + letter.toUpperCase())
  );
}

/** Account-level companies, as every demo project has them. */
export function demoCompanies(): Company[] {
  return DEMO_COMPANIES.map((company) => ({
    key: normalizeKey(company.name),
    id: demoUuid(`company|${normalizeKey(company.name)}`),
    name: company.name,
    trade: company.trade,
  }));
}

/** Account-level industry roles, as every demo project has them. */
export function demoRoles(): Role[] {
  return DEMO_ROLE_NAMES.map((name) => ({ key: normalizeKey(name), id: demoUuid(`role|${normalizeKey(name)}`), name }));
}

/** Services switched on in every demo project (Admin `products[]`). */
const PROJECT_PRODUCTS: Array<{ key: ProductKey; name: string }> = [
  { key: "projectAdministration", name: "Project Admin" },
  { key: "docs", name: "Docs" },
  { key: "build", name: "Build" },
  { key: "designCollaboration", name: "Design Collaboration" },
  { key: "modelCoordination", name: "Model Coordination" },
  { key: "cost", name: "Cost Management" },
  { key: "insight", name: "Insight" },
  { key: "takeoff", name: "Takeoff" },
];

function projectProducts(): ProjectSettings["products"] {
  return PROJECT_PRODUCTS.map((product) => ({ key: product.key, name: product.name, status: "active" }));
}

const DESIGN_FIRMS = new Set([ARCHITECT_FIRM, STRUCTURAL_FIRM]);

/**
 * Product access by company and role. The Admin API lists every product on
 * the project for every user, "none" included, so the demo does too.
 */
function memberProducts(company: string, role: string, projectAdmin: boolean): ProductAccess[] {
  const access: Partial<Record<string, ProductAccessLevel>> = {};
  if (company === GC) {
    access.docs = "member";
    access.build = "member";
    if (role === "Project Manager") {
      access.docs = "administrator";
      access.build = "administrator";
      access.cost = "member";
      access.insight = "member";
    }
    if (role === "Estimator") {
      access.cost = "member";
      access.takeoff = "member";
    }
    if (role === "Document Controller") access.docs = "administrator";
    if (role === "BIM Manager") {
      access.modelCoordination = "administrator";
      access.designCollaboration = "member";
    }
    if (role === "Executive") access.insight = "member";
  } else if (DESIGN_FIRMS.has(company)) {
    access.docs = "member";
    access.designCollaboration = "member";
  } else if (company === OWNER) {
    access.docs = "member";
    access.insight = "member";
  } else {
    // Trade partners: files and field tools, never cost.
    access.docs = "member";
    access.build = "member";
  }
  if (projectAdmin) access.projectAdministration = "administrator";
  return PROJECT_PRODUCTS.map((product) => ({ key: product.key, access: access[product.key] ?? "none" }));
}

// ---------------------------------------------------------------------------
// Seeded PRNG
// ---------------------------------------------------------------------------

/** mulberry32 seeded from sha256(seed). Same seed, same sequence, on every machine. */
export function seededRandom(seed: string): () => number {
  let state = Number.parseInt(sha256(seed).slice(0, 8), 16) >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function pick<T>(rand: () => number, items: T[]): T {
  return items[Math.floor(rand() * items.length)];
}

function shuffled<T>(rand: () => number, items: T[]): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

// ---------------------------------------------------------------------------
// People
// ---------------------------------------------------------------------------

type Person = { name: string; email: string; company: string; role: string };

/** Hub-wide roster: the same people work across many projects, as on a real hub. */
const ROSTER_SLOTS: Array<{ company: string; role: string; count: number }> = [
  { company: GC, role: "Project Manager", count: 10 },
  { company: GC, role: "Project Engineer", count: 8 },
  { company: GC, role: "Superintendent", count: 8 },
  { company: GC, role: "Executive", count: 3 },
  { company: GC, role: "BIM Manager", count: 4 },
  { company: GC, role: "Document Controller", count: 4 },
  { company: GC, role: "Safety Manager", count: 4 },
  { company: GC, role: "Estimator", count: 4 },
  { company: ARCHITECT_FIRM, role: "Architect", count: 10 },
  { company: ARCHITECT_FIRM, role: "Design Consultant", count: 3 },
  { company: STRUCTURAL_FIRM, role: "Design Consultant", count: 8 },
  { company: MECHANICAL_SUB, role: "Subcontractor", count: 8 },
  { company: ELECTRICAL_SUB, role: "Subcontractor", count: 8 },
  { company: DRYWALL_SUB, role: "Subcontractor", count: 6 },
  { company: OWNER, role: "Owner Representative", count: 6 },
  { company: OWNER, role: "Executive", count: 2 },
  { company: COMMISSIONING, role: "Subcontractor", count: 4 },
];

/**
 * One member per role on every project, templates included, so a persona or a
 * role-count test always has someone to match. The company for each role is
 * fixed so the seeded personas (Northwind PM, Fabrikam Architect, Contoso
 * Subcontractor, Tailspin Owner Representative) find matching members anywhere.
 * Project Manager is not listed: every project gets exactly two, both admins.
 */
const CORE_SLOTS: Array<{ company: string; role: string }> = [
  { company: GC, role: "Project Engineer" },
  { company: GC, role: "Superintendent" },
  { company: GC, role: "Executive" },
  { company: GC, role: "BIM Manager" },
  { company: GC, role: "Document Controller" },
  { company: GC, role: "Safety Manager" },
  { company: GC, role: "Estimator" },
  { company: ARCHITECT_FIRM, role: "Architect" },
  { company: STRUCTURAL_FIRM, role: "Design Consultant" },
  { company: MECHANICAL_SUB, role: "Subcontractor" },
  { company: OWNER, role: "Owner Representative" },
];

function buildRoster(): Person[] {
  const rand = seededRandom(`${DEMO_HUB_NAME}|roster`);
  const domainOf = new Map(DEMO_COMPANIES.map((company) => [company.name, company.domain]));
  const used = new Set<string>(["Jordan Lee"]);
  const roster: Person[] = [];
  for (const slot of ROSTER_SLOTS) {
    for (let i = 0; i < slot.count; i++) {
      let name = "";
      do {
        name = `${pick(rand, FIRST_NAMES)} ${pick(rand, LAST_NAMES)}`;
      } while (used.has(name));
      used.add(name);
      roster.push({
        name,
        email: `${emailLocalPart(name)}@${domainOf.get(slot.company)}`,
        company: slot.company,
        role: slot.role,
      });
    }
  }
  return roster;
}

function toMember(person: Person, projectAdmin: boolean, status: string): Member {
  return {
    key: emailKey(person.email),
    email: person.email,
    name: person.name,
    companyKey: normalizeKey(person.company),
    roleKeys: [normalizeKey(person.role)],
    projectAdmin,
    products: memberProducts(person.company, person.role, projectAdmin),
    status,
  };
}

function selectMembers(roster: Person[], projectName: string, production: boolean): Member[] {
  const rand = seededRandom(`${projectName}|members`);
  const pool = (company: string, role: string) =>
    roster.filter((person) => person.company === company && person.role === role);

  const chosen: Member[] = [];
  for (const pm of shuffled(rand, pool(GC, "Project Manager")).slice(0, 2)) chosen.push(toMember(pm, true, "active"));
  for (const slot of CORE_SLOTS) chosen.push(toMember(pick(rand, pool(slot.company, slot.role)), false, "active"));

  if (production) {
    const target = 25 + Math.floor(rand() * 16); // 25–40
    const taken = new Set(chosen.map((member) => member.key));
    const extras = shuffled(
      rand,
      roster.filter((person) => person.role !== "Project Manager" && !taken.has(emailKey(person.email))),
    ).slice(0, target - chosen.length);
    // A few invitations are always outstanding on a live project.
    for (const person of extras) chosen.push(toMember(person, false, rand() < 0.06 ? "pending" : "active"));
  }

  return chosen.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
}

// ---------------------------------------------------------------------------
// Folders and permissions
// ---------------------------------------------------------------------------

const STANDARD_FOLDERS: string[] = [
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

type Grant = { path: string; subjectType: SubjectType; subject: string; level: PermissionLevel };

function grant(path: string, subjectType: SubjectType, subject: string, level: PermissionLevel): Grant {
  return { path, subjectType, subject, level };
}

/** Explicit grants of the 2026 standard. Everything else is inherited down the tree. */
const STANDARD_GRANTS: Grant[] = [
  grant("/Project Files", "ROLE", "Project Manager", "MANAGE"),
  grant("/Project Files", "ROLE", "Document Controller", "MANAGE"),
  grant("/Project Files/01 Shared", "GROUP", "Everyone", "VIEW_DOWNLOAD"),
  grant("/Project Files/01 Shared", "ROLE", "Design Consultant", "VIEW_DOWNLOAD_UPLOAD"),
  grant("/Project Files/02 WIP", "ROLE", "Architect", "EDIT"),
  grant("/Project Files/02 WIP", "ROLE", "Design Consultant", "EDIT"),
  grant("/Project Files/02 WIP", "ROLE", "BIM Manager", "EDIT"),
  grant("/Project Files/02 WIP", "COMPANY", GC, "VIEW_DOWNLOAD"),
  grant("/Project Files/03 Published", "GROUP", "Everyone", "VIEW_DOWNLOAD"),
  grant("/Project Files/Commercial", "ROLE", "Estimator", "EDIT"),
  grant("/Project Files/Commercial", "ROLE", "Executive", "VIEW_DOWNLOAD"),
  grant("/Project Files/Commercial", "ROLE", "Subcontractor", "VIEW_DOWNLOAD"),
  grant("/Project Files/Owner Confidential", "COMPANY", OWNER, "EDIT"),
  grant("/Project Files/Owner Confidential", "ROLE", "Executive", "VIEW"),
  grant("/Project Files/Design Coordination", "ROLE", "Architect", "VIEW_DOWNLOAD"),
  grant("/Project Files/Design Coordination", "ROLE", "Design Consultant", "EDIT"),
  grant("/Project Files/Design Coordination", "ROLE", "BIM Manager", "MANAGE"),
  grant("/Project Files/Subcontractors", "ROLE", "Subcontractor", "VIEW"),
  grant("/Project Files/Subcontractors/Mechanical", "COMPANY", MECHANICAL_SUB, "EDIT"),
  grant("/Project Files/Subcontractors/Electrical", "COMPANY", ELECTRICAL_SUB, "EDIT"),
  grant("/Project Files/Subcontractors/Drywall", "COMPANY", DRYWALL_SUB, "EDIT"),
  grant("/Project Files/Trade Partners", "ROLE", "Subcontractor", "VIEW_DOWNLOAD_UPLOAD"),
  grant("/Project Files/Safety", "ROLE", "Safety Manager", "MANAGE"),
  grant("/Project Files/Safety", "GROUP", "Everyone", "VIEW_DOWNLOAD"),
  grant("/Plans", "GROUP", "Everyone", "VIEW_DOWNLOAD"),
  grant("/Plans", "ROLE", "Document Controller", "MANAGE"),
];

type FolderSetKind = "standard" | "legacy" | "healthcare";

/**
 * The 2025 set predates Trade Partners and Owner Confidential and still has the
 * "Old Drawings" dump folder the 2026 standard retired (the library's "No legacy
 * /Project Files/Old Drawings folder" test exists for it). Healthcare adds an
 * Infection Control folder for ICRA permits and pre-construction risk assessments.
 */
function folderSet(kind: FolderSetKind): { paths: string[]; grants: Grant[] } {
  if (kind === "legacy") {
    const retired = ["/Project Files/Trade Partners", "/Project Files/Owner Confidential"];
    const keep = (path: string) => !retired.some((root) => isWithin(path, root));
    return {
      paths: [...STANDARD_FOLDERS.filter(keep), "/Project Files/Old Drawings"],
      grants: [
        ...STANDARD_GRANTS.filter((item) => keep(item.path)),
        grant("/Project Files/Old Drawings", "GROUP", "Everyone", "VIEW"),
      ],
    };
  }
  if (kind === "healthcare") {
    return {
      paths: [...STANDARD_FOLDERS, "/Project Files/Infection Control"],
      grants: [
        ...STANDARD_GRANTS,
        grant("/Project Files/Infection Control", "ROLE", "Safety Manager", "MANAGE"),
        grant("/Project Files/Infection Control", "ROLE", "Superintendent", "VIEW_DOWNLOAD_UPLOAD"),
      ],
    };
  }
  return { paths: [...STANDARD_FOLDERS], grants: [...STANDARD_GRANTS] };
}

function isWithin(path: string, root: string): boolean {
  const key = folderKey(path);
  const rootKey = folderKey(root);
  return key === rootKey || key.startsWith(rootKey + "/");
}

/** Orders folders as a tree walk would list them: parents first, siblings in their existing order. */
export function folderTreeOrder<T extends { key: string; parentKey: string | null }>(folders: T[]): T[] {
  const keys = new Set(folders.map((folder) => folder.key));
  const children = new Map<string | null, T[]>();
  for (const folder of folders) {
    // An orphan (parent not captured) is listed as a root rather than dropped.
    const parent = folder.parentKey !== null && keys.has(folder.parentKey) ? folder.parentKey : null;
    const list = children.get(parent) ?? [];
    list.push(folder);
    children.set(parent, list);
  }
  const out: T[] = [];
  const visit = (parent: string | null) => {
    for (const folder of children.get(parent) ?? []) {
      out.push(folder);
      visit(folder.key);
    }
  };
  visit(null);
  return out;
}

function folderNode(path: string): FolderNode {
  const normalized = normalizePath(path);
  const parent = parentPath(normalized);
  return {
    key: folderKey(normalized),
    path: normalized,
    name: normalized.slice(normalized.lastIndexOf("/") + 1),
    parentKey: parent === null ? null : folderKey(parent),
  };
}

function permissionRow(path: string, subjectType: SubjectType, subjectKey: string, subjectName: string, level: PermissionLevel): FolderPermission {
  const normalized = normalizePath(path);
  return {
    key: permissionKey(folderKey(normalized), subjectType, subjectKey),
    folderKey: folderKey(normalized),
    folderPath: normalized,
    subjectType,
    subjectKey,
    subjectName,
    actions: normalizeActions(LEVEL_ACTIONS[level]),
    inheritedActions: [],
  };
}

// ---------------------------------------------------------------------------
// Tool configuration
// ---------------------------------------------------------------------------

function candidates(...roleNames: string[]): ReviewCandidates {
  return { roles: roleNames.map(normalizeKey), users: [], companies: [] };
}

/** Workflow-level settings as the Reviews API echoes them; identical on every project. */
function workflowOptions(): Record<string, unknown> {
  return {
    additionalOptions: { initiatorEditPermissions: ["REVIEWER_ASSIGNMENTS_AND_DURATION"], approverEditPermissions: [] },
    approvalStatusOptions: [
      { label: "Approved", value: "APPROVED", builtIn: true },
      { label: "Rejected", value: "REJECTED", builtIn: true },
    ],
    copyFilesOptions: { enabled: false },
  };
}

function reviewerOptions(): Record<string, unknown> {
  return { dueDateType: "CALENDAR_DAY", groupReview: { enabled: false } };
}

function approverOptions(): Record<string, unknown> {
  return { dueDateType: "CALENDAR_DAY" };
}

function standardWorkflows(): ReviewWorkflow[] {
  return [
    {
      key: normalizeKey("Drawing Approval"),
      name: "Drawing Approval",
      description: "Architect review, then Project Manager approval, for drawings issued from 02 WIP.",
      status: "ACTIVE",
      initiators: candidates("Architect", "Project Manager", "Document Controller"),
      steps: [
        { order: 1, name: "Architect review", type: "REVIEWER", durationDays: 5, candidates: candidates("Architect", "Design Consultant"), options: reviewerOptions() },
        { order: 2, name: "PM approval", type: "APPROVER", durationDays: 3, candidates: candidates("Project Manager"), options: approverOptions() },
      ],
      options: workflowOptions(),
    },
    {
      key: normalizeKey("Design Review"),
      name: "Design Review",
      description: "Consultant review of design packages with Owner sign-off.",
      status: "ACTIVE",
      initiators: candidates("Design Consultant", "Architect"),
      steps: [
        { order: 1, name: "Consultant review", type: "REVIEWER", durationDays: 7, candidates: candidates("Design Consultant"), options: reviewerOptions() },
        { order: 2, name: "Owner Approval", type: "APPROVER", durationDays: 5, candidates: candidates("Owner Representative"), options: approverOptions() },
      ],
      options: workflowOptions(),
    },
    {
      key: normalizeKey("Submittal Package Review"),
      name: "Submittal Package Review",
      description: "Architect review of submittal packages before they are returned to the trade.",
      status: "ACTIVE",
      initiators: candidates("Project Engineer"),
      steps: [
        { order: 1, name: "Architect review", type: "REVIEWER", durationDays: 10, candidates: candidates("Architect"), options: reviewerOptions() },
      ],
      options: workflowOptions(),
    },
  ];
}

function standardSubmittals(): SubmittalSettings {
  return {
    managerMappings: [
      { key: "ROLE|project manager", subjectType: "ROLE", subjectKey: normalizeKey("Project Manager"), subjectName: "Project Manager" },
    ],
    itemTypes: ["Shop Drawings", "Product Data", "Samples", "Mock-ups", "Warranties"].map((title) => ({
      key: normalizeKey(title),
      title,
      active: true,
    })),
    settings: { customIdentifier: { enabled: true, sequenceType: "global" }, defaultReviewDays: 10 },
  };
}

function standardForms(): { templates: FormTemplate[] } {
  const templates: Array<[string, string]> = [
    ["Daily Report", "Daily Report"],
    ["Safety Inspection", "Safety"],
    ["Pre-Task Plan", "Safety"],
    ["QA/QC Checklist", "Quality"],
    ["Punch Walk", "Punch List"],
  ];
  return { templates: templates.map(([name, type]) => ({ key: normalizeKey(name), name, type, status: "active" })) };
}

/** Tree-shaped config (asset categories, locations) is keyed like folders: by normalised path. */
function treeNodes(paths: string[]): Array<{ key: string; name: string; path: string; parentKey: string | null }> {
  return paths.map((path) => {
    const node = folderNode(path);
    return { key: node.key, name: node.name, path: node.path, parentKey: node.parentKey };
  });
}

function standardAssets(): AssetsConfig {
  return {
    categories: treeNodes([
      "/Mechanical",
      "/Mechanical/AHU",
      "/Mechanical/VAV Box",
      "/Electrical",
      "/Electrical/Panelboard",
      "/Plumbing",
      "/Plumbing/Pump",
    ]).map(({ key, name, parentKey }) => ({ key, name, parentKey })),
    statusSets: [{ key: normalizeKey("Default"), name: "Default", statuses: ["Ordered", "Delivered", "Installed", "Commissioned"] }],
    customAttributes: [
      { key: normalizeKey("Manufacturer"), name: "Manufacturer", dataType: "text", required: true },
      { key: normalizeKey("Warranty End"), name: "Warranty End", dataType: "date", required: false },
    ],
  };
}

function standardLocations(): { nodes: LocationNode[] } {
  return {
    nodes: treeNodes([
      "/Building A",
      "/Building A/Level 1",
      "/Building A/Level 2",
      "/Building A/Level 3",
      "/Building A/Level 4",
      "/Building B",
      "/Building B/Level 1",
      "/Building B/Level 2",
      "/Site",
    ]),
  };
}

function standardIssues(): IssuesConfig {
  const types: Array<[string, string[]]> = [
    ["Quality", ["Defect", "Damage", "Incomplete Work"]],
    ["Safety", ["Hazard", "Near Miss", "Violation"]],
    ["Design", ["Clash", "Missing Information", "Design Change"]],
    ["Commissioning", ["Functional Test", "Pre-Functional Checklist"]],
    ["Punch List", ["Punch Item", "Owner Punch"]],
  ];
  return {
    types: types.map(([title, subtypes]) => ({ key: normalizeKey(title), title, active: true, subtypes })),
    customAttributes: [
      { key: normalizeKey("Cost Impact"), name: "Cost Impact", dataType: "list", required: true, values: ["Yes", "No", "Unknown"] },
      { key: normalizeKey("Trade"), name: "Trade", dataType: "list", required: false, values: ["General", "Mechanical", "Electrical", "Plumbing", "Drywall", "Concrete"] },
    ],
    rootCauses: ["Design Error", "Coordination", "Workmanship", "Owner Change", "Unforeseen Condition"],
  };
}

/**
 * Takeoff on the legacy classification systems (UniFormat as
 * CLASSIFICATION_SYSTEM_1), which the Executive Takeoff and Cost dashboards
 * were built against.
 */
function legacyTakeoff(): TakeoffConfig {
  return {
    classificationSystems: [
      { key: normalizeKey("UniFormat 2010"), name: "UniFormat 2010", fields: ["classification1_id", "classification1_code", "classification1_name"] },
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
}

/**
 * A project migrated to Forma Classifications: the legacy systems are gone (the
 * deprecated endpoint answers 409 for migrated projects) and items reference a
 * classification by id + system instead of the classification1_* columns.
 */
function newClassificationsTakeoff(): TakeoffConfig {
  return {
    classificationSystems: [
      { key: normalizeKey("Forma Classifications"), name: "Forma Classifications", fields: ["classification_id", "classification_system_id", "classification_code"] },
    ],
    dataSchema: [
      {
        key: "takeoff_items",
        entity: "takeoff_items",
        fields: ["id", "project_id", "package_id", "type_id", "name", "quantity", "unit", "classification_id", "classification_system_id"],
        version: "2",
      },
      { key: "takeoff_types", entity: "takeoff_types", fields: ["id", "name", "classification_id"], version: "2" },
      { key: "takeoff_packages", entity: "takeoff_packages", fields: ["id", "name"], version: "1" },
    ],
  };
}

// ---------------------------------------------------------------------------
// Ids
// ---------------------------------------------------------------------------

/** Data Management folder URN, unique per project and path. */
export function demoFolderUrn(projectId: string, key: string): string {
  const bytes = Buffer.from(sha256(`${projectId}|folder|${key}`).slice(0, 32), "hex");
  return `urn:adsk.wipprod:fs.folder:co.${bytes.toString("base64url").slice(0, 22)}`;
}

/** Autodesk (Oxygen) id: 12 upper-case alphanumerics, stable per email. */
function demoAutodeskId(email: string): string {
  return BigInt("0x" + sha256(`autodesk|${email}`).slice(0, 16)).toString(36).toUpperCase().padStart(12, "0").slice(0, 12);
}

/**
 * Stamps a model with the ids the target project would report: account-level
 * ids for companies, roles and users (the same on every project, as in Forma),
 * per-project ids for folders, workflows and tool settings. GROUP "Everyone"
 * carries the project id as its subjectId to match the permission model.
 *
 * Ids are pure functions of (project, key), so re-stamping after a write never
 * changes the id of an entity that was already there.
 */
export function localizeDemoIds(model: ConfigModel, projectId: string): ConfigModel {
  const out = cloneModel(model);
  const local = (kind: string, key: string) => demoUuid(`${projectId}|${kind}|${key}`);
  const roleId = (key: string) => demoUuid(`role|${key}`);
  const companyId = (key: string) => demoUuid(`company|${key}`);
  const userId = (email: string) => demoUuid(`user|${email}`);

  for (const company of out.companies) company.id = companyId(company.key);
  for (const role of out.roles) role.id = roleId(role.key);
  for (const member of out.members) {
    member.id = userId(member.key);
    member.autodeskId = demoAutodeskId(member.key);
  }
  for (const folder of out.folders) folder.id = demoFolderUrn(projectId, folder.key);
  for (const row of out.permissions) {
    row.subjectId =
      row.subjectType === "ROLE"
        ? roleId(row.subjectKey)
        : row.subjectType === "COMPANY"
          ? companyId(row.subjectKey)
          : row.subjectType === "USER"
            ? userId(row.subjectKey)
            : projectId;
  }
  for (const workflow of out.reviews.workflows) workflow.id = local("reviewWorkflow", workflow.key);
  for (const mapping of out.submittals.managerMappings) mapping.id = local("submittalManager", mapping.key);
  for (const itemType of out.submittals.itemTypes) itemType.id = local("submittalItemType", itemType.key);
  for (const template of out.forms.templates) template.id = local("formTemplate", template.key);
  for (const category of out.assets.categories) category.id = local("assetCategory", category.key);
  for (const statusSet of out.assets.statusSets) statusSet.id = local("assetStatusSet", statusSet.key);
  for (const attribute of out.assets.customAttributes) attribute.id = local("assetCustomAttribute", attribute.key);
  for (const node of out.locations.nodes) node.id = local("location", node.key);
  for (const issueType of out.issues.types) issueType.id = local("issueType", issueType.key);
  for (const attribute of out.issues.customAttributes) attribute.id = local("issueCustomAttribute", attribute.key);
  for (const system of out.takeoff.classificationSystems) system.id = local("classificationSystem", system.key);
  return out;
}

// ---------------------------------------------------------------------------
// Projects
// ---------------------------------------------------------------------------

type Variant = {
  folders: FolderSetKind;
  /** Folder subtrees this project never created. */
  omitFolders?: string[];
  /** Workflows this project never set up. */
  omitWorkflows?: string[];
  /** A direct USER grant given to the project's (first) member holding `role`. */
  directUserGrant?: { path: string; role: string; level: PermissionLevel };
  newClassifications?: boolean;
};

type ProjectSpec = { name: string; template: boolean; type: string; variant: Variant };

const PROJECT_TYPES: Record<string, string> = {
  "Harbor Point Tower": "Office",
  "Riverside Medical Center": "Hospital",
  "Cedar Ridge Elementary": "Education Facility",
  "Maple Grove Library": "Library",
  "Granite Falls Fire Station": "Police / Fire",
  "Willow Creek Apartments": "Multi-Family Housing",
  "Pine Hollow Community Center": "Government Building",
  "Eastgate Medical Office": "Medical Office",
  "Northshore Parking Structure": "Parking Structure / Garage",
  "Oakmont High School Addition": "Education Facility",
  "Silver Lake Senior Living": "Assisted Living / Nursing Home",
  "Ironwood Distribution Center": "Warehouse (non-manufacturing)",
  "Meadowbrook Townhomes": "Multi-Family Housing",
  "Copper Canyon Retail Plaza": "Retail",
  "Foxglove Hotel Renovation": "Hotel / Motel",
  "Brookside Water Treatment Plant": "Water Supply",
  "Highland Transit Station": "Transportation Building",
  "Juniper Court Mixed Use": "Commercial",
  "Stonebridge Office Park": "Office",
  "Elm Street Police Precinct": "Police / Fire",
  "Redwood Science Building": "Research Facility / Laboratory",
  "Clearwater Aquatic Center": "Government Building",
  "Lakeside Logistics Hub": "Warehouse (non-manufacturing)",
  "Summit Data Center": "Data Center",
  "Old Mill Lofts": "Multi-Family Housing",
  "Bayview Clinic": "Medical Office",
  "Aspen Heights Residences": "Multi-Family Housing",
  "Bluewater Marina Terminal": "Seaport",
  "Crescent Bay Hotel": "Hotel / Motel",
  "Driftwood Commons": "Retail",
  "Evergreen Research Campus": "Research Facility / Laboratory",
  "Falcon Ridge Arena": "Stadium/Arena",
  "Glenview Courthouse": "Court House",
  "Hawthorne Middle School": "Education Facility",
  "Ivy Lane Assisted Living": "Assisted Living / Nursing Home",
  "Kingsbridge Rail Depot": "Rail",
  "Lantern Square Offices": "Office",
  "Mariner Point Condominiums": "Multi-Family Housing",
  "Orchard Valley Winery": "Manufacturing / Factory",
  "Prairie Wind Substation": "Utilities",
  "Quarry Hill Cold Storage": "Warehouse (non-manufacturing)",
  "Rosewood Performing Arts Center": "Performing Arts",
  "Sandstone University Library": "Library",
  "Thornbury Bridge Rehabilitation": "Bridge",
  "Union Square Parking Garage": "Parking Structure / Garage",
  "Westfield Manufacturing Plant": "Manufacturing / Factory",
  [DEMO_TAKEOFF_PILOT_NAME]: "Office",
};

const TIMEZONES = ["America/New_York", "America/Chicago", "America/Denver", "America/Phoenix", "America/Los_Angeles"];

function drift(name: string): Variant {
  if (name === DEMO_DRIFT_PROJECTS.missingDesignCoordination) {
    return { folders: "standard", omitFolders: ["/Project Files/Design Coordination"] };
  }
  if ((DEMO_DRIFT_PROJECTS.missingDesignReview as readonly string[]).includes(name)) {
    return { folders: "standard", omitWorkflows: ["Design Review"] };
  }
  if (name === DEMO_DRIFT_PROJECTS.directUserPermission) {
    // Someone gave the superintendent the contracts directly instead of a role.
    return { folders: "standard", directUserGrant: { path: "/Project Files/Commercial", role: "Superintendent", level: "VIEW_DOWNLOAD" } };
  }
  if (name === DEMO_DRIFT_PROJECTS.legacyFolders) return { folders: "legacy" };
  if (name === DEMO_DRIFT_PROJECTS.newClassifications) return { folders: "standard", newClassifications: true };
  return { folders: "standard" };
}

function projectSpecs(): ProjectSpec[] {
  const production = (name: string): ProjectSpec => ({ name, template: false, type: PROJECT_TYPES[name] ?? "Commercial", variant: drift(name) });
  return [
    { name: TEMPLATE_STANDARD, template: true, type: "Template Project", variant: { folders: "standard" } },
    { name: TEMPLATE_LEGACY, template: true, type: "Template Project", variant: { folders: "legacy", omitWorkflows: ["Design Review"] } },
    { name: TEMPLATE_HEALTHCARE, template: true, type: "Template Project", variant: { folders: "healthcare" } },
    ...DEMO_PILOT_NAMES.map(production),
    ...DEMO_WAVE1_NAMES.map(production),
    ...DEMO_ENTERPRISE_NAMES.map(production),
    production(DEMO_TAKEOFF_PILOT_NAME),
  ];
}

const DAY_MS = 86_400_000;

function buildProject(
  spec: ProjectSpec,
  /** 1-based position among templates, or among production projects. */
  ordinal: number,
  roster: Person[],
  referenceDate: string,
): { summary: ProjectSummary; model: ConfigModel } {
  const id = demoProjectIdByName(spec.name);
  const rand = seededRandom(`${spec.name}|project`);
  const reference = Date.parse(referenceDate);

  // Templates were set up long before the projects cut from them.
  const ageDays = spec.template ? 420 + Math.floor(rand() * 300) : 21 + Math.floor(rand() * 540);
  const createdAt = new Date(reference - ageDays * DAY_MS - Math.floor(rand() * DAY_MS)).toISOString();
  const updatedAt = new Date(reference - Math.floor(rand() * 14) * DAY_MS - Math.floor(rand() * DAY_MS)).toISOString();
  const timezone = spec.template ? "America/Chicago" : pick(rand, TIMEZONES);
  const jobNumber = spec.template
    ? `TPL-${String(ordinal).padStart(2, "0")}`
    : `NW-${createdAt.slice(2, 4)}-${String(100 + ordinal).padStart(4, "0")}`;

  const members = selectMembers(roster, spec.name, !spec.template);

  const set = folderSet(spec.variant.folders);
  const omitted = spec.variant.omitFolders ?? [];
  const folders = folderTreeOrder(
    set.paths.filter((path) => !omitted.some((root) => isWithin(path, root))).map(folderNode),
  );
  const folderKeys = new Set(folders.map((folder) => folder.key));
  const permissions = set.grants
    .filter((item) => folderKeys.has(folderKey(item.path)))
    .map((item) => permissionRow(item.path, item.subjectType, subjectKeyFor(item.subjectType, item.subject), item.subject, item.level));
  if (spec.variant.directUserGrant) {
    const { path, role, level } = spec.variant.directUserGrant;
    const member = members.find((candidate) => candidate.roleKeys.includes(normalizeKey(role)));
    if (member) permissions.push(permissionRow(path, "USER", member.key, member.name, level));
  }

  const omitWorkflows = new Set((spec.variant.omitWorkflows ?? []).map(normalizeKey));
  const workflows = standardWorkflows().filter((workflow) => !omitWorkflows.has(workflow.key));

  const model: ConfigModel = {
    schemaVersion: 1,
    capturedAt: referenceDate,
    source: { kind: spec.template ? "template" : "project", workspace: "demo", projectId: id, projectName: spec.name },
    domains: [...ALL_DOMAINS],
    project: {
      name: spec.name,
      type: spec.type,
      classification: spec.template ? "template" : "production",
      status: "active",
      platform: "acc",
      jobNumber,
      timezone,
      products: projectProducts(),
    },
    companies: demoCompanies(),
    roles: demoRoles(),
    members,
    folders,
    permissions,
    reviews: { workflows },
    submittals: standardSubmittals(),
    forms: standardForms(),
    assets: standardAssets(),
    locations: standardLocations(),
    issues: standardIssues(),
    takeoff: spec.variant.newClassifications ? newClassificationsTakeoff() : legacyTakeoff(),
    warnings: [],
  };

  const finished = recomputeInheritance(localizeDemoIds(model, id));
  return { summary: demoSummary(finished, id, createdAt, updatedAt, false), model: finished };
}

/** ProjectSummary as the Hub Admin projects list would report it. */
export function demoSummary(model: ConfigModel, id: string, createdAt: string, updatedAt: string, isSandbox: boolean): ProjectSummary {
  return {
    id,
    name: model.project?.name ?? model.source.projectName ?? id,
    type: model.project?.type,
    classification: model.project?.classification,
    status: model.project?.status ?? "active",
    platform: model.project?.platform ?? "acc",
    jobNumber: model.project?.jobNumber,
    memberCount: model.members.length,
    createdAt,
    updatedAt,
    isSandbox,
  };
}

export type DemoHub = { hubName: string; projects: Array<{ summary: ProjectSummary; model: ConfigModel }> };

/**
 * Builds the whole demo hub: 3 templates, then the 47 production projects in
 * rollout order (pilots, wave 1, enterprise, Riverside Takeoff Pilot).
 * Pure and deterministic: the same reference date always yields the same hub.
 */
export function buildDemoHub(referenceDate: string = DEMO_REFERENCE_DATE): DemoHub {
  const roster = buildRoster();
  const counters = { template: 0, production: 0 };
  return {
    hubName: DEMO_HUB_NAME,
    projects: projectSpecs().map((spec) =>
      buildProject(spec, spec.template ? ++counters.template : ++counters.production, roster, referenceDate),
    ),
  };
}

// ---------------------------------------------------------------------------
// New projects (sandbox projects created through the source)
// ---------------------------------------------------------------------------

export type NewDemoProject = { projectId: string; name: string; type?: string; jobNumber?: string; at: string };

/** Change Lab's own test projects default to Forma's "Demonstration Project" type. */
const SANDBOX_PROJECT_TYPE = "Demonstration Project";

/**
 * A project created from a template: Forma copies the template's folders,
 * permissions, members and tool settings; everything gets the new project's ids.
 */
export function copyDemoTemplateModel(template: ConfigModel, input: NewDemoProject): ConfigModel {
  const model = cloneModel(template);
  model.capturedAt = input.at;
  model.source = { kind: "project", workspace: "demo", projectId: input.projectId, projectName: input.name };
  model.domains = [...ALL_DOMAINS].filter((domain) => template.domains.includes(domain));
  model.project = {
    ...(template.project ?? { products: projectProducts() }),
    name: input.name,
    type: input.type ?? SANDBOX_PROJECT_TYPE,
    classification: "production",
    status: "active",
    jobNumber: input.jobNumber,
  };
  model.warnings = [];
  return recomputeInheritance(localizeDemoIds(model, input.projectId));
}

/**
 * A blank project: Forma creates the two user-facing roots; the account's roles
 * and companies are available to it. No members, grants or tool settings yet.
 */
export function blankDemoProjectModel(input: NewDemoProject): ConfigModel {
  const model = emptyModel(
    { kind: "project", workspace: "demo", projectId: input.projectId, projectName: input.name },
    ALL_DOMAINS,
    input.at,
  );
  model.project = {
    name: input.name,
    type: input.type ?? SANDBOX_PROJECT_TYPE,
    classification: "production",
    status: "active",
    platform: "acc",
    jobNumber: input.jobNumber,
    timezone: "America/Chicago",
    products: projectProducts(),
  };
  model.companies = demoCompanies();
  model.roles = demoRoles();
  model.folders = ["/Project Files", "/Plans"].map(folderNode);
  return localizeDemoIds(model, input.projectId);
}
