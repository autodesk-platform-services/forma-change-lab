/**
 * Presentation vocabulary shared by every Change Lab screen.
 *
 * - the tone and label of every status union in src/lib/model/types.ts, so a
 *   "passed_with_exceptions" wave reads the same on the home page, the wave
 *   timeline and the release history;
 * - date, number and value formatters;
 * - the small pure computations the shared components render (change
 *   grouping, the permission-matrix model, access comparison, wave counts,
 *   navigation matching).
 *
 * No JSX and no server-only imports: server components, client components and
 * node:test all use this module. Never import src/lib/model/keys.ts here — it
 * pulls in node:crypto, which a client bundle cannot load. The two key
 * helpers this module needs are mirrored below and pinned to keys.ts by
 * tests/components.test.ts.
 */

import type {
  ApplyResult,
  ApplyStatus,
  ApprovalDecision,
  Change,
  ChangeSupport,
  DeploymentStatus,
  Domain,
  FileAccess,
  FolderNode,
  FolderPermission,
  HistoryKind,
  LifecycleStage,
  ModelStats,
  PackageStatus,
  PermissionAction,
  PermissionLevel,
  ProjectResultStatus,
  ReleaseValidation,
  Rollback,
  RollbackItem,
  Sandbox,
  Severity,
  SnapshotKind,
  SubjectType,
  TestResult,
  TestStatus,
  TestSuite,
  TestSummary,
  VerificationCheck,
  Wave,
  WaveStatus,
} from "@/lib/model/types";
import {
  ACTION_LABELS,
  LEVEL_LABELS,
  actionDelta,
  actionsEqual,
  isNamedLevel,
  levelFromActions,
  normalizeActions,
  unionActions,
} from "@/lib/model/permissions";

// ---------------------------------------------------------------------------
// Tones and status maps
// ---------------------------------------------------------------------------

/**
 * Visual tone. good = teal tint (verified, pass), warn = gold (exception,
 * needs validation), bad = the brand's visited-link red (failed), info = blue
 * (in progress), accent = Yellow (the action accent), default = light gray.
 */
export type Tone = "default" | "good" | "warn" | "bad" | "info" | "accent";

export type StatusMeta = {
  label: string;
  tone: Tone;
  /** One sentence for tooltips and legends. */
  hint?: string;
};

/** Every status-like union a StatusPill can render, keyed by `kind`. */
export type StatusValues = {
  package: PackageStatus;
  deployment: DeploymentStatus;
  wave: WaveStatus;
  project: ProjectResultStatus;
  apply: ApplyStatus;
  test: TestStatus;
  rollback: Rollback["status"];
  rollbackItem: RollbackItem["status"];
  sandbox: Sandbox["status"];
  sandboxKind: Sandbox["kind"];
  validation: ReleaseValidation["status"];
  severity: Severity;
  support: ChangeSupport;
  risk: Change["risk"];
  op: Change["op"];
  approval: ApprovalDecision;
  snapshot: SnapshotKind;
  waveKind: Wave["kind"];
};

export type StatusKind = keyof StatusValues;

export const STATUS: { [K in StatusKind]: Record<StatusValues[K], StatusMeta> } = {
  package: {
    draft: { label: "Draft", tone: "default", hint: "Editable. Submit it for review once its sandbox has a test run." },
    in_review: { label: "In review", tone: "info", hint: "Submitted and content-hashed; waiting for approvals." },
    approved: { label: "Approved", tone: "good", hint: "Approved and immutable. Ready to deploy." },
    rejected: { label: "Rejected", tone: "bad", hint: "An approver rejected the package." },
    deploying: { label: "Deploying", tone: "info", hint: "A deployment is rolling this package out." },
    released: { label: "Released", tone: "good", hint: "Every deployment wave completed." },
    rolled_back: { label: "Rolled back", tone: "warn", hint: "The release was reversed where APS allows." },
    superseded: { label: "Superseded", tone: "default", hint: "Replaced by a newer package." },
  },
  deployment: {
    planned: { label: "Planned", tone: "default", hint: "Waves are planned; nothing has been written yet." },
    running: { label: "Running", tone: "info", hint: "A wave is being applied and verified." },
    paused: {
      label: "Paused",
      tone: "warn",
      hint: "Waiting at a gate: manual promotion, or more exceptions than the policy allows.",
    },
    completed: { label: "Completed", tone: "good", hint: "Every wave finished." },
    failed: { label: "Failed", tone: "bad", hint: "The deployment stopped on a failure." },
    rolled_back: { label: "Rolled back", tone: "warn", hint: "Reversed where APS allows." },
    cancelled: { label: "Cancelled", tone: "default", hint: "Stopped by a person before completion." },
  },
  wave: {
    pending: { label: "Pending", tone: "default" },
    running: { label: "Running", tone: "info" },
    passed: { label: "Passed", tone: "good", hint: "Every project verified." },
    passed_with_exceptions: {
      label: "Passed with exceptions",
      tone: "warn",
      hint: "Within the exception policy, but some projects need attention.",
    },
    failed: { label: "Failed", tone: "bad" },
    paused: { label: "Paused", tone: "warn" },
    skipped: { label: "Skipped", tone: "default" },
    rolled_back: { label: "Rolled back", tone: "warn" },
  },
  project: {
    pending: { label: "Pending", tone: "default" },
    running: { label: "Running", tone: "info" },
    verified: {
      label: "Verified",
      tone: "good",
      hint: "Every applicable change was applied and read back, and no blocker test failed.",
    },
    exception: {
      label: "Exception",
      tone: "warn",
      hint: "Processed, but a change failed, needs a manual step, or a blocker test failed.",
    },
    failed: { label: "Failed", tone: "bad", hint: "The project could not be processed." },
    skipped: { label: "Skipped", tone: "default" },
    rolled_back: { label: "Rolled back", tone: "warn" },
  },
  apply: {
    applied: { label: "Applied", tone: "good", hint: "Written to the project." },
    noop: { label: "Already in place", tone: "default", hint: "The project already matched; nothing was written." },
    manual: { label: "Manual step", tone: "warn", hint: "No write API: an administrator makes this change in Forma." },
    skipped: { label: "Skipped", tone: "default" },
    failed: { label: "Failed", tone: "bad" },
  },
  test: {
    pass: { label: "Pass", tone: "good" },
    fail: { label: "Fail", tone: "bad" },
    error: { label: "Error", tone: "bad", hint: "The test could not be evaluated." },
    skipped: { label: "Skipped", tone: "default", hint: "Disabled, or its domain was not captured." },
  },
  rollback: {
    planned: { label: "Planned", tone: "default", hint: "Inverse changes computed; nothing written yet." },
    running: { label: "Running", tone: "info" },
    completed: { label: "Completed", tone: "good" },
    partial: { label: "Partial", tone: "warn", hint: "Some changes could not be reversed here." },
    failed: { label: "Failed", tone: "bad" },
    cancelled: { label: "Cancelled", tone: "default" },
  },
  rollbackItem: {
    planned: { label: "Planned", tone: "default" },
    rolled_back: { label: "Rolled back", tone: "good" },
    partial: { label: "Partial", tone: "warn" },
    failed: { label: "Failed", tone: "bad" },
    skipped: { label: "Skipped", tone: "default" },
  },
  sandbox: {
    active: { label: "Active", tone: "info", hint: "Open for edits and test runs." },
    packaged: { label: "Packaged", tone: "good", hint: "Its changes are in a change package." },
    archived: { label: "Archived", tone: "default" },
  },
  sandboxKind: {
    model: {
      label: "Model sandbox",
      tone: "default",
      hint: "An isolated configuration model held by Change Lab. Nothing is written to Forma.",
    },
    project: {
      label: "Project sandbox",
      tone: "accent",
      hint: "Also backed by a real Forma project created for testing.",
    },
  },
  validation: {
    running: { label: "Running", tone: "info" },
    completed: { label: "Completed", tone: "good" },
    failed: { label: "Failed", tone: "bad" },
  },
  severity: {
    blocker: { label: "Blocker", tone: "bad", hint: "A failure turns a deployment project into an exception." },
    major: { label: "Major", tone: "warn" },
    minor: { label: "Minor", tone: "default" },
  },
  support: {
    api: {
      label: "API",
      tone: "good",
      hint: "Written through a verified APS endpoint, then read back and verified.",
    },
    needs_validation: {
      label: "Needs validation",
      tone: "warn",
      hint: "An APS endpoint exists but its behaviour for this change is unconfirmed. Pilot it first.",
    },
    manual: {
      label: "Manual",
      tone: "default",
      hint: "No write API. Listed as a manual step for an administrator; Change Lab still verifies it.",
    },
  },
  risk: {
    low: { label: "Low risk", tone: "default" },
    medium: { label: "Medium risk", tone: "warn" },
    high: { label: "High risk", tone: "bad", hint: "Grants Manage, touches a group, or removes View." },
  },
  op: {
    add: { label: "Added", tone: "good" },
    remove: { label: "Removed", tone: "bad" },
    modify: { label: "Modified", tone: "info" },
  },
  approval: {
    approved: { label: "Approved", tone: "good" },
    rejected: { label: "Rejected", tone: "bad" },
    changes_requested: { label: "Changes requested", tone: "warn" },
  },
  snapshot: {
    baseline: { label: "Baseline", tone: "accent", hint: "The production standard changes are measured against." },
    capture: { label: "Capture", tone: "default" },
    "pre-deploy": { label: "Pre-deploy", tone: "default", hint: "Taken before a wave wrote to the project: the rollback target." },
    "post-deploy": { label: "Post-deploy", tone: "default", hint: "Read back after a wave, for verification." },
    "pre-rollback": { label: "Pre-rollback", tone: "default" },
    sandbox: { label: "Sandbox", tone: "info" },
  },
  waveKind: {
    sandbox: { label: "Sandbox", tone: "default" },
    pilot: { label: "Pilot", tone: "default" },
    wave: { label: "Wave", tone: "default" },
    enterprise: { label: "Enterprise", tone: "default" },
  },
};

/** Meta for a status value; unknown values (open-ended APS strings) fall back to a humanised label. */
export function statusMeta<K extends StatusKind>(kind: K, value: StatusValues[K] | string | null | undefined): StatusMeta {
  if (value === null || value === undefined || value === "") return { label: "—", tone: "default" };
  const table = STATUS[kind] as Record<string, StatusMeta>;
  return table[value] ?? { label: humanize(String(value)), tone: "default" };
}

export function statusLabel<K extends StatusKind>(kind: K, value: StatusValues[K] | string | null | undefined): string {
  return statusMeta(kind, value).label;
}

export function statusTone<K extends StatusKind>(kind: K, value: StatusValues[K] | string | null | undefined): Tone {
  return statusMeta(kind, value).tone;
}

/** ReleaseHistoryEntry.tone → Tone. */
export function historyTone(tone: "default" | "good" | "warn" | "bad" | undefined): Tone {
  return tone ?? "default";
}

export const SUITE_ORDER: TestSuite[] = ["permissions", "workflow", "integration", "structure", "governance"];

export const SUITE_LABELS: Record<TestSuite, string> = {
  permissions: "Permissions",
  workflow: "Workflow",
  integration: "Integration",
  structure: "Structure",
  governance: "Governance",
};

export const SUITE_HINTS: Record<TestSuite, string> = {
  permissions: "Who can see, download, upload or manage which folders, simulated per persona.",
  workflow: "Review workflows, submittal managers and tool access.",
  integration: "Fields that downstream reports and integrations read.",
  structure: "Required and forbidden folders.",
  governance: "House rules: no user-level grants, manager limits, required attributes.",
};

export const HISTORY_KIND_LABELS: Record<HistoryKind, string> = {
  snapshot: "Snapshot",
  sandbox: "Sandbox",
  test: "Test run",
  package: "Package",
  approval: "Approval",
  deployment: "Deployment",
  wave: "Wave",
  validation: "Validation",
  rollback: "Rollback",
  settings: "Settings",
};

export const SUBJECT_TYPE_LABELS: Record<SubjectType, string> = {
  ROLE: "Role",
  COMPANY: "Company",
  GROUP: "Group",
  USER: "User",
};

/** Column order in the permission matrix: roles, companies, groups, users. */
export const SUBJECT_TYPE_ORDER: SubjectType[] = ["ROLE", "COMPANY", "GROUP", "USER"];

// ---------------------------------------------------------------------------
// Lifecycle and navigation
// ---------------------------------------------------------------------------

export const LIFECYCLE_STAGES: LifecycleStage[] = [
  "Capture",
  "Sandbox",
  "Change",
  "Test",
  "Compare",
  "Approve",
  "Release",
  "Verify",
];

export const LIFECYCLE_HINTS: Record<LifecycleStage, string> = {
  Capture: "Snapshot a project or template's configuration.",
  Sandbox: "Cut an isolated working copy from a snapshot.",
  Change: "Edit the sandbox; every edit becomes a reviewable change.",
  Test: "Run regression, workflow and integration tests against the sandbox.",
  Compare: "See what each persona gains or loses before anyone approves.",
  Approve: "Package the changes and collect approvals. Approved packages are immutable.",
  Release: "Deploy in waves: sandbox, pilots, wave 1, enterprise.",
  Verify: "Read every project back and re-run the validation tests.",
};

/** Default page for each stage, for steppers that are not given their own hrefs. */
export const LIFECYCLE_HREFS: Record<LifecycleStage, string> = {
  Capture: "/snapshots",
  Sandbox: "/sandboxes",
  Change: "/changes",
  Test: "/tests/regression",
  Compare: "/simulate",
  Approve: "/approvals",
  Release: "/deployments",
  Verify: "/validation",
};

export type NavItem = { label: string; href: string };
export type NavGroup = { label: string; items: NavItem[] };

/** The sidebar, exactly as docs/ARCHITECTURE.md › UI. Every item is a real page. */
export const NAV_GROUPS: NavGroup[] = [
  { label: "Overview", items: [{ label: "Change Lab home", href: "/" }] },
  {
    label: "Build",
    items: [
      { label: "Sandboxes", href: "/sandboxes" },
      { label: "Create from project", href: "/sandboxes/new?from=project" },
      { label: "Create from template", href: "/sandboxes/new?from=template" },
      { label: "Configuration snapshots", href: "/snapshots" },
      { label: "Change explorer", href: "/changes" },
    ],
  },
  {
    label: "Test",
    items: [
      { label: "Test personas", href: "/personas" },
      { label: "Permission simulation", href: "/simulate" },
      { label: "Regression tests", href: "/tests/regression" },
      { label: "Workflow tests", href: "/tests/workflow" },
      { label: "Integration tests", href: "/tests/integration" },
      { label: "Test library", href: "/tests/library" },
    ],
  },
  {
    label: "Release",
    items: [
      { label: "Change packages", href: "/packages" },
      { label: "Approvals", href: "/approvals" },
      { label: "Pilot projects", href: "/pilots" },
      { label: "Release waves", href: "/waves" },
      { label: "Deployment monitor", href: "/deployments" },
      { label: "Post-release validation", href: "/validation" },
      { label: "Rollback", href: "/rollback" },
      { label: "Release history", href: "/history" },
    ],
  },
  { label: "Admin", items: [{ label: "Settings & connection", href: "/settings" }] },
];

/**
 * The nav href to highlight for a location: the longest matching path wins,
 * and an item with a query (`/sandboxes/new?from=template`) must match it. A
 * location without the parameter falls to the first such item, so a bare
 * `/sandboxes/new` highlights "Create from project".
 */
export function activeNavHref(
  pathname: string | null | undefined,
  search?: URLSearchParams | string | null,
  groups: NavGroup[] = NAV_GROUPS,
): string | null {
  if (!pathname) return null;
  const params = typeof search === "string" || !search ? new URLSearchParams(search ?? "") : search;
  let best: { href: string; score: number } | null = null;
  for (const group of groups) {
    for (const item of group.items) {
      const [path, query] = item.href.split("?");
      const matches = path === "/" ? pathname === "/" : pathname === path || pathname.startsWith(path + "/");
      if (!matches) continue;
      let score = path.length * 2;
      if (query) {
        let mismatch = false;
        let exact = true;
        for (const [name, value] of new URLSearchParams(query)) {
          const have = params.get(name);
          if (have === null) exact = false;
          else if (have !== value) mismatch = true;
        }
        if (mismatch) continue;
        if (exact) score += 1;
      }
      if (!best || score > best.score) best = { href: item.href, score };
    }
  }
  return best?.href ?? null;
}

// ---------------------------------------------------------------------------
// Formatting
// ---------------------------------------------------------------------------

export type DateInput = string | number | Date | null | undefined;

function toMs(value: DateInput): number | null {
  if (value === null || value === undefined || value === "") return null;
  if (value instanceof Date) return Number.isFinite(value.getTime()) ? value.getTime() : null;
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? ms : null;
}

/** "2026-10-01" (UTC, so server and client render the same text). */
export function formatDate(value: DateInput): string {
  const ms = toMs(value);
  if (ms === null) return typeof value === "string" && value ? value : "—";
  return new Date(ms).toISOString().slice(0, 10);
}

/** "2026-10-01 14:05Z" (UTC, as Hub Lens). */
export function formatDateTime(value: DateInput): string {
  const ms = toMs(value);
  if (ms === null) return typeof value === "string" && value ? value : "—";
  return new Date(ms).toISOString().replace("T", " ").slice(0, 16) + "Z";
}

/**
 * "just now", "5m ago", "3h ago", "2d ago", "in 10m"; older than 60 days falls
 * back to the date. Reads the clock: use it in server components (or pass
 * `now`) — in a client component it would not match the server's render.
 */
export function relativeTime(value: DateInput, now: number = Date.now()): string {
  const ms = toMs(value);
  if (ms === null) return "never";
  const delta = now - ms;
  const future = delta < 0;
  const abs = Math.abs(delta);
  if (abs < 45_000) return "just now";
  const minutes = Math.round(abs / 60_000);
  const hours = Math.round(abs / 3_600_000);
  const days = Math.round(abs / 86_400_000);
  let text: string;
  if (minutes < 60) text = `${Math.max(minutes, 1)}m`;
  else if (hours < 48) text = `${hours}h`;
  else if (days <= 60) text = `${days}d`;
  else return formatDate(ms);
  return future ? `in ${text}` : `${text} ago`;
}

/** "850ms", "4.2s", "3m 05s", "1h 04m". */
export function formatDuration(ms: number | null | undefined): string {
  if (ms === null || ms === undefined || !Number.isFinite(ms) || ms < 0) return "—";
  if (ms < 1000) return `${Math.round(ms)}ms`;
  if (ms < 60_000) return `${(ms / 1000).toFixed(1)}s`;
  const totalSeconds = Math.round(ms / 1000);
  if (totalSeconds < 3600) {
    return `${Math.floor(totalSeconds / 60)}m ${String(totalSeconds % 60).padStart(2, "0")}s`;
  }
  const totalMinutes = Math.round(totalSeconds / 60);
  return `${Math.floor(totalMinutes / 60)}h ${String(totalMinutes % 60).padStart(2, "0")}m`;
}

/** Elapsed time between two timestamps, or "—". */
export function durationBetween(start: DateInput, end: DateInput): string {
  const a = toMs(start);
  const b = toMs(end);
  return a === null || b === null ? "—" : formatDuration(b - a);
}

/** Fixed en-US grouping so server and client agree. */
export function formatCount(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return "—";
  return value.toLocaleString("en-US");
}

/** "1 project", "3 projects", "2 policies" (pass the plural when it isn't +s). */
export function plural(count: number, singular: string, pluralForm: string = singular + "s"): string {
  return `${formatCount(count)} ${count === 1 ? singular : pluralForm}`;
}

/** 0–100, rounded; 0 when total is 0. */
export function percent(part: number, total: number): number {
  if (!total) return 0;
  return Math.round((part / total) * 100);
}

/** "passed_with_exceptions" → "Passed with exceptions"; "roleKeys" → "Role keys". */
export function humanize(value: string): string {
  const spaced = value
    .replace(/[_-]+/g, " ")
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .trim()
    .toLowerCase();
  return spaced.charAt(0).toUpperCase() + spaced.slice(1);
}

export function truncate(text: string, max: number): string {
  return text.length > max ? text.slice(0, Math.max(max - 1, 0)) + "…" : text;
}

/** "No access", "Edit", or "View + Upload (custom)" for an action set that matches no named level. */
export function describeActions(actions: Iterable<string> | null | undefined): string {
  const normalized = normalizeActions(actions ?? []);
  if (normalized.length === 0) return LEVEL_LABELS.NONE;
  if (isNamedLevel(normalized)) return LEVEL_LABELS[levelFromActions(normalized)];
  return `${normalized.map((action) => ACTION_LABELS[action]).join(" + ")} (custom)`;
}

/** "gains Edit", "loses Download", "View + Download → Edit", or "unchanged". */
export function describeDelta(before: Iterable<string> | null | undefined, after: Iterable<string> | null | undefined): string {
  const b = normalizeActions(before ?? []);
  const a = normalizeActions(after ?? []);
  if (actionsEqual(b, a)) return "unchanged";
  const { gained, lost } = actionDelta(b, a);
  const verbs = (list: PermissionAction[]) => list.map((action) => ACTION_LABELS[action]).join(" + ");
  if (lost.length === 0) return `gains ${verbs(gained)}`;
  if (gained.length === 0) return `loses ${verbs(lost)}`;
  return `${describeActions(b)} → ${describeActions(a)}`;
}

const ACTION_FIELDS = new Set(["actions", "inheritedActions"]);
const PERMISSION_ACTION_SET = new Set<string>(Object.keys(ACTION_LABELS));

function isActionList(value: unknown[]): boolean {
  return value.length > 0 && value.every((item) => typeof item === "string" && PERMISSION_ACTION_SET.has(item));
}

function summarizeObject(value: Record<string, unknown>): string {
  if ("order" in value && "name" in value) {
    const parts = [`${String(value.order)}. ${String(value.name)}`];
    if (value.type) parts.push(String(value.type));
    if (typeof value.durationDays === "number") parts.push(`${value.durationDays}d`);
    return parts.join(" · ");
  }
  if ("key" in value && "access" in value) return `${String(value.key)}: ${String(value.access)}`;
  if ("roles" in value && "users" in value && "companies" in value) {
    const parts: string[] = [];
    for (const field of ["roles", "companies", "users"] as const) {
      const list = value[field];
      if (Array.isArray(list) && list.length > 0) parts.push(`${field}: ${list.join(", ")}`);
    }
    return parts.length > 0 ? parts.join(" · ") : "anyone";
  }
  if (typeof value.subjectName === "string") {
    return value.subjectType ? `${value.subjectName} (${String(value.subjectType).toLowerCase()})` : value.subjectName;
  }
  if (typeof value.name === "string") return value.name;
  if (typeof value.title === "string") return value.title;
  return truncate(JSON.stringify(value), 160);
}

/**
 * One-line rendering of a Change before/after value for the diff field table.
 * Permission action lists read as levels ("View + Download"), workflow steps
 * as "2. PM approval · APPROVER · 3d", product access as "build: member".
 */
export function formatValue(value: unknown, field?: string): string {
  if (value === null || value === undefined) return "—";
  if (typeof value === "boolean") return value ? "Yes" : "No";
  if (typeof value === "number") return Number.isFinite(value) ? String(value) : "—";
  if (typeof value === "string") return value === "" ? "(empty)" : value;
  if (Array.isArray(value)) {
    if ((field && ACTION_FIELDS.has(field)) || isActionList(value)) return describeActions(value as string[]);
    if (value.length === 0) return "(none)";
    return value
      .map((item) =>
        item !== null && typeof item === "object" ? summarizeObject(item as Record<string, unknown>) : formatValue(item),
      )
      .join(field === "steps" ? " → " : ", ");
  }
  if (typeof value === "object") {
    const record = value as Record<string, unknown>;
    if (Object.keys(record).length === 0) return "(none)";
    return summarizeObject(record);
  }
  return String(value);
}

/** "roleKeys" → "Role keys"; a few model fields get their admin-facing names. */
export function fieldLabel(field: string): string {
  const known: Record<string, string> = {
    actions: "Explicit access",
    inheritedActions: "Inherited access",
    roleKeys: "Roles",
    companyKey: "Company",
    projectAdmin: "Project admin",
    durationDays: "Duration (days)",
    parentKey: "Parent",
    folderPath: "Folder",
    subjectName: "Subject",
    subjectType: "Subject type",
    dataType: "Data type",
  };
  return known[field] ?? humanize(field);
}

// inheritedActions is what Autodesk reported, not what deploys — leave it out of the review table.
const HIDDEN_ENTITY_FIELDS = new Set(["key", "id", "subjectId", "subjectKey", "folderKey", "autodeskId", "inheritedActions"]);

/**
 * Rows for a change's before/after table: `fields` for a modify; for an add or
 * remove, the entity's own properties (ids and keys left out — they differ per
 * project and say nothing to a reviewer).
 */
export function changeFieldRows(change: Change): Array<{ field: string; label: string; before: string; after: string }> {
  if (change.fields && change.fields.length > 0) {
    return change.fields.map((row) => ({
      field: row.field,
      label: fieldLabel(row.field),
      before: formatValue(row.before, row.field),
      after: formatValue(row.after, row.field),
    }));
  }
  const entity = change.op === "remove" ? change.before : change.after;
  if (entity === null || entity === undefined || typeof entity !== "object" || Array.isArray(entity)) {
    return [
      {
        field: "value",
        label: "Value",
        before: formatValue(change.before),
        after: formatValue(change.after),
      },
    ];
  }
  return Object.entries(entity as Record<string, unknown>)
    .filter(([field, value]) => !HIDDEN_ENTITY_FIELDS.has(field) && value !== undefined)
    .map(([field, value]) => ({
      field,
      label: fieldLabel(field),
      before: change.op === "remove" ? formatValue(value, field) : "—",
      after: change.op === "add" ? formatValue(value, field) : "—",
    }));
}

// ---------------------------------------------------------------------------
// Changes
// ---------------------------------------------------------------------------

export type ChangeGroup = {
  group: string;
  domain: Domain;
  changes: Change[];
  counts: { add: number; remove: number; modify: number };
};

/** Changes grouped by `group`, groups in first-appearance order (diffs arrive in domain display order). */
export function groupChanges(changes: Change[]): ChangeGroup[] {
  const groups = new Map<string, ChangeGroup>();
  for (const change of changes) {
    let entry = groups.get(change.group);
    if (!entry) {
      entry = { group: change.group, domain: change.domain, changes: [], counts: { add: 0, remove: 0, modify: 0 } };
      groups.set(change.group, entry);
    }
    entry.changes.push(change);
    entry.counts[change.op] += 1;
  }
  return [...groups.values()];
}

export type ChangeCounts = {
  total: number;
  add: number;
  remove: number;
  modify: number;
  api: number;
  needsValidation: number;
  manual: number;
  highRisk: number;
  irreversible: number;
};

export function changeCounts(changes: Change[]): ChangeCounts {
  const counts: ChangeCounts = {
    total: changes.length,
    add: 0,
    remove: 0,
    modify: 0,
    api: 0,
    needsValidation: 0,
    manual: 0,
    highRisk: 0,
    irreversible: 0,
  };
  for (const change of changes) {
    counts[change.op] += 1;
    if (change.support === "api") counts.api += 1;
    else if (change.support === "needs_validation") counts.needsValidation += 1;
    else counts.manual += 1;
    if (change.risk === "high") counts.highRisk += 1;
    if (!change.reversible) counts.irreversible += 1;
  }
  return counts;
}

// ---------------------------------------------------------------------------
// Key mirrors (keys.ts imports node:crypto; client code cannot)
// ---------------------------------------------------------------------------

/** Same as keys.ts normalizeKey. */
export function normalizeName(value: string): string {
  return value.normalize("NFC").trim().replace(/\s+/g, " ").toLowerCase();
}

/** Same as keys.ts permissionKey. */
export function matrixPermissionKey(folderKeyValue: string, subjectType: SubjectType, subjectKey: string): string {
  return `${folderKeyValue}|${subjectType}|${subjectKey}`;
}

/** Strict ancestors of a folder key, root first: "/a/b/c" → ["/a", "/a/b"]. */
export function ancestorKeys(key: string): string[] {
  const parts = key.split("/").slice(1);
  const out: string[] = [];
  for (let index = 1; index < parts.length; index += 1) out.push("/" + parts.slice(0, index).join("/"));
  return out;
}

function parentKeyOf(key: string): string | null {
  const index = key.lastIndexOf("/");
  return index <= 0 ? null : key.slice(0, index);
}

// ---------------------------------------------------------------------------
// Folder tree and permission matrix
// ---------------------------------------------------------------------------

const collator = new Intl.Collator("en", { numeric: true, sensitivity: "base" });

/**
 * Folders in tree order (parents before children, siblings by name with
 * numeric collation, so "02 WIP" sorts before "10 Archive"). A folder whose
 * parent is not in the list is treated as a root.
 */
export function folderTree(folders: FolderNode[]): Array<{ folder: FolderNode; depth: number }> {
  const byKey = new Map<string, FolderNode>();
  for (const folder of folders) if (!byKey.has(folder.key)) byKey.set(folder.key, folder);
  const children = new Map<string | null, FolderNode[]>();
  for (const folder of byKey.values()) {
    const parent = folder.parentKey && byKey.has(folder.parentKey) && folder.parentKey !== folder.key ? folder.parentKey : null;
    const list = children.get(parent) ?? [];
    list.push(folder);
    children.set(parent, list);
  }
  for (const list of children.values()) list.sort((a, b) => collator.compare(a.name, b.name));

  const out: Array<{ folder: FolderNode; depth: number }> = [];
  const seen = new Set<string>();
  const visit = (parent: string | null, depth: number) => {
    for (const folder of children.get(parent) ?? []) {
      if (seen.has(folder.key)) continue;
      seen.add(folder.key);
      out.push({ folder, depth });
      visit(folder.key, depth + 1);
    }
  };
  visit(null, 0);
  return out;
}

export type MatrixHighlight = "added" | "removed" | "changed";

/** A matrix column. `key` follows FolderPermission.subjectKey (normalised name, or email for USER). */
export type SubjectRef = { type: SubjectType; key: string; name: string };

export type MatrixSubject = SubjectRef & { id: string };

export type MatrixCell = {
  subject: MatrixSubject;
  permissionKey: string;
  /** Explicit actions on this folder; null when the subject has no explicit row here. */
  explicit: PermissionAction[] | null;
  explicitLevel: PermissionLevel | null;
  /** The explicit set matches no named level. */
  custom: boolean;
  /** From ancestors' explicit rows for the same subject, plus what Autodesk reported as inherited. */
  inherited: PermissionAction[];
  inheritedLevel: PermissionLevel | null;
  /** Nearest ancestor path with an explicit grant for the subject. */
  inheritedFrom: string | null;
  highlight: MatrixHighlight | null;
  /** Explicit actions in `before`, when given. */
  before: PermissionAction[] | null;
  beforeLevel: PermissionLevel | null;
};

export type MatrixRow = { folder: FolderNode; depth: number; cells: MatrixCell[] };

export type PermissionMatrixModel = { subjects: MatrixSubject[]; rows: MatrixRow[] };

export type PermissionMatrixInput = {
  folders: FolderNode[];
  permissions: FolderPermission[];
  /** Explicit permissions before the change (e.g. the sandbox baseline). Enables before → after cells. */
  before?: FolderPermission[];
  /** permissionKey → highlight. When omitted and `before` is given, highlights are derived from it. */
  highlight?: Record<string, MatrixHighlight>;
  /** Extra columns to show even without any permission row (e.g. a just-added subject). */
  subjects?: SubjectRef[];
};

export function subjectId(type: SubjectType, key: string): string {
  return `${type}|${key}`;
}

/** Unique subjects across permission lists, ordered roles, companies, groups, users, then by name. */
export function matrixSubjects(lists: FolderPermission[][], extra: SubjectRef[] = []): MatrixSubject[] {
  const byId = new Map<string, MatrixSubject>();
  for (const list of lists) {
    for (const row of list) {
      const id = subjectId(row.subjectType, row.subjectKey);
      if (!byId.has(id)) byId.set(id, { id, type: row.subjectType, key: row.subjectKey, name: row.subjectName });
    }
  }
  for (const subject of extra) {
    const id = subjectId(subject.type, subject.key);
    if (!byId.has(id)) byId.set(id, { ...subject, id });
  }
  return [...byId.values()].sort(
    (a, b) =>
      SUBJECT_TYPE_ORDER.indexOf(a.type) - SUBJECT_TYPE_ORDER.indexOf(b.type) || collator.compare(a.name, b.name),
  );
}

/** Change list → permissionKey highlights (add → added, remove → removed, modify → changed). */
export function permissionHighlights(changes: Change[]): Record<string, MatrixHighlight> {
  const out: Record<string, MatrixHighlight> = {};
  for (const change of changes) {
    if (change.entity !== "permission") continue;
    out[change.key] = change.op === "add" ? "added" : change.op === "remove" ? "removed" : "changed";
  }
  return out;
}

/**
 * The folders × subjects grid. Folders referenced only by permissions (a
 * removed folder in a diff) get synthetic rows so their cells still show.
 */
export function buildPermissionMatrix(input: PermissionMatrixInput): PermissionMatrixModel {
  const folders = [...input.folders];
  const known = new Set(folders.map((folder) => folder.key));
  for (const row of [...input.permissions, ...(input.before ?? [])]) {
    if (known.has(row.folderKey)) continue;
    known.add(row.folderKey);
    const name = row.folderPath.split("/").filter(Boolean).pop() ?? row.folderPath;
    folders.push({ key: row.folderKey, path: row.folderPath, name, parentKey: parentKeyOf(row.folderKey) });
  }

  const current = new Map<string, FolderPermission>();
  for (const row of input.permissions) current.set(matrixPermissionKey(row.folderKey, row.subjectType, row.subjectKey), row);
  const before = input.before ? new Map<string, FolderPermission>() : null;
  if (before && input.before) {
    for (const row of input.before) before.set(matrixPermissionKey(row.folderKey, row.subjectType, row.subjectKey), row);
  }

  const subjects = matrixSubjects(input.before ? [input.permissions, input.before] : [input.permissions], input.subjects);
  const pathByKey = new Map(folders.map((folder) => [folder.key, folder.path]));

  const rows = folderTree(folders).map(({ folder, depth }) => {
    const ancestors = ancestorKeys(folder.key);
    const cells = subjects.map((subject): MatrixCell => {
      const permissionKey = matrixPermissionKey(folder.key, subject.type, subject.key);
      const row = current.get(permissionKey);
      const explicit = row ? normalizeActions(row.actions) : null;

      let inherited: PermissionAction[] = row ? normalizeActions(row.inheritedActions ?? []) : [];
      let inheritedFrom: string | null = null;
      for (const ancestor of ancestors) {
        const grant = current.get(matrixPermissionKey(ancestor, subject.type, subject.key));
        if (!grant) continue;
        inherited = unionActions(inherited, grant.actions);
        inheritedFrom = pathByKey.get(ancestor) ?? grant.folderPath;
      }

      const previous = before?.get(permissionKey);
      const beforeActions = before ? (previous ? normalizeActions(previous.actions) : null) : null;
      let highlight: MatrixHighlight | null = null;
      if (input.highlight) highlight = input.highlight[permissionKey] ?? null;
      else if (before) {
        if (explicit && !beforeActions) highlight = "added";
        else if (!explicit && beforeActions) highlight = "removed";
        else if (explicit && beforeActions && !actionsEqual(explicit, beforeActions)) highlight = "changed";
      }

      return {
        subject,
        permissionKey,
        explicit,
        explicitLevel: explicit ? levelFromActions(explicit) : null,
        custom: explicit ? !isNamedLevel(explicit) : false,
        inherited,
        inheritedLevel: inherited.length > 0 ? levelFromActions(inherited) : null,
        inheritedFrom,
        highlight,
        before: beforeActions,
        beforeLevel: beforeActions ? levelFromActions(beforeActions) : null,
      };
    });
    return { folder, depth, cells };
  });

  return { subjects, rows };
}

// ---------------------------------------------------------------------------
// Access comparison (View As)
// ---------------------------------------------------------------------------

export type AccessChange = "same" | "gained" | "lost" | "changed" | "added" | "removed";

export type AccessRow = {
  key: string;
  path: string;
  depth: number;
  /** Current access; null for a folder that exists only in the comparison. */
  current: FileAccess | null;
  /** Comparison access; null for a new folder, or when no comparison was given. */
  previous: FileAccess | null;
  change: AccessChange;
  gained: PermissionAction[];
  lost: PermissionAction[];
};

/**
 * Rows for an access tree: `files` in order, compared with `compareTo` (the
 * "before"). Folders only in `compareTo` are slotted in after their parent's
 * subtree, marked removed.
 */
export function compareAccessRows(files: FileAccess[], compareTo?: FileAccess[] | null): AccessRow[] {
  const previousByKey = new Map((compareTo ?? []).map((entry) => [entry.folderKey, entry]));
  const rows: AccessRow[] = files.map((entry) => {
    const previous = compareTo ? previousByKey.get(entry.folderKey) ?? null : null;
    if (!compareTo) {
      return { key: entry.folderKey, path: entry.path, depth: entry.depth, current: entry, previous: null, change: "same", gained: [], lost: [] };
    }
    if (!previous) {
      return {
        key: entry.folderKey,
        path: entry.path,
        depth: entry.depth,
        current: entry,
        previous: null,
        change: "added",
        gained: normalizeActions(entry.actions),
        lost: [],
      };
    }
    const { gained, lost } = actionDelta(previous.actions, entry.actions);
    const change: AccessChange =
      gained.length === 0 && lost.length === 0 ? "same" : lost.length === 0 ? "gained" : gained.length === 0 ? "lost" : "changed";
    return { key: entry.folderKey, path: entry.path, depth: entry.depth, current: entry, previous, change, gained, lost };
  });

  if (!compareTo) return rows;
  const currentKeys = new Set(files.map((entry) => entry.folderKey));
  for (const entry of compareTo) {
    if (currentKeys.has(entry.folderKey)) continue;
    const removed: AccessRow = {
      key: entry.folderKey,
      path: entry.path,
      depth: entry.depth,
      current: null,
      previous: entry,
      change: "removed",
      gained: [],
      lost: normalizeActions(entry.actions),
    };
    const parent = parentKeyOf(entry.folderKey);
    const parentIndex = parent ? rows.findIndex((row) => row.key === parent) : -1;
    if (parentIndex < 0) {
      rows.push(removed);
      continue;
    }
    let insertAt = parentIndex + 1;
    while (insertAt < rows.length && rows[insertAt].key.startsWith(parent + "/")) insertAt += 1;
    rows.splice(insertAt, 0, removed);
  }
  return rows;
}

// ---------------------------------------------------------------------------
// Deployments and tests
// ---------------------------------------------------------------------------

export type WaveCounts = {
  total: number;
  verified: number;
  exceptions: number;
  failed: number;
  skipped: number;
  rolledBack: number;
  running: number;
  pending: number;
};

/** Project outcome counts for a wave. Projects without a result yet count as pending. */
export function waveCounts(wave: Pick<Wave, "projectIds" | "results">): WaveCounts {
  const counts: WaveCounts = { total: 0, verified: 0, exceptions: 0, failed: 0, skipped: 0, rolledBack: 0, running: 0, pending: 0 };
  for (const result of wave.results) {
    if (result.status === "verified") counts.verified += 1;
    else if (result.status === "exception") counts.exceptions += 1;
    else if (result.status === "failed") counts.failed += 1;
    else if (result.status === "skipped") counts.skipped += 1;
    else if (result.status === "rolled_back") counts.rolledBack += 1;
    else if (result.status === "running") counts.running += 1;
  }
  counts.total = Math.max(wave.projectIds.length, wave.results.length);
  counts.pending =
    counts.total - counts.verified - counts.exceptions - counts.failed - counts.skipped - counts.rolledBack - counts.running;
  return counts;
}

export function applyCounts(apply: ApplyResult[]): Record<ApplyStatus, number> {
  const counts: Record<ApplyStatus, number> = { applied: 0, noop: 0, manual: 0, skipped: 0, failed: 0 };
  for (const result of apply) counts[result.status] = (counts[result.status] ?? 0) + 1;
  return counts;
}

/** "3 applied · 1 manual step · 1 failed"; "—" when nothing was attempted. */
export function applySummaryText(apply: ApplyResult[]): string {
  if (apply.length === 0) return "—";
  const counts = applyCounts(apply);
  const parts: string[] = [];
  if (counts.applied) parts.push(`${counts.applied} applied`);
  if (counts.noop) parts.push(`${counts.noop} already in place`);
  if (counts.manual) parts.push(plural(counts.manual, "manual step"));
  if (counts.skipped) parts.push(`${counts.skipped} skipped`);
  if (counts.failed) parts.push(`${counts.failed} failed`);
  return parts.join(" · ");
}

export function verificationCounts(checks: VerificationCheck[]): { ok: number; failed: number; total: number } {
  const ok = checks.filter((check) => check.ok).length;
  return { ok, failed: checks.length - ok, total: checks.length };
}

export function summarizeResults(results: TestResult[]): TestSummary {
  const summary: TestSummary = { total: results.length, passed: 0, failed: 0, errored: 0, skipped: 0 };
  for (const result of results) {
    if (result.status === "pass") summary.passed += 1;
    else if (result.status === "fail") summary.failed += 1;
    else if (result.status === "error") summary.errored += 1;
    else summary.skipped += 1;
  }
  return summary;
}

/** "18 of 20 passed · 2 failed"; "No tests" for an empty run. */
export function testSummaryText(summary: TestSummary | null | undefined): string {
  if (!summary || summary.total === 0) return "No tests";
  const parts = [`${summary.passed} of ${summary.total} passed`];
  if (summary.failed) parts.push(`${summary.failed} failed`);
  if (summary.errored) parts.push(`${summary.errored} errored`);
  if (summary.skipped) parts.push(`${summary.skipped} skipped`);
  return parts.join(" · ");
}

/** Tone for a test summary: bad on any failure or error, good when everything ran and passed. */
export function testSummaryTone(summary: TestSummary | null | undefined): Tone {
  if (!summary || summary.total === 0) return "default";
  if (summary.failed > 0 || summary.errored > 0) return "bad";
  return summary.passed > 0 ? "good" : "default";
}

const STATUS_RANK: Record<TestStatus, number> = { fail: 0, error: 1, pass: 2, skipped: 3 };

/** Results grouped by suite in SUITE_ORDER, failures first within each suite (stable). */
export function groupResultsBySuite(results: TestResult[]): Array<{ suite: TestSuite; results: TestResult[]; summary: TestSummary }> {
  const bySuite = new Map<TestSuite, TestResult[]>();
  for (const result of results) {
    const list = bySuite.get(result.suite) ?? [];
    list.push(result);
    bySuite.set(result.suite, list);
  }
  const order = [...SUITE_ORDER, ...[...bySuite.keys()].filter((suite) => !SUITE_ORDER.includes(suite))];
  return order
    .filter((suite) => bySuite.has(suite))
    .map((suite) => {
      const list = (bySuite.get(suite) ?? [])
        .map((result, index) => ({ result, index }))
        .sort((a, b) => (STATUS_RANK[a.result.status] ?? 9) - (STATUS_RANK[b.result.status] ?? 9) || a.index - b.index)
        .map((entry) => entry.result);
      return { suite, results: list, summary: summarizeResults(list) };
    });
}

// ---------------------------------------------------------------------------
// Model statistics
// ---------------------------------------------------------------------------

/** ModelStats fields in display order, with the domains that must be captured for the number to mean anything. */
export const MODEL_STAT_FIELDS: Array<{ key: keyof ModelStats; label: string; domains: Domain[] }> = [
  { key: "folders", label: "Folders", domains: ["folders"] },
  { key: "permissions", label: "Permissions", domains: ["permissions"] },
  { key: "members", label: "Members", domains: ["members"] },
  { key: "roles", label: "Roles", domains: ["roles"] },
  { key: "companies", label: "Companies", domains: ["companies"] },
  { key: "reviewWorkflows", label: "Review workflows", domains: ["reviews"] },
  { key: "submittalManagers", label: "Submittal managers", domains: ["submittals"] },
  { key: "formTemplates", label: "Form templates", domains: ["forms"] },
  { key: "assetCategories", label: "Asset categories", domains: ["assets"] },
  { key: "locations", label: "Locations", domains: ["locations"] },
  { key: "issueTypes", label: "Issue types", domains: ["issues"] },
  { key: "customAttributes", label: "Custom attributes", domains: ["issues", "assets"] },
];
