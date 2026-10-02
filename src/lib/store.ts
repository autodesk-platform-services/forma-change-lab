import "server-only";

import { randomUUID } from "node:crypto";
import { getDb, transaction } from "./db";
import type { AuditEntry, Workspace } from "./model/types";

/**
 * Document store over the `documents` table.
 *
 * One kind per Change Lab record type. Documents are JSON; shapes are the types
 * in src/lib/model/types.ts. Every read and write is scoped to a workspace so
 * demo and live records can never mix.
 */

export type DocKind =
  | "snapshot"
  | "sandbox"
  | "persona"
  | "test"
  | "testRun"
  | "package"
  | "deployment"
  | "rollback"
  | "validation"
  | "demoProject"
  | "settings";

type Row = { data: string };

export function listDocs<T>(workspace: Workspace, kind: DocKind): T[] {
  const rows = getDb()
    .prepare("SELECT data FROM documents WHERE workspace = ? AND kind = ? ORDER BY updated_at DESC, id DESC")
    .all(workspace, kind) as Row[];
  return rows.map((row) => JSON.parse(row.data) as T);
}

export function getDoc<T>(workspace: Workspace, kind: DocKind, id: string): T | null {
  const row = getDb()
    .prepare("SELECT data FROM documents WHERE workspace = ? AND kind = ? AND id = ?")
    .get(workspace, kind, id) as Row | undefined;
  return row ? (JSON.parse(row.data) as T) : null;
}

/** Insert or replace a document. Returns the document as stored. */
export function putDoc<T extends { id: string }>(workspace: Workspace, kind: DocKind, doc: T): T {
  const now = Date.now();
  getDb()
    .prepare(
      `INSERT INTO documents (workspace, kind, id, data, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(workspace, kind, id) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at`,
    )
    .run(workspace, kind, doc.id, JSON.stringify(doc), now, now);
  return doc;
}

export function deleteDoc(workspace: Workspace, kind: DocKind, id: string): void {
  getDb().prepare("DELETE FROM documents WHERE workspace = ? AND kind = ? AND id = ?").run(workspace, kind, id);
}

export function countDocs(workspace: Workspace, kind: DocKind): number {
  const row = getDb()
    .prepare("SELECT COUNT(*) AS n FROM documents WHERE workspace = ? AND kind = ?")
    .get(workspace, kind) as { n: number };
  return Number(row.n);
}

/** Wipes a workspace's documents, sequences and audit trail. Used to reset the demo hub. */
export function deleteWorkspace(workspace: Workspace): void {
  transaction(() => {
    const db = getDb();
    db.prepare("DELETE FROM documents WHERE workspace = ?").run(workspace);
    db.prepare("DELETE FROM sequences WHERE workspace = ?").run(workspace);
    db.prepare("DELETE FROM audit_log WHERE workspace = ?").run(workspace);
  });
}

/** Next value of a named per-workspace sequence, starting at 1. */
export function nextSequence(workspace: Workspace, name: string): number {
  return transaction(() => {
    const db = getDb();
    db.prepare(
      `INSERT INTO sequences (workspace, name, value) VALUES (?, ?, 1)
       ON CONFLICT(workspace, name) DO UPDATE SET value = value + 1`,
    ).run(workspace, name);
    const row = db.prepare("SELECT value FROM sequences WHERE workspace = ? AND name = ?").get(workspace, name) as {
      value: number;
    };
    return Number(row.value);
  });
}

/** Ensures a sequence's next value is at least `next` (seeds use this for CP-0024). */
export function bumpSequence(workspace: Workspace, name: string, next: number): void {
  getDb()
    .prepare(
      `INSERT INTO sequences (workspace, name, value) VALUES (?, ?, ?)
       ON CONFLICT(workspace, name) DO UPDATE SET value = MAX(value, excluded.value)`,
    )
    .run(workspace, name, next - 1);
}

/** Random id for records without a human-readable sequence. */
export function newId(prefix: string): string {
  return `${prefix}_${randomUUID().replace(/-/g, "").slice(0, 12)}`;
}

export type AuditInput = {
  actorId?: string | null;
  actorName?: string | null;
  action: string;
  entityType: string;
  entityId?: string | null;
  summary: string;
  detail?: unknown;
  /** Defaults to now. Seeds pass historic times. */
  at?: string;
};

export function appendAudit(workspace: Workspace, entry: AuditInput): void {
  getDb()
    .prepare(
      `INSERT INTO audit_log (workspace, at, actor_id, actor_name, action, entity_type, entity_id, summary, detail)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      workspace,
      entry.at ? Date.parse(entry.at) : Date.now(),
      entry.actorId ?? null,
      entry.actorName ?? null,
      entry.action,
      entry.entityType,
      entry.entityId ?? null,
      entry.summary,
      entry.detail === undefined ? null : JSON.stringify(entry.detail),
    );
}

export function listAudit(
  workspace: Workspace,
  filter: { entityType?: string; entityId?: string; limit?: number } = {},
): AuditEntry[] {
  const clauses = ["workspace = ?"];
  const params: Array<string | number> = [workspace];
  if (filter.entityType) {
    clauses.push("entity_type = ?");
    params.push(filter.entityType);
  }
  if (filter.entityId) {
    clauses.push("entity_id = ?");
    params.push(filter.entityId);
  }
  params.push(filter.limit ?? 500);
  const rows = getDb()
    .prepare(
      `SELECT seq, at, actor_id, actor_name, action, entity_type, entity_id, summary, detail
       FROM audit_log WHERE ${clauses.join(" AND ")} ORDER BY at DESC, seq DESC LIMIT ?`,
    )
    .all(...params) as Array<Record<string, string | number | null>>;
  return rows.map((row) => ({
    seq: Number(row.seq),
    at: new Date(Number(row.at)).toISOString(),
    actorId: (row.actor_id as string) ?? null,
    actorName: (row.actor_name as string) ?? null,
    action: row.action as string,
    entityType: row.entity_type as string,
    entityId: (row.entity_id as string) ?? null,
    summary: row.summary as string,
    detail: row.detail ? JSON.parse(row.detail as string) : undefined,
  }));
}
