import "server-only";

import type { AuditEntry } from "@/lib/model/types";
import type { ServiceContext } from "@/lib/services/context";
import { listAudit } from "@/lib/store";

/**
 * Read access to the append-only audit log for the history page and its CSV
 * export. Always scoped to the request's workspace: demo and live entries
 * never mix. (No service exposes the raw log, so this thin helper does.)
 */

export const AUDIT_LIMITS = [200, 500, 2000] as const;

export function auditLog(ctx: ServiceContext, filter: { entityType?: string; limit?: number } = {}): AuditEntry[] {
  return listAudit(ctx.workspace, { entityType: filter.entityType || undefined, limit: filter.limit ?? 200 });
}

/** Entity types present in the log, most frequent first (for the filter). */
export function auditEntityTypes(ctx: ServiceContext): Array<{ type: string; count: number }> {
  const counts = new Map<string, number>();
  for (const entry of listAudit(ctx.workspace, { limit: 100_000 })) {
    counts.set(entry.entityType, (counts.get(entry.entityType) ?? 0) + 1);
  }
  return [...counts.entries()].map(([type, count]) => ({ type, count })).sort((a, b) => b.count - a.count || a.type.localeCompare(b.type));
}

/** One CSV cell: quoted, quotes doubled, and formula-looking text defused for spreadsheet apps. */
function cell(value: unknown): string {
  let text = value === null || value === undefined ? "" : typeof value === "string" ? value : JSON.stringify(value);
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return `"${text.replace(/"/g, '""')}"`;
}

export function auditCsv(entries: AuditEntry[]): string {
  const header = ["seq", "at", "actor_id", "actor_name", "action", "entity_type", "entity_id", "summary", "detail"];
  const lines = entries.map((entry) =>
    [entry.seq, entry.at, entry.actorId, entry.actorName, entry.action, entry.entityType, entry.entityId, entry.summary, entry.detail]
      .map(cell)
      .join(","),
  );
  return [header.map(cell).join(","), ...lines].join("\r\n") + "\r\n";
}
