import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import path from "node:path";
import { normalizeKey, permissionKey } from "@/lib/model/keys";
import { LEVEL_ACTIONS } from "@/lib/model/permissions";
import type {
  Change,
  Deployment,
  FileAccess,
  FolderNode,
  FolderPermission,
  PermissionLevel,
  SubjectType,
  TestResult,
} from "@/lib/model/types";
import {
  NAV_GROUPS,
  STATUS,
  activeNavHref,
  ancestorKeys,
  applySummaryText,
  buildPermissionMatrix,
  changeCounts,
  changeFieldRows,
  compareAccessRows,
  describeActions,
  describeDelta,
  folderTree,
  formatDate,
  formatDateTime,
  formatDuration,
  formatValue,
  groupChanges,
  groupResultsBySuite,
  humanize,
  matrixPermissionKey,
  normalizeName,
  permissionHighlights,
  plural,
  relativeTime,
  statusMeta,
  summarizeResults,
  testSummaryText,
  testSummaryTone,
  verificationCounts,
  waveCounts,
} from "@/components/status";

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

const ROOT = path.resolve(import.meta.dirname, "..");

function folder(pathValue: string): FolderNode {
  const key = pathValue.toLowerCase();
  const index = key.lastIndexOf("/");
  return {
    key,
    path: pathValue,
    name: pathValue.split("/").pop() ?? pathValue,
    parentKey: index <= 0 ? null : key.slice(0, index),
  };
}

function perm(folderPath: string, subjectType: SubjectType, subjectName: string, level: PermissionLevel): FolderPermission {
  const folderKeyValue = folderPath.toLowerCase();
  const subjectKey = normalizeKey(subjectName);
  return {
    key: permissionKey(folderKeyValue, subjectType, subjectKey),
    folderKey: folderKeyValue,
    folderPath,
    subjectType,
    subjectKey,
    subjectName,
    actions: [...LEVEL_ACTIONS[level]],
    inheritedActions: [],
  };
}

const FOLDERS: FolderNode[] = [
  folder("/Project Files"),
  folder("/Project Files/Commercial"),
  folder("/Project Files/Commercial/Contracts"),
  folder("/Project Files/10 Archive"),
  folder("/Project Files/02 WIP"),
  folder("/Plans"),
];

const AFTER: FolderPermission[] = [
  perm("/Project Files", "ROLE", "Project Manager", "MANAGE"),
  perm("/Project Files/Commercial", "ROLE", "Subcontractor", "VIEW"),
  perm("/Project Files/02 WIP", "COMPANY", "Northwind Construction", "VIEW_DOWNLOAD"),
  perm("/Plans", "GROUP", "Everyone", "VIEW_DOWNLOAD"),
  perm("/Project Files/02 WIP", "ROLE", "Architect", "EDIT"),
];

const BEFORE: FolderPermission[] = [
  perm("/Project Files", "ROLE", "Project Manager", "MANAGE"),
  perm("/Project Files/Commercial", "ROLE", "Subcontractor", "VIEW_DOWNLOAD"),
  perm("/Project Files/Commercial", "ROLE", "Estimator", "EDIT"),
  perm("/Project Files/02 WIP", "COMPANY", "Northwind Construction", "VIEW_DOWNLOAD"),
  perm("/Plans", "GROUP", "Everyone", "VIEW_DOWNLOAD"),
  perm("/Project Files/Old Drawings", "ROLE", "Architect", "VIEW"),
];

const CHANGES: Change[] = [
  {
    id: "chg_perm_sub",
    domain: "permissions",
    entity: "permission",
    op: "modify",
    key: "/project files/commercial|ROLE|subcontractor",
    label: "Subcontractor loses Download on /Project Files/Commercial",
    group: "Permissions",
    before: BEFORE[1],
    after: AFTER[1],
    fields: [{ field: "actions", before: LEVEL_ACTIONS.VIEW_DOWNLOAD, after: LEVEL_ACTIONS.VIEW }],
    support: "api",
    reversible: true,
    risk: "high",
  },
  {
    id: "chg_folder_closeout",
    domain: "folders",
    entity: "folder",
    op: "add",
    key: "/project files/05 closeout",
    label: "Folder /Project Files/05 Closeout added",
    group: "Folder structure",
    before: null,
    after: { key: "/project files/05 closeout", path: "/Project Files/05 Closeout", name: "05 Closeout", parentKey: "/project files", id: "urn:x" },
    support: "api",
    reversible: false,
    risk: "low",
  },
  {
    id: "chg_perm_arch",
    domain: "permissions",
    entity: "permission",
    op: "add",
    key: "/project files/02 wip|ROLE|architect",
    label: "Architect gains Edit on /Project Files/02 WIP",
    group: "Permissions",
    before: null,
    after: AFTER[4],
    support: "api",
    reversible: true,
    risk: "medium",
  },
  {
    id: "chg_review",
    domain: "reviews",
    entity: "reviewWorkflow",
    op: "modify",
    key: "drawing approval",
    label: "Drawing Approval adds Owner Representative to step 3",
    group: "Reviews",
    before: null,
    after: null,
    fields: [
      {
        field: "steps",
        before: [{ order: 1, name: "Architect review", type: "REVIEWER", durationDays: 5, candidates: { roles: ["architect"], users: [], companies: [] } }],
        after: [
          { order: 1, name: "Architect review", type: "REVIEWER", durationDays: 7, candidates: { roles: ["architect"], users: [], companies: [] } },
          { order: 3, name: "Owner sign-off", type: "APPROVER", candidates: { roles: ["owner representative"], users: [], companies: [] } },
        ],
      },
    ],
    support: "needs_validation",
    reversible: true,
    risk: "medium",
  },
  {
    id: "chg_perm_est",
    domain: "permissions",
    entity: "permission",
    op: "remove",
    key: "/project files/commercial|ROLE|estimator",
    label: "Estimator loses explicit Edit on /Project Files/Commercial",
    group: "Permissions",
    before: BEFORE[2],
    after: null,
    support: "api",
    reversible: true,
    risk: "medium",
  },
];

function access(pathValue: string, depth: number, level: PermissionLevel, grants: FileAccess["grants"] = []): FileAccess {
  return { folderKey: pathValue.toLowerCase(), path: pathValue, depth, level, actions: [...LEVEL_ACTIONS[level]], grants };
}

const ACCESS_AFTER: FileAccess[] = [
  access("/Project Files", 0, "VIEW", [
    { subjectType: "GROUP", subjectName: "Everyone", fromPath: "/Project Files", inherited: false, actions: ["VIEW", "COLLABORATE"] },
  ]),
  access("/Project Files/Commercial", 1, "VIEW"),
  access("/Project Files/02 WIP", 1, "EDIT"),
  access("/Project Files/05 Closeout", 1, "VIEW"),
  access("/Plans", 0, "VIEW_DOWNLOAD"),
];

const ACCESS_BEFORE: FileAccess[] = [
  access("/Project Files", 0, "VIEW"),
  access("/Project Files/Commercial", 1, "VIEW_DOWNLOAD"),
  access("/Project Files/Commercial/Contracts", 2, "VIEW_DOWNLOAD"),
  access("/Project Files/02 WIP", 1, "VIEW_DOWNLOAD"),
  access("/Plans", 0, "EDIT"),
];

function projectResult(name: string, status: "verified" | "exception" | "failed" | "pending"): Deployment["waves"][number]["results"][number] {
  return {
    projectId: `p-${name}`,
    projectName: name,
    status,
    apply:
      status === "pending"
        ? []
        : [
            { changeId: "chg_perm_sub", label: "Subcontractor loses Download", status: "applied", message: "ok", request: "POST /permissions:batch-update" },
            {
              changeId: "chg_review",
              label: "Drawing Approval step 3",
              status: status === "exception" ? "failed" : "manual",
              message: status === "exception" ? "Folder /Project Files/Design Coordination not found" : "Make this change in Forma",
            },
          ],
    verification:
      status === "pending"
        ? []
        : [
            { changeId: "chg_perm_sub", label: "Subcontractor on Commercial", ok: true, expected: "View", actual: "View" },
            { changeId: "chg_review", label: "Drawing Approval", ok: status !== "exception", expected: "3 steps", actual: status === "exception" ? "2 steps" : "3 steps" },
          ],
    testSummary: status === "pending" ? undefined : { total: 4, passed: status === "exception" ? 3 : 4, failed: status === "exception" ? 1 : 0, errored: 0, skipped: 0 },
    testRunId: status === "pending" ? undefined : "2026.10.01.04",
    message: status === "exception" ? "1 change failed" : "",
    completedAt: status === "pending" ? undefined : "2026-10-01T10:00:00.000Z",
  };
}

const DEPLOYMENT: Deployment = {
  id: "DEP-0007",
  packageId: "CP-0024",
  packageTitle: "2027 Standard Project Permissions",
  packageHash: "abc",
  status: "paused",
  policy: { maxExceptionsPerWave: 2, haltOnFailure: false, requireManualPromotion: true },
  createdAt: "2026-09-20T10:00:00.000Z",
  createdBy: "Demo Hub Admin",
  waves: [
    { index: 0, name: "Sandbox", kind: "sandbox", projectIds: ["sbx"], status: "passed", results: [projectResult("Sandbox model", "verified")] },
    {
      index: 1,
      name: "Pilot projects",
      kind: "pilot",
      projectIds: ["a", "b"],
      status: "passed",
      results: [projectResult("Harbor Point Tower", "verified"), projectResult("Riverside Medical Center", "verified")],
    },
    {
      index: 2,
      name: "Wave 1",
      kind: "wave",
      projectIds: ["c", "d", "e"],
      status: "passed_with_exceptions",
      results: [projectResult("Cedar Ridge Elementary", "exception"), projectResult("Elm Street Lofts", "verified"), projectResult("Fir Court", "verified")],
    },
    { index: 3, name: "Enterprise rollout", kind: "enterprise", projectIds: ["f", "g", "h", "i"], status: "paused", results: [] },
  ],
};

function result(name: string, suite: TestResult["suite"], status: TestResult["status"], extra: Partial<TestResult> = {}): TestResult {
  return { testId: `t-${name}`, testName: name, suite, severity: "major", status, message: `${name}: ${status}`, ...extra };
}

const RESULTS: TestResult[] = [
  result("Classification system exists", "integration", "pass"),
  result("Owner Viewer never sees Commercial", "permissions", "pass"),
  result("Subcontractor PM can upload to Trade Partners", "permissions", "fail", {
    severity: "blocker",
    expected: "at least View + Download + Upload",
    actual: "View + Download",
    evidence: ["ROLE Subcontractor VIEW_DOWNLOAD on /Project Files/Trade Partners", "GROUP Everyone VIEW on /Project Files"],
  }),
  result("ExecutiveTakeoff.pbix expects classification1_id", "integration", "fail"),
  result("No user-level folder permissions", "governance", "skipped"),
];

// ---------------------------------------------------------------------------
// Pure helpers (status.ts)
// ---------------------------------------------------------------------------

test("navigation lists the 5 groups and every item from ARCHITECTURE.md › UI", () => {
  assert.deepEqual(
    NAV_GROUPS.map((group) => group.label),
    ["Overview", "Build", "Test", "Release", "Admin"],
  );
  const items = NAV_GROUPS.flatMap((group) => group.items.map((item) => `${item.label} ${item.href}`));
  assert.deepEqual(items, [
    "Change Lab home /",
    "Sandboxes /sandboxes",
    "Create from project /sandboxes/new?from=project",
    "Create from template /sandboxes/new?from=template",
    "Configuration snapshots /snapshots",
    "Change explorer /changes",
    "Test personas /personas",
    "Permission simulation /simulate",
    "Regression tests /tests/regression",
    "Workflow tests /tests/workflow",
    "Integration tests /tests/integration",
    "Test library /tests/library",
    "Change packages /packages",
    "Approvals /approvals",
    "Pilot projects /pilots",
    "Release waves /waves",
    "Deployment monitor /deployments",
    "Post-release validation /validation",
    "Rollback /rollback",
    "Release history /history",
    "Settings & connection /settings",
  ]);
});

test("activeNavHref picks the longest matching route and honours ?from=", () => {
  assert.equal(activeNavHref("/", ""), "/");
  assert.equal(activeNavHref("/sandboxes", ""), "/sandboxes");
  assert.equal(activeNavHref("/sandboxes/sbx_123", ""), "/sandboxes");
  assert.equal(activeNavHref("/sandboxes/new", "from=template"), "/sandboxes/new?from=template");
  assert.equal(activeNavHref("/sandboxes/new", "from=project"), "/sandboxes/new?from=project");
  assert.equal(activeNavHref("/sandboxes/new", ""), "/sandboxes/new?from=project");
  assert.equal(activeNavHref("/packages/CP-0024", "tab=changes"), "/packages");
  assert.equal(activeNavHref("/tests/regression/t1", null), "/tests/regression");
  assert.equal(activeNavHref("/testsuite", ""), null, "prefix must end at a path segment");
  assert.equal(activeNavHref("/nowhere", ""), null);
  assert.equal(activeNavHref(null), null);
});

test("statusMeta covers the unions and falls back for unknown values", () => {
  assert.equal(statusMeta("wave", "passed_with_exceptions").tone, "warn");
  assert.equal(statusMeta("project", "verified").tone, "good");
  assert.equal(statusMeta("project", "failed").tone, "bad");
  assert.equal(statusMeta("support", "manual").label, "Manual");
  assert.ok(statusMeta("support", "needs_validation").hint);
  assert.equal(statusMeta("deployment", "paused").label, "Paused");
  assert.deepEqual(statusMeta("package", "some_new_state"), { label: "Some new state", tone: "default" });
  assert.equal(statusMeta("test", undefined).label, "—");
  for (const [kind, table] of Object.entries(STATUS)) {
    for (const [value, meta] of Object.entries(table)) {
      assert.ok(meta.label.length > 0, `${kind}.${value} has a label`);
    }
  }
});

test("formatters are UTC and deterministic", () => {
  assert.equal(formatDate("2026-10-01T23:30:00.000Z"), "2026-10-01");
  assert.equal(formatDateTime("2026-10-01T14:05:59.000Z"), "2026-10-01 14:05Z");
  assert.equal(formatDateTime(null), "—");
  assert.equal(formatDate("not a date"), "not a date");
  const now = Date.parse("2026-10-01T12:00:00.000Z");
  assert.equal(relativeTime("2026-10-01T11:59:50.000Z", now), "just now");
  assert.equal(relativeTime("2026-10-01T11:55:00.000Z", now), "5m ago");
  assert.equal(relativeTime("2026-10-01T09:00:00.000Z", now), "3h ago");
  assert.equal(relativeTime("2026-09-28T12:00:00.000Z", now), "3d ago");
  assert.equal(relativeTime("2026-10-01T12:10:00.000Z", now), "in 10m");
  assert.equal(relativeTime("2026-01-01T00:00:00.000Z", now), "2026-01-01");
  assert.equal(relativeTime(undefined, now), "never");
  assert.equal(formatDuration(850), "850ms");
  assert.equal(formatDuration(4200), "4.2s");
  assert.equal(formatDuration(185_000), "3m 05s");
  assert.equal(formatDuration(3_840_000), "1h 04m");
  assert.equal(plural(1, "project"), "1 project");
  assert.equal(plural(1200, "project"), "1,200 projects");
  assert.equal(plural(2, "policy", "policies"), "2 policies");
  assert.equal(humanize("passed_with_exceptions"), "Passed with exceptions");
  assert.equal(humanize("roleKeys"), "Role keys");
});

test("action sets read as Docs levels", () => {
  assert.equal(describeActions(LEVEL_ACTIONS.VIEW_DOWNLOAD), "View + Download");
  assert.equal(describeActions([]), "No access");
  assert.equal(describeActions(["VIEW", "PUBLISH"]), "View + Upload (custom)");
  assert.equal(describeDelta(LEVEL_ACTIONS.VIEW_DOWNLOAD, LEVEL_ACTIONS.VIEW), "loses Download");
  assert.equal(describeDelta(LEVEL_ACTIONS.VIEW_DOWNLOAD_UPLOAD, LEVEL_ACTIONS.EDIT), "gains Edit");
  assert.equal(describeDelta(LEVEL_ACTIONS.VIEW_DOWNLOAD, LEVEL_ACTIONS.UPLOAD_ONLY), "View + Download → Upload only");
  assert.equal(describeDelta(LEVEL_ACTIONS.EDIT, LEVEL_ACTIONS.EDIT), "unchanged");
});

test("formatValue summarises the model's shapes", () => {
  assert.equal(formatValue(LEVEL_ACTIONS.EDIT, "actions"), "Edit");
  assert.equal(formatValue(["architect", "bim manager"]), "architect, bim manager");
  assert.equal(formatValue([]), "(none)");
  assert.equal(formatValue(true), "Yes");
  assert.equal(formatValue(null), "—");
  assert.equal(formatValue([{ key: "build", access: "member" }]), "build: member");
  assert.equal(
    formatValue([{ order: 2, name: "PM approval", type: "APPROVER", durationDays: 3 }], "steps"),
    "2. PM approval · APPROVER · 3d",
  );
  assert.equal(formatValue({ roles: ["architect"], users: [], companies: [] }), "roles: architect");
});

test("changeFieldRows: fields for a modify, entity properties for an add (ids hidden)", () => {
  const modify = changeFieldRows(CHANGES[0]);
  assert.deepEqual(modify, [{ field: "actions", label: "Explicit access", before: "View + Download", after: "View" }]);
  const add = changeFieldRows(CHANGES[1]);
  assert.deepEqual(
    add.map((row) => row.field),
    ["path", "name", "parentKey"],
  );
  assert.equal(add[0].after, "/Project Files/05 Closeout");
  assert.equal(add[0].before, "—");
  const remove = changeFieldRows(CHANGES[4]);
  assert.ok(remove.some((row) => row.field === "actions" && row.before === "Edit" && row.after === "—"));
});

test("groupChanges keeps first-appearance order and counts ops", () => {
  const groups = groupChanges(CHANGES);
  assert.deepEqual(
    groups.map((group) => group.group),
    ["Permissions", "Folder structure", "Reviews"],
  );
  assert.deepEqual(groups[0].counts, { add: 1, remove: 1, modify: 1 });
  const counts = changeCounts(CHANGES);
  assert.equal(counts.total, 5);
  assert.equal(counts.needsValidation, 1);
  assert.equal(counts.highRisk, 1);
  assert.equal(counts.irreversible, 1);
});

test("key mirrors match keys.ts (status.ts cannot import node:crypto)", () => {
  for (const value of ["Project Manager", "  project   MANAGER ", "Café", "Owner Representative"]) {
    assert.equal(normalizeName(value), normalizeKey(value));
  }
  assert.equal(
    matrixPermissionKey("/project files", "ROLE", "architect"),
    permissionKey("/project files", "ROLE", "architect"),
  );
  assert.deepEqual(ancestorKeys("/a/b/c"), ["/a", "/a/b"]);
  assert.deepEqual(ancestorKeys("/a"), []);
});

test("folderTree: parents first, siblings by numeric name, orphans become roots", () => {
  const tree = folderTree([...FOLDERS, folder("/Missing/Child")]);
  assert.deepEqual(
    tree.map((entry) => `${entry.depth}:${entry.folder.path}`),
    [
      "0:/Missing/Child",
      "0:/Plans",
      "0:/Project Files",
      "1:/Project Files/02 WIP",
      "1:/Project Files/10 Archive",
      "1:/Project Files/Commercial",
      "2:/Project Files/Commercial/Contracts",
    ],
  );
});

test("buildPermissionMatrix: explicit, inherited, derived highlights and removed folders", () => {
  const model = buildPermissionMatrix({ folders: FOLDERS, permissions: AFTER, before: BEFORE });
  assert.deepEqual(
    model.subjects.map((subject) => `${subject.type}:${subject.name}`),
    [
      "ROLE:Architect",
      "ROLE:Estimator",
      "ROLE:Project Manager",
      "ROLE:Subcontractor",
      "COMPANY:Northwind Construction",
      "GROUP:Everyone",
    ],
  );
  const row = (pathValue: string) => {
    const found = model.rows.find((entry) => entry.folder.path === pathValue);
    assert.ok(found, `row ${pathValue}`);
    return found;
  };
  const cell = (pathValue: string, name: string) => {
    const found = row(pathValue).cells.find((entry) => entry.subject.name === name);
    assert.ok(found, `cell ${pathValue} × ${name}`);
    return found;
  };

  assert.equal(cell("/Project Files", "Project Manager").explicitLevel, "MANAGE");
  const inherited = cell("/Project Files/Commercial/Contracts", "Project Manager");
  assert.equal(inherited.explicit, null);
  assert.equal(inherited.inheritedLevel, "MANAGE");
  assert.equal(inherited.inheritedFrom, "/Project Files");

  const sub = cell("/Project Files/Commercial", "Subcontractor");
  assert.equal(sub.highlight, "changed");
  assert.equal(sub.beforeLevel, "VIEW_DOWNLOAD");
  assert.equal(sub.explicitLevel, "VIEW");
  // Commercial's Subcontractor grant is inherited (View) by Contracts.
  assert.equal(cell("/Project Files/Commercial/Contracts", "Subcontractor").inheritedLevel, "VIEW");

  assert.equal(cell("/Project Files/Commercial", "Estimator").highlight, "removed");
  assert.equal(cell("/Project Files/02 WIP", "Architect").highlight, "added");
  assert.equal(cell("/Plans", "Everyone").highlight, null);

  // A folder only the "before" knows about still gets a row, under its parent.
  const old = row("/Project Files/Old Drawings");
  assert.equal(old.depth, 1);
  assert.equal(old.cells.find((entry) => entry.subject.name === "Architect")?.highlight, "removed");

  // Explicit highlight map wins over derivation.
  const explicit = buildPermissionMatrix({
    folders: FOLDERS,
    permissions: AFTER,
    before: BEFORE,
    highlight: permissionHighlights(CHANGES),
  });
  const plans = explicit.rows.find((entry) => entry.folder.path === "/Plans");
  assert.equal(plans?.cells.find((entry) => entry.subject.name === "Everyone")?.highlight, null);
  const oldRow = explicit.rows.find((entry) => entry.folder.path === "/Project Files/Old Drawings");
  assert.equal(oldRow?.cells.find((entry) => entry.subject.name === "Architect")?.highlight, null);

  // Extra subject columns appear even without permission rows.
  const withExtra = buildPermissionMatrix({
    folders: FOLDERS,
    permissions: AFTER,
    subjects: [{ type: "ROLE", key: "estimator", name: "Estimator" }],
  });
  assert.ok(withExtra.subjects.some((subject) => subject.key === "estimator"));
});

test("permissionHighlights maps permission ops", () => {
  assert.deepEqual(permissionHighlights(CHANGES), {
    "/project files/commercial|ROLE|subcontractor": "changed",
    "/project files/02 wip|ROLE|architect": "added",
    "/project files/commercial|ROLE|estimator": "removed",
  });
});

test("compareAccessRows classifies changes and slots removed folders under their parent", () => {
  const rows = compareAccessRows(ACCESS_AFTER, ACCESS_BEFORE);
  assert.deepEqual(
    rows.map((row) => `${row.path}:${row.change}`),
    [
      "/Project Files:same",
      "/Project Files/Commercial:lost",
      "/Project Files/Commercial/Contracts:removed",
      "/Project Files/02 WIP:gained",
      "/Project Files/05 Closeout:added",
      "/Plans:lost",
    ],
  );
  assert.deepEqual(rows[1].lost, ["DOWNLOAD"]);
  assert.deepEqual(rows[3].gained, ["PUBLISH_MARKUP", "PUBLISH", "EDIT"]);
  assert.equal(compareAccessRows(ACCESS_AFTER).every((row) => row.change === "same"), true);
});

test("wave and test summaries", () => {
  const wave1 = waveCounts(DEPLOYMENT.waves[2]);
  assert.deepEqual(wave1, { total: 3, verified: 2, exceptions: 1, failed: 0, skipped: 0, rolledBack: 0, running: 0, pending: 0 });
  const enterprise = waveCounts(DEPLOYMENT.waves[3]);
  assert.equal(enterprise.pending, 4);
  assert.equal(applySummaryText(DEPLOYMENT.waves[2].results[0].apply), "1 applied · 1 failed");
  assert.equal(applySummaryText(DEPLOYMENT.waves[1].results[0].apply), "1 applied · 1 manual step");
  assert.equal(applySummaryText([]), "—");
  assert.deepEqual(verificationCounts(DEPLOYMENT.waves[2].results[0].verification), { ok: 1, failed: 1, total: 2 });

  const summary = summarizeResults(RESULTS);
  assert.deepEqual(summary, { total: 5, passed: 2, failed: 2, errored: 0, skipped: 1 });
  assert.equal(testSummaryText(summary), "2 of 5 passed · 2 failed · 1 skipped");
  assert.equal(testSummaryTone(summary), "bad");
  assert.equal(testSummaryText(undefined), "No tests");

  const groups = groupResultsBySuite(RESULTS);
  assert.deepEqual(
    groups.map((group) => group.suite),
    ["permissions", "integration", "governance"],
  );
  assert.equal(groups[0].results[0].status, "fail", "failures first");
  assert.equal(groups[1].results[0].testName, "ExecutiveTakeoff.pbix expects classification1_id");
});

// ---------------------------------------------------------------------------
// Rendering (.tsx) in a child process
// ---------------------------------------------------------------------------

/**
 * Node's type stripping cannot run JSX, and this runner uses the react-server
 * condition (where react-dom/server is unavailable). So the components render
 * in a child Node without that condition, with a load hook that transpiles
 * .tsx through the project's TypeScript, and stubs for next/link,
 * next/navigation and next/image (they need a running Next router).
 */
const HOOK = `
import { createRequire, registerHooks } from "node:module";
import { readFileSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";
const require = createRequire(pathToFileURL(process.cwd() + "/").href);
const ts = require("typescript");
const reactUrl = pathToFileURL(require.resolve("react")).href;
const stub = (code) => "data:text/javascript," + encodeURIComponent(code);
const STUBS = {
  "next/link": stub("import React from " + JSON.stringify(reactUrl) + "; export default function Link({ href, children, prefetch, scroll, replace, ...rest }) { return React.createElement('a', { ...rest, href: typeof href === 'string' ? href : String((href && href.pathname) || '') }, children); }"),
  "next/navigation": stub("export function usePathname() { return globalThis.__TEST_PATHNAME ?? '/'; } export function useSearchParams() { return new URLSearchParams(globalThis.__TEST_SEARCH ?? ''); } export function useRouter() { return { refresh() {}, push() {}, replace() {} }; } export function unstable_rethrow(error) { if (error && typeof error.digest === 'string' && error.digest.startsWith('NEXT_')) throw error; }"),
  "next/image": stub("import React from " + JSON.stringify(reactUrl) + "; export default function Image({ priority, preload, ...props }) { return React.createElement('img', props); }"),
  "server-only": stub(""),
};
// The root layout's server-only dependencies, replaced only when layout.tsx imports them.
const LAYOUT_STUBS = {
  "@/lib/context": stub("export const WORKSPACE_COOKIE = 'change_lab_workspace'; export async function getRequestContext() { const r = globalThis.__TEST_REQUEST; if (r instanceof Error) throw r; return r; }"),
  "@/lib/env": stub("export function configProblems() { return globalThis.__TEST_PROBLEMS ?? []; }"),
  "next/headers": stub("export async function cookies() { const jar = globalThis.__TEST_COOKIES ?? {}; return { get: (name) => (name in jar ? { name, value: jar[name] } : undefined) }; }"),
  "./actions": stub("export async function signOut() {} export async function switchWorkspace() {}"),
  "./globals.css": stub(""),
};
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (Object.hasOwn(STUBS, specifier)) return { url: STUBS[specifier], shortCircuit: true };
    if (context.parentURL && context.parentURL.endsWith("/src/app/layout.tsx") && Object.hasOwn(LAYOUT_STUBS, specifier)) {
      return { url: LAYOUT_STUBS[specifier], shortCircuit: true };
    }
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    if (url.startsWith("file:") && url.endsWith(".tsx")) {
      const fileName = fileURLToPath(url);
      const out = ts.transpileModule(readFileSync(fileName, "utf8"), {
        fileName,
        compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
      });
      return { format: "module", source: out.outputText, shortCircuit: true };
    }
    return nextLoad(url, context);
  },
});
`;

const FIXTURES = { FOLDERS, AFTER, BEFORE, CHANGES, ACCESS_AFTER, ACCESS_BEFORE, DEPLOYMENT, RESULTS };

const SCRIPT = `
import { renderToStaticMarkup } from "react-dom/server";
import { createElement as h } from "react";
const F = ${JSON.stringify(FIXTURES)};
const ui = await import("@/components/ui");
const { DiffList } = await import("@/components/DiffList");
const { PermissionMatrix, EditablePermissionMatrix } = await import("@/components/PermissionMatrix");
const { AccessTree } = await import("@/components/AccessTree");
const { WaveTimeline, ProjectResultsTable } = await import("@/components/WaveTimeline");
const { TestResultsTable, TestSummaryBar } = await import("@/components/TestResultsTable");
const { LifecycleStepper } = await import("@/components/LifecycleStepper");
const { ModelSummary } = await import("@/components/ModelSummary");
const gate = await import("@/components/Gate");
const confirm = await import("@/components/ConfirmAction");
const { Nav } = await import("@/components/Nav");
const { emptyModel } = await import("@/lib/model/model");
const ErrorPage = (await import("@/app/error")).default;
const NotFound = (await import("@/app/not-found")).default;
const Loading = (await import("@/app/loading")).default;

const out = {};
function render(name, element, pathname = "/", search = "") {
  globalThis.__TEST_PATHNAME = pathname;
  globalThis.__TEST_SEARCH = search;
  try { out[name] = { html: renderToStaticMarkup(element) }; }
  catch (error) { out[name] = { error: String((error && error.stack) || error) }; }
}
const noop = async () => ({ ok: true });

render("statusPill", h(ui.StatusPill, { kind: "wave", value: "passed_with_exceptions" }));
render("support", h("div", null, h(ui.SupportBadge, { support: "api" }), h(ui.SupportBadge, { support: "needs_validation" }), h(ui.SupportBadge, { support: "manual" }), h(ui.SupportLegend)));
render("risk", h("div", null, h(ui.RiskBadge, { risk: "low", hideLow: true }), h(ui.RiskBadge, { risk: "high" })));
render("domains", h(ui.DomainChips, { domains: ["permissions", "folders"], showMissing: true }));
render("pageHeader", h(ui.PageHeader, { title: "Change packages", subtitle: "Sub", breadcrumbs: [{ label: "Release", href: "/packages" }, { label: "CP-0024" }], actions: h(ui.LinkButton, { href: "/packages/new", variant: "primary" }, "New package") }));
render("tabs", h(ui.Tabs, { tabs: [{ id: "changes", label: "Changes", count: 12 }, { id: "tests", label: "Tests" }], active: "tests", basePath: "/packages/CP-0024", query: { wave: "2", tab: "ignored" } }));
render("links", h("div", null,
  h(ui.LinkButton, { href: "/api/aps/login", variant: "primary" }, "Sign in"),
  h(ui.LinkButton, { href: "?workspace=demo" }, "Demo"),
  h(ui.LinkButton, { href: "/sandboxes", disabled: true }, "Disabled"),
  h(ui.Button, { variant: "danger", size: "sm", type: "submit" }, "Delete"),
  h(ui.TextLink, { href: "/history" }, "History")));
render("table", h(ui.Table, { caption: "Projects" }, h(ui.THead, null, h(ui.TH, null, "Project"), h(ui.TH, { align: "right" }, "Members")), h(ui.TBody, null, h(ui.TR, { tone: "bad" }, h(ui.TD, null, "Harbor Point"), h(ui.TD, { align: "right" }, "34")))));
render("misc", h("div", null,
  h(ui.Card, { title: "Card", subtitle: "sub", action: h("span", null, "act"), footer: "foot" }, "body"),
  h(ui.Stat, { label: "Projects", value: 1234, hint: "hint", tone: "bad", href: "/pilots" }),
  h(ui.EmptyState, { title: "Nothing", action: h("span", null, "go") }, "explain"),
  h(ui.BarList, { items: [{ key: "a", label: "A", count: 3 }, { key: "b", label: "B", count: 1, href: "/x" }] }),
  h(ui.KeyValue, { items: [{ label: "Hash", value: h(ui.Mono, null, "abc") }], columns: 3 }),
  h(ui.Code, null, "FORMA_HUB_ID"),
  h(ui.CodeBlock, null, "{}"),
  h(ui.ProgressBar, { value: 3, max: 4, label: "Progress", showValue: true }),
  h(ui.Meter, { segments: [{ value: 2, tone: "good", label: "verified" }, { value: 1, tone: "warn", label: "exceptions" }], total: 4, label: "Wave" }),
  h(ui.Section, { title: "Section", id: "s1", description: "desc" }, "content"),
  h(ui.Callout, { tone: "danger", title: "Careful" }, "text"),
  h(ui.Disclosure, { summary: "More" }, "hidden"),
  h(ui.Chip, null, "chip"),
  h(ui.StatusIcon, { tone: "bad", label: "Fail" }),
  h(ui.Time, { value: "2026-10-01T14:05:00.000Z" }),
  h(ui.Field, { label: "Name", htmlFor: "n", hint: "hint" }, h(ui.Input, { id: "n", name: "name" })),
  h(ui.Select, { name: "s", defaultValue: "b" }, h("option", { value: "a" }, "A"), h("option", { value: "b" }, "B")),
  h(ui.Textarea, { name: "t" }),
  h(ui.Checkbox, { name: "c", label: "Check", hint: "h" })));
render("diffAll", h(DiffList, { changes: F.CHANGES, selectable: true }));
render("diffSome", h(DiffList, { changes: F.CHANGES, selectable: true, selectedIds: ["chg_review"], name: "pick", disabledIds: ["chg_perm_est"] }));
render("diffCompact", h(DiffList, { changes: F.CHANGES, compact: true }));
render("diffEmpty", h(DiffList, { changes: [], emptyLabel: "No changes in this sandbox." }));
render("matrix", h(PermissionMatrix, { folders: F.FOLDERS, permissions: F.AFTER, before: F.BEFORE }));
render("matrixEdit", h(EditablePermissionMatrix, { folders: F.FOLDERS, permissions: F.AFTER, onSetLevel: noop, hidden: { sandboxId: "sbx_1" }, roles: [{ name: "Estimator" }, { name: "Architect", key: "architect" }], companies: [{ name: "Fabrikam Architects" }] }));
render("access", h(AccessTree, { files: F.ACCESS_AFTER, compareTo: F.ACCESS_BEFORE, beforeLabel: "Baseline", afterLabel: "Sandbox" }));
render("accessChanged", h(AccessTree, { files: F.ACCESS_AFTER, compareTo: F.ACCESS_BEFORE, onlyChanged: true }));
render("accessPlain", h(AccessTree, { files: F.ACCESS_AFTER }));
render("waves", h(WaveTimeline, { deployment: F.DEPLOYMENT, waveHref: (stage, i) => "/deployments/DEP-0007?wave=" + i }));
render("wavesHome", h(WaveTimeline, { stages: [{ name: "Pilot projects", status: "passed", verified: 2, exceptions: 0, failed: 0, total: 2 }], compact: true }));
render("results", h(ProjectResultsTable, { results: F.DEPLOYMENT.waves[2].results, projectHref: (r) => "/projects/" + r.projectId, testRunHref: (id) => "/tests/runs/" + id, actions: (r) => h("button", null, "Accept " + r.projectName) }));
render("tests", h(TestResultsTable, { results: F.RESULTS, testHref: (id) => "/tests/regression/" + id }));
render("testsFailing", h(TestResultsTable, { results: F.RESULTS.filter((r) => r.status === "pass"), hidePassed: true }));
render("testsFlat", h(TestResultsTable, { results: F.RESULTS, groupBySuite: false }));
render("summaryBar", h(TestSummaryBar, { summary: { total: 5, passed: 2, failed: 2, errored: 0, skipped: 1 } }));
render("lifecycle", h(LifecycleStepper, { current: "Approve", stages: [{ stage: "Sandbox", count: 2, label: "active sandboxes", href: "/sandboxes" }], showRollback: true }));
render("lifecycleIdle", h(LifecycleStepper, {}));
const model = emptyModel({ kind: "project", workspace: "demo", projectName: "Harbor Point Tower" }, ["folders", "permissions", "members"], "2026-10-01T10:00:00.000Z");
model.folders = F.FOLDERS; model.permissions = F.AFTER; model.warnings = ["Folder walk truncated at 400 folders"];
render("model", h(ModelSummary, { model, showMissingDomains: true }));
render("modelStats", h(ModelSummary, { stats: { companies: 8, roles: 12, members: 30, folders: 22, permissions: 40, reviewWorkflows: 3, submittalManagers: 1, formTemplates: 5, assetCategories: 6, locations: 9, issueTypes: 5, customAttributes: 4 }, domains: ["companies", "roles"], compact: true }));
render("signIn", h(gate.SignInRequired, {}));
render("setup", h(gate.SetupRequired, { problems: ["APS_CLIENT_ID is not set", "FORMA_HUB_ID is not set"] }));
render("gateProblems", h(gate.WorkspaceGate, { configProblems: ["APS_CLIENT_ID is not set"] }));
render("gateSignIn", h(gate.WorkspaceGate, { configProblems: [] }));
render("liveNotice", h(gate.LiveWriteNotice, { action: "Starting Wave 1", projects: 20 }));
render("demoNotice", h(gate.LiveWriteNotice, { workspace: "demo", action: "Starting Wave 1", projects: 1 }));
render("confirm", h(confirm.ConfirmAction, { action: noop, phrase: "DEP-0007", warning: "Writes to 24 projects.", submitLabel: "Start wave", hidden: { deploymentId: "DEP-0007", waveIndex: 3 } }));
render("actionForm", h(confirm.ActionForm, { action: noop, submitLabel: "Run tests", hidden: { sandboxId: "sbx_1" } }, h("input", { name: "x" })));
render("submit", h("form", null, h(confirm.SubmitButton, { pendingLabel: "Saving…" }, "Save")));
render("autoSelect", h("form", null, h(confirm.AutoSubmitSelect, { name: "suite", defaultValue: "b" }, h("option", { value: "a" }, "A"), h("option", { value: "b" }, "B"))));
render("message", h(confirm.ActionMessage, { result: { ok: false, message: "Role 'Subcontractor' does not exist in this project" } }));
render("navTemplate", h(Nav, {}), "/sandboxes/new", "from=template");
render("navPackage", h(Nav, { badges: { "/approvals": 2 } }), "/packages/CP-0024", "");
render("error", h(ErrorPage, { error: Object.assign(new Error("ensureDemoSeeded: not implemented"), { digest: "123abc" }), reset() {} }));
render("notFound", h(NotFound));
render("loading", h(Loading));

const RootLayout = (await import("@/app/layout")).default;
async function renderLayout(name, request, cookies = {}) {
  globalThis.__TEST_REQUEST = request;
  globalThis.__TEST_COOKIES = cookies;
  globalThis.__TEST_PROBLEMS = request instanceof Error ? [] : request.configProblems;
  try { render(name, await RootLayout({ children: h("p", null, "PAGE CONTENT") }), "/approvals", ""); }
  catch (error) { out[name] = { error: String((error && error.stack) || error) }; }
}
await renderLayout("layoutDemo", { workspace: "demo", session: null, configProblems: [], ctx: { source: { label: "Northwind Builders (Demo)" } } });
await renderLayout("layoutLive", { workspace: "live", session: { userName: "Jordan Lee", userEmail: "jordan.lee@fabrikam.example", hubName: "Fabrikam Hub" }, configProblems: [], ctx: { source: { label: "Fabrikam Hub" } } });
await renderLayout("layoutLiveSignedOut", { workspace: "live", session: null, configProblems: [], ctx: null });
await renderLayout("layoutProblems", { workspace: "live", session: null, configProblems: ["APS_CLIENT_ID is not set"], ctx: null });
await renderLayout("layoutError", new Error("createDemoSource: not implemented"), { change_lab_workspace: "live" });
process.stdout.write("\\n@@RESULT@@" + JSON.stringify(out));
`;

type Rendered = Record<string, { html?: string; error?: string }>;

let cached: { out: Rendered; stderr: string } | null = null;

function renderAll(): { out: Rendered; stderr: string } {
  if (cached) return cached;
  const child = spawnSync(
    process.execPath,
    [
      "--import",
      "./scripts/resolve-ts.mjs",
      "--import",
      "data:text/javascript," + encodeURIComponent(HOOK),
      "--disable-warning=MODULE_TYPELESS_PACKAGE_JSON",
      "--disable-warning=ExperimentalWarning",
      "--input-type=module",
      "--eval",
      SCRIPT,
    ],
    { cwd: ROOT, encoding: "utf8", maxBuffer: 64 * 1024 * 1024, env: { ...process.env, NODE_ENV: "development" } },
  );
  const marker = child.stdout.lastIndexOf("@@RESULT@@");
  assert.ok(marker >= 0, `render harness failed (exit ${child.status}):\n${child.stderr}\n${child.stdout}`);
  cached = { out: JSON.parse(child.stdout.slice(marker + "@@RESULT@@".length)) as Rendered, stderr: child.stderr };
  // COMPONENTS_RENDER_DUMP=/tmp/x.json writes every rendered fixture, for eyeballing markup.
  if (process.env.COMPONENTS_RENDER_DUMP) writeFileSync(process.env.COMPONENTS_RENDER_DUMP, JSON.stringify(cached.out, null, 2));
  return cached;
}

function html(name: string): string {
  const entry = renderAll().out[name];
  assert.ok(entry, `no render for ${name}`);
  assert.equal(entry.error, undefined, `${name} threw:\n${entry.error}`);
  return entry.html ?? "";
}

function count(haystack: string, needle: string | RegExp): number {
  return needle instanceof RegExp
    ? (haystack.match(new RegExp(needle.source, needle.flags.includes("g") ? needle.flags : needle.flags + "g")) ?? []).length
    : haystack.split(needle).length - 1;
}

test("every component renders without throwing or React warnings", () => {
  const { out, stderr } = renderAll();
  for (const [name, entry] of Object.entries(out)) {
    assert.equal(entry.error, undefined, `${name} threw:\n${entry.error}`);
  }
  assert.doesNotMatch(stderr, /unique "key"|Warning:|validateDOMNesting|cannot be a (child|descendant)/i, stderr);
});

test("ui primitives: status pill, support badges, tabs, link buttons", () => {
  const pill = html("statusPill");
  assert.match(pill, /Passed with exceptions/);
  assert.match(pill, /border-status-warn/);
  assert.match(pill, /title="Within the exception policy/);

  const support = html("support");
  assert.match(support, /API/);
  assert.match(support, /Needs validation/);
  assert.match(support, /title="No write API/);

  const risk = html("risk");
  assert.doesNotMatch(risk, /Low risk/);
  assert.match(risk, /High risk/);

  const domains = html("domains");
  assert.match(domains, /Folder permissions/);
  assert.equal(count(domains, "(not captured)"), 11);

  const header = html("pageHeader");
  assert.match(header, /<h1[^>]*>Change packages<\/h1>/);
  assert.match(header, /aria-current="page"[^>]*>CP-0024/);
  assert.match(header, /href="\/packages\/new"/);

  const tabs = html("tabs");
  assert.match(tabs, /href="\/packages\/CP-0024\?wave=2&amp;tab=changes"/);
  assert.match(tabs, /aria-current="page"[^>]*>Tests/);

  const links = html("links");
  assert.match(links, /href="\/api\/aps\/login"/);
  assert.match(links, /href="\?workspace=demo"/);
  assert.match(links, /aria-disabled="true"/);
  assert.match(links, /bg-adsk-yellow/);

  const table = html("table");
  assert.match(table, /<caption class="sr-only">Projects<\/caption>/);
  assert.match(table, /bg-status-fail\/10/);

  const misc = html("misc");
  assert.match(misc, /1,234/);
  assert.match(misc, /role="progressbar"/);
  assert.match(misc, /aria-label="Wave, 2 verified, 1 exceptions"/);
  assert.match(misc, /<time dateTime="2026-10-01T14:05:00.000Z"/i);
});

test("DiffList groups changes and works as plain form checkboxes", () => {
  const all = html("diffAll");
  assert.match(all, /<h3[^>]*>Permissions<\/h3>/);
  assert.match(all, /<h3[^>]*>Folder structure<\/h3>/);
  assert.ok(all.indexOf(">Permissions<") < all.indexOf(">Folder structure<"));
  assert.equal(count(all, 'name="changeIds"'), 5);
  assert.equal(count(all, /checked=""/), 5, "every change starts selected");
  assert.match(all, /Needs validation/);
  assert.match(all, /Not reversible/);
  assert.match(all, /Explicit access/);
  assert.match(all, /View \+ Download/);
  assert.match(all, /1\. Architect review · REVIEWER · 7d → 3\. Owner sign-off · APPROVER/);
  assert.match(all, /<label for="changeIds-chg_perm_sub"/);

  const some = html("diffSome");
  assert.equal(count(some, 'name="pick"'), 5);
  assert.equal(count(some, /checked=""/), 1);
  assert.match(some, /id="pick-chg_review"[^>]*checked=""/);
  assert.match(some, /id="pick-chg_perm_est"[^>]*disabled=""/);

  const compact = html("diffCompact");
  assert.doesNotMatch(compact, /type="checkbox"/);
  assert.doesNotMatch(compact, /Before \/ after/);

  assert.match(html("diffEmpty"), /No changes in this sandbox\./);
});

test("PermissionMatrix shows explicit, inherited and diff highlights", () => {
  const matrix = html("matrix");
  assert.match(matrix, /<caption class="sr-only">Folder permissions by subject<\/caption>/);
  assert.ok(matrix.indexOf(">Architect<") < matrix.indexOf(">Northwind Construction<"), "roles before companies");
  assert.ok(matrix.indexOf(">Northwind Construction<") < matrix.indexOf(">Everyone<"), "companies before groups");
  assert.match(matrix, /font-semibold text-adsk-black">Manage/);
  assert.match(matrix, /text-adsk-gray">Manage<span class="sr-only"> \(inherited\)/);
  assert.match(matrix, /bg-status-warn\/15/);
  assert.match(matrix, /bg-status-pass\/15/);
  assert.match(matrix, /line-through">Edit<span class="sr-only"> \(removed\)/);
  assert.match(matrix, /Old Drawings/);
  assert.match(matrix, /Subcontractor on \/Project Files\/Commercial · explicit: View · changed \(was View \+ Download\)/);

  const edit = html("matrixEdit");
  assert.match(edit, /<select name="level"/);
  assert.match(edit, /name="folderPath" value="\/Project Files\/Commercial"/);
  assert.match(edit, /name="subjectType" value="ROLE"/);
  assert.match(edit, /name="subjectKey" value="subcontractor"/);
  assert.match(edit, /name="subjectName" value="Subcontractor"/);
  assert.match(edit, /name="sandboxId" value="sbx_1"/);
  assert.match(edit, /Add a subject column/);
  assert.match(edit, /value="ROLE\|estimator">Estimator/);
  assert.doesNotMatch(edit, /value="ROLE\|architect">Architect/, "existing columns are not offered");
  assert.match(edit, /value="COMPANY\|fabrikam architects">Fabrikam Architects/);
  assert.match(edit, /inherits Manage/);
  assert.equal(count(edit, /<option value="MANAGE"/), 6 * 5, "a select per cell: 6 folders × 5 subjects");
});

test("AccessTree compares before and after", () => {
  const access = html("access");
  assert.match(access, /5 of 6 folders change · Baseline → Sandbox/);
  assert.match(access, /gains Publish markups \+ Upload \+ Edit/);
  assert.match(access, /View \+ Download → <span[^>]*>View<\/span>/);
  assert.match(access, /loses Download/);
  assert.match(access, /line-through">Contracts/);
  assert.match(access, /Folder removed/);
  assert.match(access, /New folder/);
  assert.match(access, /title="View · set on this folder"/);

  const changed = html("accessChanged");
  assert.doesNotMatch(changed, />Project Files</, "unchanged root hidden");
  assert.match(html("accessPlain"), /Everyone/);
});

test("WaveTimeline and ProjectResultsTable", () => {
  const waves = html("waves");
  const order = ["Sandbox", "Pilot projects", "Wave 1", "Enterprise rollout"].map((name) => waves.indexOf(`>${name}<`));
  assert.ok(order.every((index, i) => index >= 0 && (i === 0 || index > order[i - 1])), "stages in order");
  assert.match(waves, /Passed with exceptions/);
  assert.match(waves, /href="\/deployments\/DEP-0007\?wave=3"/);
  assert.equal(count(waves, 'aria-current="step"'), 1);
  assert.match(waves, /aria-current="step"[\s\S]*Enterprise rollout/);
  assert.match(html("wavesHome"), /Pilot projects/);

  const results = html("results");
  assert.match(results, /Cedar Ridge Elementary/);
  assert.match(results, /Exception/);
  assert.match(results, /1 failed/);
  assert.match(results, /Verification mismatches/);
  assert.match(results, /href="\/tests\/runs\/2026\.10\.01\.04"/);
  assert.match(results, /Accept Cedar Ridge Elementary/);
  assert.match(results, /POST \/permissions:batch-update/);
});

test("TestResultsTable groups by suite, failures first, with evidence", () => {
  const tests = html("tests");
  assert.ok(tests.indexOf(">Permissions<") < tests.indexOf(">Integration<"));
  assert.ok(tests.indexOf(">Integration<") < tests.indexOf(">Governance<"));
  assert.ok(tests.indexOf("Subcontractor PM can upload") < tests.indexOf("Owner Viewer never sees"), "failures first");
  assert.match(tests, /Evidence \(2\)/);
  assert.match(tests, /Blocker/);
  assert.match(tests, /href="\/tests\/regression\/t-Owner Viewer never sees Commercial"/);
  assert.match(html("testsFailing"), /Every test passed\./);
  assert.doesNotMatch(html("testsFlat"), /<h3/);
  assert.match(html("summaryBar"), /2 of 5 passed · 2 failed · 1 skipped/);
});

test("LifecycleStepper marks done, current and upcoming stages", () => {
  const lifecycle = html("lifecycle");
  assert.equal(count(lifecycle, /<li /), 9, "8 stages + rollback");
  assert.match(lifecycle, /aria-current="step"[\s\S]*Approve/);
  assert.equal(count(lifecycle, "(done)"), 5);
  assert.equal(count(lifecycle, "(upcoming)"), 2);
  assert.match(lifecycle, /href="\/sandboxes"/);
  assert.match(lifecycle, /active sandboxes/);
  assert.equal(count(html("lifecycleIdle"), 'aria-current="step"'), 0);
});

test("ModelSummary never shows 0 for a domain that wasn't captured", () => {
  const model = html("model");
  assert.match(model, /Folders<\/dt><dd[^>]*>6/);
  assert.match(model, /Review workflows<\/dt><dd[^>]*>—/);
  assert.match(model, /1 capture warning/);
  assert.match(model, /Captured 2026-10-01 10:00Z from Harbor Point Tower/);
  const stats = html("modelStats");
  assert.match(stats, /Roles<\/dt><dd[^>]*>12/);
  assert.match(stats, /Members<\/dt><dd[^>]*>—/);
});

test("Gates explain sign-in and offer the demo hub", () => {
  const signIn = html("signIn");
  assert.match(signIn, /href="\/api\/aps\/login"/);
  assert.match(signIn, /href="\?workspace=demo"/);
  assert.match(signIn, /three-legged/);
  assert.match(signIn, /member of the configured hub/);
  const setup = html("setup");
  assert.match(setup, /APS_CLIENT_ID is not set/);
  assert.match(setup, /\.env\.local/);
  assert.match(html("gateProblems"), /Live hub not configured/);
  assert.match(html("gateSignIn"), /Sign in with Autodesk/);
  assert.match(html("liveNotice"), /This writes to Forma/);
  assert.match(html("liveNotice"), /across 20 projects/);
  assert.match(html("demoNotice"), /Nothing is sent to Autodesk/);
  assert.match(html("demoNotice"), /across 1 project only/);
});

test("ConfirmAction starts disabled and submits the typed phrase", () => {
  const confirmHtml = html("confirm");
  assert.match(confirmHtml, /name="confirm"/);
  assert.match(confirmHtml, /name="deploymentId" value="DEP-0007"/);
  assert.match(confirmHtml, /name="waveIndex" value="3"/);
  assert.match(confirmHtml, /<button type="submit"[^>]*disabled=""/);
  assert.match(confirmHtml, /DEP-0007<\/span> to confirm/);
  assert.match(confirmHtml, /Writes to 24 projects\./);
  assert.match(html("actionForm"), /name="sandboxId" value="sbx_1"/);
  assert.match(html("submit"), />Save</);
  assert.match(html("autoSelect"), /<noscript>/);
  assert.match(html("message"), /role="alert"/);
});

test("Nav highlights exactly the active route", () => {
  const template = html("navTemplate");
  assert.equal(count(template, 'aria-current="page"'), 1);
  assert.match(template, /aria-current="page"[^>]*><span[^>]*>Create from template/);
  assert.equal(count(template, "<a "), 21);
  const pkg = html("navPackage");
  assert.match(pkg, /aria-current="page"[^>]*><span[^>]*>Change packages/);
  assert.match(pkg, /Approvals<\/span><span[^>]*>2<\/span>/);
});

test("root layout: header, workspace switch, ribbons, nav and footer", () => {
  const demo = html("layoutDemo");
  assert.match(demo, /<html lang="en">/);
  assert.match(demo, /src="\/autodesk-logo.png"/);
  assert.match(demo, />Forma Change Lab</);
  assert.match(demo, /role="group" aria-label="Workspace"/);
  assert.match(demo, /aria-current="true"[^>]*>Demo hub/);
  assert.match(demo, /name="workspace" value="live"/);
  assert.doesNotMatch(demo, /name="workspace" value="demo"/, "the current workspace is not a button");
  assert.match(demo, /Synthetic demo hub — nothing here touches Autodesk\./);
  assert.match(demo, /Northwind Builders \(Demo\): fictional/);
  assert.match(demo, /href="\/api\/aps\/login"[^>]*>Sign in with Autodesk/);
  assert.equal(count(demo, "<nav aria-label=\"Change Lab"), 2, "sidebar + small-screen menu");
  assert.equal(count(demo, /aria-current="page"[^>]*><span[^>]*>Approvals/), 2);
  assert.match(demo, /<main id="main"[^>]*>[\s\S]*PAGE CONTENT/);
  assert.match(demo, /href="#main"[^>]*>Skip to content/);
  assert.match(demo, /Autodesk and Forma are registered trademarks of Autodesk, Inc\. Internal use only\./);

  const live = html("layoutLive");
  assert.match(live, /aria-current="true"[^>]*>Live hub/);
  assert.match(live, /name="workspace" value="demo"/);
  assert.match(live, /Jordan Lee/);
  assert.match(live, />Sign out</);
  assert.match(live, /Fabrikam Hub/);
  assert.match(live, /Reads come from Forma as Jordan Lee/);
  assert.doesNotMatch(live, /Synthetic demo hub/);

  const signedOut = html("layoutLiveSignedOut");
  assert.match(signedOut, /Sign in with Autodesk/);
  assert.doesNotMatch(signedOut, /Synthetic demo hub|Workspace unavailable|not configured/);

  const problems = html("layoutProblems");
  assert.match(problems, /Live hub not configured:<\/strong> APS_CLIENT_ID is not set\./);
  assert.match(problems, /href="\/settings"[^>]*>Live hub not configured/);
  assert.doesNotMatch(problems, /\/api\/aps\/login/, "no sign-in link that would 500");

  const failed = html("layoutError");
  assert.match(failed, /Workspace unavailable\.<\/strong> createDemoSource: not implemented/);
  assert.match(failed, /aria-current="true"[^>]*>Live hub/, "workspace falls back to the cookie");
  assert.match(failed, /href="\?workspace=demo"[^>]*>Switch to the demo hub/);
  assert.match(failed, /PAGE CONTENT/);
});

test("error, not-found and loading pages render", () => {
  const error = html("error");
  assert.match(error, /ensureDemoSeeded: not implemented/);
  assert.match(error, /123abc/);
  assert.match(error, /Try again/);
  assert.match(html("notFound"), /doesn&#x27;t exist in the current workspace/);
  assert.match(html("loading"), /role="status"/);
});
