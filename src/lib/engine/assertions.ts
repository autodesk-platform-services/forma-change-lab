import { emailKey, folderKey, normalizeKey, normalizePath } from "../model/keys";
import { DOMAIN_LABELS } from "../model/model";
import {
  ACTION_LABELS,
  LEVEL_ACTIONS,
  LEVEL_LABELS,
  actionsEqual,
  atLeast,
  atMost,
  canSee,
  canUpload,
  isNamedLevel,
  levelFromActions,
  normalizeActions,
} from "../model/permissions";
import type {
  Assertion,
  ConfigModel,
  CustomAttribute,
  Domain,
  FileAccess,
  FolderPermission,
  LevelOp,
  Persona,
  PermissionAction,
  PermissionLevel,
  ProductAccessLevel,
  RegressionTest,
  ReviewStep,
  ReviewWorkflow,
  SubmittalManagerMapping,
  TestResult,
  TestSummary,
} from "../model/types";
import { personaRefName, resolvePersonaRef } from "./library";
import { canInitiateWorkflow, folderAccess, matchingSubmittalManagers, personaWarnings } from "./simulate";
import { ACCESS_LABELS, accessRank, productAccessFor, productLabel, simulateTools, toolsForProduct } from "./tools";

/**
 * Regression assertions.
 *
 * Every Assertion kind evaluates to a TestResult with a one-line message an
 * admin can act on ("Subcontractor PM cannot upload to /Project Files/Trade
 * Partners"), short `expected` / `actual` strings, and `evidence` — the grants,
 * steps or fields that produced the verdict — so a red test explains itself.
 *
 * Rules that keep results honest:
 * - A domain that was not captured is "skipped", never a pass or a fail: an
 *   empty list in an uncaptured domain means "unknown", not "none".
 * - Evaluation never throws. A malformed test or an unexpected model shape
 *   becomes status "error" with the reason, so one bad test cannot hide the
 *   rest of a run.
 */

type Outcome = Pick<TestResult, "status" | "message" | "expected" | "actual" | "evidence">;

// ---------------------------------------------------------------------------
// Entry points
// ---------------------------------------------------------------------------

/** Evaluates one regression test against a model. Never throws: evaluation errors become status "error". */
export function evaluateTest(test: RegressionTest, model: ConfigModel, personas: Persona[]): TestResult {
  const base = {
    testId: String(test?.id ?? ""),
    testName: String(test?.name ?? "Unnamed test"),
    suite: test?.suite ?? "governance",
    severity: test?.severity ?? "major",
  } satisfies Pick<TestResult, "testId" | "testName" | "suite" | "severity">;
  try {
    if (!test?.assertion) throw new Error("Test has no assertion");
    if (!model) throw new Error("No model to evaluate");
    const outcome = evaluateAssertion(test.assertion, model, Array.isArray(personas) ? personas : []);
    return { ...base, ...clean(outcome) };
  } catch (error) {
    return {
      ...base,
      status: "error",
      message: `Could not evaluate: ${error instanceof Error ? error.message : String(error)}`,
    };
  }
}

/** Runs enabled tests (disabled → "skipped") and summarises. */
export function runTests(tests: RegressionTest[], model: ConfigModel, personas: Persona[]): {
  results: TestResult[];
  summary: TestSummary;
} {
  const results = (tests ?? []).map((test) =>
    test?.enabled === false
      ? {
          testId: String(test.id ?? ""),
          testName: String(test.name ?? "Unnamed test"),
          suite: test.suite,
          severity: test.severity,
          status: "skipped" as const,
          message: "Test is disabled",
        }
      : evaluateTest(test, model, personas),
  );
  return { results, summary: summarizeResults(results) };
}

export function summarizeResults(results: TestResult[]): TestSummary {
  const summary: TestSummary = { total: results.length, passed: 0, failed: 0, errored: 0, skipped: 0 };
  for (const result of results) {
    if (result.status === "pass") summary.passed++;
    else if (result.status === "fail") summary.failed++;
    else if (result.status === "error") summary.errored++;
    else summary.skipped++;
  }
  return summary;
}

/** Domains an assertion reads. Not captured ⇒ the test is skipped. */
export function assertionDomains(assertion: Assertion): Domain[] {
  switch (assertion.kind) {
    case "folder_access":
    case "max_managers":
      return ["folders", "permissions"];
    case "folder_exists":
    case "folder_absent":
      return ["folders"];
    case "no_direct_user_permissions":
      return ["permissions"];
    case "tool_access":
      // Product access lives on the persona, not in the captured model.
      return [];
    case "member_role_count":
      return ["members"];
    case "review_workflow_exists":
    case "review_step_candidate":
    case "review_can_initiate":
    case "review_max_step_days":
      return ["reviews"];
    case "submittal_managers_only":
      return ["submittals"];
    case "custom_attribute_required":
      return [assertion.tool === "assets" ? "assets" : "issues"];
    case "form_template_exists":
      return ["forms"];
    case "issue_type_exists":
      return ["issues"];
    case "location_exists":
      return ["locations"];
    case "schema_fields_present":
    case "schema_fields_absent":
    case "classification_system_exists":
      return ["takeoff"];
    default:
      return [];
  }
}

function evaluateAssertion(assertion: Assertion, model: ConfigModel, personas: Persona[]): Outcome {
  const captured = new Set(model.domains ?? []);
  const missing = assertionDomains(assertion).filter((domain) => !captured.has(domain));
  if (missing.length > 0) {
    return {
      status: "skipped",
      message: `${missing.map((domain) => DOMAIN_LABELS[domain] ?? domain).join(" and ")} not captured`,
      evidence: [`This model was captured without: ${missing.join(", ")}.`],
    };
  }

  switch (assertion.kind) {
    case "folder_access":
      return evalFolderAccess(assertion, model, personas);
    case "folder_exists":
      return evalFolderExists(assertion.paths, model);
    case "folder_absent":
      return evalFolderAbsent(assertion.paths, model);
    case "no_direct_user_permissions":
      return evalNoUserPermissions(assertion, model);
    case "max_managers":
      return evalMaxManagers(assertion, model);
    case "tool_access":
      return evalToolAccess(assertion, model, personas);
    case "member_role_count":
      return evalMemberRoleCount(assertion, model);
    case "review_workflow_exists":
      return evalWorkflowExists(assertion, model);
    case "review_step_candidate":
      return evalStepCandidate(assertion, model);
    case "review_can_initiate":
      return evalCanInitiate(assertion, model, personas);
    case "review_max_step_days":
      return evalMaxStepDays(assertion, model);
    case "submittal_managers_only":
      return evalSubmittalManagers(assertion, model);
    case "custom_attribute_required":
      return evalCustomAttribute(assertion, model);
    case "form_template_exists":
      return evalFormTemplate(assertion, model);
    case "issue_type_exists":
      return evalIssueType(assertion, model);
    case "location_exists":
      return evalLocation(assertion, model);
    case "schema_fields_present":
      return evalSchemaPresent(assertion, model);
    case "schema_fields_absent":
      return evalSchemaAbsent(assertion, model);
    case "classification_system_exists":
      return evalClassificationSystem(assertion, model);
    default:
      throw new Error(`Unknown assertion kind "${(assertion as { kind?: unknown }).kind}"`);
  }
}

// ---------------------------------------------------------------------------
// Shared helpers
// ---------------------------------------------------------------------------

function clean(outcome: Outcome): Outcome {
  const out: Outcome = { status: outcome.status, message: outcome.message };
  if (outcome.expected !== undefined) out.expected = outcome.expected;
  if (outcome.actual !== undefined) out.actual = outcome.actual;
  if (outcome.evidence && outcome.evidence.length > 0) out.evidence = outcome.evidence;
  return out;
}

function pass(message: string, expected?: string, actual?: string, evidence?: string[]): Outcome {
  return { status: "pass", message, expected, actual, evidence };
}

function fail(message: string, expected?: string, actual?: string, evidence?: string[]): Outcome {
  return { status: "fail", message, expected, actual, evidence };
}

function missingPersona(personaId: string): Outcome {
  const name = personaRefName(personaId);
  return {
    status: "error",
    message: name
      ? `Persona "${name}" not found — create it on the Test personas page or update the test`
      : `Persona ${personaId} not found — it may have been deleted; update the test`,
  };
}

function personaName(personaId: string, personas: Persona[]): string {
  return resolvePersonaRef(personaId, personas)?.name ?? personaRefName(personaId) ?? personaId;
}

function personaIdentity(persona: Persona): string {
  const roles = persona.roleNames?.length ? persona.roleNames.join(", ") : "no role";
  return `${persona.companyName || "no company"} / ${roles}`;
}

function plural(n: number, one: string, many: string): string {
  return n === 1 ? one : many;
}

function quote(value: string): string {
  return `"${value}"`;
}

/** "an APPROVER step", "a REVIEWER step". */
function article(word: string): string {
  return /^[aeiou]/i.test(word) ? "an" : "a";
}

/** "View + Download", or the actions themselves for a set no named level matches. */
export function levelText(actions: Iterable<string>): string {
  const normalized = normalizeActions(actions);
  if (normalized.length === 0) return LEVEL_LABELS.NONE;
  if (isNamedLevel(normalized)) return LEVEL_LABELS[levelFromActions(normalized)];
  return `Custom (${normalized.map((action) => ACTION_LABELS[action]).join(" + ")})`;
}

function explicitActions(permission: FolderPermission): PermissionAction[] {
  return normalizeActions(permission.actions ?? []);
}

function permissionFolderKey(permission: FolderPermission): string {
  return permission.folderKey || folderKey(permission.folderPath);
}

function hasFolder(model: ConfigModel, path: string): boolean {
  const key = folderKey(path);
  return (model.folders ?? []).some((folder) => (folder.key || folderKey(folder.path)) === key);
}

function grantLines(access: FileAccess): string[] {
  return access.grants.map((grant) =>
    grant.subjectName === "Project administrator" && grant.subjectType === "USER"
      ? "Project administrator: Manage on every folder"
      : `${grant.subjectType} ${grant.subjectName}: ${levelText(grant.actions)} ${grant.inherited ? "inherited from" : "on"} ${grant.fromPath}`,
  );
}

function roleName(model: ConfigModel, key: string): string {
  const normalized = normalizeKey(key);
  return (model.roles ?? []).find((role) => normalizeKey(role.key || role.name) === normalized)?.name ?? key;
}

function companyName(model: ConfigModel, key: string): string {
  const normalized = normalizeKey(key);
  return (model.companies ?? []).find((company) => normalizeKey(company.key || company.name) === normalized)?.name ?? key;
}

function findWorkflow(model: ConfigModel, name: string): ReviewWorkflow | undefined {
  const key = normalizeKey(name);
  return (model.reviews?.workflows ?? []).find(
    (workflow) => normalizeKey(workflow.key || workflow.name) === key || normalizeKey(workflow.name) === key,
  );
}

function missingWorkflow(model: ConfigModel, name: string, expected: string): Outcome {
  const names = (model.reviews?.workflows ?? []).map((workflow) => workflow.name);
  return fail(`Review workflow ${quote(name)} does not exist`, expected, "workflow not found", [
    names.length ? `Workflows in this model: ${names.join(", ")}` : "This model has no review workflows.",
  ]);
}

function sortedSteps(workflow: ReviewWorkflow): ReviewStep[] {
  return [...(workflow.steps ?? [])].sort((a, b) => a.order - b.order);
}

function candidatesText(model: ConfigModel, candidates: ReviewStep["candidates"] | undefined): string {
  const parts: string[] = [];
  if (candidates?.roles?.length) parts.push(`roles ${candidates.roles.map((key) => roleName(model, key)).join(", ")}`);
  if (candidates?.companies?.length) parts.push(`companies ${candidates.companies.map((key) => companyName(model, key)).join(", ")}`);
  if (candidates?.users?.length) parts.push(`users ${candidates.users.join(", ")}`);
  return parts.length ? parts.join("; ") : "no candidates";
}

function stepLine(model: ConfigModel, step: ReviewStep): string {
  const days = typeof step.durationDays === "number" ? `, ${step.durationDays} ${plural(step.durationDays, "day", "days")}` : "";
  return `Step ${step.order} ${quote(step.name)} (${step.type}${days}): ${candidatesText(model, step.candidates)}`;
}

function sameName(a: string | undefined, b: string): boolean {
  return normalizeKey(a ?? "") === normalizeKey(b);
}

// ---------------------------------------------------------------------------
// Folders and permissions
// ---------------------------------------------------------------------------

/** The verb a level enables, for "can upload to /…" style messages. */
const LEVEL_VERBS: Record<PermissionLevel, string> = {
  NONE: "access",
  VIEW: "view",
  VIEW_DOWNLOAD: "download from",
  VIEW_DOWNLOAD_MARKUP: "mark up",
  UPLOAD_ONLY: "upload to",
  VIEW_DOWNLOAD_UPLOAD: "upload to",
  EDIT: "edit",
  MANAGE: "manage",
};

function expectedLevel(op: LevelOp, level: PermissionLevel): string {
  switch (op) {
    case "at_least":
      return `At least ${LEVEL_LABELS[level]}`;
    case "at_most":
      return `At most ${LEVEL_LABELS[level]}`;
    case "exactly":
      return `Exactly ${LEVEL_LABELS[level]}`;
    case "none":
      return LEVEL_LABELS.NONE;
    default:
      throw new Error(`Unknown level operator "${String(op)}"`);
  }
}

function levelHolds(op: LevelOp, actions: PermissionAction[], level: PermissionLevel): boolean {
  if (!LEVEL_ACTIONS[level]) throw new Error(`Unknown permission level "${String(level)}"`);
  switch (op) {
    case "at_least":
      return atLeast(actions, level);
    case "at_most":
      return atMost(actions, level);
    case "exactly":
      return actionsEqual(actions, LEVEL_ACTIONS[level]);
    case "none":
      // "None" means the folder is invisible AND closed to uploads: an
      // upload-only grant still lets someone drop files into it.
      return !canSee(actions) && !canUpload(actions);
    default:
      throw new Error(`Unknown level operator "${String(op)}"`);
  }
}

function evalFolderAccess(
  assertion: Extract<Assertion, { kind: "folder_access" }>,
  model: ConfigModel,
  personas: Persona[],
): Outcome {
  const persona = resolvePersonaRef(assertion.personaId, personas);
  if (!persona) return missingPersona(assertion.personaId);
  const path = normalizePath(assertion.folderPath);
  const { op, level } = assertion;
  const expected = expectedLevel(op, level);
  const warnings = personaWarnings(model, persona);

  if (!hasFolder(model, path)) {
    return fail(`Folder ${path} not found`, expected, "folder not found", warnings);
  }

  const access = folderAccess(model, persona, path);
  const ok = levelHolds(op, access.actions, level);
  const actual = levelText(access.actions);
  const who = persona.name;
  let message: string;
  switch (op) {
    case "at_least":
      message = ok ? `${who} can ${LEVEL_VERBS[level]} ${path}` : `${who} cannot ${LEVEL_VERBS[level]} ${path}`;
      break;
    case "at_most":
      message = ok ? `${who} has at most ${LEVEL_LABELS[level]} on ${path}` : `${who} has more than ${LEVEL_LABELS[level]} on ${path}`;
      break;
    case "exactly":
      message = ok ? `${who} has exactly ${LEVEL_LABELS[level]} on ${path}` : `${who} has ${actual} on ${path}, not ${LEVEL_LABELS[level]}`;
      break;
    default:
      message = ok
        ? `${who} has no access to ${path}`
        : canSee(access.actions)
          ? `${who} can see ${path}`
          : `${who} can upload to ${path}`;
  }

  const evidence = grantLines(access);
  if (evidence.length === 0) {
    evidence.push(`No grant on ${path} or its parent folders matches ${who} (${personaIdentity(persona)}).`);
  }
  evidence.push(...warnings);
  return { status: ok ? "pass" : "fail", message, expected, actual, evidence };
}

function evalFolderExists(paths: string[], model: ConfigModel): Outcome {
  const wanted = (paths ?? []).map((path) => normalizePath(path));
  const missing = wanted.filter((path) => !hasFolder(model, path));
  const expected = wanted.join(", ");
  if (missing.length === 0) {
    const message = wanted.length === 1 ? `${wanted[0]} exists` : `All ${wanted.length} required folders exist`;
    return pass(message, expected, "All present");
  }
  const message =
    missing.length === 1 ? `${missing[0]} is missing` : `${missing.length} required folders are missing: ${missing.join(", ")}`;
  return fail(message, expected, `Missing: ${missing.join(", ")}`, missing.map((path) => `${path} is not in the folder tree`));
}

function evalFolderAbsent(paths: string[], model: ConfigModel): Outcome {
  const unwanted = (paths ?? []).map((path) => normalizePath(path));
  const present = unwanted.filter((path) => hasFolder(model, path));
  const expected = `Absent: ${unwanted.join(", ")}`;
  if (present.length === 0) {
    const message = unwanted.length === 1 ? `${unwanted[0]} is absent` : `None of the ${unwanted.length} retired folders exist`;
    return pass(message, expected, "Absent");
  }
  const message = present.length === 1 ? `${present[0]} still exists` : `${present.length} retired folders still exist: ${present.join(", ")}`;
  return fail(message, expected, `Present: ${present.join(", ")}`);
}

function evalNoUserPermissions(
  assertion: Extract<Assertion, { kind: "no_direct_user_permissions" }>,
  model: ConfigModel,
): Outcome {
  const membersCaptured = (model.domains ?? []).includes("members");
  // Project administrators are exempt: Forma itself grants them folder access
  // and some hubs pin an admin explicitly on a root.
  const admins = new Set(
    membersCaptured ? (model.members ?? []).filter((member) => member.projectAdmin).map((member) => emailKey(member.key || member.email)) : [],
  );
  const except = (assertion.exceptPaths ?? []).map((path) => folderKey(path));
  const excepted = (key: string) => except.some((root) => key === root || key.startsWith(root + "/"));

  const rows = (model.permissions ?? [])
    .filter((row) => row.subjectType === "USER" && explicitActions(row).length > 0)
    .filter((row) => !admins.has(emailKey(row.subjectKey)))
    .filter((row) => !excepted(permissionFolderKey(row)))
    .sort((a, b) => (a.folderPath < b.folderPath ? -1 : a.folderPath > b.folderPath ? 1 : a.subjectKey.localeCompare(b.subjectKey)));

  const evidence = rows.map((row) => `USER ${row.subjectName || row.subjectKey}: ${levelText(row.actions)} on ${row.folderPath}`);
  if (!membersCaptured) evidence.push("Members not captured — project administrators could not be excluded.");
  if (except.length) evidence.push(`Excepted: ${(assertion.exceptPaths ?? []).map((path) => normalizePath(path)).join(", ")}`);

  const expected = "No user-level grants";
  const actual = `${rows.length} user-level ${plural(rows.length, "grant", "grants")}`;
  if (rows.length === 0) return pass("No folder permissions are granted directly to users", expected, actual, evidence);
  const message =
    rows.length === 1
      ? `${rows[0].folderPath} grants ${levelText(rows[0].actions)} directly to ${rows[0].subjectName || rows[0].subjectKey}`
      : `${rows.length} folder permissions are granted directly to users`;
  return fail(message, expected, actual, evidence);
}

function evalMaxManagers(assertion: Extract<Assertion, { kind: "max_managers" }>, model: ConfigModel): Outcome {
  const path = normalizePath(assertion.folderPath);
  const max = Number(assertion.max);
  if (!Number.isFinite(max)) throw new Error("max_managers needs a numeric max");
  const expected = `At most ${max} explicit ${plural(max, "manager", "managers")}`;
  if (!hasFolder(model, path)) return fail(`Folder ${path} not found`, expected, "folder not found");

  const key = folderKey(path);
  const isManager = (row: FolderPermission) => explicitActions(row).includes("CONTROL");
  const managers = (model.permissions ?? []).filter((row) => permissionFolderKey(row) === key && isManager(row));
  // Managers inherited from a parent are shown for context but not counted:
  // the rule limits who is granted Manage on this folder itself.
  const ancestors = (model.permissions ?? []).filter((row) => {
    const rowKey = permissionFolderKey(row);
    return rowKey !== key && key.startsWith(rowKey + "/") && isManager(row);
  });

  const evidence = managers.map((row) => `${row.subjectType} ${row.subjectName || row.subjectKey}: Manage on ${row.folderPath}`);
  for (const row of ancestors) {
    evidence.push(`${row.subjectType} ${row.subjectName || row.subjectKey}: Manage inherited from ${row.folderPath} (not counted)`);
  }
  const n = managers.length;
  const message = `${path} has ${n} explicit ${plural(n, "manager", "managers")} (max ${max})`;
  return n <= max ? pass(message, expected, String(n), evidence) : fail(message, expected, String(n), evidence);
}

// ---------------------------------------------------------------------------
// Products and members
// ---------------------------------------------------------------------------

function accessPhrase(level: ProductAccessLevel, product: string): string {
  return level === "none" ? `no ${product} access` : `${product} ${level} access`;
}

function evalToolAccess(assertion: Extract<Assertion, { kind: "tool_access" }>, model: ConfigModel, personas: Persona[]): Outcome {
  const persona = resolvePersonaRef(assertion.personaId, personas);
  if (!persona) return missingPersona(assertion.personaId);
  if (!ACCESS_LABELS[assertion.access]) throw new Error(`Unknown product access "${String(assertion.access)}"`);

  const product = productLabel(assertion.tool);
  const actual = productAccessFor(persona, assertion.tool);
  const delta = accessRank(actual) - accessRank(assertion.access);
  let ok: boolean;
  let need: string;
  switch (assertion.op) {
    case "at_least":
      ok = delta >= 0;
      need = `needs at least ${assertion.access}`;
      break;
    case "at_most":
      ok = delta <= 0;
      need = `allowed at most ${assertion.access}`;
      break;
    case "exactly":
      ok = delta === 0;
      need = `expected exactly ${assertion.access}`;
      break;
    default:
      throw new Error(`Unknown access operator "${String(assertion.op)}"`);
  }

  const opLabel = assertion.op === "at_least" ? "At least" : assertion.op === "at_most" ? "At most" : "Exactly";
  const expected = `${opLabel} ${ACCESS_LABELS[assertion.access]}`;
  const has = `${persona.name} has ${accessPhrase(actual, product)}`;
  const message = ok ? has : `${has} (${need})`;

  const submittalManager = (model.domains ?? []).includes("submittals") && matchingSubmittalManagers(model, persona).length > 0;
  const tools = toolsForProduct(simulateTools(persona, { submittalManager }), assertion.tool);
  const evidence = tools.map((tool) => `${tool.label}: ${tool.summary}`);
  evidence.push("Tool access is simulated from product access — APS does not expose tool-level permission templates.");
  return { status: ok ? "pass" : "fail", message, expected, actual: ACCESS_LABELS[actual], evidence };
}

function evalMemberRoleCount(assertion: Extract<Assertion, { kind: "member_role_count" }>, model: ConfigModel): Outcome {
  const key = normalizeKey(assertion.roleName);
  const holders = (model.members ?? []).filter((member) => (member.roleKeys ?? []).some((role) => normalizeKey(role) === key));
  const n = holders.length;
  const min = typeof assertion.min === "number" ? assertion.min : 0;
  const max = typeof assertion.max === "number" ? assertion.max : Number.POSITIVE_INFINITY;
  const role = assertion.roleName;

  const expected =
    typeof assertion.min === "number" && typeof assertion.max === "number"
      ? `${assertion.min}–${assertion.max} members`
      : typeof assertion.max === "number"
        ? `At most ${assertion.max}`
        : `At least ${min}`;
  const holding = n === 0 ? `No member holds ${role}` : `${n} ${plural(n, "member holds", "members hold")} ${role}`;

  const evidence = holders.slice(0, 12).map((member) => `${member.name} (${member.email})`);
  if (holders.length > 12) evidence.push(`…and ${holders.length - 12} more`);
  if ((model.domains ?? []).includes("roles")) {
    const known = (model.roles ?? []).some((r) => normalizeKey(r.key || r.name) === key || normalizeKey(r.name) === key);
    if (!known) evidence.push(`Role ${quote(role)} does not exist in this model.`);
  }

  if (n < min) return fail(`${holding} (needs at least ${min})`, expected, String(n), evidence);
  if (n > max) return fail(`${holding} (max ${max})`, expected, String(n), evidence);
  return pass(holding, expected, String(n), evidence);
}

// ---------------------------------------------------------------------------
// Reviews
// ---------------------------------------------------------------------------

function evalWorkflowExists(assertion: Extract<Assertion, { kind: "review_workflow_exists" }>, model: ConfigModel): Outcome {
  const expected = assertion.expectActive ? "Exists and active" : "Exists";
  const workflow = findWorkflow(model, assertion.workflowName);
  if (!workflow) return missingWorkflow(model, assertion.workflowName, expected);
  const status = String(workflow.status ?? "unknown");
  const evidence = [`${workflow.name}: ${status}, ${workflow.steps?.length ?? 0} ${plural(workflow.steps?.length ?? 0, "step", "steps")}`];
  if (assertion.expectActive && normalizeKey(status) !== "active") {
    return fail(`Review workflow ${quote(workflow.name)} exists but is ${status}`, expected, status, evidence);
  }
  return pass(
    `Review workflow ${quote(workflow.name)} exists${assertion.expectActive ? " and is active" : ""}`,
    expected,
    status,
    evidence,
  );
}

function evalStepCandidate(assertion: Extract<Assertion, { kind: "review_step_candidate" }>, model: ConfigModel): Outcome {
  const { candidateType, candidate, stepType, stepName, present } = assertion;
  if (candidateType !== "role" && candidateType !== "company" && candidateType !== "user") {
    throw new Error(`Unknown candidate type "${String(candidateType)}"`);
  }
  const who = `${candidate} (${candidateType})`;
  const where = stepName ? `the ${stepName} step` : stepType ? `${article(String(stepType))} ${stepType} step` : "any step";
  const expected = present ? `${who} on ${where}` : `No ${who} on ${where}`;

  const workflow = findWorkflow(model, assertion.workflowName);
  if (!workflow) return missingWorkflow(model, assertion.workflowName, expected);

  const wanted = candidateType === "user" ? emailKey(candidate) : normalizeKey(candidate);
  const list = (step: ReviewStep): string[] =>
    (candidateType === "role" ? step.candidates?.roles : candidateType === "company" ? step.candidates?.companies : step.candidates?.users) ??
    [];
  const keyOf = (value: string) => (candidateType === "user" ? emailKey(value) : normalizeKey(value));

  const steps = sortedSteps(workflow);
  const named = stepName ? steps.filter((step) => sameName(step.name, stepName)) : steps;
  const scoped = named.filter((step) => !stepType || sameName(String(step.type), String(stepType)));
  const hits = scoped.filter((step) => list(step).some((value) => keyOf(value) === wanted));
  const stepsText = (items: ReviewStep[]) => items.map((step) => `step ${step.order} ${quote(step.name)}`).join(", ");

  const evidence = steps.map((step) => stepLine(model, step));
  if (evidence.length === 0) evidence.push(`${workflow.name} has no steps.`);
  const actual = hits.length
    ? `On ${stepsText(hits)}`
    : stepName && named.length === 0
      ? `No step named ${quote(stepName)}`
      : "Not a candidate";

  if (present) {
    if (hits.length > 0) {
      const message = stepName ? `${workflow.name} workflow contains ${stepName} (${who})` : `${workflow.name} workflow has ${who} on ${where}`;
      return pass(message, expected, actual, evidence);
    }
    let message: string;
    if (stepName && named.length === 0) message = `${workflow.name} workflow no longer contains ${stepName}`;
    else if (stepName && scoped.length === 0) message = `${stepName} in ${workflow.name} is no longer ${article(String(stepType))} ${stepType} step`;
    else if (stepName) message = `${stepName} in ${workflow.name} no longer includes ${who}`;
    else message = `${workflow.name} workflow no longer has ${who} on ${where}`;
    return fail(message, expected, actual, evidence);
  }

  if (hits.length === 0) return pass(`${workflow.name} workflow has no ${who} on ${where}`, expected, actual, evidence);
  return fail(`${workflow.name} workflow includes ${who} on ${stepsText(hits)}`, expected, actual, evidence);
}

function evalCanInitiate(assertion: Extract<Assertion, { kind: "review_can_initiate" }>, model: ConfigModel, personas: Persona[]): Outcome {
  const persona = resolvePersonaRef(assertion.personaId, personas);
  if (!persona) return missingPersona(assertion.personaId);
  const expected = assertion.expected ? "Can initiate" : "Cannot initiate";
  const workflow = findWorkflow(model, assertion.workflowName);
  if (!workflow) return missingWorkflow(model, assertion.workflowName, expected);

  const can = canInitiateWorkflow(persona, workflow);
  const message = can ? `${persona.name} can initiate ${workflow.name}` : `${persona.name} cannot initiate ${workflow.name}`;
  const initiators = workflow.initiators;
  const empty = !(initiators?.roles?.length || initiators?.companies?.length || initiators?.users?.length);
  const evidence = [
    empty ? "No initiators configured — any project member can start this review." : `Initiators: ${candidatesText(model, initiators)}`,
    `${persona.name}: ${personaIdentity(persona)}`,
  ];
  if (normalizeKey(String(workflow.status ?? "")) === "inactive") evidence.push(`${workflow.name} is INACTIVE — no one can start it.`);
  evidence.push(...personaWarnings(model, persona));
  return {
    status: can === assertion.expected ? "pass" : "fail",
    message,
    expected,
    actual: can ? "Can initiate" : "Cannot initiate",
    evidence,
  };
}

function evalMaxStepDays(assertion: Extract<Assertion, { kind: "review_max_step_days" }>, model: ConfigModel): Outcome {
  const maxDays = Number(assertion.maxDays);
  if (!Number.isFinite(maxDays)) throw new Error("review_max_step_days needs a numeric maxDays");
  const expected = `At most ${maxDays} days per step`;
  const workflow = findWorkflow(model, assertion.workflowName);
  if (!workflow) return missingWorkflow(model, assertion.workflowName, expected);

  const steps = sortedSteps(workflow);
  const timed = steps.filter((step) => typeof step.durationDays === "number");
  const over = timed.filter((step) => (step.durationDays as number) > maxDays);
  const longest = timed.reduce((best, step) => Math.max(best, step.durationDays as number), 0);
  const actual = timed.length ? `Longest step ${longest} ${plural(longest, "day", "days")}` : "No step durations set";
  const evidence = steps.map(
    (step) =>
      `Step ${step.order} ${quote(step.name)}: ${typeof step.durationDays === "number" ? `${step.durationDays} ${plural(step.durationDays, "day", "days")}` : "no duration"}`,
  );

  if (over.length === 0) {
    const message = timed.length ? `Every ${workflow.name} step takes at most ${maxDays} days` : `${workflow.name} has no step durations set`;
    return pass(message, expected, actual, evidence);
  }
  const message =
    over.length === 1
      ? `${workflow.name} step ${over[0].order} ${quote(over[0].name)} takes ${over[0].durationDays} days (max ${maxDays})`
      : `${over.length} ${workflow.name} steps take longer than ${maxDays} days`;
  return fail(message, expected, actual, evidence);
}

// ---------------------------------------------------------------------------
// Submittals, forms, issues, assets, locations
// ---------------------------------------------------------------------------

function mappingText(mapping: SubmittalManagerMapping): string {
  return `${mapping.subjectType} ${mapping.subjectName || mapping.subjectKey}`;
}

function evalSubmittalManagers(assertion: Extract<Assertion, { kind: "submittal_managers_only" }>, model: ConfigModel): Outcome {
  const allowed = new Set((assertion.roleNames ?? []).map((name) => normalizeKey(name)));
  const mappings = model.submittals?.managerMappings ?? [];
  const allowedMapping = (mapping: SubmittalManagerMapping) =>
    mapping.subjectType === "ROLE" && (allowed.has(normalizeKey(mapping.subjectKey)) || allowed.has(normalizeKey(mapping.subjectName ?? "")));
  const violations = mappings.filter((mapping) => !allowedMapping(mapping));

  const expected = `Only roles: ${(assertion.roleNames ?? []).join(", ")}`;
  const actual = mappings.length ? mappings.map(mappingText).join(", ") : "No manager mappings";
  const evidence = mappings.map((mapping) =>
    allowedMapping(mapping)
      ? `${mappingText(mapping)}: allowed`
      : mapping.subjectType === "ROLE"
        ? `${mappingText(mapping)}: role not on the allowed list`
        : `${mappingText(mapping)}: ${mapping.subjectType.toLowerCase()} mapping — map a role instead`,
  );

  if (violations.length === 0) {
    const message = mappings.length
      ? `Submittals are managed only by ${mappings.map((mapping) => mapping.subjectName || mapping.subjectKey).join(", ")}`
      : "No submittal manager mappings are configured";
    return pass(message, expected, actual, evidence);
  }
  return fail(`Submittal managers include ${violations.map(mappingText).join(", ")}`, expected, actual, evidence);
}

function findAttribute(list: CustomAttribute[], name: string): CustomAttribute | undefined {
  const key = normalizeKey(name);
  return list.find((attribute) => normalizeKey(attribute.key || attribute.name) === key || normalizeKey(attribute.name) === key);
}

function evalCustomAttribute(assertion: Extract<Assertion, { kind: "custom_attribute_required" }>, model: ConfigModel): Outcome {
  const tool = assertion.tool === "assets" ? "Assets" : "Issues";
  const list = (assertion.tool === "assets" ? model.assets?.customAttributes : model.issues?.customAttributes) ?? [];
  const expected = "Present and required";
  const attribute = findAttribute(list, assertion.name);
  if (!attribute) {
    return fail(`${tool} custom attribute ${quote(assertion.name)} is missing`, expected, "absent", [
      list.length ? `${tool} custom attributes: ${list.map((a) => a.name).join(", ")}` : `No ${tool.toLowerCase()} custom attributes.`,
    ]);
  }
  const values = attribute.values?.length ? ` (${attribute.values.join(" / ")})` : "";
  const evidence = [`${attribute.name}: ${attribute.dataType}${values}, ${attribute.required ? "required" : "optional"}`];
  if (!attribute.required) {
    return fail(`${tool} custom attribute ${quote(attribute.name)} is not required`, expected, "Present, optional", evidence);
  }
  return pass(`${tool} custom attribute ${quote(attribute.name)} is required`, expected, expected, evidence);
}

function evalFormTemplate(assertion: Extract<Assertion, { kind: "form_template_exists" }>, model: ConfigModel): Outcome {
  const templates = model.forms?.templates ?? [];
  const key = normalizeKey(assertion.name);
  const template = templates.find((item) => normalizeKey(item.key || item.name) === key || normalizeKey(item.name) === key);
  if (!template) {
    return fail(`Form template ${quote(assertion.name)} is missing`, "Present", "absent", [
      templates.length ? `Form templates: ${templates.map((item) => item.name).join(", ")}` : "No form templates.",
    ]);
  }
  const details = [template.type, template.status].filter(Boolean).join(", ");
  return pass(`Form template ${quote(template.name)} exists`, "Present", template.status ?? "Present", [
    `${template.name}${details ? `: ${details}` : ""}`,
  ]);
}

function evalIssueType(assertion: Extract<Assertion, { kind: "issue_type_exists" }>, model: ConfigModel): Outcome {
  const types = model.issues?.types ?? [];
  const key = normalizeKey(assertion.title);
  const type = types.find((item) => normalizeKey(item.key || item.title) === key || normalizeKey(item.title) === key);
  if (!type) {
    return fail(`Issue type ${quote(assertion.title)} is missing`, "Present", "absent", [
      types.length ? `Issue types: ${types.map((item) => item.title).join(", ")}` : "No issue types.",
    ]);
  }
  const subtypes = type.subtypes?.length ? `; subtypes ${type.subtypes.join(", ")}` : "";
  return pass(`Issue type ${quote(type.title)} exists`, "Present", type.active ? "Active" : "Inactive", [
    `${type.title}: ${type.active ? "active" : "inactive"}${subtypes}`,
  ]);
}

/** Location paths compare segment-wise; accepts "/A/B", "A/B" and "A > B" / "A › B". */
function locationKey(path: string): string {
  return path
    .split(/[/>›]/)
    .map((part) => normalizeKey(part))
    .filter(Boolean)
    .join("/");
}

function evalLocation(assertion: Extract<Assertion, { kind: "location_exists" }>, model: ConfigModel): Outcome {
  const nodes = model.locations?.nodes ?? [];
  const key = locationKey(assertion.path);
  const node = nodes.find((item) => locationKey(item.path || item.name) === key || locationKey(item.key) === key);
  const display = assertion.path;
  if (!node) {
    const roots = nodes.filter((item) => item.parentKey === null).map((item) => item.name);
    return fail(`Location ${display} is missing`, "Present", "absent", [
      roots.length ? `Top-level locations: ${roots.join(", ")}` : "No locations.",
    ]);
  }
  return pass(`Location ${display} exists`, "Present", "Present", [`${node.path || node.name}`]);
}

// ---------------------------------------------------------------------------
// Takeoff and integrations
// ---------------------------------------------------------------------------

function fieldKey(field: string): string {
  return String(field).trim().toLowerCase();
}

function findEntity(model: ConfigModel, entity: string) {
  const key = normalizeKey(entity);
  return (model.takeoff?.dataSchema ?? []).find((item) => normalizeKey(item.entity) === key || normalizeKey(item.key) === key);
}

function schemaEvidence(model: ConfigModel, entityName: string): string[] {
  const entity = findEntity(model, entityName);
  if (!entity) {
    const names = (model.takeoff?.dataSchema ?? []).map((item) => item.entity);
    return [`${entityName} is not in the captured schema${names.length ? ` (datasets: ${names.join(", ")})` : ""}.`];
  }
  return [`${entity.entity}${entity.version ? ` v${entity.version}` : ""} fields: ${entity.fields.join(", ")}`];
}

function evalSchemaPresent(assertion: Extract<Assertion, { kind: "schema_fields_present" }>, model: ConfigModel): Outcome {
  const fields = (assertion.fields ?? []).map(fieldKey);
  const entity = findEntity(model, assertion.entity);
  const have = new Set((entity?.fields ?? []).map(fieldKey));
  const missing = fields.filter((field) => !have.has(field));
  const expected = fields.map((field) => `${assertion.entity}.${field}`).join(", ");
  const evidence = schemaEvidence(model, assertion.entity);
  if (missing.length === 0) {
    return pass(`${assertion.entity} has ${fields.join(", ")} for ${assertion.consumer}`, expected, "All present", evidence);
  }
  const actual = entity ? `Missing: ${missing.join(", ")}` : `${assertion.entity} not in schema`;
  return fail(`${assertion.consumer} expects ${missing.join(", ")}`, expected, actual, evidence);
}

function evalSchemaAbsent(assertion: Extract<Assertion, { kind: "schema_fields_absent" }>, model: ConfigModel): Outcome {
  const fields = (assertion.fields ?? []).map(fieldKey);
  const entity = findEntity(model, assertion.entity);
  const have = new Set((entity?.fields ?? []).map(fieldKey));
  const present = fields.filter((field) => have.has(field));
  const expected = `No ${fields.map((field) => `${assertion.entity}.${field}`).join(", ")}`;
  const evidence = schemaEvidence(model, assertion.entity);
  if (present.length === 0) return pass(`${assertion.entity} has no ${fields.join(", ")}`, expected, "Absent", evidence);
  return fail(`${assertion.consumer} must not reference ${present.join(", ")}`, expected, `Present: ${present.join(", ")}`, evidence);
}

function evalClassificationSystem(assertion: Extract<Assertion, { kind: "classification_system_exists" }>, model: ConfigModel): Outcome {
  const systems = model.takeoff?.classificationSystems ?? [];
  const key = normalizeKey(assertion.name);
  const system = systems.find((item) => normalizeKey(item.key || item.name) === key || normalizeKey(item.name) === key);
  if (!system) {
    return fail(`Classification system ${quote(assertion.name)} is missing`, "Present", "absent", [
      systems.length ? `Classification systems: ${systems.map((item) => item.name).join(", ")}` : "No classification systems.",
    ]);
  }
  return pass(`Classification system ${quote(system.name)} exists`, "Present", "Present", [
    `${system.name} fields: ${(system.fields ?? []).join(", ") || "none"}`,
  ]);
}

// ---------------------------------------------------------------------------
// Descriptions
// ---------------------------------------------------------------------------

/** Plain-English statement of an assertion: "Owner Viewer must have no access to /Project Files/Commercial". */
export function describeAssertion(assertion: Assertion, personas: Persona[]): string {
  const list = Array.isArray(personas) ? personas : [];
  try {
    return describe(assertion, list);
  } catch {
    return `Unrecognised assertion (${String((assertion as { kind?: unknown })?.kind ?? "no kind")})`;
  }
}

function describe(assertion: Assertion, personas: Persona[]): string {
  const join = (items: string[]) => items.join(", ");
  switch (assertion.kind) {
    case "folder_access": {
      const who = personaName(assertion.personaId, personas);
      const path = normalizePath(assertion.folderPath);
      const label = LEVEL_LABELS[assertion.level] ?? String(assertion.level);
      switch (assertion.op) {
        case "none":
          return `${who} must have no access to ${path}`;
        case "at_least":
          return `${who} must be able to ${LEVEL_VERBS[assertion.level] ?? "access"} ${path} (at least ${label})`;
        case "at_most":
          return `${who} must have at most ${label} on ${path}`;
        default:
          return `${who} must have exactly ${label} on ${path}`;
      }
    }
    case "folder_exists": {
      const paths = (assertion.paths ?? []).map((path) => normalizePath(path));
      return paths.length === 1 ? `${paths[0]} must exist` : `Folders must exist: ${join(paths)}`;
    }
    case "folder_absent": {
      const paths = (assertion.paths ?? []).map((path) => normalizePath(path));
      return paths.length === 1 ? `${paths[0]} must not exist` : `Folders must not exist: ${join(paths)}`;
    }
    case "no_direct_user_permissions": {
      const except = (assertion.exceptPaths ?? []).map((path) => normalizePath(path));
      return `No folder may grant permissions directly to a user (project administrators exempt)${except.length ? `, except under ${join(except)}` : ""}`;
    }
    case "max_managers":
      return `At most ${assertion.max} ${plural(assertion.max, "subject", "subjects")} may be granted Manage on ${normalizePath(assertion.folderPath)}`;
    case "tool_access": {
      const who = personaName(assertion.personaId, personas);
      const op = assertion.op === "at_least" ? "at least" : assertion.op === "at_most" ? "at most" : "exactly";
      return `${who} must have ${op} ${assertion.access} access to ${productLabel(assertion.tool)}`;
    }
    case "member_role_count": {
      const { min, max, roleName: role } = assertion;
      if (typeof min === "number" && typeof max === "number") return `Between ${min} and ${max} members must hold the ${role} role`;
      if (typeof max === "number") return `At most ${max} ${plural(max, "member", "members")} may hold the ${role} role`;
      const n = typeof min === "number" ? min : 0;
      return `At least ${n} ${plural(n, "member", "members")} must hold the ${role} role`;
    }
    case "review_workflow_exists":
      return `Review workflow ${quote(assertion.workflowName)} must exist${assertion.expectActive ? " and be active" : ""}`;
    case "review_step_candidate": {
      const who = `${assertion.candidate} (${assertion.candidateType})`;
      const where = assertion.stepName
        ? `on the ${assertion.stepName} step${assertion.stepType ? ` (${assertion.stepType})` : ""}`
        : assertion.stepType
          ? `on ${article(String(assertion.stepType))} ${assertion.stepType} step`
          : "on a step";
      return assertion.present
        ? `${assertion.workflowName} must include ${who} ${where}`
        : `${assertion.workflowName} must not include ${who} ${where}`;
    }
    case "review_can_initiate": {
      const who = personaName(assertion.personaId, personas);
      return `${who} must ${assertion.expected ? "" : "not "}be able to initiate ${assertion.workflowName}`;
    }
    case "review_max_step_days":
      return `Every step of ${assertion.workflowName} must take at most ${assertion.maxDays} days`;
    case "submittal_managers_only":
      return `Only the ${join(assertion.roleNames ?? [])} ${plural((assertion.roleNames ?? []).length, "role", "roles")} may manage Submittals (no user or company mappings)`;
    case "custom_attribute_required":
      return `${assertion.tool === "assets" ? "Assets" : "Issues"} must have a required custom attribute ${quote(assertion.name)}`;
    case "form_template_exists":
      return `Form template ${quote(assertion.name)} must exist`;
    case "issue_type_exists":
      return `Issue type ${quote(assertion.title)} must exist`;
    case "location_exists":
      return `Location ${assertion.path} must exist`;
    case "schema_fields_present":
      return `${assertion.consumer} expects ${join((assertion.fields ?? []).map((field) => `${assertion.entity}.${field}`))}`;
    case "schema_fields_absent":
      return `${assertion.consumer} must not reference ${join((assertion.fields ?? []).map((field) => `${assertion.entity}.${field}`))}`;
    case "classification_system_exists":
      return `Classification system ${quote(assertion.name)} must exist`;
    default:
      throw new Error("unknown kind");
  }
}
