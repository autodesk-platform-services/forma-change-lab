import "server-only";

import { applyChanges, lookupEntity } from "../engine/apply";
import { diffModels } from "../engine/diff";
import { verifyChanges } from "../engine/verify";
import type {
  ApplyResult,
  Change,
  ChangePackage,
  ConfigModel,
  Deployment,
  Domain,
  ProjectResult,
  Rollback,
  RollbackItem,
} from "../model/types";
import { getDoc, listDocs, nextSequence, putDoc } from "../store";
import { recordAudit } from "./audit";
import { nowIso, type ServiceContext } from "./context";
import {
  computeWaveStatus,
  deploymentDomains,
  isDeploymentRunning,
  isSandboxCheck,
  requireDeployment,
  updateDeployment,
} from "./deployments";
import { requirePackage, setPackageStatus } from "./packages";
import { getSettings } from "./settings";
import { captureSnapshot, getSnapshot } from "./snapshots";
import { claimProjectWrite } from "./writes";

/**
 * Rollbacks: restore projects to their pre-deployment state, where Forma allows.
 *
 * Planning re-reads each project and, for every package change, compares
 * three states: before the deployment (the pre-deploy snapshot), what the
 * deployment wrote (the change's `after`), and now. Only an entity that is
 * still exactly as the deployment left it is reverted — anything edited since
 * belongs to someone else and is listed as blocked rather than overwritten.
 * Changes without a reversible write (Change Lab never deletes folders; manual
 * changes have no API) are blocked with the reason. Never claim universal
 * rollback: the plan says, per project, exactly what will and won't happen.
 */

type Unchanged = NonNullable<RollbackItem["unchanged"]>[number];
type Blocked = RollbackItem["blocked"][number];

declare global {
  // eslint-disable-next-line no-var
  var __changeLabRollbackRuns: Set<string> | undefined;
}

function rollbackRuns(): Set<string> {
  return globalThis.__changeLabRollbackRuns ??= new Set();
}

function rollbackRunKey(ctx: ServiceContext, id: string): string {
  return `${ctx.workspace}:${id}`;
}

// ---------------------------------------------------------------------------
// Reads
// ---------------------------------------------------------------------------

function byNewest(a: Rollback, b: Rollback): number {
  return b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id);
}

export function listRollbacks(ctx: ServiceContext): Rollback[] {
  return listDocs<Rollback>(ctx.workspace, "rollback").map((rollback) => recoverInterruptedRollback(ctx, rollback)).sort(byNewest);
}

export function getRollback(ctx: ServiceContext, id: string): Rollback | null {
  const rollback = getDoc<Rollback>(ctx.workspace, "rollback", id);
  return rollback ? recoverInterruptedRollback(ctx, rollback) : null;
}

/** Recovery records unknown outcomes; another plan must freshly inspect them. */
function recoverInterruptedRollback(ctx: ServiceContext, rollback: Rollback): Rollback {
  if (rollback.status !== "running" || rollbackRuns().has(rollbackRunKey(ctx, rollback.id))) return rollback;
  for (const item of rollback.items) {
    if (item.status !== "planned") continue;
    item.status = "failed";
    item.apply.push(...item.changes.map((change) => ({
      changeId: change.id, label: change.label, status: "failed" as const,
      message: "Interrupted: Change Lab stopped during rollback. Some writes may have completed; check the project and create a fresh rollback plan. Nothing was retried.",
    })));
  }
  rollback.status = rollback.items.some((item) => item.status === "rolled_back" || item.status === "partial") ? "partial" : "failed";
  putDoc(ctx.workspace, "rollback", rollback);
  recordAudit(ctx, {
    action: "rollback.interrupted", entityType: "rollback", entityId: rollback.id,
    summary: `${rollback.id}: recovered interrupted rollback; inspect projects and create a fresh plan`,
    detail: { deploymentId: rollback.deploymentId, tone: "bad" },
  });
  return rollback;
}

function requireRollback(ctx: ServiceContext, id: string): Rollback {
  const rollback = getRollback(ctx, id);
  if (!rollback) throw new Error(`Rollback ${id} not found.`);
  return rollback;
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function plural(count: number, word: string): string {
  return `${count} ${word}${count === 1 ? "" : "s"}`;
}

/**
 * Does `model` hold `value` for the change's entity (null = absent)? Uses the
 * verifier, so the comparison is the registry's: ids and capture-only fields
 * (inherited actions) are ignored, action sets compare as sets.
 */
function holds(model: ConfigModel, change: Change, value: unknown | null): boolean {
  const probe: Change = { ...change, op: value === null ? "remove" : "modify", before: null, after: value, fields: undefined };
  return verifyChanges([probe], model)[0]?.ok ?? false;
}

function notReversibleReason(change: Change): string {
  if (change.entity === "folder" && change.op === "add") {
    return "Change Lab never deletes folders. Remove the folder by hand if it should go (move its content first).";
  }
  if (change.entity === "folder") return "Folders removed by hand can't be recreated with their content by Change Lab.";
  if (change.support === "manual") return "No write API for this setting; restore it by hand in Forma.";
  return "This change has no reversible write; restore it by hand in Forma.";
}

/** The deployment result for a project (a project deploys in one wave only). */
function findResult(deployment: Deployment, projectId: string): { waveIndex: number; result: ProjectResult } | null {
  for (const wave of deployment.waves) {
    if (isSandboxCheck(wave)) continue;
    const result = wave.results.find((candidate) => candidate.projectId === projectId);
    if (result) return { waveIndex: wave.index, result };
  }
  return null;
}

function skippedItem(projectId: string, projectName: string, pkg: ChangePackage, reason: string): RollbackItem {
  return {
    projectId,
    projectName,
    changes: [],
    blocked: [],
    unchanged: pkg.changes.map((change) => ({ changeId: change.id, label: change.label, reason })),
    status: "skipped",
    apply: [],
    verification: [],
  };
}

/**
 * Inverse changes for one project, computed against its current state.
 * The target model is the current model with each revertible entity set back
 * to its pre-deploy value; diffing current → target yields proper changes
 * (labels, fields, support, reversibility) from the same registry as every
 * other diff, rather than a hand-built inverse.
 */
async function planItem(
  ctx: ServiceContext,
  deployment: Deployment,
  pkg: ChangePackage,
  result: ProjectResult,
): Promise<RollbackItem> {
  const { projectId, projectName } = result;
  if (result.status === "rolled_back") return skippedItem(projectId, projectName, pkg, "Already rolled back.");
  if (!result.preSnapshotId) {
    return skippedItem(projectId, projectName, pkg, `Not deployed by ${deployment.id} — nothing to roll back.`);
  }
  const pre = getSnapshot(ctx, result.preSnapshotId);
  if (!pre) {
    return {
      ...skippedItem(projectId, projectName, pkg, ""),
      unchanged: [],
      blocked: pkg.changes.map((change) => ({
        changeId: change.id,
        label: change.label,
        reason: `The pre-deploy snapshot (${result.preSnapshotId}) is missing, so the earlier state is unknown.`,
      })),
      status: "failed",
    };
  }

  const settings = getSettings(ctx);
  let current: ConfigModel;
  try {
    current = (
      await ctx.source.capture(projectId, {
        domains: pre.domains,
        maxFolders: settings.captureMaxFolders,
        maxDepth: settings.captureMaxDepth,
      })
    ).model;
  } catch (error) {
    return {
      ...skippedItem(projectId, projectName, pkg, ""),
      unchanged: [],
      blocked: pkg.changes.map((change) => ({
        changeId: change.id,
        label: change.label,
        reason: `Couldn't read the project's current state: ${errorMessage(error)}`,
      })),
      status: "failed",
    };
  }

  const applied = new Map(result.apply.map((item) => [item.changeId, item]));
  const blocked: Blocked[] = [];
  const unchanged: Unchanged[] = [];
  const synthetic: Change[] = [];
  for (const change of pkg.changes) {
    const entry = { changeId: change.id, label: change.label };
    const preValue = lookupEntity(pre.model, change.entity, change.key);
    const nowValue = lookupEntity(current, change.entity, change.key);

    if (holds(pre.model, change, change.after)) {
      unchanged.push({ ...entry, reason: "Already in this state before the deployment; nothing to restore." });
      continue;
    }
    if (!holds(current, change, change.after)) {
      if (holds(current, change, preValue)) {
        const status = applied.get(change.id)?.status;
        unchanged.push({
          ...entry,
          reason:
            status === "applied" || status === "noop"
              ? "Already back in its pre-deployment state."
              : "Not applied by the deployment; still in its pre-deployment state.",
        });
      } else {
        const check = verifyChanges([change], current)[0];
        blocked.push({
          ...entry,
          reason:
            `Changed since the deployment (expected ${check?.expected ?? "the deployed state"}, found ` +
            `${check?.actual ?? "something else"}). Change Lab won't overwrite a later edit; review it by hand.`,
        });
      }
      continue;
    }
    if (!change.reversible) {
      blocked.push({ ...entry, reason: notReversibleReason(change) });
      continue;
    }
    synthetic.push({
      ...change,
      op: preValue === null ? "remove" : nowValue === null ? "add" : "modify",
      before: nowValue,
      after: preValue,
      fields: undefined,
    });
  }

  let changes: Change[] = [];
  if (synthetic.length > 0) {
    const target = applyChanges(current, synthetic);
    const wanted = new Map(synthetic.map((change) => [change.id, change]));
    const order = new Map(pkg.changes.map((change, index) => [change.id, index]));
    const diffed = new Map(diffModels(current, target).filter((change) => wanted.has(change.id)).map((change) => [change.id, change]));
    for (const change of synthetic) {
      if (!diffed.has(change.id)) {
        unchanged.push({ changeId: change.id, label: change.label, reason: "Already matches the pre-deployment state." });
      }
    }
    // Reverse package order: later changes may depend on earlier ones (a
    // permission on a folder the package added), so they are undone first.
    changes = [...diffed.values()]
      .sort((a, b) => (order.get(b.id) ?? 0) - (order.get(a.id) ?? 0))
      .map((change) => ({ ...change, support: ctx.source.supportFor(change) }));
  }

  return {
    projectId,
    projectName,
    changes,
    blocked,
    unchanged,
    status: changes.length > 0 || blocked.length > 0 ? "planned" : "skipped",
    apply: [],
    verification: [],
  };
}

// ---------------------------------------------------------------------------
// Plan
// ---------------------------------------------------------------------------

export async function planRollback(
  ctx: ServiceContext,
  input: { deploymentId: string; projectIds: string[] },
): Promise<Rollback> {
  const deployment = requireDeployment(ctx, input.deploymentId);
  if (isDeploymentRunning(ctx, deployment.id)) {
    throw new Error(`A wave of ${deployment.id} is running. Pause it and let it stop before planning a rollback.`);
  }
  const pkg = requirePackage(ctx, deployment.packageId);
  const projectIds = [...new Set((input.projectIds ?? []).map((id) => String(id).trim()).filter(Boolean))];
  if (projectIds.length === 0) throw new Error("Choose at least one project to roll back.");
  const located = projectIds.map((projectId) => {
    const found = findResult(deployment, projectId);
    if (!found) throw new Error(`Project ${projectId} is not part of ${deployment.id}.`);
    return found;
  });
  const open = listRollbacks(ctx).find(
    (rollback) => rollback.deploymentId === deployment.id && (rollback.status === "planned" || rollback.status === "running"),
  );
  if (open) throw new Error(`${open.id} is already ${open.status} for ${deployment.id}. Execute or discard it first.`);

  const items: RollbackItem[] = [];
  for (const { result } of located) items.push(await planItem(ctx, deployment, pkg, result));

  const id = `RB-${String(nextSequence(ctx.workspace, "rollback")).padStart(4, "0")}`;
  const rollback: Rollback = {
    id,
    deploymentId: deployment.id,
    packageId: pkg.id,
    status: "planned",
    items,
    createdAt: nowIso(ctx),
    createdBy: ctx.actor.name,
  };
  putDoc(ctx.workspace, "rollback", rollback);
  const reversible = items.reduce((sum, item) => sum + item.changes.length, 0);
  const blocked = items.reduce((sum, item) => sum + item.blocked.length, 0);
  recordAudit(ctx, {
    action: "rollback.plan",
    entityType: "rollback",
    entityId: id,
    summary:
      `Planned ${id} for ${deployment.id}: ${plural(items.length, "project")}, ${plural(reversible, "inverse change")}` +
      (blocked ? `, ${blocked} blocked` : ""),
    detail: {
      deploymentId: deployment.id,
      packageId: pkg.id,
      items: items.map((item) => ({
        projectId: item.projectId,
        status: item.status,
        changes: item.changes.length,
        blocked: item.blocked.length,
      })),
    },
  });
  return rollback;
}

/** Withdraws a planned rollback without touching any project. */
export function discardRollback(ctx: ServiceContext, id: string): Rollback {
  const rollback = requireRollback(ctx, id);
  if (rollback.status !== "planned") throw new Error(`${id} is ${rollback.status}; only a planned rollback can be discarded.`);
  const next = putDoc<Rollback>(ctx.workspace, "rollback", { ...rollback, status: "cancelled" });
  recordAudit(ctx, {
    action: "rollback.cancel",
    entityType: "rollback",
    entityId: id,
    summary: `Discarded rollback plan ${id} for ${rollback.deploymentId}`,
  });
  return next;
}

// ---------------------------------------------------------------------------
// Execute
// ---------------------------------------------------------------------------

function itemDomains(ctx: ServiceContext, deployment: Deployment, item: RollbackItem, pkg: ChangePackage): Domain[] {
  const found = findResult(deployment, item.projectId);
  const pre = found?.result.preSnapshotId ? getSnapshot(ctx, found.result.preSnapshotId) : null;
  return pre?.domains ?? deploymentDomains(pkg.changes, []);
}

/**
 * Applies the plan. `confirm` must be the rollback id: this writes to Forma.
 * Each project is captured again first (the pre-rollback snapshot), and any
 * inverse change whose starting point moved since planning is dropped rather
 * than written over someone's edit.
 */
export async function executeRollback(ctx: ServiceContext, id: string, input: { confirm: string }): Promise<Rollback> {
  const planned = requireRollback(ctx, id);
  if ((input?.confirm ?? "").trim() !== planned.id) {
    throw new Error(`Type ${planned.id} to confirm. A rollback writes to every project in it.`);
  }
  if (planned.status !== "planned") throw new Error(`${id} is ${planned.status}; a rollback runs once.`);
  if (isDeploymentRunning(ctx, planned.deploymentId)) {
    throw new Error(`A wave of ${planned.deploymentId} is running. Wait for it to stop before rolling back.`);
  }
  const deployment = requireDeployment(ctx, planned.deploymentId);
  const pkg = requirePackage(ctx, planned.packageId);

  const key = rollbackRunKey(ctx, id);
  rollbackRuns().add(key);
  try {
    return await runRollback(ctx, planned, deployment, pkg);
  } finally {
    rollbackRuns().delete(key);
  }
}

async function runRollback(ctx: ServiceContext, planned: Rollback, deployment: Deployment, pkg: ChangePackage): Promise<Rollback> {
  const id = planned.id;

  // Marked running before the first await, so a second execute is refused.
  const rollback: Rollback = { ...planned, status: "running", executedAt: nowIso(ctx) };
  putDoc(ctx.workspace, "rollback", rollback);
  recordAudit(ctx, {
    action: "rollback.start",
    entityType: "rollback",
    entityId: id,
    summary: `Started ${id} on ${plural(rollback.items.filter((item) => item.status === "planned").length, "project")}`,
    detail: { deploymentId: deployment.id },
  });

  const settings = getSettings(ctx);
  for (const item of rollback.items) {
    if (item.status !== "planned") continue;
    let release: (() => void) | undefined;
    try {
      release = claimProjectWrite(ctx, item.projectId, `rollback ${id}`);
      const domains = itemDomains(ctx, deployment, item, pkg);
      const before = await captureSnapshot(ctx, {
        projectId: item.projectId,
        domains,
        kind: "pre-rollback",
        label: `Pre-rollback ${id} · ${item.projectName}`,
        deploymentId: deployment.id,
      });
      item.preRollbackSnapshotId = before.id;
      putDoc(ctx.workspace, "rollback", rollback);

      const valid: Change[] = [];
      const apply: ApplyResult[] = [];
      for (const change of item.changes) {
        if (holds(before.model, change, change.before)) valid.push(change);
        else {
          item.blocked.push({
            changeId: change.id,
            label: change.label,
            reason: "Changed between planning and execution; not rolled back. Plan the rollback again to include it.",
          });
          apply.push({ changeId: change.id, label: change.label, status: "skipped", message: "Changed since the rollback was planned." });
        }
      }

      if (valid.length > 0) {
        let results: ApplyResult[];
        try {
          results = await ctx.source.applyChanges(item.projectId, valid);
        } catch (error) {
          results = valid.map((change) => ({
            changeId: change.id,
            label: change.label,
            status: "failed" as const,
            message: `Apply stopped: ${errorMessage(error)}. Some writes may have completed; see the verification.`,
          }));
        }
        for (const change of valid) {
          apply.push(
            results.find((result) => result.changeId === change.id) ?? {
              changeId: change.id,
              label: change.label,
              status: "failed",
              message: "The hub returned no result for this change.",
            },
          );
        }
        const after = await ctx.source.capture(item.projectId, {
          domains,
          maxFolders: settings.captureMaxFolders,
          maxDepth: settings.captureMaxDepth,
        });
        item.verification = verifyChanges(valid, after.model);
      } else {
        item.verification = [];
      }
      item.apply = apply;

      const verified = item.verification.filter((check) => check.ok).length;
      if (valid.length === 0) {
        // Nothing Change Lab may write here: what remains is listed as blocked,
        // which is a known limit (folders, manual settings), not a failure.
        item.status = "partial";
      } else if (verified === valid.length) {
        item.status = item.blocked.length ? "partial" : "rolled_back";
      } else {
        item.status = verified > 0 ? "partial" : "failed";
      }
    } catch (error) {
      item.status = "failed";
      item.apply = [
        ...item.apply,
        ...item.changes.map((change) => ({
          changeId: change.id,
          label: change.label,
          status: "failed" as const,
          message: `Rollback of this project stopped: ${errorMessage(error)}`,
        })),
      ];
    } finally {
      release?.();
    }
    putDoc(ctx.workspace, "rollback", rollback);
    recordAudit(ctx, {
      action: "rollback.project",
      entityType: "rollback",
      entityId: id,
      summary: `${id}: ${item.projectName} ${item.status.replace("_", " ")}`,
      detail: {
        projectId: item.projectId,
        status: item.status,
        requests: item.apply.map((result) => result.request).filter(Boolean),
        blocked: item.blocked.map((entry) => entry.label),
        tone: item.status === "rolled_back" ? "good" : item.status === "partial" ? "warn" : "bad",
      },
    });
  }

  const statuses = rollback.items.map((item) => item.status);
  const acted = statuses.filter((status) => status !== "skipped");
  rollback.status =
    acted.length === 0 || acted.every((status) => status === "rolled_back")
      ? "completed"
      : acted.every((status) => status === "failed")
        ? "failed"
        : "partial";
  putDoc(ctx.workspace, "rollback", rollback);

  // Reflect it on the deployment: fully restored projects become rolled_back.
  const restored = new Set(rollback.items.filter((item) => item.status === "rolled_back").map((item) => item.projectId));
  const partial = new Set(rollback.items.filter((item) => item.status === "partial").map((item) => item.projectId));
  // A deployed project with nothing to restore (every package change was a
  // no-op or never applied there) is already in its pre-deployment state.
  const nothingToRestore = new Set(
    rollback.items
      .filter((item) => item.status === "skipped" && item.blocked.length === 0 && item.changes.length === 0)
      .map((item) => item.projectId),
  );
  // Set inside the store callback; an object so TypeScript doesn't narrow it to false.
  const outcome = { everything: false };
  const updated = updateDeployment(ctx, deployment.id, (fresh) => {
    for (const wave of fresh.waves) {
      let touched = false;
      for (const result of wave.results) {
        if (restored.has(result.projectId)) {
          result.status = "rolled_back";
          result.message = `Rolled back by ${id}.`;
          touched = true;
        } else if (nothingToRestore.has(result.projectId) && result.preSnapshotId && result.status !== "rolled_back") {
          result.status = "rolled_back";
          result.message = `Nothing to restore: already in its pre-deployment state (${id}).`;
          touched = true;
        } else if (partial.has(result.projectId)) {
          result.message = `${result.message} Partially rolled back by ${id}; see the rollback for what remains.`;
        }
      }
      if (touched) wave.status = computeWaveStatus(wave);
    }
    const deployed = fresh.waves
      .filter((wave) => !isSandboxCheck(wave))
      .flatMap((wave) => wave.results)
      .filter((result) => result.preSnapshotId || result.status === "rolled_back");
    outcome.everything = deployed.length > 0 && deployed.every((result) => result.status === "rolled_back");
    if (outcome.everything) {
      fresh.status = "rolled_back";
      fresh.pause = undefined;
      fresh.completedAt = nowIso(ctx);
      for (const wave of fresh.waves) {
        for (const result of wave.results) {
          if (result.status === "pending") {
            result.status = "skipped";
            result.message = `Skipped: the deployment was rolled back by ${id}.`;
          }
        }
        wave.status = computeWaveStatus(wave);
      }
    }
  });
  const latest = requirePackage(ctx, pkg.id);
  if (outcome.everything && (latest.status === "deploying" || latest.status === "released")) {
    setPackageStatus(ctx, pkg.id, "rolled_back", `every project of ${updated.id} was rolled back by ${id}`);
  }

  const counts = {
    rolledBack: statuses.filter((status) => status === "rolled_back").length,
    partial: statuses.filter((status) => status === "partial").length,
    failed: statuses.filter((status) => status === "failed").length,
  };
  recordAudit(ctx, {
    action: "rollback.execute",
    entityType: "rollback",
    entityId: id,
    summary:
      `${id} ${rollback.status}: ${counts.rolledBack} rolled back` +
      (counts.partial ? `, ${counts.partial} partial` : "") +
      (counts.failed ? `, ${counts.failed} failed` : "") +
      (outcome.everything ? ` — ${deployment.id} is fully rolled back` : ""),
    detail: { deploymentId: deployment.id, counts, tone: rollback.status === "completed" ? "good" : rollback.status === "partial" ? "warn" : "bad" },
  });
  return rollback;
}
