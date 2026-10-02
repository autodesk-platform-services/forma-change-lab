"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import type { ActionResult } from "@/app/actions";
import { SUITE_PAGES, parseAssertion } from "@/components/test/assertion-form";
import { parseTarget } from "@/components/test/reference";
import { requireServiceContext } from "@/lib/context";
import type { Severity, TestSuite } from "@/lib/model/types";
import {
  TEST_SUITES,
  addTestFromLibrary,
  deleteTest,
  getTest,
  getTestRun,
  listLibrary,
  runTestSuite,
  saveTest,
} from "@/lib/services/tests";

/**
 * Regression test actions. Tests and runs are Change Lab records; running
 * against a project captures it first (a read) — nothing here writes to Forma.
 */

const TEST_PAGES = ["/tests/regression", "/tests/workflow", "/tests/integration", "/tests/library", "/tests/runs"];

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** Only our own pages are valid return targets (never an arbitrary URL from the form). */
function safeReturn(value: FormDataEntryValue | null, fallback = "/tests/regression"): string {
  const path = String(value ?? "");
  return TEST_PAGES.includes(path) ? path : fallback;
}

function revalidateTests() {
  for (const page of TEST_PAGES) revalidatePath(page);
  revalidatePath("/tests/runs/[id]", "page");
  revalidatePath("/personas");
}

function suitesFrom(formData: FormData): TestSuite[] {
  return formData
    .getAll("suites")
    .map(String)
    .filter((suite): suite is TestSuite => (TEST_SUITES as string[]).includes(suite));
}

/** Runs the selected suites against a sandbox, snapshot or project, then opens the run. */
export async function runTestsAction(formData: FormData): Promise<ActionResult> {
  let target: string;
  try {
    const ctx = await requireServiceContext();
    const chosen = parseTarget(String(formData.get("target") ?? ""));
    if (!chosen) return { ok: false, message: "Choose what to run the tests against." };
    const suites = suitesFrom(formData);
    if (suites.length === 0) return { ok: false, message: "Choose at least one suite." };
    const run = await runTestSuite(ctx, { target: chosen, suites });
    revalidateTests();
    if (chosen.kind === "sandbox") revalidatePath(`/sandboxes/${chosen.id}`);
    target = `/tests/runs/${encodeURIComponent(run.id)}`;
  } catch (error) {
    return { ok: false, message: message(error) };
  }
  redirect(target);
}

/** Re-runs a run's selection on the same target (a deployment run re-runs its tests on the snapshot it judged). */
export async function rerunTestRunAction(formData: FormData): Promise<ActionResult> {
  let target: string;
  try {
    const ctx = await requireServiceContext();
    const run = getTestRun(ctx, String(formData.get("runId") ?? ""));
    if (!run) return { ok: false, message: "That test run no longer exists." };
    let next;
    if (run.target.kind === "deployment") {
      if (!run.snapshotId) {
        return { ok: false, message: "This deployment run has no stored snapshot to re-run against. Re-run it from the sandbox or a fresh capture." };
      }
      const testIds = run.results.map((result) => result.testId).filter((id) => getTest(ctx, id));
      if (testIds.length === 0) return { ok: false, message: "None of the tests in this run exist any more." };
      next = await runTestSuite(ctx, { target: { kind: "snapshot", id: run.snapshotId }, testIds });
    } else {
      next = await runTestSuite(ctx, { target: { kind: run.target.kind, id: run.target.id }, suites: run.suites });
    }
    revalidateTests();
    target = `/tests/runs/${encodeURIComponent(next.id)}`;
  } catch (error) {
    return { ok: false, message: message(error) };
  }
  redirect(target);
}

export async function saveTestAction(formData: FormData): Promise<ActionResult> {
  const returnTo = safeReturn(formData.get("returnTo"));
  let target: string;
  try {
    const ctx = await requireServiceContext();
    const id = String(formData.get("id") ?? "").trim() || undefined;
    const existing = id ? getTest(ctx, id) : null;
    if (id && !existing) return { ok: false, message: `Test ${id} no longer exists.` };
    const suite = String(formData.get("suite") ?? "") as TestSuite;
    const assertion = parseAssertion(formData);
    const test = saveTest(ctx, {
      id,
      name: String(formData.get("name") ?? ""),
      description: String(formData.get("description") ?? ""),
      suite,
      severity: String(formData.get("severity") ?? "major") as Severity,
      enabled: formData.get("enabled") === "on",
      tags: String(formData.get("tags") ?? "")
        .split(",")
        .map((tag) => tag.trim())
        .filter(Boolean),
      assertion,
      libraryKey: existing?.libraryKey,
    });
    revalidateTests();
    const page = SUITE_PAGES.find((candidate) => candidate.suites.includes(test.suite))?.path ?? returnTo;
    target = `${page}?notice=${encodeURIComponent(`${id ? "Saved" : "Added"} "${test.name}".`)}#test-${test.id}`;
  } catch (error) {
    return { ok: false, message: message(error) };
  }
  redirect(target);
}

export async function deleteTestAction(formData: FormData): Promise<ActionResult> {
  const returnTo = safeReturn(formData.get("returnTo"));
  let target: string;
  try {
    const ctx = await requireServiceContext();
    const id = String(formData.get("id") ?? "");
    const test = getTest(ctx, id);
    deleteTest(ctx, id);
    revalidateTests();
    target = `${returnTo}?notice=${encodeURIComponent(`Deleted "${test?.name ?? id}".`)}`;
  } catch (error) {
    return { ok: false, message: message(error) };
  }
  redirect(target);
}

/** Enable / disable without opening the editor. A disabled test is reported as skipped. */
export async function setTestEnabledAction(formData: FormData): Promise<ActionResult> {
  try {
    const ctx = await requireServiceContext();
    const test = getTest(ctx, String(formData.get("id") ?? ""));
    if (!test) return { ok: false, message: "That test no longer exists." };
    const enabled = formData.get("enabled") === "true";
    const { id, name, description, suite, assertion, severity, tags, libraryKey } = test;
    saveTest(ctx, { id, name, description, suite, assertion, severity, tags, libraryKey, enabled });
    revalidateTests();
    return { ok: true };
  } catch (error) {
    return { ok: false, message: message(error) };
  }
}

export async function addLibraryTestAction(formData: FormData): Promise<ActionResult> {
  try {
    const ctx = await requireServiceContext();
    const test = addTestFromLibrary(ctx, String(formData.get("templateKey") ?? ""));
    revalidateTests();
    const page = SUITE_PAGES.find((candidate) => candidate.suites.includes(test.suite));
    return { ok: true, message: `Added to ${page?.label ?? "your tests"}.` };
  } catch (error) {
    return { ok: false, message: message(error) };
  }
}

/** Adds every library template not yet in this workspace; reports the ones that need a missing persona. */
export async function addAllLibraryTestsAction(): Promise<ActionResult> {
  try {
    const ctx = await requireServiceContext();
    const pending = listLibrary(ctx).filter((entry) => !entry.testId);
    if (pending.length === 0) return { ok: true, message: "Every library test is already in your tests." };
    const added: string[] = [];
    const failed: string[] = [];
    for (const entry of pending) {
      try {
        addTestFromLibrary(ctx, entry.template.key);
        added.push(entry.template.name);
      } catch (error) {
        failed.push(message(error));
      }
    }
    revalidateTests();
    const parts = [added.length ? `Added ${added.length} test${added.length === 1 ? "" : "s"}.` : "Nothing was added."];
    if (failed.length) parts.push(...failed);
    return { ok: failed.length === 0, message: parts.join(" ") };
  } catch (error) {
    return { ok: false, message: message(error) };
  }
}
