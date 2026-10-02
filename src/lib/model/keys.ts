import { createHash } from "node:crypto";
import type { ChangeEntity, SubjectType } from "./types";

/**
 * Natural-key helpers. Every module builds keys through these functions so
 * that a role captured as "Project Manager" in one project and "project
 * manager " in another resolve to the same entity.
 */

export function normalizeKey(value: string): string {
  return value.normalize("NFC").trim().replace(/\s+/g, " ").toLowerCase();
}

export function emailKey(email: string): string {
  return email.trim().toLowerCase();
}

/** "/Project Files//01 Shared/" -> "/Project Files/01 Shared" */
export function normalizePath(path: string): string {
  const parts = path
    .split("/")
    .map((part) => part.normalize("NFC").trim().replace(/\s+/g, " "))
    .filter((part) => part.length > 0);
  return "/" + parts.join("/");
}

export function folderKey(path: string): string {
  return normalizePath(path).toLowerCase();
}

export function joinPath(parentPath: string, name: string): string {
  return normalizePath(`${parentPath}/${name}`);
}

/** "/Project Files/01 Shared" -> "/Project Files"; a root returns null. */
export function parentPath(path: string): string | null {
  const normalized = normalizePath(path);
  const index = normalized.lastIndexOf("/");
  return index <= 0 ? null : normalized.slice(0, index);
}

export function pathDepth(path: string): number {
  return normalizePath(path).split("/").length - 1;
}

/** Ancestors from the root down, including the path itself. */
export function pathLineage(path: string): string[] {
  const parts = normalizePath(path).split("/").slice(1);
  return parts.map((_, index) => "/" + parts.slice(0, index + 1).join("/"));
}

export function permissionKey(folderKeyValue: string, subjectType: SubjectType, subjectKey: string): string {
  return `${folderKeyValue}|${subjectType}|${subjectKey}`;
}

/** Subject key per subject type: emails for users, normalised names otherwise. */
export function subjectKeyFor(subjectType: SubjectType, nameOrEmail: string): string {
  return subjectType === "USER" ? emailKey(nameOrEmail) : normalizeKey(nameOrEmail);
}

/** Deterministic change id, stable across re-diffs of the same entity. */
export function changeId(entity: ChangeEntity, key: string): string {
  return "chg_" + createHash("sha256").update(`${entity}\u0000${key}`).digest("hex").slice(0, 16);
}

/** JSON with object keys sorted, so equal values always serialise identically. */
export function canonicalJson(value: unknown): string {
  return JSON.stringify(sortDeep(value));
}

function sortDeep(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortDeep);
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(value as Record<string, unknown>).sort()) {
      const item = (value as Record<string, unknown>)[key];
      if (item !== undefined) out[key] = sortDeep(item);
    }
    return out;
  }
  return value;
}

export function sha256(value: unknown): string {
  return createHash("sha256").update(typeof value === "string" ? value : canonicalJson(value)).digest("hex");
}
