import "server-only";

import {
  WRITE_PRODUCT_KEYS,
  addProjectUser,
  adminPaths,
  bareId,
  getAdminProject,
  getProjectUser,
  listAccountCompanies,
  listIndustryRoles,
  listProjectCompaniesHq,
  listProjectUsers,
  removeProjectUser,
  updateProjectUser,
  type AdminProject,
  type AdminProjectUser,
  type ApsClient,
  type ProjectUserProduct,
  type UpdateProjectUserBody,
} from "../../aps/admin";
import { ApsError } from "../../aps/client";
import { createFolder, dmPaths, folderNameProblem } from "../../aps/dm";
import {
  batchCreatePermissions,
  batchDeletePermissions,
  batchUpdatePermissions,
  getFolderPermissions,
  permissionPaths,
  type BatchKind,
  type PermissionRow,
  type PermissionWrite,
  type WritableSubjectType,
} from "../../aps/permissions";
import { createWorkflow, listWorkflows, reviewsPaths, type RawWorkflow, type WorkflowCreateBody, type WorkflowStepBody } from "../../aps/reviews";
import {
  SUBMITTAL_USER_TYPES,
  countItemsManagedBy,
  createManagerMapping,
  deleteManagerMapping,
  getSubmittalsMe,
  listManagerMappings,
  submittalsPaths,
  type SubmittalsMe,
} from "../../aps/submittals";
import {
  ASSET_ATTRIBUTE_TYPES,
  assetsPaths,
  createAssetCategory,
  createAssetCustomAttribute,
  createLocationNode,
  createStatusStepSet,
  listAssetCategories,
  listAssetCustomAttributes,
  listLocationNodes,
  listStatusStepSets,
  locationsPaths,
  type AssetCategoryRaw,
  type AssetCustomAttributeRaw,
  type LocationNodeRaw,
  type StatusStepSetRaw,
} from "../../aps/tools";
import { emailKey, folderKey, joinPath, normalizeKey, normalizePath, parentPath, pathDepth } from "../../model/keys";
import { LEVEL_ACTIONS, LEVEL_LABELS, actionsEqual, levelFromActions, normalizeActions } from "../../model/permissions";
import type {
  ApplyResult,
  ApplyStatus,
  AssetCategory,
  AssetStatusSet,
  Change,
  CustomAttribute,
  FolderNode,
  FolderPermission,
  LocationNode,
  Member,
  PermissionAction,
  ProductAccess,
  ReviewCandidates,
  ReviewWorkflow,
  SubmittalManagerMapping,
} from "../../model/types";
import type { ApplyOptions } from "../types";
import {
  PLANNED_PREFIX,
  addAccountCompanies,
  addIndustryRoles,
  addProjectCompanies,
  addUsers,
  createFolderIndex,
  describeError,
  emptyDirectory,
  removeUser,
  type Directory,
  type DirectoryUser,
  type FolderIndex,
} from "./resolve";
import { manualInstruction, supportFor } from "./support";

/**
 * Live apply: approved Changes → one Forma project.
 *
 * Rules (ARCHITECTURE.md "Live source" and "Safety rules"):
 * - one ApplyResult per change, in input order; per-change problems are
 *   reported, never thrown;
 * - natural keys are resolved against the TARGET project at apply time (fresh
 *   folder lookups, roles, members, companies), never taken from a snapshot;
 * - writes are sequential and never retried (apsFetch sends a write once);
 * - Change Lab never deletes folders or projects, never writes project
 *   administrators' folder rows, and never removes the signed-in user;
 * - dryRun resolves everything and reports what would be sent, writing nothing.
 *
 * Every write records "METHOD /path" in ApplyResult.request for the audit
 * trail; no tokens and no bodies.
 */

export type ApplyContext = {
  client: ApsClient;
  hubId: string;
  /** Signed-in user's Autodesk id: guards against removing yourself. */
  userId?: string;
};

/**
 * Subjects per permission batch call. Batch size, atomicity and partial
 * failure are undocumented (docs/APS-ENDPOINTS.md §5.15, NEEDS_VALIDATION), so
 * batches stay small and a failed batch reports every change in it as failed.
 */
export const PERMISSION_BATCH_SIZE = 10;

/** The canonical Forma (ACC) levels Change Lab writes; BIM 360's Upload only has no Forma equivalent. */
const WRITABLE_LEVELS = [
  LEVEL_ACTIONS.VIEW,
  LEVEL_ACTIONS.VIEW_DOWNLOAD,
  LEVEL_ACTIONS.VIEW_DOWNLOAD_MARKUP,
  LEVEL_ACTIONS.VIEW_DOWNLOAD_UPLOAD,
  LEVEL_ACTIONS.EDIT,
  LEVEL_ACTIONS.MANAGE,
];

// ---------------------------------------------------------------------------
// Target project state (read lazily, once per apply run)
// ---------------------------------------------------------------------------

type DirectoryState = {
  dir: Directory;
  errors: { users?: unknown; roles?: unknown; accountCompanies?: unknown; projectCompanies?: unknown };
};

type Target = {
  ctx: ApplyContext;
  client: ApsClient;
  projectId: string;
  dryRun: boolean;
  progress: (message: string) => void;
  folders: FolderIndex;
  writeBlocker: () => Promise<string | null>;
  directory: () => Promise<DirectoryState>;
  permissions: (urn: string) => Promise<PermissionRow[]>;
  forgetPermissions: (urn: string) => void;
  workflows: () => Promise<RawWorkflow[]>;
  submittalsMe: () => Promise<SubmittalsMe>;
  assetCategories: () => Promise<AssetCategoryRaw[]>;
  statusSets: () => Promise<StatusStepSetRaw[]>;
  assetAttributes: () => Promise<AssetCustomAttributeRaw[]>;
  locationNodes: () => Promise<LocationNodeRaw[]>;
};

function once<T>(load: () => Promise<T>): () => Promise<T> {
  let promise: Promise<T> | null = null;
  return () => (promise ??= load());
}

async function settle<T>(load: () => Promise<T>): Promise<{ value: T | null; error: unknown }> {
  try {
    return { value: await load(), error: undefined };
  } catch (error) {
    return { value: null, error };
  }
}

function createTarget(ctx: ApplyContext, projectId: string, options: ApplyOptions): Target {
  const { client, hubId } = ctx;
  const permissionCache = new Map<string, Promise<PermissionRow[]>>();
  const project = once(() => getAdminProject(client, projectId));
  return {
    ctx,
    client,
    projectId,
    dryRun: options.dryRun === true,
    progress: options.onProgress ?? (() => {}),
    folders: createFolderIndex(client, hubId, projectId),
    writeBlocker: once(async () => {
      let found: AdminProject;
      try {
        found = await project();
      } catch (error) {
        return `Could not read the target project, so nothing was written: ${describeError(error)}`;
      }
      const name = found.name ?? projectId;
      // Hub Admin and Reviews/Submittals writes are Forma-only (docs/APS-ENDPOINTS.md §5 compatibility).
      if (found.platform && found.platform !== "acc") {
        return `Change Lab writes only to Forma (ACC) projects; "${name}" is a ${found.platform} project`;
      }
      if (found.status && found.status !== "active") {
        return `"${name}" is ${found.status}, not active; Change Lab only writes to active projects`;
      }
      return null;
    }),
    directory: once(async () => {
      const dir = emptyDirectory();
      const errors: DirectoryState["errors"] = {};
      const users = await settle(() => listProjectUsers(client, projectId));
      if (users.value) addUsers(dir, users.value);
      else errors.users = users.error;
      const roles = await settle(() => listIndustryRoles(client, hubId, projectId));
      if (roles.value) addIndustryRoles(dir, roles.value);
      else errors.roles = roles.error;
      const account = await settle(() => listAccountCompanies(client, hubId));
      if (account.value) addAccountCompanies(dir, account.value);
      else errors.accountCompanies = account.error;
      // Documented app-only: a 3-legged token may be refused. Only needed for
      // company member-group ids (Reviews / Submittals) and "is it on the project".
      const projectCompanies = await settle(() => listProjectCompaniesHq(client, hubId, projectId));
      if (projectCompanies.value) addProjectCompanies(dir, projectCompanies.value);
      else errors.projectCompanies = projectCompanies.error;
      return { dir, errors };
    }),
    permissions(urn: string) {
      if (urn.startsWith(PLANNED_PREFIX)) return Promise.resolve([]);
      let rows = permissionCache.get(urn);
      if (!rows) {
        rows = getFolderPermissions(client, projectId, urn);
        permissionCache.set(urn, rows);
      }
      return rows;
    },
    forgetPermissions(urn: string) {
      permissionCache.delete(urn);
    },
    workflows: once(async () => [
      ...(await listWorkflows(client, projectId, "ACTIVE")),
      ...(await listWorkflows(client, projectId, "INACTIVE")),
    ]),
    submittalsMe: once(() => getSubmittalsMe(client, projectId)),
    assetCategories: once(() => listAssetCategories(client, projectId)),
    statusSets: once(() => listStatusStepSets(client, projectId)),
    assetAttributes: once(() => listAssetCustomAttributes(client, projectId)),
    locationNodes: once(() => listLocationNodes(client, projectId)),
  };
}

// ---------------------------------------------------------------------------
// Results
// ---------------------------------------------------------------------------

function result(change: Change, status: ApplyStatus, message: string, request?: string): ApplyResult {
  const out: ApplyResult = { changeId: change.id, label: change.label, status, message };
  if (request) out.request = request;
  return out;
}

function dryRun(change: Change, request: string, what: string): ApplyResult {
  return result(change, "skipped", `dry run: ${request} — ${what}`, request);
}

function entity<T>(change: Change): T | null {
  const value = (change.op === "remove" ? change.before : change.after ?? change.before) as T | null;
  return value && typeof value === "object" ? value : null;
}

function quote(name: string): string {
  return `'${name}'`;
}

function failedRead(what: string, error: unknown): string {
  return `Could not read ${what} in this project (${describeError(error)})`;
}

// ---------------------------------------------------------------------------
// Subject resolution in the target project
// ---------------------------------------------------------------------------

type Resolved<T> = { ok: true; value: T } | { ok: false; message: string };

function unresolvedKey(key: string): string | null {
  return key.startsWith("id:")
    ? `${key} was never matched to a name when it was captured, so it can't be found in another project; fix the subject in the sandbox`
    : null;
}

async function resolveUser(target: Target, email: string): Promise<Resolved<DirectoryUser>> {
  const bad = unresolvedKey(email);
  if (bad) return { ok: false, message: bad };
  const { dir, errors } = await target.directory();
  const user = dir.users.get(emailKey(email));
  if (user) return { ok: true, value: user };
  if (errors.users) return { ok: false, message: failedRead("project members", errors.users) };
  return { ok: false, message: `${email} is not a member of this project` };
}

async function resolveRole(target: Target, key: string, name: string): Promise<Resolved<{ id: string; groupId?: string }>> {
  const bad = unresolvedKey(key);
  if (bad) return { ok: false, message: bad };
  const { dir, errors } = await target.directory();
  const role = dir.roles.get(normalizeKey(key));
  if (role?.id) return { ok: true, value: { id: role.id, groupId: role.groupId } };
  if (errors.roles && errors.users) return { ok: false, message: failedRead("roles", errors.roles) };
  const caveat = errors.roles ? ` (industry_roles unavailable: ${describeError(errors.roles)}; only roles held by members were checked)` : "";
  return { ok: false, message: `Role ${quote(name)} does not exist in this project${caveat}` };
}

/** A company on the target project (permission subject, Reviews / Submittals candidate). */
async function resolveProjectCompany(
  target: Target,
  key: string,
  name: string,
): Promise<Resolved<{ id: string; groupId?: string }>> {
  const bad = unresolvedKey(key);
  if (bad) return { ok: false, message: bad };
  const { dir, errors } = await target.directory();
  const company = dir.companies.get(normalizeKey(key));
  if (company?.id && company.onProject) return { ok: true, value: { id: company.id, groupId: company.groupId } };
  if (errors.users && errors.projectCompanies) return { ok: false, message: failedRead("companies", errors.users) };
  return { ok: false, message: `Company ${quote(name)} is not on this project` };
}

/** Any hub company, for a member's company (a company joins a project with its first member). */
async function resolveHubCompany(target: Target, key: string): Promise<Resolved<string>> {
  const { dir, errors } = await target.directory();
  const company = dir.companies.get(normalizeKey(key));
  if (company?.id) return { ok: true, value: company.id };
  if (errors.accountCompanies) return { ok: false, message: failedRead("hub companies", errors.accountCompanies) };
  return { ok: false, message: `Company ${quote(key)} does not exist in this hub` };
}

function subjectLabel(row: { subjectName?: string; subjectKey: string }): string {
  return row.subjectName || row.subjectKey;
}

/** A row in a fresh folder GET that is this subject by natural key (name / email). */
function rowByNaturalKey(rows: PermissionRow[], type: WritableSubjectType, subjectKey: string): PermissionRow | undefined {
  return rows.find((candidate) => {
    if ((candidate.subjectType ?? "").toUpperCase() !== type) return false;
    if (type === "USER") return candidate.email !== undefined && emailKey(candidate.email) === emailKey(subjectKey);
    return candidate.name !== undefined && normalizeKey(candidate.name) === normalizeKey(subjectKey);
  });
}

// ---------------------------------------------------------------------------
// Folder permissions
// ---------------------------------------------------------------------------

type PermissionOpKind = "create" | "update" | "updateOrCreate" | "delete";

type PlannedPermission = {
  index: number;
  change: Change;
  kind: PermissionOpKind;
  folderPath: string;
  urn: string;
  subjectType: WritableSubjectType;
  subjectId: string;
  autodeskId?: string;
  actions: PermissionAction[];
  describe: string;
};

function levelLabel(actions: PermissionAction[]): string {
  return LEVEL_LABELS[levelFromActions(actions)];
}

function isWritableLevel(actions: PermissionAction[]): boolean {
  return WRITABLE_LEVELS.some((level) => actionsEqual(level, actions));
}

function isStrictSubset(inner: PermissionAction[], outer: PermissionAction[]): boolean {
  const set = new Set(outer);
  return inner.length < outer.length && inner.every((action) => set.has(action));
}

async function planPermission(target: Target, change: Change, index: number): Promise<PlannedPermission | ApplyResult> {
  const row = entity<FolderPermission>(change);
  if (!row) return result(change, "failed", "The change carries no permission row");
  const type = row.subjectType;
  if (type !== "USER" && type !== "ROLE" && type !== "COMPANY") return result(change, "manual", manualInstruction(change));
  const folderPath = normalizePath(row.folderPath || change.key.split("|")[0] || "");
  const name = subjectLabel(row);

  let urn: string | null;
  try {
    urn = await target.folders.resolve(folderPath);
  } catch (error) {
    return result(change, "failed", `Could not look up folder ${folderPath}: ${describeError(error)}`);
  }
  if (!urn) return result(change, "failed", `Folder ${folderPath} does not exist in this project`);

  let rows: PermissionRow[];
  try {
    rows = await target.permissions(urn);
  } catch (error) {
    return result(change, "failed", `Could not read the permissions on ${folderPath}: ${describeError(error)}`);
  }

  let subject: Resolved<{ id: string; groupId?: string; autodeskId?: string }>;
  if (type === "USER") {
    const user = await resolveUser(target, row.subjectKey);
    subject = user.ok ? { ok: true, value: { id: user.value.id, autodeskId: user.value.autodeskId } } : user;
  } else if (type === "ROLE") {
    subject = await resolveRole(target, row.subjectKey, name);
  } else {
    subject = await resolveProjectCompany(target, row.subjectKey, name);
  }
  if (!subject.ok) {
    // A removal only needs the row that is there now: a member removed earlier
    // in this run, or a deleted role, may still show on the folder.
    const stale = change.op === "remove" ? rowByNaturalKey(rows, type, row.subjectKey) : undefined;
    if (change.op === "remove" && !stale) return result(change, "noop", `${name} has no explicit permission on ${folderPath}`);
    if (!stale?.subjectId) return result(change, "failed", subject.message);
    subject = { ok: true, value: { id: stale.subjectId, autodeskId: stale.autodeskId } };
  }

  const subjectId = subject.value.id;
  const current = rows.find(
    (candidate) =>
      (candidate.subjectType ?? "").toUpperCase() === type &&
      (candidate.subjectId === subjectId ||
        (type === "USER" && candidate.email !== undefined && emailKey(candidate.email) === emailKey(row.subjectKey))),
  );
  if (current && (current.userType ?? "").toUpperCase() === "PROJECT_ADMIN") {
    return result(
      change,
      "skipped",
      `${name} is a project administrator; administrators always have full access and the permissions API cannot change them`,
    );
  }

  const desired = change.op === "remove" ? [] : normalizeActions(row.actions ?? []);
  const explicit = normalizeActions(current?.actions ?? []);
  const inherited = normalizeActions(current?.inheritActions ?? []);
  const base = {
    index,
    change,
    folderPath,
    urn,
    subjectType: type,
    subjectId: current?.subjectId ?? subject.value.id,
    // Echo the id Autodesk itself reported when there is a row (research §8 #8).
    autodeskId: current?.autodeskId ?? subject.value.autodeskId ?? subject.value.groupId,
  };

  if (desired.length === 0) {
    if (explicit.length === 0) return result(change, "noop", `${name} has no explicit permission on ${folderPath}`);
    return { ...base, kind: "delete", actions: [], describe: `remove ${name}'s explicit ${levelLabel(explicit)} on ${folderPath}` };
  }
  if (!isWritableLevel(desired)) {
    return result(
      change,
      "failed",
      `${desired.join(", ")} is not a Forma permission level, so Change Lab won't write it (BIM 360's Upload only has no Forma equivalent)`,
    );
  }
  if (isStrictSubset(desired, inherited)) {
    return result(
      change,
      "failed",
      `${name} inherits ${levelLabel(inherited)} on ${folderPath} from a parent folder. Forma doesn't let a subfolder grant less ` +
        `than its parent, so ${levelLabel(desired)} here would not reduce access; change the parent folder instead`,
    );
  }
  const describe = `${name} → ${levelLabel(desired)} on ${folderPath}`;
  if (explicit.length > 0) {
    if (actionsEqual(explicit, desired)) return result(change, "noop", `${name} already has ${levelLabel(desired)} on ${folderPath}`);
    return { ...base, kind: "update", actions: desired, describe };
  }
  // A row with only inherited actions: the tutorial updates such a row, the
  // reference says unassigned subjects need create (research §3.5, NEEDS_VALIDATION).
  if (current) return { ...base, kind: "updateOrCreate", actions: desired, describe };
  return { ...base, kind: "create", actions: desired, describe };
}

function writeItem(op: PlannedPermission): PermissionWrite {
  const item: PermissionWrite = { subjectId: op.subjectId, subjectType: op.subjectType, actions: op.actions };
  if (op.autodeskId) item.autodeskId = op.autodeskId;
  return item;
}

function batchRequest(target: Target, urn: string, kind: BatchKind): string {
  if (urn.startsWith(PLANNED_PREFIX)) {
    return `POST /bim360/docs/v1/projects/${target.projectId}/folders/{new folder ${urn.slice(PLANNED_PREFIX.length)}}/permissions:batch-${kind}`;
  }
  return `POST ${permissionPaths.batch(target.projectId, urn, kind)}`;
}

function chunks<T>(items: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let index = 0; index < items.length; index += size) out.push(items.slice(index, index + size));
  return out;
}

const VERB: Record<"create" | "update" | "delete", string> = { create: "batch-create", update: "batch-update", delete: "batch-delete" };

async function runBatch(
  target: Target,
  kind: "create" | "update",
  ops: PlannedPermission[],
  results: Array<ApplyResult | undefined>,
): Promise<void> {
  const urn = ops[0].urn;
  const request = batchRequest(target, urn, kind);
  if (target.dryRun) {
    for (const op of ops) results[op.index] = dryRun(op.change, request, op.describe);
    return;
  }
  try {
    const items = ops.map(writeItem);
    const response =
      kind === "create"
        ? await batchCreatePermissions(target.client, target.projectId, urn, items)
        : await batchUpdatePermissions(target.client, target.projectId, urn, items);
    const confirmed = new Set((response.results ?? []).map((entry) => entry.subjectId));
    for (const op of ops) {
      if (confirmed.size === 0) {
        results[op.index] = result(op.change, "applied", `${VERB[kind]}: ${op.describe} (Autodesk listed no per-subject results; verification reads it back)`, request);
      } else if (confirmed.has(op.subjectId)) {
        results[op.index] = result(op.change, "applied", `${VERB[kind]}: ${op.describe}`, request);
      } else {
        results[op.index] = result(
          op.change,
          "failed",
          `${VERB[kind]} returned 200 but did not list this subject; re-capture the project to see whether it landed`,
          request,
        );
      }
    }
  } catch (error) {
    const shared =
      ops.length > 1
        ? `; Autodesk does not document partial failure, so all ${ops.length} changes in this call are reported failed (re-capture to see what landed)`
        : "";
    for (const op of ops) {
      results[op.index] = result(op.change, "failed", `${VERB[kind]} on ${op.folderPath} failed: ${describeError(error)}${shared}`, request);
    }
  }
}

/**
 * The subject only inherits here. Try batch-update; if Autodesk rejects it as
 * "not assigned" (400/404/422), use batch-create instead. That second call is
 * a different write the research prescribes, not a retry of the first.
 */
async function runUpdateOrCreate(target: Target, op: PlannedPermission, results: Array<ApplyResult | undefined>): Promise<void> {
  const update = batchRequest(target, op.urn, "update");
  const create = batchRequest(target, op.urn, "create");
  if (target.dryRun) {
    results[op.index] = dryRun(
      op.change,
      update,
      `${op.describe} (the subject only inherits here: falls back to batch-create if Autodesk rejects the update)`,
    );
    return;
  }
  try {
    await batchUpdatePermissions(target.client, target.projectId, op.urn, [writeItem(op)]);
    results[op.index] = result(op.change, "applied", `batch-update (inherit-only row): ${op.describe}`, update);
    return;
  } catch (error) {
    if (!(error instanceof ApsError && [400, 404, 422].includes(error.status))) {
      results[op.index] = result(op.change, "failed", `batch-update on ${op.folderPath} failed: ${describeError(error)}`, update);
      return;
    }
    try {
      await batchCreatePermissions(target.client, target.projectId, op.urn, [writeItem(op)]);
      results[op.index] = result(
        op.change,
        "applied",
        `batch-create: ${op.describe} (batch-update was rejected with ${error.status} for this inherit-only subject)`,
        create,
      );
    } catch (second) {
      results[op.index] = result(
        op.change,
        "failed",
        `batch-update was rejected (${describeError(error)}) and batch-create then failed: ${describeError(second)}`,
        create,
      );
    }
  }
}

async function runDelete(target: Target, ops: PlannedPermission[], results: Array<ApplyResult | undefined>): Promise<void> {
  const urn = ops[0].urn;
  const request = batchRequest(target, urn, "delete");
  if (target.dryRun) {
    for (const op of ops) results[op.index] = dryRun(op.change, request, op.describe);
    return;
  }
  try {
    await batchDeletePermissions(
      target.client,
      target.projectId,
      urn,
      ops.map((op) => ({
        subjectId: op.subjectId,
        subjectType: op.subjectType,
        ...(op.autodeskId ? { autodeskId: op.autodeskId } : {}),
      })),
    );
    for (const op of ops) results[op.index] = result(op.change, "applied", `batch-delete: ${op.describe}`, request);
  } catch (error) {
    const shared = ops.length > 1 ? `; all ${ops.length} removals in this call are reported failed (re-capture to check)` : "";
    for (const op of ops) {
      results[op.index] = result(op.change, "failed", `batch-delete on ${op.folderPath} failed: ${describeError(error)}${shared}`, request);
    }
  }
}

/** Writes queued permission changes grouped per folder, parent folders first, one folder at a time. */
async function flushPermissions(target: Target, ops: PlannedPermission[], results: Array<ApplyResult | undefined>): Promise<void> {
  const groups = new Map<string, PlannedPermission[]>();
  for (const op of ops) {
    const group = groups.get(op.urn) ?? [];
    group.push(op);
    groups.set(op.urn, group);
  }
  const ordered = [...groups.values()].sort((a, b) => pathDepth(a[0].folderPath) - pathDepth(b[0].folderPath));
  for (const group of ordered) {
    target.progress(`${target.dryRun ? "Planning" : "Writing"} ${group.length} permission change(s) on ${group[0].folderPath}`);
    try {
      for (const kind of ["create", "update"] as const) {
        for (const chunk of chunks(group.filter((op) => op.kind === kind), PERMISSION_BATCH_SIZE)) {
          await runBatch(target, kind, chunk, results);
        }
      }
      for (const op of group.filter((candidate) => candidate.kind === "updateOrCreate")) await runUpdateOrCreate(target, op, results);
      for (const chunk of chunks(group.filter((op) => op.kind === "delete"), PERMISSION_BATCH_SIZE)) {
        await runDelete(target, chunk, results);
      }
    } catch (error) {
      for (const op of group) results[op.index] ??= result(op.change, "failed", describeError(error));
    } finally {
      target.forgetPermissions(group[0].urn);
    }
  }
}

// ---------------------------------------------------------------------------
// Folders (create only; Change Lab never deletes or hides folders)
// ---------------------------------------------------------------------------

async function applyFolderAdd(target: Target, change: Change): Promise<ApplyResult> {
  const node = entity<FolderNode>(change);
  const path = normalizePath(node?.path || change.key);
  const name = node?.name?.trim() || path.split("/").pop() || "";
  const parent = parentPath(path);
  if (!parent) {
    return result(
      change,
      "manual",
      `Forma only has Project Files and Plans at the top level and Data Management can't create a root, so ${path} has to be set up in Forma.`,
    );
  }
  const problem = folderNameProblem(name);
  if (problem) return result(change, "failed", problem);
  if (pathDepth(path) - 1 > 25) return result(change, "failed", `${path} is more than 25 subfolder levels deep, the Docs limit`);

  if (await target.folders.resolve(path)) return result(change, "noop", `${path} already exists`);
  const parentUrn = await target.folders.resolve(parent);
  if (!parentUrn) return result(change, "failed", `Parent folder ${parent} does not exist in this project`);

  const request = `POST ${dmPaths.folders(target.projectId)}`;
  if (target.dryRun) {
    target.folders.register(path, `${PLANNED_PREFIX}${path}`);
    return dryRun(change, request, `create "${name}" under ${parent}`);
  }
  try {
    const created = await createFolder(target.client, target.projectId, parentUrn, name);
    target.folders.register(path, created.id);
    return result(change, "applied", `Created ${path}; it starts with ${parent}'s permissions`, request);
  } catch (error) {
    const hint = error instanceof ApsError && error.status === 409 ? " (a folder with this name exists, possibly deleted, or the parent was just modified)" : "";
    return result(change, "failed", `Creating ${path} failed: ${describeError(error)}${hint}`, request);
  }
}

// ---------------------------------------------------------------------------
// Members
// ---------------------------------------------------------------------------

/**
 * Product access as Hub Admin wants it: only the 9 writable keys,
 * projectAdministration from the admin flag (it can't be "member"), and
 * Insight always present (Autodesk requires it but doesn't enforce it).
 */
export function productsBody(desired: ProductAccess[], projectAdmin: boolean): { products: ProjectUserProduct[]; notes: string[] } {
  const writable = new Set<string>(WRITE_PRODUCT_KEYS);
  const byKey = new Map<string, string>();
  const dropped: string[] = [];
  for (const product of desired ?? []) {
    if (product.key === "projectAdministration") continue;
    if (!writable.has(product.key)) {
      if (product.access !== "none") dropped.push(product.key);
      continue;
    }
    byKey.set(product.key, product.access);
  }
  const notes: string[] = [];
  if (dropped.length > 0) notes.push(`not writable through Hub Admin, left as they are: ${dropped.join(", ")}`);
  byKey.set("projectAdministration", projectAdmin ? "administrator" : "none");
  const insight = byKey.get("insight");
  if (!insight || insight === "none") {
    byKey.set("insight", projectAdmin ? "administrator" : "member");
    notes.push("Insight access included (Autodesk requires it for every member)");
  }
  const products = [...byKey.entries()]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([key, access]) => ({ key, access }));
  return { products, notes };
}

function productSet(products: Array<{ key: string; access: string }>): Set<string> {
  const writable = new Set<string>(WRITE_PRODUCT_KEYS);
  return new Set(
    products
      .filter((product) => writable.has(product.key) && product.access !== "none")
      .map((product) => `${product.key}:${product.access}`),
  );
}

function sameSet(a: Set<string>, b: Set<string>): boolean {
  return a.size === b.size && [...a].every((value) => b.has(value));
}

async function applyMember(target: Target, change: Change): Promise<ApplyResult> {
  const member = entity<Member>(change);
  const email = emailKey(member?.email || change.key);
  const name = member?.name || email;
  const { dir, errors } = await target.directory();
  if (errors.users) return result(change, "failed", failedRead("project members", errors.users));
  const current = dir.users.get(email);

  if (change.op === "remove") {
    if (!current) return result(change, "noop", `${email} is not a member of this project`);
    if (target.ctx.userId && current.autodeskId === target.ctx.userId) {
      return result(change, "failed", "Change Lab will not remove the signed-in user from a project");
    }
    if (current.projectAdmin && [...dir.users.values()].filter((user) => user.projectAdmin).length <= 1) {
      return result(change, "failed", `${name} is the project's only administrator; add another administrator first`);
    }
    const request = `DELETE ${adminPaths.projectUser(target.projectId, current.id)}`;
    if (target.dryRun) return dryRun(change, request, `remove ${name} from the project`);
    try {
      await removeProjectUser(target.client, target.projectId, current.id);
      removeUser(dir, current.id);
      return result(change, "applied", `Removed ${name} from the project`, request);
    } catch (error) {
      return result(change, "failed", `Removing ${name} failed: ${describeError(error)}`, request);
    }
  }

  if (!member) return result(change, "failed", "The change carries no member");
  let companyId: string | undefined;
  if (member.companyKey) {
    const company = await resolveHubCompany(target, member.companyKey);
    if (!company.ok) return result(change, "failed", company.message);
    companyId = company.value;
  }
  const roleIds: string[] = [];
  const roleNames = new Map<string, string>();
  for (const key of member.roleKeys ?? []) {
    const role = await resolveRole(target, key, dir.roles.get(key)?.name ?? key);
    if (!role.ok) return result(change, "failed", role.message);
    roleIds.push(role.value.id);
    roleNames.set(role.value.id, dir.roles.get(key)?.name ?? key);
  }
  // An empty product list means "not known" (Member Manager captures omit
  // products), never "revoke everything": products are then left alone.
  const productsKnown = (member.products ?? []).length > 0;
  const { products, notes } = productsBody(member.products ?? [], member.projectAdmin === true);
  const noteText = notes.length > 0 ? ` (${notes.join("; ")})` : "";

  if (!current) {
    if (change.op === "modify") return result(change, "failed", `${email} is not a member of this project, so there is nothing to modify`);
    const request = `POST ${adminPaths.projectUsers(target.projectId)}`;
    const what = `add ${name} <${email}>${roleIds.length ? ` as ${[...roleNames.values()].join(", ")}` : ""}`;
    if (target.dryRun) {
      // Lets a later USER grant for this person resolve in the same dry run.
      addUsers(dir, [{ id: `${PLANNED_PREFIX}${email}`, email, name, roleIds, companyId }]);
      return dryRun(change, request, `${what}${noteText}`);
    }
    try {
      const created: AdminProjectUser = await addProjectUser(target.client, target.projectId, {
        email,
        ...(companyId ? { companyId } : {}),
        ...(roleIds.length ? { roleIds } : {}),
        products,
        suppressAdministrativeEmails: true,
      });
      if (created?.id) addUsers(dir, [{ ...created, email: created.email ?? email }]);
      return result(change, "applied", `Added ${name} <${email}> with administrative emails suppressed${noteText}`, request);
    } catch (error) {
      return result(change, "failed", `Adding ${email} failed: ${describeError(error)}`, request);
    }
  }

  // Existing member (a modify, or an add that is already done): PATCH only what differs.
  const patch: UpdateProjectUserBody = {};
  const changed: string[] = [];
  if (companyId && companyId !== current.companyId) {
    patch.companyId = companyId;
    changed.push("company");
  }
  const currentRoles = new Set(current.roleIds);
  const desiredRoles = new Set(roleIds);
  const removedRoles = [...currentRoles].filter((id) => !desiredRoles.has(id));
  if (!sameSet(currentRoles, desiredRoles)) {
    patch.roleIds = [...desiredRoles].sort();
    changed.push("roles");
  }
  if (productsKnown && !sameSet(productSet(current.products), productSet(products))) {
    // The full writable list, Insight included: the PATCH doc requires it.
    patch.products = products;
    changed.push("product access");
  }
  const prefix = change.op === "add" ? `${email} is already a member; ` : "";
  if (changed.length === 0) return result(change, "noop", `${prefix}${name} already matches`);

  const request = `PATCH ${adminPaths.projectUser(target.projectId, current.id)}`;
  const roleNote = removedRoles.length > 0 ? "; role removal is read back because Hub Admin's PATCH may merge roleIds" : "";
  if (target.dryRun) return dryRun(change, request, `${prefix}update ${name}'s ${changed.join(", ")}${roleNote}${noteText}`);
  try {
    await updateProjectUser(target.client, target.projectId, current.id, patch);
  } catch (error) {
    return result(change, "failed", `Updating ${name} failed: ${describeError(error)}`, request);
  }
  const message = `${prefix}Updated ${name}'s ${changed.join(", ")}${noteText}`;
  if (removedRoles.length === 0) return result(change, "applied", message, request);

  // The documented tutorial suggests PATCH merges roleIds (docs/APS-ENDPOINTS.md §3 U5,
  // NEEDS_VALIDATION). Read the user back: if a role survived, the removal
  // has to be done by hand. This also records which behaviour Autodesk has.
  try {
    const fresh = await getProjectUser(target.client, target.projectId, current.id);
    const freshRoles = new Set(fresh.roleIds ?? (fresh.roles ?? []).map((role) => role.id));
    const kept = removedRoles.filter((id) => freshRoles.has(id));
    current.roleIds = [...freshRoles];
    if (kept.length === 0) return result(change, "applied", `${message}; read-back confirms the removed role(s) are gone`, request);
    const keptNames = kept.map((id) => dir.rolesById.get(id)?.name ?? id).join(", ");
    return result(
      change,
      "manual",
      `${message}, but Autodesk kept ${keptNames}: Hub Admin's PATCH merged the role list instead of replacing it. ` +
        `Apply in Forma: Project Admin > Members > ${name} > Role, and remove ${keptNames}.`,
      request,
    );
  } catch (error) {
    return result(
      change,
      "manual",
      `${message}, but the read-back failed (${describeError(error)}), so whether the role(s) were removed is unknown. ` +
        `Check Project Admin > Members > ${name}.`,
      request,
    );
  }
}

// ---------------------------------------------------------------------------
// Reviews (create-only)
// ---------------------------------------------------------------------------

type CandidateIds = WorkflowStepBody["candidates"];

async function resolveCandidates(target: Target, candidates: ReviewCandidates, where: string, problems: string[]): Promise<CandidateIds> {
  const out: CandidateIds = { users: [], roles: [], companies: [] };
  for (const email of candidates.users ?? []) {
    const user = await resolveUser(target, email);
    if (!user.ok) problems.push(`${where}: ${user.message}`);
    else if (!user.value.autodeskId) problems.push(`${where}: ${email} has no Autodesk id yet (pending invitation?)`);
    else out.users.push({ autodeskId: user.value.autodeskId });
  }
  for (const key of candidates.roles ?? []) {
    const role = await resolveRole(target, key, key);
    if (!role.ok) problems.push(`${where}: ${role.message}`);
    else if (!role.value.groupId) problems.push(`${where}: role ${quote(key)} has no member-group id in this project`);
    else out.roles.push({ autodeskId: role.value.groupId });
  }
  for (const key of candidates.companies ?? []) {
    const company = await resolveProjectCompany(target, key, key);
    if (!company.ok) problems.push(`${where}: ${company.message}`);
    else if (!company.value.groupId) {
      const { errors } = await target.directory();
      const why = errors.projectCompanies ? ` (hq/v1 project companies: ${describeError(errors.projectCompanies)})` : "";
      problems.push(`${where}: company ${quote(key)} has no member-group id in this project${why}`);
    } else out.companies.push({ autodeskId: company.value.groupId });
  }
  return out;
}

function stepSignature(steps: Array<{ name?: string; type?: string; duration?: number }>): string {
  return steps
    .filter((step) => (step.type ?? "").toUpperCase() !== "INITIATOR")
    .map((step) => `${normalizeKey(step.name ?? "")}|${(step.type ?? "").toUpperCase()}|${step.duration ?? ""}`)
    .join(";");
}

function apiStepType(type: string): "REVIEWER" | "APPROVER" | "INITIATOR" | null {
  const upper = type.toUpperCase();
  if (upper === "REVIEWER" || upper === "APPROVER" || upper === "INITIATOR") return upper;
  if (upper === "FINAL_APPROVER") return "APPROVER";
  return null;
}

async function applyWorkflowAdd(target: Target, change: Change): Promise<ApplyResult> {
  const workflow = entity<ReviewWorkflow>(change);
  if (!workflow) return result(change, "failed", "The change carries no review workflow");
  const name = workflow.name.trim();

  let existing: RawWorkflow | undefined;
  try {
    existing = (await target.workflows()).find((candidate) => normalizeKey(candidate.name ?? "") === normalizeKey(name));
  } catch (error) {
    return result(change, "failed", failedRead("review workflows", error));
  }
  const ordered = [...workflow.steps].sort((a, b) => a.order - b.order);
  if (existing) {
    const same = stepSignature(existing.steps ?? []) === stepSignature(ordered.map((step) => ({ ...step, duration: step.durationDays })));
    if (same) {
      return result(change, "noop", `Review workflow "${name}" already exists with the same steps (candidates are checked by verification)`);
    }
    return result(
      change,
      "failed",
      `A review workflow named "${name}" already exists here (${existing.status ?? "status unknown"}) with different steps. ` +
        "The Reviews API is create-only: edit it in Reviews > Settings, or create the new version under another name.",
    );
  }

  const options = workflow.options ?? {};
  if (Array.isArray(options.attachedAttributes) && options.attachedAttributes.length > 0) {
    return result(
      change,
      "manual",
      `Apply in Forma: Reviews > Settings > Approval workflows > Create. "${name}" attaches file attributes, whose ids are ` +
        "project-specific and not mapped by Change Lab yet.",
    );
  }

  const problems: string[] = [];
  if ((workflow.initiators.roles.length + workflow.initiators.users.length + workflow.initiators.companies.length) === 0) {
    problems.push("Reviews needs at least one initiator candidate; this workflow lets any member start a review, which the API can't express");
  }
  const steps: WorkflowStepBody[] = [
    {
      name: typeof options.initiatorStepName === "string" && options.initiatorStepName.trim() ? options.initiatorStepName.trim() : "Initiator",
      type: "INITIATOR",
      candidates: await resolveCandidates(target, workflow.initiators, "initiators", problems),
    },
  ];
  for (const step of ordered) {
    const type = apiStepType(step.type);
    const where = `step ${step.order} "${step.name}"`;
    if (!type) {
      problems.push(`${where}: step type ${step.type} is not one the Reviews API accepts`);
      continue;
    }
    const body: WorkflowStepBody = {
      name: step.name,
      type,
      candidates: await resolveCandidates(target, step.candidates, where, problems),
    };
    if (type !== "INITIATOR") {
      if (step.durationDays !== undefined) {
        if (!Number.isInteger(step.durationDays) || step.durationDays < 1 || step.durationDays > 99) {
          problems.push(`${where}: duration ${step.durationDays} days is outside the 1–99 Reviews allows`);
        }
        body.duration = step.durationDays;
      }
      const dueDateType = step.options?.dueDateType;
      if (typeof dueDateType === "string") body.dueDateType = dueDateType;
    }
    const groupReview = step.options?.groupReview as WorkflowStepBody["groupReview"] | undefined;
    if (type === "REVIEWER" && groupReview && typeof groupReview === "object") body.groupReview = groupReview;
    const count = body.candidates.users.length + body.candidates.roles.length + body.candidates.companies.length;
    if (count === 0 && step.candidates.roles.length + step.candidates.users.length + step.candidates.companies.length === 0) {
      problems.push(`${where}: has no candidates`);
    }
    steps.push(body);
  }

  const copy = options.copyFilesOptions as Record<string, unknown> | undefined;
  let copyFilesOptions: WorkflowCreateBody["copyFilesOptions"] = { enabled: false };
  if (copy && copy.enabled === true) {
    let folderUrn: string | null = null;
    if (typeof copy.folderPath === "string") {
      folderUrn = await target.folders.resolve(copy.folderPath);
      if (!folderUrn) problems.push(`copy-to folder ${copy.folderPath} does not exist in this project`);
    } else {
      problems.push("the copy-to folder was captured by id only; re-capture with Folders so it can be mapped by path");
    }
    copyFilesOptions = { enabled: true };
    for (const field of ["allowOverride", "condition", "includeMarkups", "disableOverrideMarkupSetting"] as const) {
      if (copy[field] !== undefined) (copyFilesOptions as Record<string, unknown>)[field] = copy[field];
    }
    if (folderUrn) copyFilesOptions.folderUrn = folderUrn;
  }
  if (problems.length > 0) return result(change, "failed", `Can't create review workflow "${name}": ${problems.join("; ")}`);

  const body: WorkflowCreateBody = { name, steps, copyFilesOptions };
  if (workflow.description) body.description = workflow.description;
  if (typeof options.notes === "string" && options.notes) body.notes = options.notes;
  const extra = options.additionalOptions as WorkflowCreateBody["additionalOptions"] | undefined;
  if (extra && (extra.initiatorEditPermissions?.length || extra.approverEditPermissions?.length)) {
    // Only the current fields; the deprecated allowInitiatorToEdit is never sent.
    body.additionalOptions = {
      ...(extra.initiatorEditPermissions?.length ? { initiatorEditPermissions: extra.initiatorEditPermissions } : {}),
      ...(extra.approverEditPermissions?.length ? { approverEditPermissions: extra.approverEditPermissions } : {}),
    };
  }
  if (Array.isArray(options.customApprovalStatuses) && options.customApprovalStatuses.length > 0) {
    body.additionalApprovalStatusOptions = options.customApprovalStatuses as Array<{ label: string; value: string }>;
  }

  const request = `POST ${reviewsPaths.workflows(target.projectId)}`;
  if (target.dryRun) return dryRun(change, request, `create review workflow "${name}" with ${steps.length} steps (create-only)`);
  try {
    const created = await createWorkflow(target.client, target.projectId, body);
    (await target.workflows()).push(created ?? { id: "", name });
    return result(
      change,
      "applied",
      `Created review workflow "${name}". Reviews workflows can't be edited or deleted through APS; undoing this means deactivating it in Reviews > Settings.`,
      request,
    );
  } catch (error) {
    const hint = error instanceof ApsError && error.status === 409 ? " (a workflow with this name already exists, possibly inactive)" : "";
    return result(change, "failed", `Creating review workflow "${name}" failed: ${describeError(error)}${hint}`, request);
  }
}

// ---------------------------------------------------------------------------
// Submittal manager mappings (beta)
// ---------------------------------------------------------------------------

async function applySubmittalManager(target: Target, change: Change): Promise<ApplyResult> {
  if (change.op === "modify") return result(change, "manual", manualInstruction(change));
  const mapping = entity<SubmittalManagerMapping>(change);
  if (!mapping) return result(change, "failed", "The change carries no manager mapping");
  const userType = SUBMITTAL_USER_TYPES[mapping.subjectType];
  if (!userType) return result(change, "failed", `Submittals manager mappings can't name a ${mapping.subjectType}`);
  const name = mapping.subjectName || mapping.subjectKey;

  let autodeskId: string | undefined;
  if (mapping.subjectType === "USER") {
    const user = await resolveUser(target, mapping.subjectKey);
    if (!user.ok) return result(change, "failed", user.message);
    autodeskId = user.value.autodeskId;
  } else if (mapping.subjectType === "ROLE") {
    const role = await resolveRole(target, mapping.subjectKey, name);
    if (!role.ok) return result(change, "failed", role.message);
    autodeskId = role.value.groupId;
  } else {
    const company = await resolveProjectCompany(target, mapping.subjectKey, name);
    if (!company.ok) return result(change, "failed", company.message);
    autodeskId = company.value.groupId;
  }
  if (!autodeskId) {
    return result(change, "failed", `${name} has no ${mapping.subjectType === "USER" ? "Autodesk" : "member-group"} id in this project, which Submittals needs`);
  }

  // Pre-flight (docs/APS-ENDPOINTS.md §3.1): Submittals Admin ("4") with the matching permitted action.
  const action = change.op === "add" ? "AdminMapping::create" : "AdminMapping::destroy";
  let me: SubmittalsMe;
  try {
    me = await target.submittalsMe();
  } catch (error) {
    return result(change, "failed", failedRead("your Submittals permissions", error));
  }
  const isAdmin = (me.roles ?? []).includes("4") && (me.permittedActions ?? []).some((permitted) => permitted.id === action);
  if (!isAdmin) {
    return result(change, "failed", `The signed-in user is not a Submittals administrator on this project (needs Submittals role Admin with ${action})`);
  }

  let existing;
  try {
    existing = (await listManagerMappings(target.client, target.projectId, [autodeskId])).find(
      (candidate) => (candidate.autodeskId ?? candidate.oxygenId) === autodeskId && candidate.userType === userType,
    );
  } catch (error) {
    return result(change, "failed", failedRead("submittal manager mappings", error));
  }

  if (change.op === "add") {
    if (existing) return result(change, "noop", `${name} is already a submittal manager`);
    const request = `POST ${submittalsPaths.mappings(target.projectId)}`;
    if (target.dryRun) return dryRun(change, request, `map ${name} as submittal manager`);
    try {
      await createManagerMapping(target.client, target.projectId, { userType, autodeskId, submittalsRole: "1" });
      return result(change, "applied", `Mapped ${name} as submittal manager (beta endpoint)`, request);
    } catch (error) {
      return result(change, "failed", `Mapping ${name} as submittal manager failed: ${describeError(error)}`, request);
    }
  }

  if (!existing) return result(change, "noop", `${name} is not a submittal manager here`);
  let inUse = 0;
  try {
    inUse = await countItemsManagedBy(target.client, target.projectId, autodeskId, userType);
  } catch (error) {
    return result(change, "failed", failedRead("submittal items", error));
  }
  if (inUse > 0) {
    return result(
      change,
      "failed",
      `${name} is still the manager on ${inUse} submittal item(s); reassign them in Submittals first (Change Lab doesn't edit submittal items)`,
    );
  }
  const request = `DELETE ${submittalsPaths.mapping(target.projectId, existing.id)}`;
  if (target.dryRun) return dryRun(change, request, `remove ${name}'s submittal manager mapping`);
  try {
    await deleteManagerMapping(target.client, target.projectId, existing.id);
    return result(change, "applied", `Removed ${name}'s submittal manager mapping (beta endpoint)`, request);
  } catch (error) {
    return result(
      change,
      "failed",
      `Removing ${name}'s mapping failed: ${describeError(error)} (Autodesk refuses while the entity manages any item, including void or draft ones)`,
      request,
    );
  }
}

// ---------------------------------------------------------------------------
// Assets and Locations (documented creates only)
// ---------------------------------------------------------------------------

function categoryPaths(categories: AssetCategoryRaw[]): { byKey: Map<string, AssetCategoryRaw>; root: AssetCategoryRaw | undefined } {
  const byId = new Map(categories.map((category) => [category.id, category]));
  const root = categories.find((category) => category.isRoot === true);
  const byKey = new Map<string, AssetCategoryRaw>();
  const pathOf = (category: AssetCategoryRaw, depth = 0): string | null => {
    if (category.isRoot || depth > 20) return null;
    const parent = category.parentId ? byId.get(category.parentId) : undefined;
    const parentPathValue = parent && !parent.isRoot ? pathOf(parent, depth + 1) : null;
    return parentPathValue ? joinPath(parentPathValue, category.name ?? "") : normalizePath(`/${category.name ?? ""}`);
  };
  for (const category of categories) {
    if (category.isActive === false) continue;
    const path = pathOf(category);
    if (path) byKey.set(folderKey(path), category);
  }
  return { byKey, root };
}

async function applyAssetCategoryAdd(target: Target, change: Change): Promise<ApplyResult> {
  const category = entity<AssetCategory>(change);
  if (!category) return result(change, "failed", "The change carries no asset category");
  let categories: AssetCategoryRaw[];
  try {
    categories = await target.assetCategories();
  } catch (error) {
    return result(change, "failed", failedRead("asset categories", error));
  }
  const { byKey, root } = categoryPaths(categories);
  const key = folderKey(category.key);
  if (byKey.has(key)) return result(change, "noop", `Asset category ${category.name} already exists`);
  const parent = category.parentKey ? byKey.get(folderKey(category.parentKey)) : root;
  if (!parent) {
    return result(change, "failed", category.parentKey ? `Parent asset category ${category.parentKey} does not exist in this project` : "This project has no root asset category");
  }
  const request = `POST ${assetsPaths.categories(target.projectId)}`;
  if (target.dryRun) {
    categories.push({ id: `${PLANNED_PREFIX}${key}`, name: category.name, parentId: parent.id, isActive: true });
    return dryRun(change, request, `create asset category "${category.name}"`);
  }
  try {
    const created = await createAssetCategory(target.client, target.projectId, { name: category.name, parentId: parent.id });
    categories.push({ ...created, name: created?.name ?? category.name, parentId: created?.parentId ?? parent.id, isActive: true });
    return result(change, "applied", `Created asset category "${category.name}" (categories can't be renamed or deleted through APS)`, request);
  } catch (error) {
    return result(change, "failed", `Creating asset category "${category.name}" failed: ${describeError(error)}`, request);
  }
}

async function applyStatusSetAdd(target: Target, change: Change): Promise<ApplyResult> {
  const set = entity<AssetStatusSet>(change);
  if (!set) return result(change, "failed", "The change carries no status set");
  let sets: StatusStepSetRaw[];
  try {
    sets = await target.statusSets();
  } catch (error) {
    return result(change, "failed", failedRead("asset status sets", error));
  }
  const found = sets.find((candidate) => candidate.isActive !== false && normalizeKey(candidate.name ?? "") === normalizeKey(set.name));
  if (found) {
    const labels = [...(found.values ?? [])]
      .filter((value) => value.isActive !== false)
      .sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0))
      .map((value) => value.label ?? "");
    return labels.join("|") === set.statuses.join("|")
      ? result(change, "noop", `Status set "${set.name}" already exists with the same statuses`)
      : result(change, "failed", `Status set "${set.name}" already exists with different statuses; status sets can't be edited through APS`);
  }
  if (set.statuses.length === 0) return result(change, "failed", `Status set "${set.name}" has no statuses`);
  const request = `POST ${assetsPaths.statusStepSets(target.projectId)}`;
  if (target.dryRun) return dryRun(change, request, `create status set "${set.name}" (${set.statuses.join(", ")})`);
  try {
    const created = await createStatusStepSet(target.client, target.projectId, {
      name: set.name,
      values: set.statuses.map((label) => ({ label })),
    });
    sets.push(created ?? { id: "", name: set.name });
    return result(change, "applied", `Created status set "${set.name}"`, request);
  } catch (error) {
    return result(change, "failed", `Creating status set "${set.name}" failed: ${describeError(error)}`, request);
  }
}

async function applyAssetAttributeAdd(target: Target, change: Change): Promise<ApplyResult> {
  const attribute = entity<CustomAttribute>(change);
  if (!attribute) return result(change, "failed", "The change carries no custom attribute");
  if (!(ASSET_ATTRIBUTE_TYPES as readonly string[]).includes(attribute.dataType)) {
    return result(change, "failed", `Asset attributes can't have data type ${attribute.dataType} (allowed: ${ASSET_ATTRIBUTE_TYPES.join(", ")})`);
  }
  const isList = attribute.dataType === "select" || attribute.dataType === "multi_select";
  if (isList && !(attribute.values?.length)) return result(change, "failed", `"${attribute.name}" is a list attribute without values`);
  let attributes: AssetCustomAttributeRaw[];
  try {
    attributes = await target.assetAttributes();
  } catch (error) {
    return result(change, "failed", failedRead("asset custom attributes", error));
  }
  const found = attributes.find(
    (candidate) => candidate.isActive !== false && normalizeKey(candidate.displayName ?? candidate.name ?? "") === normalizeKey(attribute.name),
  );
  if (found) {
    return found.dataType === attribute.dataType
      ? result(change, "noop", `Asset attribute "${attribute.name}" already exists`)
      : result(change, "failed", `Asset attribute "${attribute.name}" already exists as ${found.dataType}; the data type can't change`);
  }
  const request = `POST ${assetsPaths.customAttributes(target.projectId)}`;
  if (target.dryRun) return dryRun(change, request, `create asset attribute "${attribute.name}" (${attribute.dataType})`);
  try {
    const created = await createAssetCustomAttribute(target.client, target.projectId, {
      displayName: attribute.name,
      dataType: attribute.dataType,
      requiredOnIngress: attribute.required === true,
      ...(isList ? { enumValues: attribute.values } : {}),
    });
    attributes.push(created ?? { id: "", displayName: attribute.name, dataType: attribute.dataType });
    return result(change, "applied", `Created asset attribute "${attribute.name}"`, request);
  } catch (error) {
    return result(change, "failed", `Creating asset attribute "${attribute.name}" failed: ${describeError(error)}`, request);
  }
}

async function applyLocationAdd(target: Target, change: Change): Promise<ApplyResult> {
  const location = entity<LocationNode>(change);
  if (!location) return result(change, "failed", "The change carries no location");
  const path = normalizePath(location.path || change.key);
  let nodes: LocationNodeRaw[];
  try {
    nodes = await target.locationNodes();
  } catch (error) {
    return result(change, "failed", failedRead("locations", error));
  }
  const root = nodes.find((node) => node.type === "Root") ?? nodes.find((node) => !node.parentId);
  if (!root) return result(change, "failed", "This project's location tree has no root node");
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const pathOf = (node: LocationNodeRaw, depth = 0): string | null => {
    if (node.id === root.id || depth > 30) return null;
    const parent = node.parentId ? byId.get(node.parentId) : undefined;
    const parentValue = parent && parent.id !== root.id ? pathOf(parent, depth + 1) : null;
    return parentValue ? joinPath(parentValue, node.name ?? "") : normalizePath(`/${node.name ?? ""}`);
  };
  const byKey = new Map<string, LocationNodeRaw>();
  for (const node of nodes) {
    const nodePath = pathOf(node);
    if (nodePath) byKey.set(folderKey(nodePath), node);
  }
  if (byKey.has(folderKey(path))) return result(change, "noop", `Location ${path} already exists`);
  const parentValue = parentPath(path);
  const parent = parentValue ? byKey.get(folderKey(parentValue)) : root;
  if (!parent) return result(change, "failed", `Parent location ${parentValue} does not exist in this project`);
  const name = location.name?.trim() || path.split("/").pop() || "";
  const siblings = nodes.filter((node) => node.parentId === parent.id).sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
  const after = siblings.at(-1)?.id;

  const request = `POST ${locationsPaths.nodes(target.projectId)}`;
  if (target.dryRun) {
    nodes.push({ id: `${PLANNED_PREFIX}${path}`, parentId: parent.id, type: "Area", name, order: siblings.length });
    return dryRun(change, request, `create location "${name}" under ${parentValue ?? "the project root"}`);
  }
  if (after?.startsWith(PLANNED_PREFIX) || parent.id.startsWith(PLANNED_PREFIX)) {
    return result(change, "failed", "Internal error: a planned location leaked into a real write");
  }
  try {
    const created = await createLocationNode(target.client, target.projectId, { parentId: parent.id, name, type: "Area" }, after);
    nodes.push({ ...created, parentId: created?.parentId ?? parent.id, name: created?.name ?? name });
    return result(change, "applied", `Created location ${path} (locations can't be moved or reordered later)`, request);
  } catch (error) {
    return result(change, "failed", `Creating location ${path} failed: ${describeError(error)}`, request);
  }
}

// ---------------------------------------------------------------------------
// Orchestration
// ---------------------------------------------------------------------------

async function applyOne(target: Target, change: Change): Promise<ApplyResult> {
  switch (change.entity) {
    case "folder":
      return change.op === "add" ? applyFolderAdd(target, change) : result(change, "manual", manualInstruction(change));
    case "member":
      return applyMember(target, change);
    case "reviewWorkflow":
      return change.op === "add" ? applyWorkflowAdd(target, change) : result(change, "manual", manualInstruction(change));
    case "submittalManager":
      return applySubmittalManager(target, change);
    case "assetCategory":
      return change.op === "add" ? applyAssetCategoryAdd(target, change) : result(change, "manual", manualInstruction(change));
    case "assetStatusSet":
      return change.op === "add" ? applyStatusSetAdd(target, change) : result(change, "manual", manualInstruction(change));
    case "assetCustomAttribute":
      return change.op === "add" ? applyAssetAttributeAdd(target, change) : result(change, "manual", manualInstruction(change));
    case "location":
      return change.op === "add" ? applyLocationAdd(target, change) : result(change, "manual", manualInstruction(change));
    default:
      return result(change, "manual", manualInstruction(change));
  }
}

export async function applyLiveChanges(
  ctx: ApplyContext,
  projectId: string,
  changes: Change[],
  options: ApplyOptions = {},
): Promise<ApplyResult[]> {
  const target = createTarget(ctx, bareId(projectId), options);
  const results: Array<ApplyResult | undefined> = new Array(changes.length);
  let pending: PlannedPermission[] = [];

  // Permission writes are batched per folder within each run of consecutive
  // permission changes, and flushed before the next non-permission change, so
  // side effects still happen in input order (a folder is created before the
  // grants on it; a member is added before their USER grant).
  const flush = async () => {
    if (pending.length === 0) return;
    const batch = pending;
    pending = [];
    try {
      await flushPermissions(target, batch, results);
    } catch (error) {
      for (const op of batch) results[op.index] ??= result(op.change, "failed", describeError(error));
    }
  };

  for (let index = 0; index < changes.length; index++) {
    const change = changes[index];
    try {
      if (supportFor(change) === "manual") {
        results[index] = result(change, "manual", manualInstruction(change));
        continue;
      }
      const blocked = await target.writeBlocker();
      if (blocked) {
        results[index] = result(change, "failed", blocked);
        continue;
      }
      if (change.entity === "permission") {
        const planned = await planPermission(target, change, index);
        if ("status" in planned) results[index] = planned;
        else pending.push(planned);
        continue;
      }
      await flush();
      target.progress(`${target.dryRun ? "Planning" : "Applying"}: ${change.label}`);
      results[index] = await applyOne(target, change);
    } catch (error) {
      results[index] = result(change, "failed", describeError(error));
    }
  }
  await flush();
  return changes.map((change, index) => results[index] ?? result(change, "failed", "Not processed"));
}
