import "server-only";

import { diffModels } from "../engine/diff";
import { canonicalJson, sha256 } from "../model/keys";
import { ALL_DOMAINS, cloneModel, modelStats } from "../model/model";
import type {
  Change,
  ChangePackage,
  ConfigModel,
  Deployment,
  Domain,
  Rollback,
  Sandbox,
  Snapshot,
  SnapshotKind,
} from "../model/types";
import { deleteDoc, getDoc, listDocs, newId, putDoc } from "../store";
import { recordAudit } from "./audit";
import { nowIso, type ServiceContext } from "./context";
import { getSettings } from "./settings";

/**
 * Configuration snapshots: immutable, hashed copies of a ConfigModel.
 *
 * A snapshot is the evidence behind everything later in the lifecycle — the
 * baseline a sandbox is diffed against, the state a package was approved
 * against, the pre-deploy state a rollback restores. That is why a snapshot
 * that anything still points at can't be deleted, and why its hash is over
 * the canonical JSON: reordering keys doesn't change it, editing a value does.
 */

/** "2026.10.01" from the context clock (UTC, so seeds and tests are stable). */
export function dateStamp(ctx: ServiceContext): string {
  return nowIso(ctx).slice(0, 10).replace(/-/g, ".");
}

export function snapshotHash(model: ConfigModel): string {
  return sha256(canonicalJson(model));
}

/** Re-hashes the stored model; `ok` is false when the snapshot was altered after capture. */
export function snapshotIntegrity(snapshot: Snapshot): { ok: boolean; expected: string; actual: string } {
  const actual = snapshotHash(snapshot.model);
  return { ok: actual === snapshot.hash, expected: snapshot.hash, actual };
}

function byNewest(a: Snapshot, b: Snapshot): number {
  return b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id);
}

export function listSnapshots(ctx: ServiceContext): Snapshot[] {
  return listDocs<Snapshot>(ctx.workspace, "snapshot").sort(byNewest);
}

export function getSnapshot(ctx: ServiceContext, id: string): Snapshot | null {
  return getDoc<Snapshot>(ctx.workspace, "snapshot", id);
}

export function requireSnapshot(ctx: ServiceContext, id: string): Snapshot {
  const snapshot = getSnapshot(ctx, id);
  if (!snapshot) throw new Error(`Snapshot ${id} not found.`);
  return snapshot;
}

function captureDomains(ctx: ServiceContext, domains: Domain[] | undefined): Domain[] {
  const wanted = new Set(domains && domains.length > 0 ? domains : getSettings(ctx).defaultDomains);
  return ALL_DOMAINS.filter((domain) => wanted.has(domain));
}

function storeSnapshot(
  ctx: ServiceContext,
  input: {
    model: ConfigModel;
    label: string;
    kind: SnapshotKind;
    projectId?: string;
    projectName?: string;
    pinned?: boolean;
    deploymentId?: string;
    warnings?: string[];
  },
): Snapshot {
  const model = cloneModel(input.model);
  const label = input.label.trim();
  if (!label) throw new Error("A snapshot needs a label.");
  const snapshot: Snapshot = {
    id: newId("snap"),
    label,
    kind: input.kind,
    projectId: input.projectId ?? model.source.projectId,
    projectName: input.projectName ?? model.source.projectName ?? model.project?.name,
    domains: [...model.domains],
    model,
    stats: modelStats(model),
    hash: snapshotHash(model),
    pinned: input.pinned ?? false,
    deploymentId: input.deploymentId,
    createdAt: nowIso(ctx),
    createdBy: ctx.actor.name,
    warnings: [...(input.warnings ?? model.warnings)],
  };
  return putDoc(ctx.workspace, "snapshot", snapshot);
}

/**
 * Reads a project through the workspace's source and stores the result.
 * Folder-walk limits come from the workspace settings; a truncated walk is
 * kept (with its warning) rather than failing, as the capture itself does.
 */
export async function captureSnapshot(
  ctx: ServiceContext,
  input: {
    projectId: string;
    domains: Domain[];
    label?: string;
    kind?: SnapshotKind;
    pinned?: boolean;
    deploymentId?: string;
  },
): Promise<Snapshot> {
  if (!input.projectId) throw new Error("Choose a project to capture.");
  const settings = getSettings(ctx);
  const domains = captureDomains(ctx, input.domains);
  const result = await ctx.source.capture(input.projectId, {
    domains,
    maxFolders: settings.captureMaxFolders,
    maxDepth: settings.captureMaxDepth,
  });

  let projectName = result.model.project?.name ?? result.model.source.projectName;
  if (!projectName) projectName = (await ctx.source.getProject(input.projectId))?.name ?? input.projectId;

  const snapshot = storeSnapshot(ctx, {
    model: result.model,
    label: input.label?.trim() || `${projectName} capture ${dateStamp(ctx)}`,
    kind: input.kind ?? "capture",
    projectId: input.projectId,
    projectName,
    pinned: input.pinned,
    deploymentId: input.deploymentId,
    warnings: result.warnings,
  });
  recordAudit(ctx, {
    action: "snapshot.capture",
    entityType: "snapshot",
    entityId: snapshot.id,
    summary: `Captured "${snapshot.label}" (${snapshot.domains.length} domains)`,
    detail: {
      projectId: input.projectId,
      kind: snapshot.kind,
      domains: snapshot.domains,
      requests: result.requests,
      durationMs: result.durationMs,
      warnings: result.warnings,
      hash: snapshot.hash,
    },
  });
  return snapshot;
}

/** Stores a model that already exists in memory (sandbox baselines, seeds, deployment read-backs). */
export function saveModelAsSnapshot(
  ctx: ServiceContext,
  input: {
    model: ConfigModel;
    label: string;
    kind: SnapshotKind;
    projectId?: string;
    projectName?: string;
    pinned?: boolean;
    deploymentId?: string;
  },
): Snapshot {
  const snapshot = storeSnapshot(ctx, input);
  recordAudit(ctx, {
    action: "snapshot.save",
    entityType: "snapshot",
    entityId: snapshot.id,
    summary: `Saved snapshot "${snapshot.label}"`,
    detail: { kind: snapshot.kind, projectId: snapshot.projectId, domains: snapshot.domains, hash: snapshot.hash },
  });
  return snapshot;
}

/** b relative to a: what would have to change to turn a into b. Support levels come from the source. */
export function compareSnapshots(
  ctx: ServiceContext,
  aId: string,
  bId: string,
): { a: Snapshot; b: Snapshot; changes: Change[] } {
  const a = requireSnapshot(ctx, aId);
  const b = requireSnapshot(ctx, bId);
  const changes = diffModels(a.model, b.model).map((change) => ({ ...change, support: ctx.source.supportFor(change) }));
  return { a, b, changes };
}

export function setSnapshotPinned(ctx: ServiceContext, id: string, pinned: boolean): Snapshot {
  const snapshot = requireSnapshot(ctx, id);
  if (snapshot.pinned === pinned) return snapshot;
  const updated = putDoc(ctx.workspace, "snapshot", { ...snapshot, pinned });
  recordAudit(ctx, {
    action: pinned ? "snapshot.pin" : "snapshot.unpin",
    entityType: "snapshot",
    entityId: id,
    summary: `${pinned ? "Pinned" : "Unpinned"} snapshot "${snapshot.label}"`,
  });
  return updated;
}

/**
 * Everything that still points at a snapshot, as sentences. Test runs are not
 * included: a run keeps its own results, and project test runs capture a fresh
 * snapshot every time, so treating those as references would make captures
 * impossible to clean up.
 */
export function snapshotReferences(ctx: ServiceContext, id: string): string[] {
  const refs: string[] = [];
  for (const sandbox of listDocs<Sandbox>(ctx.workspace, "sandbox")) {
    if (sandbox.baselineSnapshotId === id) refs.push(`the baseline of sandbox "${sandbox.name}"`);
  }
  for (const pkg of listDocs<ChangePackage>(ctx.workspace, "package")) {
    if (pkg.baselineSnapshotId === id) refs.push(`the baseline of package ${pkg.id}`);
  }
  for (const deployment of listDocs<Deployment>(ctx.workspace, "deployment")) {
    const used = deployment.waves.some((wave) =>
      wave.results.some((result) => result.preSnapshotId === id || result.postSnapshotId === id),
    );
    if (used) refs.push(`a pre/post-deploy snapshot of deployment ${deployment.id}`);
  }
  for (const rollback of listDocs<Rollback>(ctx.workspace, "rollback")) {
    if (rollback.items.some((item) => item.preRollbackSnapshotId === id)) {
      refs.push(`the pre-rollback snapshot of ${rollback.id}`);
    }
  }
  return refs;
}

export function deleteSnapshot(ctx: ServiceContext, id: string): void {
  const snapshot = requireSnapshot(ctx, id);
  if (snapshot.pinned) {
    throw new Error(`Snapshot "${snapshot.label}" is pinned. Unpin it before deleting it.`);
  }
  const refs = snapshotReferences(ctx, id);
  if (refs.length > 0) {
    throw new Error(`Snapshot "${snapshot.label}" can't be deleted: it is ${refs.join("; ")}.`);
  }
  deleteDoc(ctx.workspace, "snapshot", id);
  recordAudit(ctx, {
    action: "snapshot.delete",
    entityType: "snapshot",
    entityId: id,
    summary: `Deleted snapshot "${snapshot.label}"`,
    detail: { kind: snapshot.kind, projectId: snapshot.projectId, hash: snapshot.hash },
  });
}
