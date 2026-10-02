import "server-only";

import { transaction } from "../../db";
import { applyChanges as applyToModel, lookupEntity } from "../../engine/apply";
import { recomputeInheritance } from "../../engine/inheritance";
import { verifyChanges } from "../../engine/verify";
import { normalizeKey, parentPath, pathDepth } from "../../model/keys";
import { modelStats, pickDomains } from "../../model/model";
import type {
  ApplyResult,
  Change,
  ChangeEntity,
  ConfigModel,
  Domain,
  FolderNode,
  FolderPermission,
  Member,
  ReviewCandidates,
  ReviewWorkflow,
  SubmittalManagerMapping,
} from "../../model/types";
import { countDocs, deleteDoc, getDoc, listDocs, putDoc } from "../../store";
import type { ApplyOptions, CaptureOptions, CaptureResult, HubSource, NewProjectInput, ProjectSummary } from "../types";
import {
  blankDemoProjectModel,
  buildDemoHub,
  copyDemoTemplateModel,
  type DemoHub,
  demoDisplayName,
  demoProjectIdByName,
  demoSummary,
  folderTreeOrder,
  localizeDemoIds,
} from "./hub";

/**
 * DemoSource: the "Northwind Builders (Demo)" hub as a HubSource.
 *
 * Each project is one `demoProject` document ({ id, summary, model }) in the
 * demo workspace. Capture reads the stored model; applyChanges really rewrites
 * it, through the same engine the diff and verify use, so a deployment can be
 * verified by re-capturing and rolled back by applying the inverse — exactly
 * the path a live hub takes, minus Autodesk.
 *
 * Writes behave like the live writer would: one result per change, in order,
 * natural keys resolved against the TARGET project at apply time, a precise
 * failure when a key doesn't resolve ("Role 'X' does not exist in this
 * project"), manual steps reported rather than performed, and never a throw for
 * a per-change problem. No change is ever retried.
 */

const WORKSPACE = "demo" as const;

export const DEMO_SOURCE_LABEL = "Demo hub · Northwind Builders";

export type DemoProjectDoc = { id: string; summary: ProjectSummary; model: ConfigModel };

declare global {
  // The generated hub, kept per process: it is pure and deterministic, so a
  // reset (or a fresh test database) can rewrite it without rebuilding.
  // eslint-disable-next-line no-var
  var __changeLabDemoHub: DemoHub | undefined;
}

function generatedHub(): DemoHub {
  if (!globalThis.__changeLabDemoHub) globalThis.__changeLabDemoHub = buildDemoHub();
  return globalThis.__changeLabDemoHub;
}

function writeHub(): void {
  const hub = generatedHub();
  transaction(() => {
    for (const project of hub.projects) {
      putDoc<DemoProjectDoc>(WORKSPACE, "demoProject", { id: project.summary.id, summary: project.summary, model: project.model });
    }
  });
}

/**
 * Seeds the hub when the workspace has no demo projects. Runs on every source
 * call: the COUNT is one indexed lookup, and unlike a process-wide "seeded"
 * flag it notices a wiped workspace or a fresh test database.
 */
function ensureDemoHub(): void {
  if (countDocs(WORKSPACE, "demoProject") === 0) writeHub();
}

/** Deletes and regenerates the demo hub's projects (not Change Lab records — see services/seed). */
export function resetDemoHub(): void {
  transaction(() => {
    for (const doc of listDocs<DemoProjectDoc>(WORKSPACE, "demoProject")) deleteDoc(WORKSPACE, "demoProject", doc.id);
  });
  writeHub();
}

function byTemplateThenName(a: ProjectSummary, b: ProjectSummary): number {
  const ta = a.classification === "template" ? 0 : 1;
  const tb = b.classification === "template" ? 0 : 1;
  if (ta !== tb) return ta - tb;
  return a.name < b.name ? -1 : a.name > b.name ? 1 : 0;
}

// ---------------------------------------------------------------------------
// Capture
// ---------------------------------------------------------------------------

/** Reads a live capture would make for each domain (one per folder for the walk and for permissions). */
function simulatedRequests(model: ConfigModel, domains: Domain[]): number {
  const counts: Record<Domain, number> = {
    project: 1,
    companies: 1,
    roles: 1,
    members: Math.max(1, Math.ceil(model.members.length / 200)),
    folders: 1 + model.folders.length,
    permissions: model.folders.length,
    reviews: 2, // ACTIVE and INACTIVE passes
    submittals: 3,
    forms: 1,
    assets: 3,
    locations: 1,
    issues: 3,
    takeoff: 1 + model.takeoff.dataSchema.length,
  };
  return domains.reduce((total, domain) => total + counts[domain], 0);
}

/** Applies the live walk's limits so truncation behaves (and warns) the same way. */
function limitFolderWalk(model: ConfigModel, maxFolders?: number, maxDepth?: number): void {
  if (!model.domains.includes("folders")) return;
  const before = model.folders.length;
  let kept = model.folders;
  if (maxDepth !== undefined && kept.some((folder) => pathDepth(folder.path) > maxDepth)) {
    kept = kept.filter((folder) => pathDepth(folder.path) <= maxDepth);
    model.warnings.push(`Folders deeper than ${maxDepth} levels were not captured (maxDepth).`);
  }
  if (maxFolders !== undefined && kept.length > maxFolders) {
    // The live walk is breadth-first, so it is the deepest folders that drop out.
    const order = new Map(kept.map((folder, index) => [folder.key, index]));
    const chosen = new Set(
      [...kept]
        .sort((a, b) => pathDepth(a.path) - pathDepth(b.path) || (order.get(a.key) ?? 0) - (order.get(b.key) ?? 0))
        .slice(0, maxFolders)
        .map((folder) => folder.key),
    );
    kept = kept.filter((folder) => chosen.has(folder.key));
    model.warnings.push(`Folder walk stopped at ${maxFolders} folders (maxFolders); ${before - kept.length} folders were not captured.`);
  }
  if (kept.length === before) return;
  const keys = new Set(kept.map((folder) => folder.key));
  model.folders = kept;
  model.permissions = model.permissions.filter((row) => keys.has(row.folderKey));
}

// ---------------------------------------------------------------------------
// Apply
// ---------------------------------------------------------------------------

/** Where an admin makes a change by hand, for "manual" results. */
const MANUAL_WHERE: Record<ChangeEntity, string> = {
  project: "Project Admin › Project details",
  company: "Project Admin › Companies",
  role: "Account Admin › Roles",
  member: "Project Admin › Members",
  folder: "Docs › Files",
  permission: "Docs › Files › Permissions",
  reviewWorkflow: "Docs › Reviews › Settings",
  submittalManager: "Build › Submittals › Settings",
  submittalItemType: "Build › Submittals › Settings",
  submittalSettings: "Build › Submittals › Settings",
  formTemplate: "Build › Forms › Templates",
  assetCategory: "Build › Assets › Settings",
  assetStatusSet: "Build › Assets › Settings",
  assetCustomAttribute: "Build › Assets › Settings",
  location: "Project Admin › Locations",
  issueType: "Build › Issues › Settings",
  issueCustomAttribute: "Build › Issues › Settings",
  issueRootCauses: "Build › Issues › Settings",
  classificationSystem: "Takeoff › Settings › Classification systems",
  dataSchema: "the integration's data source (not a Forma setting)",
};

type Op = Change["op"];

/** The request the live writer would send, for the audit trail. */
function requestFor(change: Change, op: Op, projectId: string, model: ConfigModel): string | undefined {
  const method = op === "add" ? "POST" : op === "modify" ? "PATCH" : "DELETE";
  const current = lookupEntity(model, change.entity, change.key) as { id?: string } | null;
  const id = current?.id ?? "{id}";
  switch (change.entity) {
    case "permission": {
      const row = (change.after ?? change.before) as FolderPermission | null;
      const folder = row ? (lookupEntity(model, "folder", row.folderKey) as FolderNode | null) : null;
      const verb = op === "add" ? "batch-create" : op === "modify" ? "batch-update" : "batch-delete";
      return `POST /bim360/docs/v1/projects/${projectId}/folders/${folder?.id ?? "{folderUrn}"}/permissions:${verb}`;
    }
    case "folder":
      return op === "add" ? `POST /data/v1/projects/b.${projectId}/folders` : undefined;
    case "member":
      return op === "add"
        ? `POST /construction/admin/v1/projects/${projectId}/users`
        : `${method} /construction/admin/v1/projects/${projectId}/users/${id}`;
    case "reviewWorkflow":
      return op === "add"
        ? `POST /construction/reviews/v1/projects/${projectId}/workflows`
        : `${method} /construction/reviews/v1/projects/${projectId}/workflows/${id}`;
    case "submittalManager": {
      const base = `/construction/submittals/v2/projects/${projectId}/settings/mappings`;
      // No PATCH: an update is delete + create, and the mapping gets a new id.
      if (op === "add") return `POST ${base}`;
      if (op === "remove") return `DELETE ${base}/${id}`;
      return `DELETE ${base}/${id} + POST ${base}`;
    }
    case "submittalItemType":
      return `${method} /construction/submittals/v2/projects/${projectId}/item-types${op === "add" ? "" : `/${id}`}`;
    case "submittalSettings":
      return `PATCH /construction/submittals/v2/projects/${projectId}/settings`;
    case "assetCategory":
      return `${method} /construction/assets/v1/projects/${projectId}/categories${op === "add" ? "" : `/${id}`}`;
    case "assetStatusSet":
      return `${method} /construction/assets/v1/projects/${projectId}/status-step-sets${op === "add" ? "" : `/${id}`}`;
    case "assetCustomAttribute":
      return `${method} /construction/assets/v1/projects/${projectId}/custom-attributes${op === "add" ? "" : `/${id}`}`;
    case "location":
      return `${method} /construction/locations/v2/projects/${projectId}/trees/default/nodes${op === "add" ? "" : `/${id}`}`;
    case "issueType":
      return `${method} /construction/issues/v1/projects/${projectId}/issue-types${op === "add" ? "" : `/${id}`}`;
    case "issueCustomAttribute":
      return `${method} /construction/issues/v1/projects/${projectId}/issue-attribute-definitions${op === "add" ? "" : `/${id}`}`;
    case "classificationSystem":
      return `${method} /construction/takeoff/v1/projects/${projectId}/classification-systems${op === "add" ? "" : `/${id}`}`;
    case "project":
      return `PATCH /construction/admin/v1/projects/${projectId}`;
    default:
      return undefined;
  }
}

function okMessage(op: Op, needsValidation: boolean): string {
  const status = op === "add" ? "201 Created" : op === "remove" ? "204 No Content" : "200 OK";
  return needsValidation ? `${status} — this endpoint's behaviour still needs validation on a live hub` : status;
}

function roleMissing(model: ConfigModel, key: string, name?: string): string | null {
  return lookupEntity(model, "role", key) ? null : `Role '${name ?? demoDisplayName("role", key)}' does not exist in this project`;
}

function companyMissing(model: ConfigModel, key: string, name?: string): string | null {
  return lookupEntity(model, "company", key)
    ? null
    : `Company '${name ?? demoDisplayName("company", key)}' does not exist in this project`;
}

function userMissing(model: ConfigModel, email: string): string | null {
  return lookupEntity(model, "member", email) ? null : `User ${email} is not a member of this project`;
}

function candidatesProblem(model: ConfigModel, list: ReviewCandidates | undefined): string | null {
  if (!list) return null;
  for (const key of list.roles ?? []) {
    const problem = roleMissing(model, key);
    if (problem) return problem;
  }
  for (const key of list.companies ?? []) {
    const problem = companyMissing(model, key);
    if (problem) return problem;
  }
  for (const email of list.users ?? []) {
    const problem = userMissing(model, email);
    if (problem) return problem;
  }
  return null;
}

/**
 * Resolves the change's natural keys against the target project, as the live
 * writer must before it can send anything (folder path → URN, role name →
 * role id, …). Returns why the write cannot be made, or null.
 */
function unresolved(model: ConfigModel, change: Change, op: Op): string | null {
  if (op === "remove") return null;
  const after = change.after;
  if (!after || typeof after !== "object") return null;
  switch (change.entity) {
    case "permission": {
      const row = after as FolderPermission;
      if (!lookupEntity(model, "folder", row.folderKey)) return `Folder ${row.folderPath} not found in this project`;
      if (row.subjectType === "ROLE") return roleMissing(model, row.subjectKey, row.subjectName);
      if (row.subjectType === "COMPANY") return companyMissing(model, row.subjectKey, row.subjectName);
      if (row.subjectType === "USER") return userMissing(model, row.subjectKey);
      return null;
    }
    case "folder": {
      const node = after as FolderNode;
      if (node.parentKey === null || lookupEntity(model, "folder", node.parentKey)) return null;
      return `Parent folder ${parentPath(node.path) ?? node.parentKey} not found in this project`;
    }
    case "member": {
      const member = after as Member;
      if (member.companyKey) {
        const problem = companyMissing(model, member.companyKey);
        if (problem) return problem;
      }
      for (const key of member.roleKeys ?? []) {
        const problem = roleMissing(model, key);
        if (problem) return problem;
      }
      return null;
    }
    case "reviewWorkflow": {
      const workflow = after as ReviewWorkflow;
      const initiators = candidatesProblem(model, workflow.initiators);
      if (initiators) return initiators;
      for (const step of workflow.steps ?? []) {
        const problem = candidatesProblem(model, step.candidates);
        if (problem) return problem;
      }
      return null;
    }
    case "submittalManager": {
      const mapping = after as SubmittalManagerMapping;
      if (mapping.subjectType === "ROLE") return roleMissing(model, mapping.subjectKey, mapping.subjectName);
      if (mapping.subjectType === "COMPANY") return companyMissing(model, mapping.subjectKey, mapping.subjectName);
      if (mapping.subjectType === "USER") return userMissing(model, mapping.subjectKey);
      return null;
    }
    default:
      return null;
  }
}

/** True when the project already holds the change's after-state (registry semantics, via verify). */
function alreadyApplied(model: ConfigModel, change: Change): boolean {
  return verifyChanges([change], model)[0]?.ok === true;
}

/**
 * What the project reports after a write: the target project's ids (an entity
 * written from a sandbox arrives with the sandbox's), folders in tree order (an
 * add lands at the end of the list) and inheritance recomputed — which also
 * lists permission rows in folder order, so the model reads like a fresh walk.
 */
function settle(model: ConfigModel, projectId: string): ConfigModel {
  const localized = localizeDemoIds(model, projectId);
  localized.folders = folderTreeOrder(localized.folders);
  return recomputeInheritance(localized);
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

// ---------------------------------------------------------------------------
// Source
// ---------------------------------------------------------------------------

/** Demo hub source over the local store. Seeds the demo hub's projects on first use. */
export function createDemoSource(options: { now?: () => Date } = {}): HubSource {
  const now = () => (options.now ? options.now() : new Date()).toISOString();

  // The demo hub can "write" everything; the change's registry support level
  // still decides what a release does by hand.
  const supportFor = (change: Change) => change.support;

  function load(projectId: string): DemoProjectDoc | null {
    ensureDemoHub();
    return getDoc<DemoProjectDoc>(WORKSPACE, "demoProject", projectId);
  }

  return {
    workspace: WORKSPACE,
    label: DEMO_SOURCE_LABEL,

    async listProjects(listOptions = {}) {
      ensureDemoHub();
      return listDocs<DemoProjectDoc>(WORKSPACE, "demoProject")
        .map((doc) => doc.summary)
        .filter((summary) => listOptions.includeTemplates || summary.classification !== "template")
        .sort(byTemplateThenName);
    },

    async getProject(projectId) {
      return load(projectId)?.summary ?? null;
    },

    async capture(projectId: string, captureOptions: CaptureOptions): Promise<CaptureResult> {
      const started = performance.now();
      const doc = load(projectId);
      if (!doc) throw new Error(`Project ${projectId} is not in the demo hub`);
      captureOptions.onProgress?.(`Reading ${doc.summary.name} from the demo hub`);

      const model = pickDomains(doc.model, captureOptions.domains);
      model.capturedAt = now();
      model.source = {
        kind: doc.summary.classification === "template" ? "template" : "project",
        workspace: WORKSPACE,
        projectId: doc.id,
        projectName: doc.summary.name,
      };
      model.warnings = [...doc.model.warnings];
      limitFolderWalk(model, captureOptions.maxFolders, captureOptions.maxDepth);

      return {
        model,
        warnings: [...model.warnings],
        stats: modelStats(model),
        durationMs: Math.round(performance.now() - started),
        requests: simulatedRequests(model, model.domains),
      };
    },

    async createProject(input: NewProjectInput): Promise<ProjectSummary> {
      ensureDemoHub();
      const name = input.name?.trim();
      if (!name) throw new Error("A project name is required");
      const existing = listDocs<DemoProjectDoc>(WORKSPACE, "demoProject");
      // Hub Admin answers 409 for a duplicate project name.
      if (existing.some((doc) => normalizeKey(doc.summary.name) === normalizeKey(name))) {
        throw new Error(`A project named "${name}" already exists in this hub`);
      }

      const at = now();
      const projectId = demoProjectIdByName(name);
      const base = { projectId, name, type: input.type, jobNumber: input.jobNumber, at };
      let model: ConfigModel;
      if (input.templateProjectId) {
        const template = existing.find((doc) => doc.id === input.templateProjectId);
        if (!template) throw new Error(`Template project ${input.templateProjectId} is not in the demo hub`);
        model = copyDemoTemplateModel(template.model, base);
      } else {
        model = blankDemoProjectModel(base);
      }

      const summary = demoSummary(model, projectId, at, at, true);
      putDoc<DemoProjectDoc>(WORKSPACE, "demoProject", { id: projectId, summary, model });
      return summary;
    },

    async applyChanges(projectId: string, changes: Change[], applyOptions: ApplyOptions = {}): Promise<ApplyResult[]> {
      const doc = load(projectId);
      if (!doc) {
        return changes.map((change) => ({
          changeId: change.id,
          label: change.label,
          status: "failed",
          message: `Project ${projectId} is not in the demo hub`,
        }));
      }

      let model = doc.model;
      const results: ApplyResult[] = [];
      for (const [index, change] of changes.entries()) {
        applyOptions.onProgress?.(`${index + 1}/${changes.length} ${change.label}`);
        const result = (status: ApplyResult["status"], message: string, request?: string): void => {
          results.push({ changeId: change.id, label: change.label, status, message, ...(request ? { request } : {}) });
        };
        try {
          if (alreadyApplied(model, change)) {
            result("noop", "Already in the target state; nothing to write");
            continue;
          }
          const support = supportFor(change);
          // Change Lab never deletes folders, whatever the change claims.
          if (support === "manual" || (change.entity === "folder" && change.op === "remove")) {
            const never = change.entity === "folder" && change.op === "remove" ? " Change Lab never deletes folders." : "";
            result("manual", `Apply in Forma: ${change.label} (${MANUAL_WHERE[change.entity]}).${never}`);
            continue;
          }

          // Resolve against what the project holds now: an add for an entity
          // that exists is an update (batch-update, PATCH); a modify of one
          // that doesn't is a create.
          const current = lookupEntity(model, change.entity, change.key);
          let op: Op = change.op;
          if (op === "add" && current !== null) op = "modify";
          else if (op === "modify" && current === null) op = "add";
          const effective: Change = op === change.op ? change : { ...change, op, before: op === "add" ? null : current };

          // A key that doesn't resolve stops the write before anything is sent,
          // so the result carries no request for the audit trail.
          const problem = unresolved(model, effective, op);
          if (problem) {
            result("failed", problem);
            continue;
          }
          const request = requestFor(effective, op, projectId, model);
          if (applyOptions.dryRun) {
            result("skipped", "Dry run: resolved and validated, not written", request);
            model = applyToModel(model, [effective]);
            continue;
          }

          const next = settle(applyToModel(model, [effective]), projectId);
          model = next;
          putDoc<DemoProjectDoc>(WORKSPACE, "demoProject", {
            id: doc.id,
            summary: { ...doc.summary, memberCount: next.members.length, updatedAt: now() },
            model: next,
          });
          result("applied", okMessage(op, support === "needs_validation"), request);
        } catch (error) {
          result("failed", errorMessage(error));
        }
      }
      return results;
    },

    supportFor,
  };
}
