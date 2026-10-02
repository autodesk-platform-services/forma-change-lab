import "server-only";

import { applyChanges, invertChanges } from "../engine/apply";
import { diffModels } from "../engine/diff";
import { applyEdit, describeEdit } from "../engine/edits";
import { folderKey, normalizeKey, pathLineage } from "../model/keys";
import { ALL_DOMAINS, DOMAIN_LABELS, emptyModel, pickDomains } from "../model/model";
import type {
  Change,
  ConfigModel,
  Domain,
  Edit,
  EditLogEntry,
  FolderNode,
  FolderPermission,
  ModelSource,
  Sandbox,
  Snapshot,
} from "../model/types";
import type { ProjectSummary } from "../sources/types";
import { getDoc, listDocs, newId, putDoc } from "../store";
import { recordAudit } from "./audit";
import { nowIso, type ServiceContext } from "./context";
import { getSettings } from "./settings";
import { captureSnapshot, dateStamp, listSnapshots, requireSnapshot, saveModelAsSnapshot } from "./snapshots";

/**
 * Sandboxes: where a proposed standard is built.
 *
 * A sandbox is a baseline snapshot plus a working model. The proposed change is
 * always diffModels(baseline, working) — recomputed, never stored — so the
 * change list can't drift from what the administrator actually edited.
 *
 * Baselines by source:
 * - project  → a fresh capture of the project, snapshot kind "capture";
 * - template → a fresh capture of the template project, snapshot kind "baseline"
 *   (a template is a standard, so its capture is the reference others are judged by);
 * - baseline → an existing snapshot, reused as is;
 * - blank    → a stored empty model (kind "sandbox") with the two user-facing
 *   roots and the hub's roles/companies, so the first edits are about the
 *   standard, not about recreating "/Project Files".
 *
 * Only `kind: "project"` writes to Forma (it creates a real project), and only
 * after explicit confirmation.
 */

const MAX_NAME_LENGTH = 120;

/** Model roots every Forma project has; folder edits hang off these. */
const ROOT_FOLDERS = ["Project Files", "Plans"];

function byRecent(a: Sandbox, b: Sandbox): number {
  return b.updatedAt.localeCompare(a.updatedAt) || b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id);
}

export function listSandboxes(ctx: ServiceContext): Sandbox[] {
  return listDocs<Sandbox>(ctx.workspace, "sandbox").sort(byRecent);
}

export function getSandbox(ctx: ServiceContext, id: string): Sandbox | null {
  return getDoc<Sandbox>(ctx.workspace, "sandbox", id);
}

export function requireSandbox(ctx: ServiceContext, id: string): Sandbox {
  const sandbox = getSandbox(ctx, id);
  if (!sandbox) throw new Error(`Sandbox ${id} not found.`);
  return sandbox;
}

/** The snapshot a sandbox was cut from. Snapshot deletion refuses baselines, so a miss means corrupted data. */
export function sandboxBaseline(ctx: ServiceContext, sandbox: Sandbox): Snapshot {
  const baseline = getDoc<Snapshot>(ctx.workspace, "snapshot", sandbox.baselineSnapshotId);
  if (!baseline) {
    throw new Error(`The baseline snapshot of sandbox "${sandbox.name}" (${sandbox.baselineSnapshotId}) is missing.`);
  }
  return baseline;
}

function assertUniqueName(ctx: ServiceContext, name: string): void {
  const key = normalizeKey(name);
  const clash = listDocs<Sandbox>(ctx.workspace, "sandbox").find((sandbox) => normalizeKey(sandbox.name) === key);
  if (clash) throw new Error(`A sandbox named "${clash.name}" already exists. Choose another name.`);
}

function assertEditable(sandbox: Sandbox): void {
  // Packaged sandboxes stay editable: a package copies its change list, and a
  // rejected package has to be fixed somewhere.
  if (sandbox.status === "archived") {
    throw new Error(`Sandbox "${sandbox.name}" is archived and can't be changed.`);
  }
}

/**
 * The chosen domains plus the ones they can't be read without: permissions
 * hang off folders, and members, permissions, reviews and submittals all name
 * roles and companies. Without these, the first edit would fail with
 * "Role not found" for a role that exists in every project.
 */
function sandboxDomains(ctx: ServiceContext, requested: Domain[]): Domain[] {
  const set = new Set<Domain>(requested.length > 0 ? requested : getSettings(ctx).defaultDomains);
  if (set.has("permissions")) set.add("folders");
  if (["members", "permissions", "reviews", "submittals"].some((domain) => set.has(domain as Domain))) {
    set.add("roles");
    set.add("companies");
  }
  return ALL_DOMAINS.filter((domain) => set.has(domain));
}

function workingSource(ctx: ServiceContext, sandboxId: string, baseline: Snapshot, project?: ProjectSummary): ModelSource {
  return {
    kind: "sandbox",
    workspace: ctx.workspace,
    sandboxId,
    snapshotId: baseline.id,
    projectId: project?.id ?? baseline.projectId,
    projectName: project?.name ?? baseline.projectName,
  };
}

function workingFrom(baseline: Snapshot, domains: Domain[], source: ModelSource): ConfigModel {
  const working = pickDomains(baseline.model, domains);
  working.source = source;
  return working;
}

/** A capture that describes the hub's standard, used to seed a blank model's roles and companies. */
function templateCapture(ctx: ServiceContext): Snapshot | undefined {
  const usable = listSnapshots(ctx).filter(
    (snapshot) => snapshot.domains.includes("roles") || snapshot.domains.includes("companies"),
  );
  return (
    usable.find(
      (snapshot) => snapshot.model.source.kind === "template" || snapshot.model.project?.classification === "template",
    ) ?? usable.find((snapshot) => snapshot.kind === "baseline")
  );
}

function blankModel(ctx: ServiceContext, name: string, domains: Domain[]): ConfigModel {
  const model = emptyModel({ kind: "blank", workspace: ctx.workspace }, domains, nowIso(ctx));
  if (domains.includes("project")) model.project = { name, products: [] };
  if (domains.includes("folders")) {
    model.folders = ROOT_FOLDERS.map(
      (root): FolderNode => ({ key: folderKey(`/${root}`), path: `/${root}`, name: root, parentKey: null }),
    );
  }
  const template = templateCapture(ctx);
  if (template) {
    // Roles and companies are hub-level in Forma; their ids are the template
    // project's, so drop them — the live writer resolves names at apply time.
    if (domains.includes("roles") && template.domains.includes("roles")) {
      model.roles = template.model.roles.map(({ key, name: roleName }) => ({ key, name: roleName }));
    }
    if (domains.includes("companies") && template.domains.includes("companies")) {
      model.companies = template.model.companies.map(({ key, name: companyName, trade }) => ({
        key,
        name: companyName,
        trade,
      }));
    }
  }
  return model;
}

export async function createSandbox(
  ctx: ServiceContext,
  input: {
    name: string;
    description: string;
    kind: "model" | "project";
    domains: Domain[];
    source: { kind: "project" | "template" | "baseline" | "blank"; projectId?: string; snapshotId?: string };
    confirmProjectCreation?: boolean;
  },
): Promise<Sandbox> {
  const name = (input.name ?? "").trim().replace(/\s+/g, " ");
  if (!name) throw new Error("A sandbox needs a name.");
  if (name.length > MAX_NAME_LENGTH) throw new Error(`Sandbox names are limited to ${MAX_NAME_LENGTH} characters.`);
  assertUniqueName(ctx, name);
  if (input.kind !== "model" && input.kind !== "project") throw new Error(`Unknown sandbox kind "${input.kind}".`);
  if (input.kind === "project" && input.confirmProjectCreation !== true) {
    throw new Error("A project sandbox creates a real Forma project. Confirm project creation to continue.");
  }

  const requested = sandboxDomains(ctx, input.domains ?? []);
  const sourceKind = input.source?.kind;
  let baseline: Snapshot;
  switch (sourceKind) {
    case "project":
    case "template": {
      const projectId = input.source.projectId;
      if (!projectId) throw new Error(`Choose the ${sourceKind} to create the sandbox from.`);
      baseline = await captureSnapshot(ctx, {
        projectId,
        domains: requested,
        kind: sourceKind === "template" ? "baseline" : "capture",
      });
      break;
    }
    case "baseline": {
      const snapshotId = input.source.snapshotId;
      if (!snapshotId) throw new Error("Choose the baseline snapshot to create the sandbox from.");
      baseline = requireSnapshot(ctx, snapshotId);
      if (!requested.some((domain) => baseline.domains.includes(domain))) {
        throw new Error(`Snapshot "${baseline.label}" contains none of the chosen domains.`);
      }
      break;
    }
    case "blank":
      baseline = saveModelAsSnapshot(ctx, {
        model: blankModel(ctx, name, requested),
        label: `${name} blank baseline ${dateStamp(ctx)}`,
        kind: "sandbox",
      });
      break;
    default:
      throw new Error(`Unknown sandbox source "${String(sourceKind)}".`);
  }

  // A domain the capture couldn't read is "not captured", not empty: leave it
  // out rather than pretend the sandbox can edit it.
  const domains = requested.filter((domain) => baseline.domains.includes(domain));
  if (domains.length === 0) {
    throw new Error(`None of the chosen domains could be captured. See the warnings on "${baseline.label}".`);
  }

  // The capture finished and the name is still free (it may have been taken
  // while we waited) before anything is written to Forma.
  assertUniqueName(ctx, name);
  const id = newId("sbx");

  let project: ProjectSummary | undefined;
  if (input.kind === "project") {
    const request = {
      name: `[Change Lab] ${name}`,
      templateProjectId: sourceKind === "template" ? input.source.projectId : undefined,
    };
    try {
      project = await ctx.source.createProject(request);
    } catch (error) {
      recordAudit(ctx, {
        action: "sandbox.project_create_failed",
        entityType: "sandbox",
        entityId: id,
        summary: `Creating sandbox project "${request.name}" failed`,
        detail: { request, error: error instanceof Error ? error.message : String(error) },
      });
      throw error;
    }
    recordAudit(ctx, {
      action: "sandbox.project_create",
      entityType: "sandbox",
      entityId: id,
      summary: `Created sandbox project "${project.name}"`,
      detail: { request, projectId: project.id },
    });
  }

  const now = nowIso(ctx);
  const sandbox: Sandbox = {
    id,
    name,
    description: (input.description ?? "").trim(),
    kind: input.kind,
    source: {
      kind: sourceKind,
      workspace: ctx.workspace,
      projectId: baseline.projectId,
      projectName: baseline.projectName,
      snapshotId: baseline.id,
    },
    domains,
    baselineSnapshotId: baseline.id,
    working: workingFrom(baseline, domains, workingSource(ctx, id, baseline, project)),
    sandboxProjectId: project?.id,
    sandboxProjectName: project?.name,
    status: "active",
    edits: [],
    createdAt: now,
    updatedAt: now,
    createdBy: ctx.actor.name,
  };
  putDoc(ctx.workspace, "sandbox", sandbox);
  recordAudit(ctx, {
    action: "sandbox.create",
    entityType: "sandbox",
    entityId: id,
    summary: `Created sandbox "${name}" from ${sourceKind === "blank" ? "a blank model" : `"${baseline.label}"`}`,
    detail: { kind: input.kind, source: sandbox.source, domains, baselineSnapshotId: baseline.id },
  });
  return sandbox;
}

/** The domain an edit changes; edits outside the sandbox's domains are refused. */
function editDomain(edit: Edit): Domain {
  switch (edit.type) {
    case "set_permission":
      return "permissions";
    case "add_folder":
    case "remove_folder":
    case "rename_folder":
      return "folders";
    case "upsert_member":
    case "remove_member":
      return "members";
    case "add_role":
      return "roles";
    case "add_company":
      return "companies";
    case "upsert_review_workflow":
    case "remove_review_workflow":
      return "reviews";
    case "set_submittal_managers":
      return "submittals";
    case "upsert_custom_attribute":
    case "remove_custom_attribute":
      return edit.tool;
    case "upsert_form_template":
      return "forms";
    case "upsert_issue_type":
      return "issues";
    case "set_data_schema":
      return "takeoff";
    case "replace_domain":
      return edit.domain;
  }
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Applies edits in order, all or nothing: the first invalid edit throws and
 * nothing is stored. Any change to the working model clears lastTestRunId, so
 * a sandbox's "last run" always describes the model it shows now.
 */
export function applySandboxEdits(ctx: ServiceContext, id: string, edits: Edit[]): Sandbox {
  const sandbox = requireSandbox(ctx, id);
  assertEditable(sandbox);
  if (edits.length === 0) return sandbox;

  const at = nowIso(ctx);
  const entries: EditLogEntry[] = [];
  let working = sandbox.working;
  edits.forEach((edit, index) => {
    const prefix = edits.length > 1 ? `Edit ${index + 1} of ${edits.length}: ` : "";
    let summary: string;
    try {
      const domain = editDomain(edit);
      if (!sandbox.domains.includes(domain)) {
        throw new Error(`this sandbox doesn't include ${DOMAIN_LABELS[domain] ?? domain}.`);
      }
      summary = describeEdit(edit);
      working = applyEdit(working, edit);
    } catch (error) {
      throw new Error(`${prefix}${errorMessage(error)} Nothing was saved.`);
    }
    entries.push({ at, by: ctx.actor.name, summary, edit });
  });

  const updated = putDoc<Sandbox>(ctx.workspace, "sandbox", {
    ...sandbox,
    working,
    edits: [...sandbox.edits, ...entries],
    lastTestRunId: undefined,
    updatedAt: at,
  });
  recordAudit(ctx, {
    action: "sandbox.edit",
    entityType: "sandbox",
    entityId: id,
    summary:
      entries.length === 1
        ? `Sandbox "${sandbox.name}": ${entries[0].summary}`
        : `Sandbox "${sandbox.name}": ${entries.length} edits`,
    detail: { edits: entries.map((entry) => entry.summary) },
  });
  return updated;
}

function entityFolder(change: Change): { key: string; path: string } | null {
  const value = (change.after ?? change.before) as Partial<FolderNode & FolderPermission> | null;
  if (!value) return null;
  if (change.entity === "folder" && value.path) return { key: change.key, path: value.path };
  if (change.entity === "permission" && value.folderPath) {
    return { key: value.folderKey ?? folderKey(value.folderPath), path: value.folderPath };
  }
  return null;
}

/**
 * The change plus whatever reverting it alone would leave dangling:
 * - removing an added folder also removes the folders and permissions added beneath it;
 * - restoring a removed folder or permission also restores removed ancestor folders,
 *   so nothing is put back under a folder that doesn't exist.
 * Returned in diff order (parents before children).
 */
function withDependents(change: Change, all: Change[]): Change[] {
  const folder = entityFolder(change);
  if (!folder) return [change];
  const ids = new Set([change.id]);

  if (change.entity === "folder" && change.op === "add") {
    for (const other of all) {
      const otherFolder = entityFolder(other);
      if (!otherFolder) continue;
      if (otherFolder.key === folder.key || otherFolder.key.startsWith(folder.key + "/")) ids.add(other.id);
    }
  } else if (change.op !== "add") {
    const lineage = new Set(pathLineage(folder.path).map(folderKey));
    if (change.entity === "folder") lineage.delete(folder.key);
    for (const other of all) {
      if (other.entity === "folder" && other.op === "remove" && lineage.has(other.key)) ids.add(other.id);
    }
  }
  return all.filter((other) => ids.has(other.id));
}

/** Restores one entity in the working model to its baseline state (see withDependents for what comes along). */
export function revertSandboxChange(ctx: ServiceContext, id: string, changeIdValue: string): Sandbox {
  const sandbox = requireSandbox(ctx, id);
  assertEditable(sandbox);
  const baseline = sandboxBaseline(ctx, sandbox);
  const changes = diffModels(baseline.model, sandbox.working, { domains: sandbox.domains });
  const change = changes.find((candidate) => candidate.id === changeIdValue);
  if (!change) throw new Error("That change is no longer in this sandbox — it may already have been reverted.");

  const reverted = withDependents(change, changes);
  const working = applyChanges(sandbox.working, invertChanges(reverted));
  working.source = sandbox.working.source;
  if (diffModels(baseline.model, working, { domains: sandbox.domains }).some((other) => other.id === change.id)) {
    throw new Error(`Couldn't revert "${change.label}". Nothing was saved.`);
  }

  const updated = putDoc<Sandbox>(ctx.workspace, "sandbox", {
    ...sandbox,
    working,
    lastTestRunId: undefined,
    updatedAt: nowIso(ctx),
  });
  recordAudit(ctx, {
    action: "sandbox.revert",
    entityType: "sandbox",
    entityId: id,
    summary: `Sandbox "${sandbox.name}": reverted ${change.label}`,
    detail: { changeIds: reverted.map((item) => item.id), labels: reverted.map((item) => item.label) },
  });
  return updated;
}

/** Back to the baseline. The edit log is cleared: those edits are no longer in the model. */
export function resetSandbox(ctx: ServiceContext, id: string): Sandbox {
  const sandbox = requireSandbox(ctx, id);
  assertEditable(sandbox);
  const baseline = sandboxBaseline(ctx, sandbox);
  const updated = putDoc<Sandbox>(ctx.workspace, "sandbox", {
    ...sandbox,
    working: workingFrom(baseline, sandbox.domains, sandbox.working.source),
    edits: [],
    lastTestRunId: undefined,
    updatedAt: nowIso(ctx),
  });
  recordAudit(ctx, {
    action: "sandbox.reset",
    entityType: "sandbox",
    entityId: id,
    summary: `Reset sandbox "${sandbox.name}" to its baseline (${sandbox.edits.length} edits discarded)`,
    detail: { discarded: sandbox.edits.map((entry) => entry.summary) },
  });
  return updated;
}

/** The proposed change: diff(baseline, working), with support levels from the workspace's source. */
export function sandboxChanges(ctx: ServiceContext, id: string): Change[] {
  const sandbox = requireSandbox(ctx, id);
  const baseline = sandboxBaseline(ctx, sandbox);
  return diffModels(baseline.model, sandbox.working, { domains: sandbox.domains }).map((change) => ({
    ...change,
    support: ctx.source.supportFor(change),
  }));
}

export function archiveSandbox(ctx: ServiceContext, id: string): Sandbox {
  const sandbox = requireSandbox(ctx, id);
  if (sandbox.status === "archived") return sandbox;
  const updated = putDoc<Sandbox>(ctx.workspace, "sandbox", { ...sandbox, status: "archived", updatedAt: nowIso(ctx) });
  recordAudit(ctx, {
    action: "sandbox.archive",
    entityType: "sandbox",
    entityId: id,
    summary: `Archived sandbox "${sandbox.name}"`,
  });
  return updated;
}
