import "server-only";

import { runTests } from "../engine/assertions";
import { TEST_LIBRARY, instantiateTemplate, type LibraryTemplate } from "../engine/library";
import type {
  ChangePackage,
  ConfigModel,
  PackageStatus,
  RegressionTest,
  Severity,
  TestRun,
  TestRunTarget,
  TestSuite,
} from "../model/types";
import { deleteDoc, getDoc, listDocs, newId, nextSequence, putDoc } from "../store";
import { recordAudit } from "./audit";
import { nowIso, type ServiceContext } from "./context";
import { assertionPersonaId, getPersona, listPersonas } from "./personas";
import { getSandbox, requireSandbox } from "./sandboxes";
import { getSettings } from "./settings";
import { captureSnapshot, requireSnapshot } from "./snapshots";

/**
 * Regression tests and test runs.
 *
 * A test is one assertion about configuration ("Owner Viewer must never see
 * /Project Files/Commercial"). A run evaluates a set of tests against one
 * model — a sandbox's working model, a stored snapshot, or a fresh capture of
 * a project — and is kept as evidence: packages cite the run that validated
 * their sandbox, deployments cite the runs after every wave.
 */

/** Suites in the order the test pages list them. */
export const TEST_SUITES: TestSuite[] = ["permissions", "structure", "governance", "workflow", "integration"];

const SEVERITIES: Severity[] = ["blocker", "major", "minor"];

/** Packages whose validation tests still matter: deleting one of those tests would hollow out a release. */
const LIVE_PACKAGE_STATUSES: PackageStatus[] = ["draft", "in_review", "approved", "deploying"];

const MAX_NAME_LENGTH = 160;

function suiteIndex(suite: TestSuite): number {
  const index = TEST_SUITES.indexOf(suite);
  return index < 0 ? TEST_SUITES.length : index;
}

function bySuiteThenName(a: RegressionTest, b: RegressionTest): number {
  return suiteIndex(a.suite) - suiteIndex(b.suite) || a.name.localeCompare(b.name) || a.id.localeCompare(b.id);
}

export function listTests(ctx: ServiceContext, suite?: TestSuite): RegressionTest[] {
  const tests = listDocs<RegressionTest>(ctx.workspace, "test");
  return (suite ? tests.filter((test) => test.suite === suite) : tests).sort(bySuiteThenName);
}

export function getTest(ctx: ServiceContext, id: string): RegressionTest | null {
  return getDoc<RegressionTest>(ctx.workspace, "test", id);
}

export function saveTest(
  ctx: ServiceContext,
  input: Omit<RegressionTest, "id" | "createdAt" | "updatedAt"> & { id?: string },
): RegressionTest {
  const problems: string[] = [];
  const existing = input.id ? getTest(ctx, input.id) : null;

  const name = (input.name ?? "").trim().replace(/\s+/g, " ");
  if (!name) problems.push("A test needs a name.");
  else if (name.length > MAX_NAME_LENGTH) problems.push(`Test names are limited to ${MAX_NAME_LENGTH} characters.`);
  if (!TEST_SUITES.includes(input.suite)) problems.push(`Unknown suite "${String(input.suite)}".`);
  if (!SEVERITIES.includes(input.severity)) problems.push(`Severity must be blocker, major or minor.`);

  if (!input.assertion || typeof input.assertion.kind !== "string") {
    problems.push("A test needs an assertion.");
  } else {
    // A test bound to a persona that doesn't exist can only ever error.
    const personaId = assertionPersonaId(input.assertion);
    if (personaId !== null && !getPersona(ctx, personaId)) {
      problems.push("Choose an existing persona for this test.");
    }
  }

  const libraryKey = input.libraryKey ?? existing?.libraryKey;
  if (libraryKey) {
    const clash = listDocs<RegressionTest>(ctx.workspace, "test").find(
      (test) => test.libraryKey === libraryKey && test.id !== input.id,
    );
    if (clash) problems.push(`"${clash.name}" already comes from that library template.`);
  }

  if (problems.length > 0) throw new Error(problems.join(" "));

  const tags = [...new Set((input.tags ?? []).map((tag) => String(tag).trim()).filter(Boolean))];
  const now = nowIso(ctx);
  const test: RegressionTest = {
    id: existing?.id ?? input.id ?? newId("test"),
    name,
    description: (input.description ?? "").trim(),
    suite: input.suite,
    assertion: input.assertion,
    severity: input.severity,
    enabled: input.enabled !== false,
    tags,
    libraryKey,
    createdAt: existing?.createdAt ?? now,
    updatedAt: now,
  };
  putDoc(ctx.workspace, "test", test);
  recordAudit(ctx, {
    action: existing ? "test.update" : "test.create",
    entityType: "test",
    entityId: test.id,
    summary: `${existing ? "Updated" : "Created"} test "${test.name}" [${test.suite}]`,
  });
  return test;
}

export function deleteTest(ctx: ServiceContext, id: string): void {
  const test = getTest(ctx, id);
  if (!test) throw new Error(`Test ${id} not found.`);
  const packages = listDocs<ChangePackage>(ctx.workspace, "package").filter(
    (pkg) => LIVE_PACKAGE_STATUSES.includes(pkg.status) && pkg.validationTestIds.includes(id),
  );
  if (packages.length > 0) {
    throw new Error(
      `"${test.name}" validates ${packages.map((pkg) => pkg.id).join(", ")}. Disable it instead, or wait until those packages are released.`,
    );
  }
  deleteDoc(ctx.workspace, "test", id);
  recordAudit(ctx, {
    action: "test.delete",
    entityType: "test",
    entityId: id,
    summary: `Deleted test "${test.name}"`,
  });
}

/** The library with each template's test in this workspace, if it has been added. */
export function listLibrary(ctx: ServiceContext): Array<{ template: LibraryTemplate; testId?: string }> {
  const byKey = new Map(
    listDocs<RegressionTest>(ctx.workspace, "test")
      .filter((test) => test.libraryKey)
      .map((test) => [test.libraryKey as string, test.id]),
  );
  return TEST_LIBRARY.map((template) => ({ template, testId: byKey.get(template.key) }));
}

/** Adds a library template as a test, resolving "persona:<Name>" to this workspace's personas. */
export function addTestFromLibrary(ctx: ServiceContext, templateKey: string): RegressionTest {
  const template = TEST_LIBRARY.find((candidate) => candidate.key === templateKey);
  if (!template) throw new Error(`There is no library test "${templateKey}".`);
  const existing = listDocs<RegressionTest>(ctx.workspace, "test").find((test) => test.libraryKey === templateKey);
  if (existing) throw new Error(`"${existing.name}" is already in your tests.`);

  const result = instantiateTemplate(template, listPersonas(ctx), nowIso(ctx));
  if (!result.ok) throw new Error(result.error);

  const test: RegressionTest = { ...result.test, libraryKey: template.key, id: newId("test") };
  putDoc(ctx.workspace, "test", test);
  recordAudit(ctx, {
    action: "test.add_from_library",
    entityType: "test",
    entityId: test.id,
    summary: `Added library test "${test.name}" [${test.suite}]`,
    detail: { libraryKey: template.key },
  });
  return test;
}

// ---------------------------------------------------------------------------
// Runs
// ---------------------------------------------------------------------------

/** "2026.10.01.04": the context clock's UTC date plus that day's sequence in this workspace. */
export function nextTestRunId(ctx: ServiceContext): string {
  const day = nowIso(ctx).slice(0, 10);
  const sequence = nextSequence(ctx.workspace, `testrun:${day}`);
  return `${day.replace(/-/g, ".")}.${String(sequence).padStart(2, "0")}`;
}

/** Orders run ids by date, then by sequence as a number (so .100 sorts after .99). */
function compareRunIds(a: string, b: string): number {
  const [dayA, seqA] = [a.slice(0, 10), Number(a.slice(11))];
  const [dayB, seqB] = [b.slice(0, 10), Number(b.slice(11))];
  return dayA.localeCompare(dayB) || (seqA || 0) - (seqB || 0) || a.localeCompare(b);
}

function byNewestRun(a: TestRun, b: TestRun): number {
  return b.startedAt.localeCompare(a.startedAt) || compareRunIds(b.id, a.id);
}

export function listTestRuns(ctx: ServiceContext, filter: { targetId?: string; limit?: number } = {}): TestRun[] {
  let runs = listDocs<TestRun>(ctx.workspace, "testRun");
  if (filter.targetId) runs = runs.filter((run) => run.target.id === filter.targetId);
  runs.sort(byNewestRun);
  return filter.limit !== undefined ? runs.slice(0, Math.max(0, filter.limit)) : runs;
}

export function getTestRun(ctx: ServiceContext, id: string): TestRun | null {
  return getDoc<TestRun>(ctx.workspace, "testRun", id);
}

/**
 * The tests a run evaluates. `suites` empty or absent means every suite.
 * `testIds` absent means every test, but an explicit empty list selects
 * nothing — a package with no validation tests must not quietly run them all.
 * Disabled tests stay in (they are reported as skipped).
 */
function selectTests(ctx: ServiceContext, suites?: TestSuite[], testIds?: string[]): RegressionTest[] {
  const all = listTests(ctx);
  let tests = all;
  if (suites && suites.length > 0) tests = tests.filter((test) => suites.includes(test.suite));
  if (testIds) {
    const known = new Set(all.map((test) => test.id));
    const missing = testIds.filter((id) => !known.has(id));
    if (missing.length > 0) throw new Error(`Test${missing.length > 1 ? "s" : ""} not found: ${missing.join(", ")}.`);
    const wanted = new Set(testIds);
    tests = tests.filter((test) => wanted.has(test.id));
  }
  if (tests.length === 0) {
    throw new Error(
      testIds || (suites && suites.length > 0)
        ? "No tests match that selection."
        : "There are no tests yet. Add some from the test library first.",
    );
  }
  return tests;
}

/**
 * Evaluates tests against a model that is already in hand and stores the run.
 * runTestSuite resolves its target and calls this; deployments can call it
 * directly for targets of kind "deployment".
 */
export function runTestsOnModel(
  ctx: ServiceContext,
  input: {
    target: TestRunTarget;
    model: ConfigModel;
    suites?: TestSuite[];
    testIds?: string[];
    snapshotId?: string;
    context?: TestRun["context"];
    startedAt?: string;
  },
): TestRun {
  const startedAt = input.startedAt ?? nowIso(ctx);
  const tests = selectTests(ctx, input.suites, input.testIds);
  const { results, summary } = runTests(tests, input.model, listPersonas(ctx));
  const suites =
    input.suites && input.suites.length > 0
      ? TEST_SUITES.filter((suite) => input.suites?.includes(suite))
      : TEST_SUITES.filter((suite) => tests.some((test) => test.suite === suite));

  const run: TestRun = {
    id: nextTestRunId(ctx),
    target: input.target,
    snapshotId: input.snapshotId,
    suites,
    results,
    summary,
    startedAt,
    completedAt: nowIso(ctx),
    triggeredBy: ctx.actor.name,
    context: input.context,
  };
  putDoc(ctx.workspace, "testRun", run);

  if (input.target.kind === "sandbox") {
    const sandbox = getSandbox(ctx, input.target.id);
    if (sandbox) putDoc(ctx.workspace, "sandbox", { ...sandbox, lastTestRunId: run.id });
  }

  recordAudit(ctx, {
    action: "testRun.complete",
    entityType: "testRun",
    entityId: run.id,
    summary:
      `Test run ${run.id} on "${run.target.label}": ${summary.passed}/${summary.total} passed` +
      (summary.failed ? `, ${summary.failed} failed` : "") +
      (summary.errored ? `, ${summary.errored} errored` : ""),
    detail: { target: run.target, suites, summary, snapshotId: run.snapshotId, context: run.context },
  });
  return run;
}

/**
 * Runs tests against a sandbox's working model, a stored snapshot, or a
 * project. A project is captured first (kind "capture", the workspace's default
 * domains) so the run points at the exact state it judged.
 */
export async function runTestSuite(
  ctx: ServiceContext,
  input: {
    target: { kind: "sandbox" | "snapshot" | "project"; id: string };
    suites?: TestSuite[];
    testIds?: string[];
    context?: TestRun["context"];
  },
): Promise<TestRun> {
  const startedAt = nowIso(ctx);
  // Fail on an empty selection before spending a capture on it.
  selectTests(ctx, input.suites, input.testIds);
  const common = { suites: input.suites, testIds: input.testIds, context: input.context, startedAt };

  switch (input.target.kind) {
    case "sandbox": {
      const sandbox = requireSandbox(ctx, input.target.id);
      return runTestsOnModel(ctx, {
        ...common,
        model: sandbox.working,
        target: { kind: "sandbox", id: sandbox.id, label: sandbox.name, projectId: sandbox.sandboxProjectId },
      });
    }
    case "snapshot": {
      const snapshot = requireSnapshot(ctx, input.target.id);
      return runTestsOnModel(ctx, {
        ...common,
        model: snapshot.model,
        snapshotId: snapshot.id,
        target: { kind: "snapshot", id: snapshot.id, label: snapshot.label, projectId: snapshot.projectId },
      });
    }
    case "project": {
      const snapshot = await captureSnapshot(ctx, {
        projectId: input.target.id,
        domains: getSettings(ctx).defaultDomains,
        kind: "capture",
      });
      return runTestsOnModel(ctx, {
        ...common,
        model: snapshot.model,
        snapshotId: snapshot.id,
        target: {
          kind: "project",
          id: input.target.id,
          label: snapshot.projectName ?? input.target.id,
          projectId: input.target.id,
        },
      });
    }
    default:
      throw new Error(`Can't run tests against a ${String((input.target as { kind: unknown }).kind)}.`);
  }
}
