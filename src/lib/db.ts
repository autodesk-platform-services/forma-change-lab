import "server-only";

import { DatabaseSync } from "node:sqlite";
import fs from "node:fs";
import path from "node:path";

/**
 * Local store for Change Lab.
 *
 * Holds sessions plus every Change Lab record — snapshots, sandboxes, personas,
 * tests, test runs, change packages, deployments, rollbacks and the demo hub.
 * Records live in one document table keyed by (workspace, kind, id): their
 * shapes are defined in src/lib/model/types.ts and evolve faster than a
 * relational schema would comfortably follow. The audit log is a separate,
 * append-only table.
 *
 * Uses the Node 22+ built-in SQLite so the tool has no native dependencies.
 */

const SCHEMA = `
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS sessions (
  id              TEXT PRIMARY KEY,
  access_token    TEXT NOT NULL,
  refresh_token   TEXT,
  expires_at      INTEGER NOT NULL,
  scope           TEXT,
  user_id         TEXT,
  user_name       TEXT,
  user_email      TEXT,
  created_at      INTEGER NOT NULL,
  hub_verified_at INTEGER,
  hub_name        TEXT
);

CREATE TABLE IF NOT EXISTS oauth_states (
  state       TEXT PRIMARY KEY,
  created_at  INTEGER NOT NULL
);

-- Every Change Lab record. "workspace" is 'demo' or 'live' and never mixes.
CREATE TABLE IF NOT EXISTS documents (
  workspace   TEXT NOT NULL,
  kind        TEXT NOT NULL,
  id          TEXT NOT NULL,
  data        TEXT NOT NULL,
  created_at  INTEGER NOT NULL,
  updated_at  INTEGER NOT NULL,
  PRIMARY KEY (workspace, kind, id)
);
CREATE INDEX IF NOT EXISTS documents_kind ON documents (workspace, kind, updated_at DESC);

-- Human-readable sequences: CP-0024, DEP-0007, test run 2026.10.01.04.
CREATE TABLE IF NOT EXISTS sequences (
  workspace  TEXT NOT NULL,
  name       TEXT NOT NULL,
  value      INTEGER NOT NULL,
  PRIMARY KEY (workspace, name)
);

-- Append-only release audit. Never updated or deleted by the application.
CREATE TABLE IF NOT EXISTS audit_log (
  seq          INTEGER PRIMARY KEY AUTOINCREMENT,
  workspace    TEXT NOT NULL,
  at           INTEGER NOT NULL,
  actor_id     TEXT,
  actor_name   TEXT,
  action       TEXT NOT NULL,
  entity_type  TEXT NOT NULL,
  entity_id    TEXT,
  summary      TEXT NOT NULL,
  detail       TEXT
);
CREATE INDEX IF NOT EXISTS audit_workspace ON audit_log (workspace, at DESC);
CREATE INDEX IF NOT EXISTS audit_entity ON audit_log (workspace, entity_type, entity_id);
`;

declare global {
  // eslint-disable-next-line no-var
  var __changeLabDb: DatabaseSync | undefined;
}

function dataDir(): string {
  return process.env.DATA_DIR?.trim() || ".data";
}

function open(): DatabaseSync {
  const file = process.env.CHANGE_LAB_DB_FILE;
  if (file === ":memory:") {
    const db = new DatabaseSync(":memory:");
    db.exec(SCHEMA);
    return db;
  }
  // Database paths are runtime inputs, never dependencies to include in a build.
  const dir = path.resolve(/*turbopackIgnore: true*/ process.cwd(), dataDir());
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const db = new DatabaseSync(file ? path.resolve(file) : path.join(dir, "change-lab.sqlite"));
  db.exec(SCHEMA);
  return db;
}

export function getDb(): DatabaseSync {
  if (!globalThis.__changeLabDb) globalThis.__changeLabDb = open();
  return globalThis.__changeLabDb;
}

/** Close the process-local connection. Tests use this between isolated runs. */
export function closeDb(): void {
  if (!globalThis.__changeLabDb) return;
  globalThis.__changeLabDb.close();
  globalThis.__changeLabDb = undefined;
}

/** Runs fn inside a transaction, rolling back if it throws. */
export function transaction<T>(fn: () => T): T {
  const db = getDb();
  db.exec("BEGIN");
  try {
    const result = fn();
    db.exec("COMMIT");
    return result;
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}
