import "server-only";

import type { AuditEntry, HistoryKind, ReleaseHistoryEntry } from "../model/types";
import { listAudit } from "../store";
import type { ServiceContext } from "./context";
import { listDeployments } from "./deployments";
import { listPackages } from "./packages";
import { listRollbacks } from "./rollbacks";
import { listValidations } from "./validation";

/**
 * Release history: one timeline over the append-only audit log.
 *
 * Every service audits its state changes, so the log is the history. Records
 * that somehow have no audit entry (imported, or written before auditing
 * existed) still appear, from their own timestamps, so the timeline never
 * hides a package or deployment.
 */

type Tone = NonNullable<ReleaseHistoryEntry["tone"]>;

/** Page for an entity. Kept here so history, the home page and the monitor link to the same places. */
export function hrefFor(entityType: string, entityId: string | null | undefined): string | undefined {
  if (!entityId) return undefined;
  const id = encodeURIComponent(entityId);
  switch (entityType) {
    case "package":
      return `/packages/${id}`;
    case "deployment":
      return `/deployments/${id}`;
    case "rollback":
      return `/rollback/${id}`;
    case "validation":
      return `/validation/${id}`;
    case "sandbox":
      return `/sandboxes/${id}`;
    case "snapshot":
      return `/snapshots/${id}`;
    case "testRun":
      return `/tests/runs/${id}`;
    case "test":
      return "/tests/regression";
    case "persona":
      return "/personas";
    case "settings":
      return "/settings";
    default:
      return undefined;
  }
}

function kindFor(entry: AuditEntry): HistoryKind {
  const { action, entityType } = entry;
  if (entityType === "deployment" && /wave|project|exception|gate|retry/.test(action)) return "wave";
  if (entityType === "package" && /approv|reject|request_changes/.test(action)) return "approval";
  switch (entityType) {
    case "snapshot":
      return "snapshot";
    case "sandbox":
      return "sandbox";
    case "test":
    case "testRun":
    case "persona":
      return "test";
    case "package":
      return "package";
    case "deployment":
      return "deployment";
    case "validation":
      return "validation";
    case "rollback":
      return "rollback";
    default:
      return "settings";
  }
}

const TONES: Tone[] = ["default", "good", "warn", "bad"];

/** Release services put the tone in the audit detail; other entries are read from their wording. */
function toneFor(entry: AuditEntry): Tone {
  const detail = entry.detail as { tone?: unknown; summary?: { failed?: number; errored?: number } } | undefined;
  if (detail && typeof detail.tone === "string" && TONES.includes(detail.tone as Tone)) return detail.tone as Tone;
  const action = entry.action;
  if (entry.entityType === "testRun" && detail?.summary) {
    return (detail.summary.failed ?? 0) + (detail.summary.errored ?? 0) > 0 ? "warn" : "good";
  }
  if (/fail|reject|error|delete|cancel/.test(action)) return "bad";
  if (/pause|warn|drift|request_changes/.test(action)) return "warn";
  if (/approve|complete|release|verified|accept|pin/.test(action)) return "good";
  return "default";
}

const VERBS: Record<string, string> = {
  create: "created",
  update: "updated",
  edit: "edited",
  delete: "deleted",
  capture: "captured",
  save: "saved",
  submit: "submitted",
  approve: "approved",
  approval: "approval recorded",
  reject: "rejected",
  request_changes: "changes requested",
  plan: "planned",
  wave_start: "wave started",
  wave_complete: "wave finished",
  project: "project deployed",
  pause: "paused",
  resume: "resumed",
  cancel: "cancelled",
  complete: "completed",
  accept_exception: "exception accepted",
  retry: "retry",
  execute: "executed",
};

function detailFor(entry: AuditEntry): string {
  const verb = entry.action.split(".").slice(1).join(".") || entry.action;
  const label = VERBS[verb] ?? verb.replace(/_/g, " ");
  return [entry.entityId, label].filter(Boolean).join(" · ");
}

function fromAudit(entry: AuditEntry): ReleaseHistoryEntry {
  return {
    at: entry.at,
    kind: kindFor(entry),
    title: entry.summary,
    detail: detailFor(entry),
    actor: entry.actorName,
    href: hrefFor(entry.entityType, entry.entityId),
    tone: toneFor(entry),
  };
}

/** Records with no audit entry at all still get a line, from their own timestamps. */
function unaudited(ctx: ServiceContext, audited: Set<string>): ReleaseHistoryEntry[] {
  const entries: ReleaseHistoryEntry[] = [];
  for (const pkg of listPackages(ctx)) {
    if (audited.has(`package:${pkg.id}`)) continue;
    entries.push({
      at: pkg.createdAt,
      kind: "package",
      title: `${pkg.id} "${pkg.title}" (${pkg.status.replace("_", " ")})`,
      detail: `${pkg.id} · ${pkg.changes.length} changes`,
      actor: pkg.createdBy,
      href: hrefFor("package", pkg.id),
      tone: "default",
    });
  }
  for (const deployment of listDeployments(ctx)) {
    if (audited.has(`deployment:${deployment.id}`)) continue;
    entries.push({
      at: deployment.createdAt,
      kind: "deployment",
      title: `${deployment.id} for ${deployment.packageId} (${deployment.status.replace("_", " ")})`,
      detail: `${deployment.id} · ${deployment.waves.length} waves`,
      actor: deployment.createdBy,
      href: hrefFor("deployment", deployment.id),
      tone: "default",
    });
  }
  for (const rollback of listRollbacks(ctx)) {
    if (audited.has(`rollback:${rollback.id}`)) continue;
    entries.push({
      at: rollback.executedAt ?? rollback.createdAt,
      kind: "rollback",
      title: `${rollback.id} of ${rollback.deploymentId} (${rollback.status})`,
      detail: `${rollback.id} · ${rollback.items.length} projects`,
      actor: rollback.createdBy,
      href: hrefFor("rollback", rollback.id),
      tone: rollback.status === "completed" ? "good" : rollback.status === "planned" ? "default" : "warn",
    });
  }
  for (const validation of listValidations(ctx)) {
    if (audited.has(`validation:${validation.id}`)) continue;
    entries.push({
      at: validation.createdAt,
      kind: "validation",
      title: `${validation.id} of ${validation.deploymentId}: ${validation.summary.verified}/${validation.summary.total} verified`,
      detail: validation.id,
      actor: validation.createdBy,
      href: hrefFor("validation", validation.id),
      tone: validation.summary.exceptions ? "warn" : "good",
    });
  }
  return entries;
}

const EVIDENCE_SNAPSHOT_KINDS = new Set(["pre-deploy", "post-deploy", "pre-rollback"]);

/**
 * Per-project evidence a deployment produces (pre/post-deploy captures and the
 * validation run on each project). Each is already summed up by the project's
 * own "deployment.project" entry, so the timeline leaves them out by default.
 */
function isDeploymentEvidence(entry: AuditEntry): boolean {
  const detail = entry.detail as { kind?: unknown; deploymentId?: unknown; context?: { deploymentId?: unknown } } | undefined;
  if (!detail) return false;
  if (entry.entityType === "snapshot") return typeof detail.kind === "string" && EVIDENCE_SNAPSHOT_KINDS.has(detail.kind);
  if (entry.entityType === "testRun") return Boolean(detail.context?.deploymentId);
  return false;
}

/**
 * Newest first. `kinds` narrows the timeline; `limit` caps it (default 500);
 * `includeEvidence` adds every per-project capture and validation run of a deployment.
 */
export function releaseHistory(
  ctx: ServiceContext,
  options: { kinds?: HistoryKind[]; limit?: number; includeEvidence?: boolean } = {},
): ReleaseHistoryEntry[] {
  const limit = options.limit ?? 500;
  let audit = listAudit(ctx.workspace, { limit: Math.max(limit * 4, 5000) });
  if (!options.includeEvidence) audit = audit.filter((entry) => !isDeploymentEvidence(entry));
  const audited = new Set(audit.filter((entry) => entry.entityId).map((entry) => `${entry.entityType}:${entry.entityId}`));
  let entries = [...audit.map(fromAudit), ...unaudited(ctx, audited)];
  if (options.kinds && options.kinds.length > 0) {
    const wanted = new Set(options.kinds);
    entries = entries.filter((entry) => wanted.has(entry.kind));
  }
  return entries.sort((a, b) => b.at.localeCompare(a.at)).slice(0, limit);
}
