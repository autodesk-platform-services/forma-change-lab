import { LEVEL_LABELS, PERMISSION_LEVELS } from "@/lib/model/permissions";
import type {
  Assertion,
  AssertionKind,
  LevelOp,
  PermissionLevel,
  ProductAccessLevel,
  Severity,
  TestSuite,
} from "@/lib/model/types";

/**
 * The assertion builder's vocabulary, shared by the client builder (labels,
 * which fields a kind needs) and the server action (parsing FormData back
 * into an Assertion). Pure and client-safe: it imports only types and
 * src/lib/model/permissions.ts.
 *
 * Assertion fields travel as form fields prefixed "a." (a.personaId,
 * a.folderPath…) so they can never collide with the test's own fields.
 */

export const FIELD_PREFIX = "a.";

export type KindMeta = { label: string; suite: TestSuite; hint: string };

export const KIND_META: Record<AssertionKind, KindMeta> = {
  folder_access: {
    label: "Persona folder access",
    suite: "permissions",
    hint: "What a persona can do on a folder, simulated from the explicit grants on it and its parents.",
  },
  folder_exists: { label: "Folders exist", suite: "structure", hint: "Every listed folder must exist." },
  folder_absent: {
    label: "Folders absent",
    suite: "structure",
    hint: "None of the listed folders may exist — retired or legacy folders.",
  },
  no_direct_user_permissions: {
    label: "No user-level folder grants",
    suite: "governance",
    hint: "Folders grant by role or company only, so access follows staffing changes. Project administrators are exempt.",
  },
  max_managers: {
    label: "Manager limit on a folder",
    suite: "governance",
    hint: "At most N subjects may hold explicit Manage on the folder.",
  },
  member_role_count: {
    label: "Members holding a role",
    suite: "governance",
    hint: "How many project members hold a role (a minimum, a maximum, or both).",
  },
  custom_attribute_required: {
    label: "Required custom attribute",
    suite: "governance",
    hint: "An Issues or Assets custom attribute exists and is marked required.",
  },
  form_template_exists: { label: "Form template exists", suite: "governance", hint: "A form template with this name exists." },
  issue_type_exists: { label: "Issue type exists", suite: "governance", hint: "An issue type with this title exists." },
  location_exists: { label: "Location exists", suite: "governance", hint: "A location with this path exists." },
  review_workflow_exists: {
    label: "Review workflow exists",
    suite: "workflow",
    hint: "A review workflow with this name exists (and, optionally, is active).",
  },
  review_step_candidate: {
    label: "Review step candidate",
    suite: "workflow",
    hint: "A role, company or user is (or is not) a candidate on a workflow step.",
  },
  review_can_initiate: {
    label: "Persona can initiate a review",
    suite: "workflow",
    hint: "Whether a persona can start a review with a workflow. A workflow with no initiators lets any member start it.",
  },
  review_max_step_days: {
    label: "Review step duration limit",
    suite: "workflow",
    hint: "No step of the workflow may take longer than N days.",
  },
  submittal_managers_only: {
    label: "Submittal managers by role only",
    suite: "workflow",
    hint: "Every submittal manager mapping is one of these roles, and none is a company or a person.",
  },
  tool_access: {
    label: "Persona product access",
    suite: "workflow",
    hint: "A persona's access to a Forma product (none < member < administrator), which governs its tools.",
  },
  schema_fields_present: {
    label: "Consumer expects fields",
    suite: "integration",
    hint: "A report or integration reads these fields; every one must be in the dataset schema.",
  },
  schema_fields_absent: {
    label: "Deprecated fields absent",
    suite: "integration",
    hint: "None of these fields may still be in the dataset schema.",
  },
  classification_system_exists: {
    label: "Classification system exists",
    suite: "integration",
    hint: "A takeoff classification system with this name exists.",
  },
};

/** Assertion kinds offered per suite, in builder order. */
export const SUITE_KINDS: Record<TestSuite, AssertionKind[]> = {
  permissions: ["folder_access"],
  structure: ["folder_exists", "folder_absent"],
  governance: [
    "no_direct_user_permissions",
    "max_managers",
    "member_role_count",
    "custom_attribute_required",
    "form_template_exists",
    "issue_type_exists",
    "location_exists",
  ],
  workflow: [
    "review_can_initiate",
    "review_step_candidate",
    "review_workflow_exists",
    "review_max_step_days",
    "submittal_managers_only",
    "tool_access",
  ],
  integration: ["schema_fields_present", "schema_fields_absent", "classification_system_exists"],
};

export const LEVEL_OP_LABELS: Record<LevelOp, string> = {
  at_least: "at least",
  at_most: "at most",
  exactly: "exactly",
  none: "no access to",
};

export const ACCESS_OP_LABELS: Record<"at_least" | "at_most" | "exactly", string> = {
  at_least: "at least",
  at_most: "at most",
  exactly: "exactly",
};

export const PRODUCT_ACCESS_LABELS: Record<ProductAccessLevel, string> = {
  none: "No access",
  member: "Member",
  administrator: "Administrator",
};

export const REVIEW_STEP_TYPES = ["INITIATOR", "REVIEWER", "APPROVER", "FINAL_APPROVER"];

export const SEVERITIES: Severity[] = ["blocker", "major", "minor"];

/** Levels a folder_access test can target (NONE is the "no access" op instead). */
export const TARGET_LEVELS: Array<{ value: PermissionLevel; label: string }> = PERMISSION_LEVELS.filter(
  (level) => level !== "NONE",
).map((level) => ({ value: level, label: LEVEL_LABELS[level] }));

// ---------------------------------------------------------------------------
// Assertion ↔ flat values
// ---------------------------------------------------------------------------

/** Defaults for a fresh assertion of `kind`. */
export function defaultValues(kind: AssertionKind): Record<string, string> {
  const base: Record<string, string> = { kind };
  switch (kind) {
    case "folder_access":
      return { ...base, op: "at_least", level: "VIEW" };
    case "tool_access":
      return { ...base, toolOp: "at_least", access: "member", tool: "build" };
    case "max_managers":
      return { ...base, max: "2" };
    case "member_role_count":
      return { ...base, roleMin: "1" };
    case "review_workflow_exists":
      return { ...base, expectActive: "true" };
    case "review_step_candidate":
      return { ...base, candidateType: "role", present: "true" };
    case "review_can_initiate":
      return { ...base, expected: "true" };
    case "review_max_step_days":
      return { ...base, maxDays: "10" };
    case "custom_attribute_required":
      return { ...base, attrTool: "issues" };
    default:
      return base;
  }
}

/** An existing assertion as the builder's flat string values. */
export function assertionValues(assertion: Assertion): Record<string, string> {
  const lines = (items: string[] | undefined) => (items ?? []).join("\n");
  switch (assertion.kind) {
    case "folder_access":
      return {
        kind: assertion.kind,
        personaId: assertion.personaId,
        folderPath: assertion.folderPath,
        op: assertion.op,
        level: assertion.op === "none" ? "VIEW" : assertion.level,
      };
    case "folder_exists":
    case "folder_absent":
      return { kind: assertion.kind, paths: lines(assertion.paths) };
    case "no_direct_user_permissions":
      return { kind: assertion.kind, exceptPaths: lines(assertion.exceptPaths) };
    case "max_managers":
      return { kind: assertion.kind, folderPath: assertion.folderPath, max: String(assertion.max) };
    case "tool_access":
      return {
        kind: assertion.kind,
        personaId: assertion.personaId,
        tool: assertion.tool,
        toolOp: assertion.op,
        access: assertion.access,
      };
    case "member_role_count":
      return {
        kind: assertion.kind,
        roleName: assertion.roleName,
        roleMin: assertion.min === undefined ? "" : String(assertion.min),
        roleMax: assertion.max === undefined ? "" : String(assertion.max),
      };
    case "review_workflow_exists":
      return { kind: assertion.kind, workflowName: assertion.workflowName, expectActive: String(assertion.expectActive) };
    case "review_step_candidate":
      return {
        kind: assertion.kind,
        workflowName: assertion.workflowName,
        candidateType: assertion.candidateType,
        candidate: assertion.candidate,
        stepType: assertion.stepType ? String(assertion.stepType) : "",
        stepName: assertion.stepName ?? "",
        present: String(assertion.present),
      };
    case "review_can_initiate":
      return {
        kind: assertion.kind,
        personaId: assertion.personaId,
        workflowName: assertion.workflowName,
        expected: String(assertion.expected),
      };
    case "review_max_step_days":
      return { kind: assertion.kind, workflowName: assertion.workflowName, maxDays: String(assertion.maxDays) };
    case "submittal_managers_only":
      return { kind: assertion.kind, roleNames: lines(assertion.roleNames) };
    case "custom_attribute_required":
      return { kind: assertion.kind, attrTool: assertion.tool, name: assertion.name };
    case "form_template_exists":
      return { kind: assertion.kind, name: assertion.name };
    case "issue_type_exists":
      return { kind: assertion.kind, name: assertion.title };
    case "location_exists":
      return { kind: assertion.kind, name: assertion.path };
    case "schema_fields_present":
    case "schema_fields_absent":
      return {
        kind: assertion.kind,
        consumer: assertion.consumer,
        entity: assertion.entity,
        fields: (assertion.fields ?? []).join(", "),
      };
    case "classification_system_exists":
      return { kind: assertion.kind, name: assertion.name };
    default:
      return { kind: String((assertion as { kind?: unknown }).kind ?? "") };
  }
}

// ---------------------------------------------------------------------------
// FormData → Assertion (server action side)
// ---------------------------------------------------------------------------

function splitLines(value: string): string[] {
  return [...new Set(value.split(/\r?\n/).map((line) => line.trim()).filter(Boolean))];
}

function splitList(value: string): string[] {
  return [...new Set(value.split(/[\n,]/).map((item) => item.trim()).filter(Boolean))];
}

function folderPath(value: string): string {
  const trimmed = value.trim().replace(/\/+$/, "");
  if (!trimmed) return "";
  return trimmed.startsWith("/") ? trimmed : `/${trimmed}`;
}

/**
 * Reads the "a."-prefixed fields of a builder form into an Assertion. Throws
 * an Error naming every missing or invalid field, so the page can show one
 * readable message.
 */
export function parseAssertion(formData: FormData): Assertion {
  const text = (name: string) => String(formData.get(FIELD_PREFIX + name) ?? "").trim();
  const all = (name: string) => formData.getAll(FIELD_PREFIX + name).map((value) => String(value).trim()).filter(Boolean);
  const problems: string[] = [];
  const need = (value: string, what: string) => {
    if (!value) problems.push(`${what} is required.`);
    return value;
  };
  const whole = (value: string, what: string, options: { optional?: boolean; min?: number } = {}): number | undefined => {
    if (!value) {
      if (!options.optional) problems.push(`${what} is required.`);
      return undefined;
    }
    const number = Number(value);
    if (!Number.isInteger(number) || number < (options.min ?? 0)) {
      problems.push(`${what} must be a whole number${options.min ? ` of at least ${options.min}` : ""}.`);
      return undefined;
    }
    return number;
  };
  const bool = (name: string) => text(name) === "true" || text(name) === "on";

  const kind = text("kind") as AssertionKind;
  if (!kind || !(kind in KIND_META)) throw new Error("Choose what the test checks.");

  let assertion: Assertion;
  switch (kind) {
    case "folder_access": {
      const op = text("op") as LevelOp;
      if (!(op in LEVEL_OP_LABELS)) problems.push("Choose how the access is compared.");
      const level = (op === "none" ? "NONE" : text("level")) as PermissionLevel;
      if (op !== "none" && !TARGET_LEVELS.some((option) => option.value === level)) problems.push("Choose an access level.");
      assertion = {
        kind,
        personaId: need(text("personaId"), "A persona"),
        folderPath: need(folderPath(text("folderPath")), "A folder"),
        op,
        level,
      };
      break;
    }
    case "folder_exists":
    case "folder_absent": {
      const paths = splitLines(text("paths")).map(folderPath).filter(Boolean);
      if (paths.length === 0) problems.push("List at least one folder path.");
      assertion = { kind, paths };
      break;
    }
    case "no_direct_user_permissions":
      assertion = { kind, exceptPaths: splitLines(text("exceptPaths")).map(folderPath).filter(Boolean) };
      break;
    case "max_managers":
      assertion = {
        kind,
        folderPath: need(folderPath(text("folderPath")), "A folder"),
        max: whole(text("max"), "The manager limit") ?? 0,
      };
      break;
    case "tool_access": {
      const op = text("toolOp") as "at_least" | "at_most" | "exactly";
      if (!(op in ACCESS_OP_LABELS)) problems.push("Choose how the access is compared.");
      const access = text("access") as ProductAccessLevel;
      if (!(access in PRODUCT_ACCESS_LABELS)) problems.push("Choose an access level.");
      assertion = { kind, personaId: need(text("personaId"), "A persona"), tool: need(text("tool"), "A product"), op, access };
      break;
    }
    case "member_role_count": {
      const min = whole(text("roleMin"), "The minimum", { optional: true });
      const max = whole(text("roleMax"), "The maximum", { optional: true });
      if (min === undefined && max === undefined && !problems.length) problems.push("Give a minimum, a maximum, or both.");
      if (min !== undefined && max !== undefined && min > max) problems.push("The minimum can't be above the maximum.");
      assertion = { kind, roleName: need(text("roleName"), "A role"), min, max };
      break;
    }
    case "review_workflow_exists":
      assertion = { kind, workflowName: need(text("workflowName"), "A workflow"), expectActive: bool("expectActive") };
      break;
    case "review_step_candidate": {
      const candidateType = text("candidateType") as "role" | "company" | "user";
      if (!["role", "company", "user"].includes(candidateType)) problems.push("Choose a candidate type.");
      assertion = {
        kind,
        workflowName: need(text("workflowName"), "A workflow"),
        candidateType,
        candidate: need(text("candidate"), "A candidate"),
        stepType: text("stepType") || undefined,
        stepName: text("stepName") || undefined,
        present: bool("present"),
      };
      break;
    }
    case "review_can_initiate":
      assertion = {
        kind,
        personaId: need(text("personaId"), "A persona"),
        workflowName: need(text("workflowName"), "A workflow"),
        expected: bool("expected"),
      };
      break;
    case "review_max_step_days":
      assertion = {
        kind,
        workflowName: need(text("workflowName"), "A workflow"),
        maxDays: whole(text("maxDays"), "The day limit", { min: 1 }) ?? 0,
      };
      break;
    case "submittal_managers_only": {
      const roleNames = [...new Set([...all("roleNames"), ...splitList(text("extraRoles"))])];
      if (roleNames.length === 0) problems.push("Choose at least one role that may manage Submittals.");
      assertion = { kind, roleNames };
      break;
    }
    case "custom_attribute_required": {
      const tool = text("attrTool") === "assets" ? "assets" : "issues";
      assertion = { kind, tool, name: need(text("name"), "An attribute name") };
      break;
    }
    case "form_template_exists":
      assertion = { kind, name: need(text("name"), "A form template name") };
      break;
    case "issue_type_exists":
      assertion = { kind, title: need(text("name"), "An issue type") };
      break;
    case "location_exists":
      assertion = { kind, path: need(text("name"), "A location path") };
      break;
    case "schema_fields_present":
    case "schema_fields_absent": {
      const fields = splitList(text("fields"));
      if (fields.length === 0) problems.push("List at least one field.");
      assertion = {
        kind,
        consumer: need(text("consumer"), "The consumer (report or integration)"),
        entity: need(text("entity"), "A dataset"),
        fields,
      };
      break;
    }
    case "classification_system_exists":
      assertion = { kind, name: need(text("name"), "A classification system name") };
      break;
    default:
      throw new Error("Choose what the test checks.");
  }
  if (problems.length > 0) throw new Error(problems.join(" "));
  return assertion;
}

/** The suite a test page path stands for, and back. */
export const SUITE_PAGES: Array<{ path: string; label: string; suites: TestSuite[] }> = [
  { path: "/tests/regression", label: "Regression tests", suites: ["permissions", "structure", "governance"] },
  { path: "/tests/workflow", label: "Workflow tests", suites: ["workflow"] },
  { path: "/tests/integration", label: "Integration tests", suites: ["integration"] },
];

export function suitePagePath(suite: TestSuite): string {
  return SUITE_PAGES.find((page) => page.suites.includes(suite))?.path ?? "/tests/regression";
}
