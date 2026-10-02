import "server-only";

import { appendAudit } from "../store";
import { nowIso, type ServiceContext } from "./context";

/**
 * The one way services write the release audit trail.
 *
 * The actor and the time always come from the ServiceContext, never from the
 * caller, so an entry can't claim to be by someone else, and seeds that run on
 * an injected clock leave a history spread over the dates they simulate.
 *
 * Entity types used by the core services: "settings", "snapshot", "sandbox",
 * "persona", "test", "testRun". Actions are "<entityType>.<verb>", e.g.
 * "sandbox.edit", "snapshot.delete".
 */
export function recordAudit(
  ctx: ServiceContext,
  entry: { action: string; entityType: string; entityId?: string | null; summary: string; detail?: unknown },
): void {
  appendAudit(ctx.workspace, {
    actorId: ctx.actor.id,
    actorName: ctx.actor.name,
    action: entry.action,
    entityType: entry.entityType,
    entityId: entry.entityId ?? null,
    summary: entry.summary,
    detail: entry.detail,
    at: nowIso(ctx),
  });
}
