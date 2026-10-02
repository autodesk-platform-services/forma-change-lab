/**
 * Docs folder permission vocabulary.
 *
 * Autodesk expresses a folder grant as a set of seven action verbs. The Docs UI
 * shows named levels instead. The table below maps each level to its action
 * set; it matches the action sets documented by the Folder Permissions API
 * and summarized in docs/APS-ENDPOINTS.md.
 *
 * Comparisons are done on action SETS, never on a numeric rank, because
 * "Upload only" (PUBLISH) is not above or below "View".
 */

export const PERMISSION_ACTIONS = [
  "VIEW",
  "COLLABORATE",
  "DOWNLOAD",
  "PUBLISH_MARKUP",
  "PUBLISH",
  "EDIT",
  "CONTROL",
] as const;

export type PermissionAction = (typeof PERMISSION_ACTIONS)[number];

export type PermissionLevel =
  | "NONE"
  | "VIEW"
  | "VIEW_DOWNLOAD"
  | "VIEW_DOWNLOAD_MARKUP"
  | "UPLOAD_ONLY"
  | "VIEW_DOWNLOAD_UPLOAD"
  | "EDIT"
  | "MANAGE";

/** Levels in the order the Docs UI lists them. */
export const PERMISSION_LEVELS: PermissionLevel[] = [
  "NONE",
  "VIEW",
  "VIEW_DOWNLOAD",
  "VIEW_DOWNLOAD_MARKUP",
  "UPLOAD_ONLY",
  "VIEW_DOWNLOAD_UPLOAD",
  "EDIT",
  "MANAGE",
];

export const LEVEL_ACTIONS: Record<PermissionLevel, PermissionAction[]> = {
  NONE: [],
  VIEW: ["VIEW", "COLLABORATE"],
  VIEW_DOWNLOAD: ["VIEW", "DOWNLOAD", "COLLABORATE"],
  VIEW_DOWNLOAD_MARKUP: ["VIEW", "DOWNLOAD", "COLLABORATE", "PUBLISH_MARKUP"],
  UPLOAD_ONLY: ["PUBLISH"],
  VIEW_DOWNLOAD_UPLOAD: ["VIEW", "DOWNLOAD", "COLLABORATE", "PUBLISH_MARKUP", "PUBLISH"],
  EDIT: ["VIEW", "DOWNLOAD", "COLLABORATE", "PUBLISH_MARKUP", "PUBLISH", "EDIT"],
  MANAGE: ["VIEW", "DOWNLOAD", "COLLABORATE", "PUBLISH_MARKUP", "PUBLISH", "EDIT", "CONTROL"],
};

export const LEVEL_LABELS: Record<PermissionLevel, string> = {
  NONE: "No access",
  VIEW: "View",
  VIEW_DOWNLOAD: "View + Download",
  VIEW_DOWNLOAD_MARKUP: "View + Download + Markup",
  UPLOAD_ONLY: "Upload only",
  VIEW_DOWNLOAD_UPLOAD: "View + Download + Upload",
  EDIT: "Edit",
  MANAGE: "Manage",
};

/** Short labels for dense matrices. */
export const LEVEL_SHORT: Record<PermissionLevel, string> = {
  NONE: "—",
  VIEW: "View",
  VIEW_DOWNLOAD: "Download",
  VIEW_DOWNLOAD_MARKUP: "Markup",
  UPLOAD_ONLY: "Upload only",
  VIEW_DOWNLOAD_UPLOAD: "Upload",
  EDIT: "Edit",
  MANAGE: "Manage",
};

export const ACTION_LABELS: Record<PermissionAction, string> = {
  VIEW: "View",
  COLLABORATE: "Collaborate",
  DOWNLOAD: "Download",
  PUBLISH_MARKUP: "Publish markups",
  PUBLISH: "Upload",
  EDIT: "Edit",
  CONTROL: "Manage",
};

const ORDER = new Map<string, number>(PERMISSION_ACTIONS.map((action, index) => [action, index]));

/** Deduplicated, canonical-order action list. Unknown verbs are dropped. */
export function normalizeActions(actions: Iterable<string>): PermissionAction[] {
  const set = new Set<PermissionAction>();
  for (const action of actions) {
    const upper = String(action).toUpperCase();
    if (ORDER.has(upper)) set.add(upper as PermissionAction);
  }
  return [...set].sort((a, b) => (ORDER.get(a) ?? 0) - (ORDER.get(b) ?? 0));
}

export function actionsEqual(a: Iterable<string>, b: Iterable<string>): boolean {
  const left = normalizeActions(a);
  const right = normalizeActions(b);
  return left.length === right.length && left.every((action, index) => action === right[index]);
}

/** True when every action in `required` is present in `actions`. */
export function includesAll(actions: Iterable<string>, required: Iterable<string>): boolean {
  const have = new Set(normalizeActions(actions));
  return normalizeActions(required).every((action) => have.has(action));
}

export function unionActions(...lists: Array<Iterable<string>>): PermissionAction[] {
  const all: string[] = [];
  for (const list of lists) all.push(...list);
  return normalizeActions(all);
}

/**
 * The named level for an action set: an exact match when there is one,
 * otherwise the highest level the set fully contains (and the caller should
 * treat the set as "custom").
 */
export function levelFromActions(actions: Iterable<string>): PermissionLevel {
  const normalized = normalizeActions(actions);
  if (normalized.length === 0) return "NONE";
  for (const level of PERMISSION_LEVELS) {
    if (actionsEqual(LEVEL_ACTIONS[level], normalized)) return level;
  }
  let best: PermissionLevel = "NONE";
  for (const level of PERMISSION_LEVELS) {
    if (level === "NONE") continue;
    if (includesAll(normalized, LEVEL_ACTIONS[level]) &&
        LEVEL_ACTIONS[level].length > LEVEL_ACTIONS[best].length) {
      best = level;
    }
  }
  return best;
}

/** True when the action set exactly matches one of the named levels. */
export function isNamedLevel(actions: Iterable<string>): boolean {
  const normalized = normalizeActions(actions);
  return PERMISSION_LEVELS.some((level) => actionsEqual(LEVEL_ACTIONS[level], normalized));
}

/** `actions` grants at least `level` (superset of its actions). */
export function atLeast(actions: Iterable<string>, level: PermissionLevel): boolean {
  return includesAll(actions, LEVEL_ACTIONS[level]);
}

/** `actions` grants at most `level` (subset of its actions). */
export function atMost(actions: Iterable<string>, level: PermissionLevel): boolean {
  return includesAll(LEVEL_ACTIONS[level], actions);
}

export function canSee(actions: Iterable<string>): boolean {
  return includesAll(actions, ["VIEW"]);
}

export function canUpload(actions: Iterable<string>): boolean {
  return includesAll(actions, ["PUBLISH"]);
}

/** Actions present in `after` but not `before`, and the reverse. */
export function actionDelta(
  before: Iterable<string>,
  after: Iterable<string>,
): { gained: PermissionAction[]; lost: PermissionAction[] } {
  const b = new Set(normalizeActions(before));
  const a = new Set(normalizeActions(after));
  return {
    gained: [...a].filter((action) => !b.has(action)),
    lost: [...b].filter((action) => !a.has(action)),
  };
}
