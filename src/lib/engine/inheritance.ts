import { emailKey, folderKey, normalizePath, pathLineage, permissionKey, subjectKeyFor } from "../model/keys";
import { LEVEL_ACTIONS, normalizeActions, unionActions } from "../model/permissions";
import type { ConfigModel, FolderPermission, PermissionAction, SubjectType } from "../model/types";

/**
 * Folder-permission inheritance, computed the way Autodesk reports it.
 *
 * Docs inherits downward: a grant on /Project Files applies to every folder
 * below it, and the permissions endpoint reports it on each descendant as
 * `inheritActions` — on the subject's own row when the subject also has an
 * explicit grant there, otherwise on a row with `actions: []`. Change Lab only
 * ever diffs, deploys and verifies the explicit `actions`; `inheritedActions`
 * is informational. Recomputing it after every edit keeps sandbox models (and
 * the demo hub) looking exactly like a fresh capture would.
 *
 * THE RULE everything else relies on: a row whose explicit `actions` are empty
 * is inheritance-only. Diff, apply, lookup and verify treat such a row as "no
 * explicit permission" — see isInheritanceOnly().
 */

const SUBJECT_ORDER: Record<SubjectType, number> = { GROUP: 0, ROLE: 1, COMPANY: 2, USER: 3 };

/** True when the row carries no explicit grant (only what Autodesk reported as inherited). */
export function isInheritanceOnly(row: Pick<FolderPermission, "actions">): boolean {
  return normalizeActions(row.actions ?? []).length === 0;
}

/** The natural key of a permission row, rebuilt from its parts so producers can't drift. */
export function permissionRowKey(row: Pick<FolderPermission, "folderKey" | "folderPath" | "subjectType" | "subjectKey">): string {
  return permissionKey(rowFolderKey(row), row.subjectType, subjectKeyFor(row.subjectType, row.subjectKey));
}

function rowFolderKey(row: Pick<FolderPermission, "folderKey" | "folderPath">): string {
  return folderKey(row.folderKey || row.folderPath);
}

function subjectId(type: SubjectType, key: string): string {
  return `${type}|${subjectKeyFor(type, key)}`;
}

export type InheritanceOptions = {
  /**
   * Also report project administrators the way Autodesk does: a USER row on
   * every folder with `actions: []` and the full Manage set inherited (from the
   * project root folder, which Change Lab does not capture). Needs the members
   * domain. Off by default — rows of this kind that a capture already holds
   * are preserved either way.
   */
  projectAdmins?: boolean;
};

/**
 * Returns a copy of `model` whose permission rows carry Autodesk-style
 * inheritance:
 *
 * - every row's `inheritedActions` = union of the SAME subject's explicit
 *   actions on every ancestor folder;
 * - a subject that only inherits on a folder gets a row with `actions: []`;
 * - inheritance-only rows nothing justifies any more are dropped.
 *
 * Root folders (Project Files, Plans) sit under the project root folder, which
 * is not captured. Whatever a root row reports as inherited came from there, so
 * it is kept as-is and flows down the tree like any other grant — that is how
 * project administrators appear in a live capture.
 *
 * Output is canonical: folders in model order (then any folder only known from
 * its permissions, by key), rows within a folder by subject type then key.
 * Pure and idempotent.
 */
export function recomputeInheritance(model: ConfigModel, options: InheritanceOptions = {}): ConfigModel {
  const out = structuredClone(model);

  // Folder universe, display paths keyed by folder key. With the folder tree
  // captured, the tree is the truth: a folder that is gone takes its
  // inherited rows with it, and an explicit row left on a missing folder is
  // kept (it is data) but nothing new is derived there. Without the tree,
  // the folders permission rows mention are all there is.
  const treeCaptured = out.domains.includes("folders");
  const paths = new Map<string, string>();
  for (const node of out.folders) {
    const key = folderKey(node.path);
    if (!paths.has(key)) paths.set(key, normalizePath(node.path));
  }
  const extras = new Map<string, string>();
  for (const row of out.permissions) {
    if (treeCaptured && isInheritanceOnly(row)) continue;
    const key = rowFolderKey(row);
    if (!paths.has(key) && !extras.has(key)) extras.set(key, normalizePath(row.folderPath || row.folderKey));
  }
  const dangling = new Set<string>(treeCaptured ? extras.keys() : []);
  for (const key of [...extras.keys()].sort(compareText)) paths.set(key, extras.get(key) as string);

  // folder key -> subject id -> row
  const explicit = new Map<string, Map<string, FolderPermission>>();
  // root folder key -> subject id -> { row, actions inherited from above the captured tree }
  const external = new Map<string, Map<string, { row: FolderPermission; actions: PermissionAction[] }>>();
  // permission key -> existing inheritance-only row, reused for its metadata
  const residual = new Map<string, FolderPermission>();

  for (const row of out.permissions) {
    const fk = rowFolderKey(row);
    const sid = subjectId(row.subjectType, row.subjectKey);
    if (!isInheritanceOnly(row)) {
      const byFolder = explicit.get(fk) ?? new Map<string, FolderPermission>();
      if (!byFolder.has(sid)) byFolder.set(sid, row);
      explicit.set(fk, byFolder);
    } else {
      const key = permissionRowKey(row);
      if (!residual.has(key)) residual.set(key, row);
    }
    const inherited = normalizeActions(row.inheritedActions ?? []);
    if (isRootKey(fk) && inherited.length > 0) {
      const byRoot = external.get(fk) ?? new Map();
      if (!byRoot.has(sid)) byRoot.set(sid, { row, actions: inherited });
      external.set(fk, byRoot);
    }
  }

  if (options.projectAdmins && out.domains.includes("members")) {
    for (const member of out.members) {
      if (!member.projectAdmin) continue;
      const email = emailKey(member.email);
      const sid = subjectId("USER", email);
      for (const fk of paths.keys()) {
        if (!isRootKey(fk)) continue;
        const byRoot = external.get(fk) ?? new Map();
        const prior = byRoot.get(sid);
        const template: FolderPermission = prior?.row ?? {
          key: permissionKey(fk, "USER", email),
          folderKey: fk,
          folderPath: paths.get(fk) as string,
          subjectType: "USER",
          subjectKey: email,
          subjectName: member.name || member.email,
          ...(member.id ? { subjectId: member.id } : {}),
          actions: [],
          inheritedActions: [],
        };
        byRoot.set(sid, { row: template, actions: unionActions(prior?.actions ?? [], LEVEL_ACTIONS.MANAGE) });
        external.set(fk, byRoot);
      }
    }
  }

  const rows: FolderPermission[] = [];
  for (const [fk, path] of paths) {
    const lineage = pathLineage(path).map(folderKey);
    const root = lineage[0];
    const ancestors = lineage.slice(0, -1);

    // Every subject with a say on this folder, and the nearest row describing it.
    const subjects = new Map<string, { type: SubjectType; key: string; source: FolderPermission }>();
    const note = (row: FolderPermission) => {
      const sid = subjectId(row.subjectType, row.subjectKey);
      if (!subjects.has(sid)) {
        subjects.set(sid, { type: row.subjectType, key: subjectKeyFor(row.subjectType, row.subjectKey), source: row });
      }
    };
    for (const row of explicit.get(fk)?.values() ?? []) note(row);
    for (const ancestor of [...ancestors].reverse()) for (const row of explicit.get(ancestor)?.values() ?? []) note(row);
    for (const entry of external.get(root)?.values() ?? []) note(entry.row);

    const ordered = [...subjects.entries()].sort(
      ([, a], [, b]) => SUBJECT_ORDER[a.type] - SUBJECT_ORDER[b.type] || compareText(a.key, b.key),
    );
    for (const [sid, subject] of ordered) {
      const inherited = unionActions(
        external.get(root)?.get(sid)?.actions ?? [],
        ...ancestors.map((ancestor) => explicit.get(ancestor)?.get(sid)?.actions ?? []),
      );
      const key = permissionKey(fk, subject.type, subject.key);
      const own = explicit.get(fk)?.get(sid);
      if (own) {
        rows.push({ ...own, key, folderKey: fk, subjectKey: subject.key, inheritedActions: inherited });
        continue;
      }
      if (inherited.length === 0 || dangling.has(fk)) continue;
      const base = residual.get(key);
      const row: FolderPermission = {
        key,
        folderKey: fk,
        folderPath: base?.folderPath || path,
        subjectType: subject.type,
        subjectKey: subject.key,
        subjectName: base?.subjectName || subject.source.subjectName,
        actions: [],
        inheritedActions: inherited,
      };
      const id = base?.subjectId ?? subject.source.subjectId;
      if (id !== undefined) row.subjectId = id;
      rows.push(row);
    }
  }

  out.permissions = rows;
  return out;
}

function isRootKey(key: string): boolean {
  return pathLineage(key).length === 1;
}

function compareText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}
