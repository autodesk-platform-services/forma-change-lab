import "server-only";

import {
  getAdminProject,
  listAccountCompanies,
  listIndustryRoles,
  listProjectCompaniesHq,
  listProjectUsers,
  type AccountCompany,
  type AdminProject,
  type AdminProjectUser,
  type ApsClient,
  type HqProjectCompany,
  type IndustryRole,
} from "../../aps/admin";
import { ApsError, mapLimit } from "../../aps/client";
import { isUserFacingRoot, listChildFolders, listTopFolders, type DmFolder } from "../../aps/dm";
import { getFolderPermissions, type PermissionRow } from "../../aps/permissions";
import { listWorkflows, type RawCandidates, type RawWorkflow } from "../../aps/reviews";
import {
  getSubmittalMetadata,
  listManagerMappings,
  listSubmittalItemTypes,
  type SubmittalMapping,
} from "../../aps/submittals";
import {
  getClassificationTree,
  listAssetCategories,
  listAssetCustomAttributes,
  listAssignedStructures,
  listFormTemplates,
  listIssueAttributeDefinitions,
  listIssueTypes,
  listLegacyClassificationSystems,
  listLocationNodes,
  listRootCauseCategories,
  listStatusStepSets,
  type IssueAttributeDefinitionRaw,
} from "../../aps/tools";
import { emailKey, folderKey, joinPath, normalizeKey, normalizePath, permissionKey } from "../../model/keys";
import { ALL_DOMAINS, emptyModel, modelStats } from "../../model/model";
import { PERMISSION_ACTIONS, normalizeActions, unionActions } from "../../model/permissions";
import type {
  AssetsConfig,
  Company,
  ConfigModel,
  CustomAttribute,
  Domain,
  FolderNode,
  FolderPermission,
  FormTemplate,
  IssuesConfig,
  LocationNode,
  Member,
  ProjectSettings,
  ReviewCandidates,
  ReviewStep,
  ReviewWorkflow,
  Role,
  SubjectType,
  SubmittalManagerMapping,
  SubmittalSettings,
  TakeoffConfig,
} from "../../model/types";
import type { CaptureOptions, CaptureResult } from "../types";
import {
  addAccountCompanies,
  addIndustryRoles,
  addPermissionSubjects,
  addProjectCompanies,
  addUsers,
  describeError,
  emptyDirectory,
  normalizeProducts,
  userDisplayName,
  type Directory,
} from "./resolve";

/**
 * Live capture: one Forma project → ConfigModel.
 *
 * Each domain is read by its own function. A domain that fails (401/403/404,
 * a BIM 360 project for Reviews/Submittals, a partial read) adds a warning and
 * is left out of `model.domains`: absent means "not captured", never "empty",
 * so diffs and tests skip it instead of reporting removals. Nothing here
 * writes.
 */

export const DEFAULT_MAX_DEPTH = 6;
export const DEFAULT_MAX_FOLDERS = 400;
/** Concurrent folder listings / permission reads (pacing still applies per group). */
const CONCURRENCY = 4;

const LABELS: Record<Domain, string> = {
  project: "Project settings",
  companies: "Companies",
  roles: "Roles",
  members: "Members",
  folders: "Folders",
  permissions: "Permissions",
  reviews: "Reviews",
  submittals: "Submittals",
  forms: "Forms",
  assets: "Assets",
  locations: "Locations",
  issues: "Issues",
  takeoff: "Takeoff",
};

type Run = {
  client: ApsClient;
  hubId: string;
  projectId: string;
  warnings: string[];
  progress: (message: string) => void;
  dir: Directory;
};

function notCaptured(run: Run, domain: Domain, reason: unknown): void {
  run.warnings.push(`${LABELS[domain]} not captured: ${typeof reason === "string" ? reason : describeError(reason)}`);
}

function compareText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function byName(a: string, b: string): number {
  return a.localeCompare(b, "en", { sensitivity: "base" }) || compareText(a, b);
}

/** Entities keyed by natural key: first wins, duplicates are reported. */
function uniqueByKey<T extends { key: string }>(items: T[], what: string, warnings: string[]): T[] {
  const seen = new Map<string, T>();
  const dupes = new Set<string>();
  for (const item of items) {
    if (seen.has(item.key)) dupes.add(item.key);
    else seen.set(item.key, item);
  }
  if (dupes.size > 0) {
    warnings.push(`${what}: ${dupes.size} name(s) appear more than once (${[...dupes].slice(0, 5).join(", ")}); only the first of each was kept`);
  }
  return [...seen.values()].sort((a, b) => compareText(a.key, b.key));
}

// ---------------------------------------------------------------------------
// Project, members, roles, companies
// ---------------------------------------------------------------------------

export function mapProject(project: AdminProject): ProjectSettings {
  const settings: ProjectSettings = {
    name: project.name ?? project.id,
    products: (project.products ?? [])
      .filter((product) => product.key)
      .map((product) => ({
        key: product.key as string,
        ...(product.name ? { name: product.name } : {}),
        ...(product.status ? { status: product.status } : {}),
      }))
      .sort((a, b) => compareText(a.key, b.key)),
  };
  if (project.type) settings.type = project.type;
  if (project.classification) settings.classification = project.classification;
  if (project.status) settings.status = project.status;
  if (project.platform) settings.platform = project.platform;
  if (project.jobNumber) settings.jobNumber = project.jobNumber;
  if (project.timezone) settings.timezone = project.timezone;
  return settings;
}

export function mapMembers(users: AdminProjectUser[], dir: Directory, warnings: string[]): Member[] {
  const members: Member[] = [];
  let missingEmail = 0;
  for (const user of users) {
    const email = user.email?.trim();
    if (!email) {
      missingEmail++;
      continue;
    }
    const roleNames = (user.roles ?? []).map((role) => role.name).filter((name): name is string => Boolean(name?.trim()));
    if (roleNames.length === 0) {
      // Older payloads carry only roleIds: name them from industry_roles.
      for (const id of user.roleIds ?? []) {
        const role = dir.rolesById.get(id);
        if (role) roleNames.push(role.name);
      }
    }
    const member: Member = {
      key: emailKey(email),
      id: user.id,
      email,
      name: userDisplayName(user),
      roleKeys: [...new Set(roleNames.map(normalizeKey))].sort(compareText),
      projectAdmin: user.accessLevels?.projectAdmin === true,
      products: normalizeProducts(user.products),
    };
    if (user.autodeskId) member.autodeskId = user.autodeskId;
    if (user.companyName?.trim()) member.companyKey = normalizeKey(user.companyName);
    if (user.status) member.status = user.status;
    members.push(member);
  }
  if (missingEmail > 0) warnings.push(`Members: ${missingEmail} project user(s) without an email address were skipped`);
  return uniqueByKey(members, "Members", warnings);
}

export function mapRoles(roles: IndustryRole[], warnings: string[]): Role[] {
  const mapped: Role[] = [];
  for (const role of roles) {
    const name = role.name?.trim();
    if (!name) continue;
    const entry: Role = { key: normalizeKey(name), id: role.id, name };
    if (role.member_group_id) entry.groupId = String(role.member_group_id);
    mapped.push(entry);
  }
  return uniqueByKey(mapped, "Roles", warnings);
}

/**
 * Companies on the project: hq/v1 project companies when the token may read
 * them (it is documented app-only), otherwise the companies of the project's
 * members, with trade from the hub company list.
 */
export function mapCompanies(
  projectCompanies: HqProjectCompany[] | null,
  accountCompanies: AccountCompany[] | null,
  users: AdminProjectUser[] | null,
  warnings: string[],
): Company[] {
  const trades = new Map((accountCompanies ?? []).map((company) => [company.id, company.trade]));
  const out: Company[] = [];
  if (projectCompanies) {
    for (const company of projectCompanies) {
      const name = company.name?.trim();
      if (!name) continue;
      const entry: Company = { key: normalizeKey(name), id: company.id, name };
      const trade = company.trade ?? trades.get(company.id);
      if (trade) entry.trade = trade;
      if (company.member_group_id) entry.groupId = String(company.member_group_id);
      out.push(entry);
    }
  }
  const listed = new Set(out.map((company) => company.id));
  const listedKeys = new Set(out.map((company) => company.key));
  for (const user of users ?? []) {
    const name = user.companyName?.trim();
    if (!name || (user.companyId && listed.has(user.companyId)) || listedKeys.has(normalizeKey(name))) continue;
    if (user.companyId) listed.add(user.companyId);
    listedKeys.add(normalizeKey(name));
    const entry: Company = { key: normalizeKey(name), name };
    if (user.companyId) entry.id = user.companyId;
    const trade = user.companyId ? trades.get(user.companyId) : undefined;
    if (trade) entry.trade = trade;
    if (user.companyGroupId) entry.groupId = user.companyGroupId;
    out.push(entry);
  }
  return uniqueByKey(out, "Companies", warnings);
}

// ---------------------------------------------------------------------------
// Folders
// ---------------------------------------------------------------------------

export type WalkedFolder = {
  key: string;
  path: string;
  name: string;
  urn: string;
  parentKey: string | null;
  depth: number;
  objectCount?: number;
};

const ROOT_ORDER = ["project files", "plans"];

/**
 * Breadth-first walk of the user-facing roots, one level at a time so the
 * truncation point is deterministic. Returns folders in tree order.
 */
export async function walkFolders(
  run: Run,
  limits: { maxDepth: number; maxFolders: number },
): Promise<{ folders: WalkedFolder[]; warnings: string[] }> {
  const warnings: string[] = [];
  const top = await listTopFolders(run.client, run.hubId, run.projectId);
  const roots = top
    .filter(isUserFacingRoot)
    .sort(
      (a, b) =>
        ROOT_ORDER.indexOf(normalizeKey(a.attributes?.name ?? "")) - ROOT_ORDER.indexOf(normalizeKey(b.attributes?.name ?? "")),
    );
  if (roots.length === 0) {
    throw new Error(
      `topFolders returned ${top.length} folder(s) but no "Project Files" or "Plans" root. ` +
        "Non-administrators only see the folders they can open, so capture as a project administrator.",
    );
  }

  const out: WalkedFolder[] = [];
  const keys = new Set<string>();
  let truncated = false;

  const add = (folder: DmFolder, parent: WalkedFolder | null): WalkedFolder | null => {
    if (out.length >= limits.maxFolders) {
      truncated = true;
      return null;
    }
    const name = (folder.attributes?.name ?? "").trim() || folder.id;
    const path = parent ? joinPath(parent.path, name) : normalizePath(`/${name}`);
    const key = folderKey(path);
    if (keys.has(key)) {
      warnings.push(`Folder ${path} appears twice (the names differ only in case or spacing); the second one was skipped`);
      return null;
    }
    keys.add(key);
    const node: WalkedFolder = {
      key,
      path,
      name,
      urn: folder.id,
      parentKey: parent?.key ?? null,
      depth: parent ? parent.depth + 1 : 1,
    };
    if (typeof folder.attributes?.objectCount === "number") node.objectCount = folder.attributes.objectCount;
    out.push(node);
    return node;
  };

  let level = roots.map((root) => add(root, null)).filter((node): node is WalkedFolder => node !== null);
  while (level.length > 0 && !truncated) {
    if (level[0].depth >= limits.maxDepth) {
      const unexpanded = level.filter((node) => (node.objectCount ?? 1) > 0).length;
      if (unexpanded > 0) {
        warnings.push(
          `Folder walk stopped at depth ${limits.maxDepth} (captureMaxDepth): ${unexpanded} folder(s) at that depth were not expanded, ` +
            "so any subfolders below them (and their permissions) are not captured",
        );
      }
      break;
    }
    run.progress(`Listing folders at depth ${level[0].depth + 1} (${out.length} so far)…`);
    const listings = await mapLimit(level, CONCURRENCY, (node) => listChildFolders(run.client, run.projectId, node.urn));
    const next: WalkedFolder[] = [];
    outer: for (let index = 0; index < level.length; index++) {
      const children = [...listings[index]].sort((a, b) => byName(a.attributes?.name ?? "", b.attributes?.name ?? ""));
      for (const child of children) {
        const node = add(child, level[index]);
        if (truncated) break outer;
        if (node) next.push(node);
      }
    }
    level = next;
  }
  if (truncated) {
    warnings.push(
      `Folder walk stopped at ${limits.maxFolders} folders (captureMaxFolders); the remaining folders and their permissions were not captured`,
    );
  }

  // Tree order: each root, then its subtree depth-first (siblings already sorted).
  const childrenOf = new Map<string | null, WalkedFolder[]>();
  for (const node of out) {
    const list = childrenOf.get(node.parentKey) ?? [];
    list.push(node);
    childrenOf.set(node.parentKey, list);
  }
  const ordered: WalkedFolder[] = [];
  const visit = (node: WalkedFolder) => {
    ordered.push(node);
    for (const child of childrenOf.get(node.key) ?? []) visit(child);
  };
  for (const root of childrenOf.get(null) ?? []) visit(root);
  return { folders: ordered, warnings };
}

export function toFolderNode(folder: WalkedFolder): FolderNode {
  return { key: folder.key, path: folder.path, name: folder.name, parentKey: folder.parentKey, id: folder.urn };
}

// ---------------------------------------------------------------------------
// Permissions
// ---------------------------------------------------------------------------

const SUBJECT_TYPES = new Set<SubjectType>(["USER", "ROLE", "COMPANY", "GROUP"]);
const SUBJECT_ORDER: Record<SubjectType, number> = { GROUP: 0, ROLE: 1, COMPANY: 2, USER: 3 };
const KNOWN_ACTIONS = new Set<string>(PERMISSION_ACTIONS);

export function mapPermissionRows(
  folder: WalkedFolder,
  rows: PermissionRow[],
  dir: Directory,
  issues: { unknownTypes: Set<string>; unknownActions: Map<string, number>; unresolved: number; merged: number },
): FolderPermission[] {
  const byKey = new Map<string, FolderPermission>();
  for (const row of rows) {
    const type = (row.subjectType ?? "").trim().toUpperCase() as SubjectType;
    if (!SUBJECT_TYPES.has(type)) {
      issues.unknownTypes.add(row.subjectType ?? "(missing)");
      continue;
    }
    for (const action of [...(row.actions ?? []), ...(row.inheritActions ?? [])]) {
      const upper = String(action).toUpperCase();
      if (!KNOWN_ACTIONS.has(upper)) issues.unknownActions.set(upper, (issues.unknownActions.get(upper) ?? 0) + 1);
    }
    let actions = normalizeActions(row.actions ?? []);
    let inherited = normalizeActions(row.inheritActions ?? []);
    if (type === "USER" && (row.userType ?? "").toUpperCase() === "PROJECT_ADMIN") {
      // Administrators always hold full rights everywhere and the permissions
      // API cannot change them (docs/APS-ENDPOINTS.md §5.6). Record them as
      // inherited only, so they never diff, deploy or count as a direct grant.
      inherited = unionActions(actions, inherited);
      actions = [];
    }
    if (actions.length === 0 && inherited.length === 0) continue;

    let subjectKey: string;
    if (type === "USER") {
      const email =
        row.email?.trim() ||
        (row.subjectId ? dir.usersById.get(row.subjectId)?.email : undefined) ||
        (row.autodeskId ? dir.usersByAutodeskId.get(row.autodeskId)?.email : undefined);
      subjectKey = email ? emailKey(email) : `id:${row.subjectId ?? row.autodeskId ?? "unknown"}`;
      if (!email) issues.unresolved++;
    } else {
      const name =
        row.name?.trim() ||
        (type === "ROLE" && row.subjectId ? dir.rolesById.get(row.subjectId)?.name : undefined) ||
        (type === "COMPANY" && row.subjectId ? dir.companiesById.get(row.subjectId)?.name : undefined);
      subjectKey = name ? normalizeKey(name) : `id:${row.subjectId ?? row.autodeskId ?? "unknown"}`;
      if (!name) issues.unresolved++;
    }

    const key = permissionKey(folder.key, type, subjectKey);
    const existing = byKey.get(key);
    if (existing) {
      // Two rows for one natural key (e.g. two roles whose names normalise alike).
      existing.actions = unionActions(existing.actions, actions);
      existing.inheritedActions = unionActions(existing.inheritedActions, inherited);
      issues.merged++;
      continue;
    }
    const permission: FolderPermission = {
      key,
      folderKey: folder.key,
      folderPath: folder.path,
      subjectType: type,
      subjectKey,
      subjectName: row.name?.trim() || row.email?.trim() || subjectKey,
      actions,
      inheritedActions: inherited,
    };
    if (row.subjectId) permission.subjectId = row.subjectId;
    byKey.set(key, permission);
  }
  return [...byKey.values()].sort(
    (a, b) => SUBJECT_ORDER[a.subjectType] - SUBJECT_ORDER[b.subjectType] || compareText(a.subjectKey, b.subjectKey),
  );
}

export async function capturePermissions(run: Run, folders: WalkedFolder[]): Promise<FolderPermission[]> {
  let done = 0;
  let failure: { folder: WalkedFolder; error: unknown } | null = null;
  const lists = await mapLimit(folders, CONCURRENCY, async (folder) => {
    if (failure) return [] as PermissionRow[];
    try {
      const rows = await getFolderPermissions(run.client, run.projectId, folder.urn);
      done++;
      if (done % 25 === 0) run.progress(`Read permissions on ${done} of ${folders.length} folders…`);
      return rows;
    } catch (error) {
      failure ??= { folder, error };
      return [] as PermissionRow[];
    }
  });
  if (failure) {
    const { folder, error } = failure as { folder: WalkedFolder; error: unknown };
    // A partial permission set would diff as removals, so the domain is dropped.
    throw new Error(`reading ${folder.path} failed: ${describeError(error)}`);
  }

  addPermissionSubjects(run.dir, lists.flat());
  const issues = { unknownTypes: new Set<string>(), unknownActions: new Map<string, number>(), unresolved: 0, merged: 0 };
  const out: FolderPermission[] = [];
  folders.forEach((folder, index) => out.push(...mapPermissionRows(folder, lists[index], run.dir, issues)));

  if (issues.unknownActions.size > 0) {
    const verbs = [...issues.unknownActions.entries()].map(([verb, count]) => `${verb} (${count})`).join(", ");
    run.warnings.push(`Permissions: unknown action verb(s) ${verbs} were ignored; review those folders in Files`);
  }
  if (issues.unknownTypes.size > 0) {
    run.warnings.push(`Permissions: rows with unknown subject type(s) ${[...issues.unknownTypes].join(", ")} were skipped`);
  }
  if (issues.unresolved > 0) {
    run.warnings.push(`Permissions: ${issues.unresolved} subject(s) had no name or email and are kept as id:<subjectId>`);
  }
  if (issues.merged > 0) {
    run.warnings.push(`Permissions: ${issues.merged} row(s) shared a natural key with another row on the same folder and were merged`);
  }
  return out;
}

// ---------------------------------------------------------------------------
// Reviews
// ---------------------------------------------------------------------------

type Unresolved = string[];

function sortedUnique(values: string[]): string[] {
  return [...new Set(values)].sort(compareText);
}

/** Reviews candidate ids → role keys, company keys and member emails. */
export function mapCandidates(raw: RawCandidates | unknown[] | undefined, dir: Directory, unresolved: Unresolved): ReviewCandidates {
  const users: string[] = [];
  const roles: string[] = [];
  const companies: string[] = [];
  let groups: RawCandidates;
  if (Array.isArray(raw)) {
    // One tutorial shows a flat candidate array; sort entries by their `type`.
    groups = { users: [], roles: [], companies: [] };
    for (const item of raw as Array<{ autodeskId?: string; name?: string; type?: string }>) {
      const type = (item.type ?? "user").toLowerCase();
      if (type.startsWith("role")) groups.roles?.push(item);
      else if (type.startsWith("compan")) groups.companies?.push(item);
      else groups.users?.push(item);
    }
  } else {
    groups = raw ?? {};
  }
  for (const user of groups.users ?? []) {
    const id = user.autodeskId ?? "";
    const email = dir.usersByAutodeskId.get(id)?.email;
    if (email) users.push(email);
    else {
      users.push(`id:${id}`);
      unresolved.push(`user ${user.name ?? id}`);
    }
  }
  for (const role of groups.roles ?? []) {
    const id = role.autodeskId ?? "";
    const key = dir.rolesByGroupId.get(id)?.key ?? (role.name?.trim() ? normalizeKey(role.name) : undefined);
    if (key) roles.push(key);
    else {
      roles.push(`id:${id}`);
      unresolved.push(`role ${id}`);
    }
  }
  for (const company of groups.companies ?? []) {
    const id = company.autodeskId ?? "";
    const key = dir.companiesByGroupId.get(id)?.key ?? (company.name?.trim() ? normalizeKey(company.name) : undefined);
    if (key) companies.push(key);
    else {
      companies.push(`id:${id}`);
      unresolved.push(`company ${id}`);
    }
  }
  return { roles: sortedUnique(roles), users: sortedUnique(users), companies: sortedUnique(companies) };
}

function mergeCandidates(a: ReviewCandidates, b: ReviewCandidates): ReviewCandidates {
  return {
    roles: sortedUnique([...a.roles, ...b.roles]),
    users: sortedUnique([...a.users, ...b.users]),
    companies: sortedUnique([...a.companies, ...b.companies]),
  };
}

/**
 * One workflow, normalised. The INITIATOR step becomes `initiators`; the
 * remaining steps are numbered from 1. Project-specific ids are dropped or
 * mapped (copy target URN → folder path). UI-only settings (send back to
 * initiator, key vs optional reviewers, status icons…) are not in the API, so
 * the capture cannot hold them (docs/APS-ENDPOINTS.md §5).
 */
export function mapWorkflow(
  raw: RawWorkflow,
  fallbackStatus: string,
  dir: Directory,
  folderPaths: Map<string, string> | null,
  warnings: string[],
): ReviewWorkflow {
  const name = raw.name?.trim() || raw.id;
  const unresolved: Unresolved = [];
  let initiators: ReviewCandidates = { roles: [], users: [], companies: [] };
  let initiatorStepName: string | undefined;
  let initiatorSteps = 0;
  const steps: ReviewStep[] = [];
  for (const step of raw.steps ?? []) {
    const type = (step.type ?? "").toUpperCase();
    const candidates = mapCandidates(step.candidates, dir, unresolved);
    if (type === "INITIATOR") {
      initiatorSteps++;
      initiators = mergeCandidates(initiators, candidates);
      initiatorStepName ??= step.name?.trim() || undefined;
      continue;
    }
    const mapped: ReviewStep = {
      order: steps.length + 1,
      name: step.name?.trim() ?? "",
      type: type || "REVIEWER",
      candidates,
    };
    if (typeof step.duration === "number") mapped.durationDays = step.duration;
    const options: Record<string, unknown> = {};
    if (step.dueDateType) options.dueDateType = step.dueDateType;
    if (step.groupReview?.enabled) {
      options.groupReview = {
        enabled: true,
        ...(step.groupReview.type ? { type: step.groupReview.type } : {}),
        ...(typeof step.groupReview.min === "number" ? { min: step.groupReview.min } : {}),
      };
    }
    if (Object.keys(options).length > 0) mapped.options = options;
    steps.push(mapped);
  }
  if (initiatorSteps > 1) {
    warnings.push(`Review workflow "${name}": ${initiatorSteps} initiator steps were merged into one initiator list`);
  }

  const options: Record<string, unknown> = {};
  if (raw.notes) options.notes = raw.notes;
  if (initiatorStepName) options.initiatorStepName = initiatorStepName;
  const extra = raw.additionalOptions ?? {};
  let initiatorEdit = [...(extra.initiatorEditPermissions ?? [])];
  // The deprecated boolean equals REVIEWER_ASSIGNMENTS_AND_DURATION (docs/APS-ENDPOINTS.md §3.1).
  if (initiatorEdit.length === 0 && extra.allowInitiatorToEdit === true) initiatorEdit = ["REVIEWER_ASSIGNMENTS_AND_DURATION"];
  const approverEdit = [...(extra.approverEditPermissions ?? [])];
  if (initiatorEdit.length > 0 || approverEdit.length > 0) {
    options.additionalOptions = {
      ...(initiatorEdit.length > 0 ? { initiatorEditPermissions: sortedUnique(initiatorEdit) } : {}),
      ...(approverEdit.length > 0 ? { approverEditPermissions: sortedUnique(approverEdit) } : {}),
    };
  }
  const custom = (raw.approvalStatusOptions ?? [])
    .filter((status) => status.builtIn === false && status.label && status.value)
    .map((status) => ({ label: status.label as string, value: status.value as string }))
    .sort((a, b) => compareText(a.label, b.label));
  if (custom.length > 0) options.customApprovalStatuses = custom;

  const copy = raw.copyFilesOptions;
  if (copy?.enabled) {
    const mapped: Record<string, unknown> = { enabled: true };
    for (const field of ["allowOverride", "condition", "includeMarkups", "disableOverrideMarkupSetting"] as const) {
      if (copy[field] !== undefined) mapped[field] = copy[field];
    }
    const path = copy.folderUrn ? folderPaths?.get(copy.folderUrn) : undefined;
    if (path) mapped.folderPath = path;
    else if (copy.folderUrn) {
      mapped.folderUrn = copy.folderUrn;
      warnings.push(
        `Review workflow "${name}": the copy-to folder is not among the captured folders, so it is kept by id only ` +
          "(capture Folders with Reviews, or raise the folder limits, to map it by path)",
      );
    }
    options.copyFilesOptions = mapped;
  }
  if (raw.attachedAttributes?.length) {
    options.attachedAttributes = raw.attachedAttributes.map((attribute) => ({
      id: attribute.id,
      required: attribute.required === true,
    }));
    if (raw.updateAttributesOptions) options.updateAttributesOptions = raw.updateAttributesOptions;
  }

  if (unresolved.length > 0) {
    warnings.push(
      `Review workflow "${name}": ${unresolved.length} candidate(s) could not be matched to this project's members, roles or companies ` +
        `and are kept as id:<value> (${unresolved.slice(0, 3).join(", ")}${unresolved.length > 3 ? ", …" : ""})`,
    );
  }

  const workflow: ReviewWorkflow = {
    key: normalizeKey(name),
    id: raw.id,
    name,
    status: raw.status ?? fallbackStatus,
    initiators,
    steps,
  };
  if (raw.description) workflow.description = raw.description;
  if (Object.keys(options).length > 0) workflow.options = options;
  return workflow;
}

export async function captureReviews(run: Run, folderPaths: Map<string, string> | null): Promise<ReviewWorkflow[]> {
  const active = await listWorkflows(run.client, run.projectId, "ACTIVE");
  const inactive = await listWorkflows(run.client, run.projectId, "INACTIVE");
  const workflows = [
    ...active.map((raw) => mapWorkflow(raw, "ACTIVE", run.dir, folderPaths, run.warnings)),
    ...inactive.map((raw) => mapWorkflow(raw, "INACTIVE", run.dir, folderPaths, run.warnings)),
  ];
  return uniqueByKey(workflows, "Review workflows", run.warnings);
}

// ---------------------------------------------------------------------------
// Submittals
// ---------------------------------------------------------------------------

const USER_TYPE_SUBJECT: Record<string, SubmittalManagerMapping["subjectType"]> = { "1": "USER", "2": "COMPANY", "3": "ROLE" };

export function mapManagerMapping(mapping: SubmittalMapping, dir: Directory, unresolved: string[]): SubmittalManagerMapping | null {
  const subjectType = USER_TYPE_SUBJECT[mapping.userType ?? ""];
  const autodeskId = mapping.autodeskId ?? mapping.oxygenId;
  if (!subjectType || !autodeskId) return null;
  let subjectKey: string | undefined;
  let subjectName: string | undefined;
  if (subjectType === "USER") {
    const user = dir.usersByAutodeskId.get(autodeskId);
    subjectKey = user?.email;
    subjectName = user?.name;
  } else if (subjectType === "ROLE") {
    const role = dir.rolesByGroupId.get(autodeskId);
    subjectKey = role?.key;
    subjectName = role?.name;
  } else {
    const company = dir.companiesByGroupId.get(autodeskId);
    subjectKey = company?.key;
    subjectName = company?.name;
  }
  if (!subjectKey) {
    unresolved.push(`${subjectType.toLowerCase()} ${autodeskId}`);
    subjectKey = `id:${autodeskId}`;
  }
  return {
    key: `${subjectType}|${subjectKey}`,
    id: mapping.id,
    subjectType,
    subjectKey,
    subjectName: subjectName ?? subjectKey,
  };
}

const SEQUENCE_TYPES: Record<string, string> = { "1": "global", "2": "spec" };
const RESPONSE_CATEGORIES: Record<string, string> = { "1": "approved", "2": "revise_and_submit", "3": "rejected" };

export async function captureSubmittals(run: Run): Promise<SubmittalSettings> {
  const mappings = await listManagerMappings(run.client, run.projectId);
  const itemTypes = await listSubmittalItemTypes(run.client, run.projectId);
  const metadata = await getSubmittalMetadata(run.client, run.projectId);

  const unresolved: string[] = [];
  const managerMappings = uniqueByKey(
    mappings.map((mapping) => mapManagerMapping(mapping, run.dir, unresolved)).filter((m): m is SubmittalManagerMapping => m !== null),
    "Submittal manager mappings",
    run.warnings,
  );
  if (unresolved.length > 0) {
    run.warnings.push(
      `Submittals: ${unresolved.length} manager mapping(s) could not be matched to this project's members, roles or companies ` +
        `and are kept as id:<value> (${unresolved.slice(0, 3).join(", ")})`,
    );
  }

  const settings: Record<string, unknown> = {};
  const sequence = metadata.customIdentifierSequenceType;
  if (sequence) settings.customIdentifier = { sequenceType: SEQUENCE_TYPES[sequence] ?? sequence };
  if (typeof metadata.defaultValues?.reviewTime === "number") settings.defaultReviewDays = metadata.defaultValues.reviewTime;
  const responses = (metadata.responses ?? [])
    .filter((response) => response.isActive !== false && response.value)
    .map((response) => ({
      value: response.value as string,
      category: RESPONSE_CATEGORIES[response.categoryId ?? ""] ?? response.categoryId ?? "unknown",
    }))
    .sort((a, b) => compareText(a.value, b.value));
  if (responses.length > 0) settings.responses = responses;

  return {
    managerMappings,
    itemTypes: uniqueByKey(
      itemTypes
        .filter((type) => type.value?.trim())
        .map((type) => ({ key: normalizeKey(type.value as string), id: type.id, title: (type.value as string).trim(), active: type.isActive !== false })),
      "Submittal item types",
      run.warnings,
    ),
    settings,
  };
}

// ---------------------------------------------------------------------------
// Forms, Assets, Locations, Issues, Takeoff
// ---------------------------------------------------------------------------

export async function captureForms(run: Run): Promise<FormTemplate[]> {
  const templates = await listFormTemplates(run.client, run.projectId);
  return uniqueByKey(
    templates
      .filter((template) => template.name?.trim() && template.status !== "deleted")
      .map((template) => {
        const entry: FormTemplate = { key: normalizeKey(template.name as string), id: template.id, name: (template.name as string).trim() };
        if (template.templateType) entry.type = template.templateType;
        if (template.status) entry.status = template.status;
        return entry;
      }),
    "Form templates",
    run.warnings,
  );
}

/** Builds name paths from a parentId tree, skipping the hidden root and inactive branches. */
function treePaths<T extends { id: string; name?: string; parentId?: string | null }>(
  nodes: T[],
  isRoot: (node: T) => boolean,
  isActive: (node: T) => boolean,
): Map<string, { node: T; path: string; parentPath: string | null }> {
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const out = new Map<string, { node: T; path: string; parentPath: string | null }>();
  const resolve = (node: T, seen: Set<string>): { path: string; parentPath: string | null } | null => {
    const cached = out.get(node.id);
    if (cached) return cached;
    if (seen.has(node.id) || !isActive(node) || isRoot(node)) return null;
    seen.add(node.id);
    const parent = node.parentId ? byId.get(node.parentId) : undefined;
    let parentPath: string | null = null;
    if (parent && !isRoot(parent)) {
      const resolved = resolve(parent, seen);
      if (!resolved) return null;
      parentPath = resolved.path;
    }
    const name = node.name?.trim() || node.id;
    const path = parentPath ? joinPath(parentPath, name) : normalizePath(`/${name}`);
    const entry = { node, path, parentPath };
    out.set(node.id, entry);
    return entry;
  };
  for (const node of nodes) resolve(node, new Set());
  return out;
}

const SELECT_TYPES = new Set(["select", "multi_select"]);

export async function captureAssets(run: Run): Promise<AssetsConfig> {
  const categories = await listAssetCategories(run.client, run.projectId);
  const statusSets = await listStatusStepSets(run.client, run.projectId);
  const attributes = await listAssetCustomAttributes(run.client, run.projectId);

  const paths = treePaths(
    categories,
    (category) => category.isRoot === true,
    (category) => category.isActive !== false,
  );
  return {
    categories: uniqueByKey(
      [...paths.values()].map(({ node, path, parentPath }) => ({
        key: folderKey(path),
        id: node.id,
        name: node.name?.trim() || node.id,
        parentKey: parentPath ? folderKey(parentPath) : null,
      })),
      "Asset categories",
      run.warnings,
    ),
    statusSets: uniqueByKey(
      statusSets
        .filter((set) => set.isActive !== false && set.name?.trim())
        .map((set) => ({
          key: normalizeKey(set.name as string),
          id: set.id,
          name: (set.name as string).trim(),
          statuses: [...(set.values ?? [])]
            .filter((value) => value.isActive !== false && value.label)
            .sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0))
            .map((value) => value.label as string),
        })),
      "Asset status sets",
      run.warnings,
    ),
    customAttributes: uniqueByKey(
      attributes
        .filter((attribute) => attribute.isActive !== false && (attribute.displayName ?? attribute.name)?.trim())
        .map((attribute) => {
          const name = (attribute.displayName ?? attribute.name ?? "").trim();
          const entry: CustomAttribute = {
            key: normalizeKey(name),
            id: attribute.id,
            name,
            dataType: attribute.dataType ?? "text",
            required: attribute.requiredOnIngress === true,
          };
          if (SELECT_TYPES.has(entry.dataType) && attribute.enumValues) entry.values = [...attribute.enumValues];
          return entry;
        }),
      "Asset custom attributes",
      run.warnings,
    ),
  };
}

export async function captureLocations(run: Run): Promise<LocationNode[]> {
  const nodes = await listLocationNodes(run.client, run.projectId);
  const ordered = [...nodes].sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
  const paths = treePaths(
    ordered,
    (node) => node.type === "Root" || !node.parentId,
    () => true,
  );
  // Tree order: parents before children, siblings by Autodesk's `order`.
  const childrenOf = new Map<string | null, LocationNode[]>();
  for (const { node, path, parentPath } of paths.values()) {
    const entry: LocationNode = {
      key: folderKey(path),
      id: node.id,
      name: node.name?.trim() || node.id,
      path,
      parentKey: parentPath ? folderKey(parentPath) : null,
    };
    const list = childrenOf.get(entry.parentKey) ?? [];
    list.push(entry);
    childrenOf.set(entry.parentKey, list);
  }
  const out: LocationNode[] = [];
  const visit = (node: LocationNode) => {
    out.push(node);
    for (const child of childrenOf.get(node.key) ?? []) visit(child);
  };
  for (const root of childrenOf.get(null) ?? []) visit(root);
  const seen = new Set<string>();
  const unique = out.filter((node) => (seen.has(node.key) ? false : (seen.add(node.key), true)));
  if (unique.length < out.length) {
    run.warnings.push(`Locations: ${out.length - unique.length} node(s) share a path with a sibling and were skipped`);
  }
  return unique;
}

/** The definitions carry no documented "required" flag; accept one if Autodesk adds it. */
function requiredFlag(attribute: IssueAttributeDefinitionRaw): boolean | undefined {
  for (const value of [attribute.isRequired, attribute.required, (attribute.metadata as { required?: unknown } | undefined)?.required]) {
    if (typeof value === "boolean") return value;
  }
  return undefined;
}

export async function captureIssues(run: Run): Promise<IssuesConfig> {
  const types = await listIssueTypes(run.client, run.projectId);
  const definitions = await listIssueAttributeDefinitions(run.client, run.projectId);
  const rootCauseCategories = await listRootCauseCategories(run.client, run.projectId);

  let requiredUnknown = 0;
  const customAttributes = definitions
    .filter((definition) => !definition.deletedAt && definition.title?.trim())
    .map((definition) => {
      const name = (definition.title as string).trim();
      const required = requiredFlag(definition);
      if (required === undefined) requiredUnknown++;
      const entry: CustomAttribute = {
        key: normalizeKey(name),
        id: definition.id,
        name,
        dataType: definition.dataType ?? "text",
        required: required === true,
      };
      const options = definition.metadata?.list?.options;
      if (definition.dataType === "list" && options) entry.values = options.map((option) => option.value ?? "").filter(Boolean);
      return entry;
    });
  if (requiredUnknown > 0) {
    run.warnings.push(
      `Issues: the API does not report whether a custom field is required; ${requiredUnknown} field(s) were captured as not required`,
    );
  }

  return {
    types: uniqueByKey(
      types
        .filter((type) => type.title?.trim())
        .map((type) => ({
          key: normalizeKey(type.title as string),
          id: type.id,
          title: (type.title as string).trim(),
          active: type.isActive !== false,
          subtypes: sortedUnique(
            (type.subtypes ?? [])
              .filter((subtype) => subtype.isActive !== false && subtype.title?.trim())
              .map((subtype) => (subtype.title as string).trim()),
          ),
        })),
      "Issue types",
      run.warnings,
    ),
    customAttributes: uniqueByKey(customAttributes, "Issue custom fields", run.warnings),
    rootCauses: sortedUnique(
      rootCauseCategories
        .filter((category) => category.isActive !== false)
        .flatMap((category) => category.rootCauses ?? [])
        .filter((cause) => cause.isActive !== false && cause.title?.trim())
        .map((cause) => (cause.title as string).trim()),
    ),
  };
}

export async function captureTakeoff(run: Run): Promise<TakeoffConfig> {
  const systems: TakeoffConfig["classificationSystems"] = [];
  let migrated = false;
  try {
    for (const system of await listLegacyClassificationSystems(run.client, run.projectId)) {
      const name = system.name?.trim() || system.id;
      systems.push({ key: normalizeKey(name), id: system.id, name, fields: [] });
    }
  } catch (error) {
    // 409: "Project has migrated to CW-CS Classifications" (docs/APS-ENDPOINTS.md §5.3).
    if (!(error instanceof ApsError && error.status === 409)) throw error;
    migrated = true;
  }
  if (migrated) {
    for (const structure of await listAssignedStructures(run.client, run.projectId)) {
      let name = structure.structureId;
      try {
        name = (await getClassificationTree(run.client, run.projectId, structure.structureId)).name?.trim() || name;
      } catch (error) {
        run.warnings.push(`Takeoff: could not read the name of classification tree ${structure.structureId} (${describeError(error)})`);
      }
      systems.push({ key: normalizeKey(name), id: structure.structureId, name, fields: [] });
    }
  }
  run.warnings.push(
    "Takeoff: APS exposes no description of the fields downstream integrations read (Data Connector tables, semantic models), " +
      "so takeoff.dataSchema is empty and classification systems carry no field list; schema tests will report those fields as missing",
  );
  return { classificationSystems: uniqueByKey(systems, "Classification systems", run.warnings), dataSchema: [] };
}

// ---------------------------------------------------------------------------
// Orchestration
// ---------------------------------------------------------------------------

export async function captureLiveProject(
  client: ApsClient,
  hubId: string,
  projectId: string,
  options: CaptureOptions,
  validatedProject?: AdminProject,
): Promise<CaptureResult> {
  const started = Date.now();
  const requested = new Set(options.domains);
  const captured = new Set<Domain>();
  const run: Run = {
    client,
    hubId,
    projectId,
    warnings: [],
    progress: options.onProgress ?? (() => {}),
    dir: emptyDirectory(),
  };
  const model: ConfigModel = emptyModel({ kind: "project", workspace: "live", projectId }, []);

  // The project read always happens: its platform decides whether Reviews and
  // Submittals can be read at all, and its name labels the snapshot.
  let project: AdminProject | null = null;
  run.progress("Reading the project…");
  try {
    project = validatedProject ?? await getAdminProject(client, projectId);
    if (project.name) model.source.projectName = project.name;
    if (project.classification === "template") model.source.kind = "template";
    if (requested.has("project")) {
      model.project = mapProject(project);
      captured.add("project");
    }
  } catch (error) {
    if (requested.has("project")) notCaptured(run, "project", error);
    else run.warnings.push(`Project details unavailable (${describeError(error)})`);
  }
  const bim360 = project?.platform === "bim360";

  const needUsers = ["members", "companies", "permissions", "reviews", "submittals"].some((d) => requested.has(d as Domain));
  const needRoles = ["roles", "reviews", "submittals"].some((d) => requested.has(d as Domain));
  const needCompanies = ["companies", "reviews", "submittals"].some((d) => requested.has(d as Domain));

  let users: AdminProjectUser[] | null = null;
  let usersError: unknown = null;
  if (needUsers) {
    run.progress("Reading project members…");
    try {
      users = await listProjectUsers(client, projectId);
      addUsers(run.dir, users);
    } catch (error) {
      usersError = error;
    }
  }
  if (requested.has("members")) {
    if (users) {
      model.members = mapMembers(users, run.dir, run.warnings);
      captured.add("members");
    } else notCaptured(run, "members", usersError);
  } else if (usersError) {
    run.warnings.push(`Project members unavailable, so member ids in other domains stay unresolved (${describeError(usersError)})`);
  }

  let roles: IndustryRole[] | null = null;
  let rolesError: unknown = null;
  if (needRoles) {
    run.progress("Reading roles…");
    try {
      roles = await listIndustryRoles(client, hubId, projectId);
      addIndustryRoles(run.dir, roles);
    } catch (error) {
      rolesError = error;
    }
  }
  if (requested.has("roles")) {
    if (roles) {
      model.roles = mapRoles(roles, run.warnings);
      captured.add("roles");
    } else notCaptured(run, "roles", rolesError);
  }

  let accountCompanies: AccountCompany[] | null = null;
  let projectCompanies: HqProjectCompany[] | null = null;
  let projectCompaniesError: unknown = null;
  let accountCompaniesError: unknown = null;
  if (needCompanies) {
    run.progress("Reading companies…");
    try {
      accountCompanies = await listAccountCompanies(client, hubId);
      addAccountCompanies(run.dir, accountCompanies);
    } catch (error) {
      accountCompaniesError = error;
    }
    try {
      projectCompanies = await listProjectCompaniesHq(client, hubId, projectId);
      addProjectCompanies(run.dir, projectCompanies);
    } catch (error) {
      projectCompaniesError = error;
    }
  }
  if (requested.has("companies")) {
    if (projectCompanies || users) {
      model.companies = mapCompanies(projectCompanies, accountCompanies, users, run.warnings);
      captured.add("companies");
      if (!projectCompanies) {
        run.warnings.push(
          `Companies: listed from project members only (hq/v1 project companies: ${describeError(projectCompaniesError)}); ` +
            "companies on the project without members are missing and company member-group ids may be unknown",
        );
      }
      if (accountCompaniesError) run.warnings.push(`Companies: trades unavailable (${describeError(accountCompaniesError)})`);
    } else notCaptured(run, "companies", projectCompaniesError ?? usersError);
  }

  let folderPaths: Map<string, string> | null = null;
  if (requested.has("folders") || requested.has("permissions")) {
    run.progress("Walking folders…");
    let walked: WalkedFolder[] | null = null;
    try {
      const walk = await walkFolders(run, {
        maxDepth: Math.max(1, options.maxDepth ?? DEFAULT_MAX_DEPTH),
        maxFolders: Math.max(1, options.maxFolders ?? DEFAULT_MAX_FOLDERS),
      });
      walked = walk.folders;
      run.warnings.push(...walk.warnings);
    } catch (error) {
      if (requested.has("folders")) notCaptured(run, "folders", error);
      if (requested.has("permissions")) notCaptured(run, "permissions", `the folder walk failed (${describeError(error)})`);
    }
    if (walked) {
      folderPaths = new Map(walked.map((folder) => [folder.urn, folder.path]));
      if (requested.has("folders")) {
        model.folders = walked.map(toFolderNode);
        captured.add("folders");
      }
      if (requested.has("permissions")) {
        run.progress(`Reading permissions on ${walked.length} folders…`);
        try {
          model.permissions = await capturePermissions(run, walked);
          captured.add("permissions");
        } catch (error) {
          notCaptured(run, "permissions", error);
        }
      }
    }
  }

  const bim360Reason = (tool: string) => `BIM 360 projects are not supported by the ${tool} API`;
  if (requested.has("reviews")) {
    if (bim360) notCaptured(run, "reviews", bim360Reason("Reviews"));
    else {
      run.progress("Reading review workflows…");
      try {
        model.reviews = { workflows: await captureReviews(run, folderPaths) };
        captured.add("reviews");
      } catch (error) {
        notCaptured(run, "reviews", error);
      }
    }
  }
  if (requested.has("submittals")) {
    if (bim360) notCaptured(run, "submittals", bim360Reason("Submittals"));
    else {
      run.progress("Reading submittal settings…");
      try {
        model.submittals = await captureSubmittals(run);
        captured.add("submittals");
      } catch (error) {
        notCaptured(run, "submittals", error);
      }
    }
  }

  const tools: Array<[Domain, () => Promise<void>]> = [
    ["forms", async () => void (model.forms = { templates: await captureForms(run) })],
    ["assets", async () => void (model.assets = await captureAssets(run))],
    ["locations", async () => void (model.locations = { nodes: await captureLocations(run) })],
    ["issues", async () => void (model.issues = await captureIssues(run))],
    ["takeoff", async () => void (model.takeoff = await captureTakeoff(run))],
  ];
  for (const [domain, read] of tools) {
    if (!requested.has(domain)) continue;
    run.progress(`Reading ${LABELS[domain].toLowerCase()}…`);
    try {
      await read();
      captured.add(domain);
    } catch (error) {
      notCaptured(run, domain, error);
    }
  }

  model.domains = ALL_DOMAINS.filter((domain) => captured.has(domain));
  model.warnings = run.warnings;
  return {
    model,
    warnings: [...run.warnings],
    stats: modelStats(model),
    durationMs: Date.now() - started,
    requests: client.requests,
  };
}
