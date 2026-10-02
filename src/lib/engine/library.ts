import { normalizeKey } from "../model/keys";
import type { Assertion, Persona, RegressionTest, Severity, TestSuite } from "../model/types";

/**
 * Built-in test library. Templates refer to personas by NAME using
 * personaId: "persona:<Persona name>"; instantiateTemplate resolves those to
 * the workspace's persona ids.
 *
 * Every template must pass on the 2026 Standard Project Template with the four
 * library personas below — tests/engine-library.test.ts holds that line, so
 * the seeded baseline is green and a red result always means a real change.
 */
export type LibraryTemplate = {
  key: string;
  name: string;
  description: string;
  suite: TestSuite;
  severity: Severity;
  tags: string[];
  assertion: Assertion;
};

/** Prefix for a persona referenced by name rather than id. */
export const PERSONA_REF_PREFIX = "persona:";

export function personaRef(name: string): string {
  return PERSONA_REF_PREFIX + name;
}

/** The persona name in a "persona:<Name>" reference, or null for a plain id. */
export function personaRefName(personaId: string): string | null {
  return typeof personaId === "string" && personaId.startsWith(PERSONA_REF_PREFIX)
    ? personaId.slice(PERSONA_REF_PREFIX.length)
    : null;
}

/**
 * A persona by id, or by name for a "persona:<Name>" reference (normalised,
 * so "persona:owner viewer" finds "Owner Viewer"). Null when nothing matches.
 */
export function resolvePersonaRef(personaId: string, personas: Persona[]): Persona | null {
  const byId = personas.find((persona) => persona.id === personaId);
  if (byId) return byId;
  const name = personaRefName(personaId);
  if (name === null) return null;
  const key = normalizeKey(name);
  return personas.find((persona) => normalizeKey(persona.name) === key) ?? null;
}

/**
 * The personas the library is written against (docs/ARCHITECTURE.md › Seeded
 * demo story). The seed creates exactly these; any workspace that wants the
 * library's permission and workflow templates needs personas with these names.
 */
export const LIBRARY_PERSONAS: Array<Omit<Persona, "id" | "createdAt" | "updatedAt">> = [
  {
    name: "Project Manager",
    description: "General contractor project manager and project administrator.",
    companyName: "Northwind Construction",
    roleNames: ["Project Manager"],
    projectAdmin: true,
    products: [
      { key: "projectAdministration", access: "administrator" },
      { key: "docs", access: "administrator" },
      { key: "build", access: "administrator" },
      { key: "cost", access: "member" },
      { key: "insight", access: "member" },
    ],
  },
  {
    name: "Architect",
    description: "Design architect on the project team.",
    companyName: "Fabrikam Architects",
    roleNames: ["Architect"],
    projectAdmin: false,
    products: [
      { key: "docs", access: "member" },
      { key: "designCollaboration", access: "member" },
    ],
  },
  {
    name: "Subcontractor PM",
    description: "Trade partner project manager (mechanical subcontractor).",
    companyName: "Contoso Mechanical",
    roleNames: ["Subcontractor"],
    projectAdmin: false,
    products: [
      { key: "docs", access: "member" },
      { key: "build", access: "member" },
      { key: "cost", access: "none" },
    ],
  },
  {
    name: "Owner Viewer",
    description: "Owner's representative with read access for reporting.",
    companyName: "Tailspin Development",
    roleNames: ["Owner Representative"],
    projectAdmin: false,
    products: [
      { key: "docs", access: "member" },
      { key: "insight", access: "member" },
    ],
  },
];

const OWNER = personaRef("Owner Viewer");
const SUB_PM = personaRef("Subcontractor PM");
const ARCHITECT = personaRef("Architect");
const PM = personaRef("Project Manager");

export const TEST_LIBRARY: LibraryTemplate[] = [
  // --- permissions -------------------------------------------------------
  {
    key: "perm.owner-never-commercial",
    name: "Owner Viewer must never see /Project Files/Commercial",
    description: "Contracts and change orders are GC-commercial. The owner must not see the folder at all, inherited or explicit.",
    suite: "permissions",
    severity: "blocker",
    tags: ["owner", "commercial", "confidentiality"],
    assertion: { kind: "folder_access", personaId: OWNER, folderPath: "/Project Files/Commercial", op: "none", level: "NONE" },
  },
  {
    key: "perm.sub-upload-trade-partners",
    name: "Subcontractor PM can upload to /Project Files/Trade Partners",
    description: "Trade partners exchange shop drawings and RFIs through this folder; losing upload stalls the submittal loop.",
    suite: "permissions",
    severity: "blocker",
    tags: ["subcontractor", "upload"],
    assertion: {
      kind: "folder_access",
      personaId: SUB_PM,
      folderPath: "/Project Files/Trade Partners",
      op: "at_least",
      level: "VIEW_DOWNLOAD_UPLOAD",
    },
  },
  {
    key: "perm.sub-no-owner-confidential",
    name: "Subcontractor PM has no access to /Project Files/Owner Confidential",
    description: "Owner Confidential holds owner financials and legal correspondence. No trade partner may see it.",
    suite: "permissions",
    severity: "blocker",
    tags: ["subcontractor", "owner", "confidentiality"],
    assertion: { kind: "folder_access", personaId: SUB_PM, folderPath: "/Project Files/Owner Confidential", op: "none", level: "NONE" },
  },
  {
    key: "perm.architect-edit-wip",
    name: "Architect can edit /Project Files/02 WIP",
    description: "The design team authors in WIP; without Edit they cannot version their own models.",
    suite: "permissions",
    severity: "major",
    tags: ["architect", "design"],
    assertion: { kind: "folder_access", personaId: ARCHITECT, folderPath: "/Project Files/02 WIP", op: "at_least", level: "EDIT" },
  },
  {
    key: "perm.pm-manage-commercial",
    name: "Project Manager manages /Project Files/Commercial",
    description: "The GC project manager owns the commercial record and must be able to manage its permissions.",
    suite: "permissions",
    severity: "major",
    tags: ["project-manager", "commercial"],
    assertion: { kind: "folder_access", personaId: PM, folderPath: "/Project Files/Commercial", op: "at_least", level: "MANAGE" },
  },
  {
    key: "perm.everyone-view-published",
    name: "Everyone can view /Project Files/03 Published",
    description:
      "Published drawings are the project record; every member must see them. Checked as the Owner Viewer, the least-privileged library persona, so only Everyone-level grants can satisfy it.",
    suite: "permissions",
    severity: "major",
    tags: ["everyone", "published"],
    assertion: { kind: "folder_access", personaId: OWNER, folderPath: "/Project Files/03 Published", op: "at_least", level: "VIEW" },
  },

  // --- structure ---------------------------------------------------------
  {
    key: "struct.required-folders",
    name: "Every project requires /Project Files/01 Shared, /02 WIP, /03 Published",
    description: "The ISO 19650-style Shared / WIP / Published spine every standard project starts from.",
    suite: "structure",
    severity: "blocker",
    tags: ["folders", "standard"],
    assertion: {
      kind: "folder_exists",
      paths: ["/Project Files/01 Shared", "/Project Files/02 WIP", "/Project Files/03 Published"],
    },
  },
  {
    key: "struct.commercial-exists",
    name: "Commercial folder exists",
    description: "Commercial permissions are only enforceable when the folder is where the standard expects it.",
    suite: "structure",
    severity: "major",
    tags: ["folders", "commercial"],
    assertion: { kind: "folder_exists", paths: ["/Project Files/Commercial"] },
  },
  {
    key: "struct.no-old-drawings",
    name: "No legacy /Project Files/Old Drawings folder",
    description: "The 2024 template's Old Drawings folder was retired; superseded sheets now live under /Plans/Superseded.",
    suite: "structure",
    severity: "minor",
    tags: ["folders", "legacy"],
    assertion: { kind: "folder_absent", paths: ["/Project Files/Old Drawings"] },
  },

  // --- governance --------------------------------------------------------
  {
    key: "gov.no-user-permissions",
    name: "No user-level folder permissions",
    description: "Grant by role or company so access follows staffing changes. Project administrators are exempt.",
    suite: "governance",
    severity: "major",
    tags: ["permissions", "hygiene"],
    assertion: { kind: "no_direct_user_permissions", exceptPaths: [] },
  },
  {
    key: "gov.max-managers-commercial",
    name: "At most 2 managers on /Project Files/Commercial",
    description: "Manage on Commercial lets a subject re-share contracts. Keep explicit managers to a short, named list.",
    suite: "governance",
    severity: "major",
    tags: ["permissions", "commercial"],
    assertion: { kind: "max_managers", folderPath: "/Project Files/Commercial", max: 2 },
  },
  {
    key: "gov.document-controller",
    name: "At least one Document Controller",
    description: "Document control owns the folder standard and the submittal log; a project without one drifts.",
    suite: "governance",
    severity: "major",
    tags: ["members", "roles"],
    assertion: { kind: "member_role_count", roleName: "Document Controller", min: 1 },
  },
  {
    key: "gov.issues-cost-impact",
    name: "Issues require \"Cost Impact\"",
    description: "Cost reporting groups issues by Cost Impact; it must be a required issue attribute.",
    suite: "governance",
    severity: "major",
    tags: ["issues", "custom-attributes"],
    assertion: { kind: "custom_attribute_required", tool: "issues", name: "Cost Impact" },
  },

  // --- workflow ----------------------------------------------------------
  {
    key: "wf.architect-initiate-drawing-approval",
    name: "Architect can initiate Drawing Approval",
    description: "Architects start the drawing approval review for every issued sheet set.",
    suite: "workflow",
    severity: "major",
    tags: ["reviews", "architect"],
    assertion: { kind: "review_can_initiate", personaId: ARCHITECT, workflowName: "Drawing Approval", expected: true },
  },
  {
    key: "wf.design-review-owner-approval",
    name: "Design Review contains Owner Approval",
    description: "The owner signs off every design review: the Owner Approval step with the Owner Representative role must stay in the workflow.",
    suite: "workflow",
    severity: "blocker",
    tags: ["reviews", "owner"],
    assertion: {
      kind: "review_step_candidate",
      workflowName: "Design Review",
      stepName: "Owner Approval",
      candidateType: "role",
      candidate: "Owner Representative",
      stepType: "APPROVER",
      present: true,
    },
  },
  {
    key: "wf.drawing-approval-max-days",
    name: "Drawing Approval steps ≤ 10 days",
    description: "No single approval step may hold a drawing for more than ten days.",
    suite: "workflow",
    severity: "minor",
    tags: ["reviews", "durations"],
    assertion: { kind: "review_max_step_days", workflowName: "Drawing Approval", maxDays: 10 },
  },
  {
    key: "wf.submittal-managers",
    name: "Only Project Managers / Document Controllers administer Submittals",
    description: "Submittal managers can re-route and close any submittal. Map the role only — never a company or a person.",
    suite: "workflow",
    severity: "major",
    tags: ["submittals", "governance"],
    assertion: { kind: "submittal_managers_only", roleNames: ["Project Manager", "Document Controller"] },
  },
  {
    key: "wf.sub-respond-submittals",
    name: "Subcontractor PM can respond to Submittals",
    description: "Trade partners respond to submittals in Build; they need at least Build member access.",
    suite: "workflow",
    severity: "major",
    tags: ["submittals", "subcontractor", "products"],
    assertion: { kind: "tool_access", personaId: SUB_PM, tool: "build", op: "at_least", access: "member" },
  },

  // --- integration -------------------------------------------------------
  {
    key: "int.executive-takeoff-classification",
    name: "ExecutiveTakeoff.pbix expects takeoff_items.classification1_id",
    description: "The executive takeoff report joins takeoff items to UniFormat through classification1_id.",
    suite: "integration",
    severity: "blocker",
    tags: ["takeoff", "power-bi", "data-connector"],
    assertion: {
      kind: "schema_fields_present",
      consumer: "ExecutiveTakeoff.pbix",
      entity: "takeoff_items",
      fields: ["classification1_id"],
    },
  },
  {
    key: "int.cost-dashboard-quantity-unit",
    name: "Cost dashboard expects takeoff_items.quantity, unit",
    description: "The cost dashboard prices quantities by unit; both columns must stay in the takeoff extract.",
    suite: "integration",
    severity: "major",
    tags: ["takeoff", "cost", "data-connector"],
    assertion: {
      kind: "schema_fields_present",
      consumer: "Cost dashboard",
      entity: "takeoff_items",
      fields: ["quantity", "unit"],
    },
  },
  {
    key: "int.no-legacy-type-id",
    name: "No deprecated field takeoff_items.legacy_type_id",
    description: "legacy_type_id was dropped from the extract contract; a project still exposing it is on an old schema.",
    suite: "integration",
    severity: "minor",
    tags: ["takeoff", "data-connector", "deprecation"],
    assertion: {
      kind: "schema_fields_absent",
      consumer: "Data Connector extract",
      entity: "takeoff_items",
      fields: ["legacy_type_id"],
    },
  },
  {
    key: "int.uniformat-exists",
    name: "Classification system \"UniFormat 2010\" exists",
    description: "Takeoff packages and the executive report classify against UniFormat 2010.",
    suite: "integration",
    severity: "major",
    tags: ["takeoff", "classifications"],
    assertion: { kind: "classification_system_exists", name: "UniFormat 2010" },
  },
];

export function getTemplate(key: string): LibraryTemplate | null {
  return TEST_LIBRARY.find((template) => template.key === key) ?? null;
}

/** The persona names a template needs (empty for model-only assertions). */
export function templatePersonaNames(template: LibraryTemplate): string[] {
  const id = assertionPersonaId(template.assertion);
  if (id === null) return [];
  const name = personaRefName(id);
  return name === null ? [] : [name];
}

/** The persona an assertion evaluates as, if any. */
export function assertionPersonaId(assertion: Assertion): string | null {
  return "personaId" in assertion && typeof assertion.personaId === "string" ? assertion.personaId : null;
}

export function instantiateTemplate(
  template: LibraryTemplate,
  personas: Persona[],
  now: string,
): { ok: true; test: Omit<RegressionTest, "id"> } | { ok: false; error: string } {
  const assertion = structuredClone(template.assertion);
  const ref = assertionPersonaId(assertion);
  if (ref !== null && "personaId" in assertion) {
    const persona = resolvePersonaRef(ref, personas);
    if (!persona) {
      const name = personaRefName(ref) ?? ref;
      return {
        ok: false,
        error: `"${template.name}" needs a persona named "${name}". Create it on the Test personas page, then add the test again.`,
      };
    }
    assertion.personaId = persona.id;
  }
  return {
    ok: true,
    test: {
      name: template.name,
      description: template.description,
      suite: template.suite,
      assertion,
      severity: template.severity,
      enabled: true,
      tags: [...template.tags],
      libraryKey: template.key,
      createdAt: now,
      updatedAt: now,
    },
  };
}
