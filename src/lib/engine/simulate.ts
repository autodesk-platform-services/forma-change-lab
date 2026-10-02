import { emailKey, folderKey, normalizeKey, pathDepth, pathLineage } from "../model/keys";
import { LEVEL_ACTIONS, actionsEqual, canSee, canUpload, levelFromActions, normalizeActions, unionActions } from "../model/permissions";
import type {
  ConfigModel,
  FileAccess,
  FolderNode,
  FolderPermission,
  Persona,
  PermissionAction,
  PermissionLevel,
  ProductAccess,
  ProductAccessLevel,
  ProductKey,
  ReviewCandidates,
  ReviewWorkflow,
  SimulationResult,
  SubjectType,
  SubmittalManagerMapping,
} from "../model/types";
import { PRODUCT_ORDER, accessRank, simulateTools } from "./tools";

/**
 * "View As": what a persona would be able to do in a project configured as
 * `model`. This is permission SIMULATION computed from configuration — no
 * Autodesk account is impersonated, and nothing here reads Autodesk.
 *
 * Folder rules (Docs):
 * - A grant applies when its subject matches the persona: ROLE ∈ persona
 *   roles, COMPANY = persona company, USER = persona email, and GROUP
 *   "Everyone" always (every project member is in it).
 * - Effective access on a folder is the union of the explicit actions of all
 *   matching subjects on the folder and every ancestor. Docs inherits
 *   downward and a subfolder can add to, but never take away from, what its
 *   parent grants — so a union is exact.
 * - `inheritedActions` on a captured row is ignored: it is Autodesk's own
 *   report of the same inheritance, and recomputing from explicit rows keeps
 *   a sandbox's simulation honest after its parents have been edited.
 * - A project administrator has Manage everywhere.
 */

const EVERYONE = "everyone";
const ADMIN_GRANT_NAME = "Project administrator";
const SUBJECT_ORDER: Record<SubjectType, number> = { USER: 0, ROLE: 1, COMPANY: 2, GROUP: 3 };

type Grant = FileAccess["grants"][number];

// ---------------------------------------------------------------------------
// Persona matching
// ---------------------------------------------------------------------------

type Identity = { roles: Set<string>; company: string; email: string | null };

function identity(persona: Persona): Identity {
  return {
    roles: new Set((persona.roleNames ?? []).map((name) => normalizeKey(name)).filter(Boolean)),
    company: normalizeKey(persona.companyName ?? ""),
    email: persona.email ? emailKey(persona.email) : null,
  };
}

/**
 * True when a permission (or submittal-manager) subject covers the persona.
 * Keys are compared normalised; the display name is a fallback for live rows
 * whose key could not be resolved to a name at capture time.
 */
export function personaMatchesSubject(
  persona: Persona,
  subjectType: SubjectType,
  subjectKey: string,
  subjectName?: string,
): boolean {
  return matchesSubject(identity(persona), subjectType, subjectKey, subjectName);
}

function matchesSubject(who: Identity, subjectType: SubjectType, subjectKey: string, subjectName?: string): boolean {
  const key = normalizeKey(subjectKey ?? "");
  const name = subjectName ? normalizeKey(subjectName) : "";
  switch (subjectType) {
    case "ROLE":
      return who.roles.has(key) || (name !== "" && who.roles.has(name));
    case "COMPANY":
      return who.company !== "" && (key === who.company || name === who.company);
    case "USER":
      return who.email !== null && emailKey(subjectKey ?? "") === who.email;
    case "GROUP":
      // Only "Everyone" has known membership (all project members). Other
      // groups cannot be resolved from configuration, so they never match.
      return key === EVERYONE || name === EVERYONE;
    default:
      return false;
  }
}

/** True when the persona is one of the candidates (role, company or user). */
export function personaMatchesCandidates(persona: Persona, candidates: ReviewCandidates | undefined): boolean {
  return matchesCandidates(identity(persona), candidates);
}

function matchesCandidates(who: Identity, candidates: ReviewCandidates | undefined): boolean {
  if (!candidates) return false;
  if ((candidates.roles ?? []).some((role) => who.roles.has(normalizeKey(role)))) return true;
  if (who.company && (candidates.companies ?? []).some((company) => normalizeKey(company) === who.company)) return true;
  if (who.email && (candidates.users ?? []).some((user) => emailKey(user) === who.email)) return true;
  return false;
}

function candidatesEmpty(candidates: ReviewCandidates | undefined): boolean {
  if (!candidates) return true;
  return !(candidates.roles?.length || candidates.companies?.length || candidates.users?.length);
}

/**
 * Whether the persona can start a review with this workflow. A workflow with
 * no initiators restricts nobody, so any member can start it. An inactive
 * workflow cannot be used to start a review at all.
 */
export function canInitiateWorkflow(persona: Persona, workflow: ReviewWorkflow): boolean {
  if (isInactive(workflow)) return false;
  return candidatesEmpty(workflow.initiators) || personaMatchesCandidates(persona, workflow.initiators);
}

function isInactive(workflow: ReviewWorkflow): boolean {
  return normalizeKey(String(workflow.status ?? "")) === "inactive";
}

/** Submittal manager mappings that cover the persona. */
export function matchingSubmittalManagers(model: ConfigModel, persona: Persona): SubmittalManagerMapping[] {
  const who = identity(persona);
  return (model.submittals?.managerMappings ?? []).filter((mapping) =>
    matchesSubject(who, mapping.subjectType, mapping.subjectKey, mapping.subjectName),
  );
}

function describeMapping(mapping: SubmittalManagerMapping): string {
  return `${mapping.subjectType} ${mapping.subjectName || mapping.subjectKey}`;
}

// ---------------------------------------------------------------------------
// Folder access
// ---------------------------------------------------------------------------

type PermissionIndex = Map<string, FolderPermission[]>;

function indexPermissions(model: ConfigModel): PermissionIndex {
  const index: PermissionIndex = new Map();
  for (const permission of model.permissions ?? []) {
    const key = permission.folderKey || folderKey(permission.folderPath);
    const list = index.get(key);
    if (list) list.push(permission);
    else index.set(key, [permission]);
  }
  return index;
}

/**
 * Explicit actions only. A row Autodesk reports purely because of
 * inheritance has empty `actions`, so it contributes nothing here.
 */
function explicitActions(permission: FolderPermission): PermissionAction[] {
  return normalizeActions(permission.actions ?? []);
}

function computeAccess(index: PermissionIndex, persona: Persona, who: Identity, path: string): FileAccess {
  const lineage = pathLineage(path);
  const ownPath = lineage[lineage.length - 1] ?? path;
  const ownKey = folderKey(ownPath);
  const grants: Grant[] = [];

  if (persona.projectAdmin) {
    grants.push({
      subjectType: "USER",
      subjectName: ADMIN_GRANT_NAME,
      fromPath: ownPath,
      inherited: false,
      actions: normalizeActions(LEVEL_ACTIONS.MANAGE),
    });
  }

  // Nearest first: the folder itself, then its parent, up to the root.
  for (const ancestorPath of [...lineage].reverse()) {
    const key = folderKey(ancestorPath);
    const rows = (index.get(key) ?? [])
      .filter((row) => explicitActions(row).length > 0)
      .filter((row) => matchesSubject(who, row.subjectType, row.subjectKey, row.subjectName))
      .sort(
        (a, b) =>
          (SUBJECT_ORDER[a.subjectType] ?? 9) - (SUBJECT_ORDER[b.subjectType] ?? 9) ||
          a.subjectName.localeCompare(b.subjectName),
      );
    for (const row of rows) {
      grants.push({
        subjectType: row.subjectType,
        subjectName: row.subjectName || row.subjectKey,
        fromPath: row.folderPath || ancestorPath,
        inherited: key !== ownKey,
        actions: explicitActions(row),
      });
    }
  }

  const actions = unionActions(...grants.map((grant) => grant.actions));
  return {
    folderKey: ownKey,
    path: ownPath,
    depth: Math.max(0, pathDepth(ownPath) - 1),
    level: levelFromActions(actions),
    actions,
    grants,
  };
}

/**
 * Full access record for one folder: effective actions, the named level and
 * every grant that contributed (nearest first). `depth` is 0 for a root.
 * Works for paths that are not in the model (useful for "what if" checks);
 * callers that care whether the folder exists must check that themselves.
 */
export function folderAccess(model: ConfigModel, persona: Persona, folderPath: string): FileAccess {
  return computeAccess(indexPermissions(model), persona, identity(persona), folderPath);
}

/** Effective actions for a persona on one folder (explicit grants on the folder and its ancestors). */
export function effectiveFolderActions(model: ConfigModel, persona: Persona, folderPath: string): {
  actions: PermissionAction[];
  level: PermissionLevel;
} {
  const access = folderAccess(model, persona, folderPath);
  return { actions: access.actions, level: access.level };
}

/** Tree order: compare path segment by segment (case-insensitive), parents before children. */
export function compareFolderPaths(a: string, b: string): number {
  const left = folderKey(a).split("/").slice(1);
  const right = folderKey(b).split("/").slice(1);
  const length = Math.min(left.length, right.length);
  for (let i = 0; i < length; i++) {
    if (left[i] !== right[i]) return left[i] < right[i] ? -1 : 1;
  }
  if (left.length !== right.length) return left.length - right.length;
  return a < b ? -1 : a > b ? 1 : 0;
}

function treeOrder(folders: FolderNode[]): FolderNode[] {
  return [...folders].sort((a, b) => compareFolderPaths(a.path, b.path));
}

// ---------------------------------------------------------------------------
// View As
// ---------------------------------------------------------------------------

/**
 * "View As": what a persona would be able to do in a project configured as `model`.
 * Permission simulation only — no Autodesk account is impersonated.
 */
export function simulatePersona(model: ConfigModel, persona: Persona, options?: { modelLabel?: string }): SimulationResult {
  const domains = new Set(model.domains ?? []);
  const who = identity(persona);
  const warnings = personaWarnings(model, persona);

  // Files
  let files: FileAccess[] = [];
  if (!domains.has("folders")) {
    warnings.push("Folder structure not captured — file access cannot be simulated.");
  } else {
    if (!domains.has("permissions")) {
      warnings.push(
        persona.projectAdmin
          ? "Folder permissions not captured — only project administrator access is shown."
          : "Folder permissions not captured — every folder shows No access.",
      );
    }
    const index = domains.has("permissions") ? indexPermissions(model) : new Map<string, FolderPermission[]>();
    files = treeOrder(model.folders ?? []).map((folder) => {
      const access = computeAccess(index, persona, who, folder.path);
      return folder.key ? { ...access, folderKey: folder.key } : access;
    });
  }

  // Submittals
  let submittals: SimulationResult["submittals"];
  const managers = domains.has("submittals") ? matchingSubmittalManagers(model, persona) : [];
  if (!domains.has("submittals")) {
    submittals = { isManager: false, basis: "Submittal settings not captured." };
  } else if (managers.length > 0) {
    submittals = { isManager: true, basis: `Submittal manager mapping: ${managers.map(describeMapping).join(", ")}.` };
  } else {
    const mappings = model.submittals.managerMappings ?? [];
    submittals = {
      isManager: false,
      basis:
        mappings.length === 0
          ? "No submittal manager mappings are configured."
          : `No submittal manager mapping matches (managers: ${mappings.map(describeMapping).join(", ")}).`,
    };
  }

  // Tools (from product access; see tools.ts for why this is simulated)
  const visible = files.filter((file) => canSee(file.actions) || canUpload(file.actions)).length;
  const tools = simulateTools(persona, {
    submittalManager: submittals.isManager,
    submittalManagerBasis: managers.length ? managers.map(describeMapping).join(", ") : undefined,
    files: domains.has("folders") ? { visible, total: files.length } : undefined,
  });

  // Reviews
  let reviews: SimulationResult["reviews"] = [];
  if (!domains.has("reviews")) {
    warnings.push("Review workflows not captured — review participation cannot be simulated.");
  } else {
    reviews = (model.reviews?.workflows ?? []).map((workflow) => ({
      workflowKey: workflow.key,
      workflowName: workflow.name,
      canInitiate: canInitiateWorkflow(persona, workflow),
      steps: [...(workflow.steps ?? [])]
        .sort((a, b) => a.order - b.order)
        .filter((step) => matchesCandidates(who, step.candidates))
        .map((step) => ({ order: step.order, name: step.name, type: String(step.type) })),
    }));
  }

  return {
    personaId: persona.id,
    personaName: persona.name,
    modelLabel: options?.modelLabel ?? model.source?.projectName ?? model.project?.name ?? "Configuration model",
    files,
    tools,
    reviews,
    submittals,
    warnings,
  };
}

/**
 * Persona fields that match nothing in the model. A test against a role that
 * isn't there should be explainable rather than silently passing on "no
 * grants apply".
 */
export function personaWarnings(model: ConfigModel, persona: Persona): string[] {
  const domains = new Set(model.domains ?? []);
  const warnings: string[] = [];

  if (!persona.roleNames?.length) {
    warnings.push("Persona has no roles — only company, user and Everyone grants apply.");
  } else if (domains.has("roles")) {
    const known = new Set((model.roles ?? []).map((role) => normalizeKey(role.key || role.name)));
    for (const role of model.roles ?? []) known.add(normalizeKey(role.name));
    for (const name of persona.roleNames) {
      if (!known.has(normalizeKey(name))) warnings.push(`Role "${name}" does not exist in this model — grants to it cannot apply.`);
    }
  }

  if (persona.companyName && domains.has("companies")) {
    const known = new Set<string>();
    for (const company of model.companies ?? []) {
      known.add(normalizeKey(company.key || company.name));
      known.add(normalizeKey(company.name));
    }
    if (!known.has(normalizeKey(persona.companyName))) {
      warnings.push(`Company "${persona.companyName}" does not exist in this model — company grants cannot apply.`);
    }
  }

  if (persona.email && domains.has("members")) {
    const email = emailKey(persona.email);
    if (!(model.members ?? []).some((member) => emailKey(member.key || member.email) === email)) {
      warnings.push(`${persona.email} is not a member of this project — user-level grants are evaluated anyway.`);
    }
  }

  return warnings;
}

/** Folders whose effective level for `persona` differs between two models. */
export function comparePersonaAccess(before: ConfigModel, after: ConfigModel, persona: Persona): Array<{
  path: string;
  before: PermissionLevel;
  after: PermissionLevel;
}> {
  const who = identity(persona);
  const beforeIndex = indexPermissions(before);
  const afterIndex = indexPermissions(after);
  const beforeKeys = new Set((before.folders ?? []).map((folder) => folder.key || folderKey(folder.path)));
  const afterKeys = new Set((after.folders ?? []).map((folder) => folder.key || folderKey(folder.path)));

  // Union of both trees by key; prefer the "after" display path.
  const paths = new Map<string, string>();
  for (const folder of before.folders ?? []) paths.set(folder.key || folderKey(folder.path), folder.path);
  for (const folder of after.folders ?? []) paths.set(folder.key || folderKey(folder.path), folder.path);

  const out: Array<{ path: string; before: PermissionLevel; after: PermissionLevel }> = [];
  for (const [key, path] of [...paths].sort((a, b) => compareFolderPaths(a[1], b[1]))) {
    // A folder missing from one side is "no access" on that side.
    const was = beforeKeys.has(key) ? computeAccess(beforeIndex, persona, who, path).actions : [];
    const now = afterKeys.has(key) ? computeAccess(afterIndex, persona, who, path).actions : [];
    if (!actionsEqual(was, now)) out.push({ path, before: levelFromActions(was), after: levelFromActions(now) });
  }
  return out;
}

/**
 * Most common product access among members with this company/role in the
 * model (persona defaults). Prefers members matching both company and a role,
 * then role only, then company only. Ties resolve to the lower access — a
 * default should never grant more than the people it imitates commonly have.
 */
export function derivePersonaProducts(model: ConfigModel, companyName: string, roleNames: string[]): ProductAccess[] {
  const company = normalizeKey(companyName ?? "");
  const roles = new Set((roleNames ?? []).map((name) => normalizeKey(name)));
  const members = model.members ?? [];

  const hasRole = (keys: string[]) => (keys ?? []).some((key) => roles.has(normalizeKey(key)));
  const inCompany = (key: string | undefined) => company !== "" && normalizeKey(key ?? "") === company;

  const candidates = [
    members.filter((member) => inCompany(member.companyKey) && hasRole(member.roleKeys)),
    members.filter((member) => hasRole(member.roleKeys)),
    members.filter((member) => inCompany(member.companyKey)),
  ];
  const matched = candidates.find((list) => list.length > 0) ?? [];
  if (matched.length === 0) return [];

  const keys = new Set<ProductKey>();
  for (const member of matched) for (const entry of member.products ?? []) keys.add(entry.key);

  const out: ProductAccess[] = [];
  for (const key of [...keys].sort(productOrder)) {
    const counts = new Map<ProductAccessLevel, number>();
    let explicitNone = false;
    for (const member of matched) {
      const entries = (member.products ?? []).filter((entry) => entry.key === key);
      // A member without the product effectively has none of it.
      const access = entries.reduce<ProductAccessLevel>(
        (best, entry) => (accessRank(entry.access) > accessRank(best) ? entry.access : best),
        "none",
      );
      if (entries.length > 0 && access === "none") explicitNone = true;
      counts.set(access, (counts.get(access) ?? 0) + 1);
    }
    const [mode] = [...counts].sort((a, b) => b[1] - a[1] || accessRank(a[0]) - accessRank(b[0]))[0];
    if (mode !== "none" || explicitNone) out.push({ key, access: mode });
  }
  return out;
}

function productOrder(a: ProductKey, b: ProductKey): number {
  const ia = PRODUCT_ORDER.indexOf(a);
  const ib = PRODUCT_ORDER.indexOf(b);
  if (ia !== ib) return (ia < 0 ? Number.MAX_SAFE_INTEGER : ia) - (ib < 0 ? Number.MAX_SAFE_INTEGER : ib);
  return a.localeCompare(b);
}
