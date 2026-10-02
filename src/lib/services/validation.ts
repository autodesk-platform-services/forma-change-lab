import "server-only";

import { runTests } from "../engine/assertions";
import { diffModels } from "../engine/diff";
import { verifyChanges } from "../engine/verify";
import type { ReleaseValidation, ReleaseValidationProject, ProjectResult } from "../model/types";
import { getDoc, listDocs, nextSequence, putDoc, type DocKind } from "../store";
import { recordAudit } from "./audit";
import { nowIso, type ServiceContext } from "./context";
import { deploymentDomains, isDeploymentRunning, isSandboxCheck, requireDeployment } from "./deployments";
import { requirePackage } from "./packages";
import { listPersonas } from "./personas";
import { captureSnapshot, getSnapshot } from "./snapshots";
import { getTest } from "./tests";

/**
 * Post-release validation: "is the standard still in place?"
 *
 * Some time after a release, every verified project is captured again and the
 * package's changes are re-verified against what Forma holds now. Anything the
 * package touched that changed again since the deployment verified it is
 * reported as drift (someone edited it by hand, another tool overwrote it), and
 * the package's validation tests are re-run on the fresh capture.
 */

/**
 * The store's DocKind union predates validations. The documents table takes
 * any kind string, and workspace wipes delete by workspace, so validations
 * live under their own kind without widening the shared contract.
 */
const VALIDATION_KIND: DocKind = "validation";

function byNewest(a: ReleaseValidation, b: ReleaseValidation): number {
  return b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id);
}

export function listValidations(ctx: ServiceContext, filter: { deploymentId?: string } = {}): ReleaseValidation[] {
  const all = listDocs<ReleaseValidation>(ctx.workspace, VALIDATION_KIND).sort(byNewest);
  return filter.deploymentId ? all.filter((validation) => validation.deploymentId === filter.deploymentId) : all;
}

export function getValidation(ctx: ServiceContext, id: string): ReleaseValidation | null {
  return getDoc<ReleaseValidation>(ctx.workspace, VALIDATION_KIND, id);
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function plural(count: number, word: string): string {
  return `${count} ${word}${count === 1 ? "" : "s"}`;
}

export async function validateRelease(
  ctx: ServiceContext,
  input: { deploymentId: string; projectIds?: string[]; previousValidationId?: string },
): Promise<ReleaseValidation> {
  let projectIds = input.projectIds;
  if (input.previousValidationId) {
    const previous = getValidation(ctx, input.previousValidationId);
    if (!previous) throw new Error(`Validation ${input.previousValidationId} not found.`);
    if (previous.deploymentId !== input.deploymentId) throw new Error("That validation belongs to another deployment.");
    if (previous.status === "running") throw new Error("Wait for that validation to finish before repeating it.");
    projectIds = previous.projects.map((project) => project.projectId);
    if (projectIds.length === 0) throw new Error("That validation has no recorded projects to re-check.");
  }
  const deployment = requireDeployment(ctx, input.deploymentId);
  if (isDeploymentRunning(ctx, deployment.id)) {
    throw new Error(`A wave of ${deployment.id} is running. Validate once it has finished.`);
  }
  const pkg = requirePackage(ctx, deployment.packageId);

  const results = new Map<string, ProjectResult>();
  for (const wave of deployment.waves) {
    if (isSandboxCheck(wave)) continue;
    for (const result of wave.results) results.set(result.projectId, result);
  }

  let targets: ProjectResult[];
  if (projectIds && projectIds.length > 0) {
    targets = [...new Set(projectIds)].map((projectId) => {
      const result = results.get(projectId);
      if (!result) throw new Error(`Project ${projectId} is not part of ${deployment.id}.`);
      if (!result.postSnapshotId) throw new Error(`${result.projectName} was not deployed by ${deployment.id}, so there is nothing to validate.`);
      return result;
    });
  } else {
    // By default: the projects the deployment verified. An accepted exception
    // is known not to hold the whole package; name it explicitly to re-check it.
    targets = [...results.values()].filter((result) => result.status === "verified");
  }
  if (targets.length === 0) throw new Error(`${deployment.id} has no verified projects to validate yet.`);

  const tests = pkg.validationTestIds.map((id) => getTest(ctx, id)).filter((test) => test !== null);
  const personas = listPersonas(ctx);
  const touched = new Set(pkg.changes.map((change) => change.id));

  const id = `VAL-${String(nextSequence(ctx.workspace, "validation")).padStart(4, "0")}`;
  const validation: ReleaseValidation = {
    id,
    deploymentId: deployment.id,
    packageId: pkg.id,
    status: "running",
    projects: [],
    summary: { total: targets.length, verified: 0, exceptions: 0 },
    createdAt: nowIso(ctx),
    createdBy: ctx.actor.name,
  };
  putDoc(ctx.workspace, VALIDATION_KIND, validation);

  let errored = 0;
  for (const result of targets) {
    const post = result.postSnapshotId ? getSnapshot(ctx, result.postSnapshotId) : null;
    const domains = post?.domains ?? deploymentDomains(pkg.changes, tests);
    let project: ReleaseValidationProject;
    try {
      const snapshot = await captureSnapshot(ctx, {
        projectId: result.projectId,
        domains,
        kind: "capture",
        label: `Post-release validation ${id} · ${result.projectName}`,
        deploymentId: deployment.id,
      });
      const checks = verifyChanges(pkg.changes, snapshot.model);
      // Drift: package-touched entities that differ from the verified post-deploy state.
      const drift = post
        ? diffModels(post.model, snapshot.model).filter((change) => touched.has(change.id))
        : [];
      const run = tests.length > 0 ? runTests(tests, snapshot.model, personas) : null;
      const blockers = run
        ? run.results.filter((item) => item.severity === "blocker" && (
          item.status === "fail" || item.status === "error" ||
          (item.status === "skipped" && tests.some((test) => test.id === item.testId && test.enabled))
        ))
        : [];
      const failedChecks = checks.filter((check) => !check.ok);
      const ok = failedChecks.length === 0 && drift.length === 0 && blockers.length === 0;
      const problems: string[] = [];
      if (failedChecks.length) {
        problems.push(
          `${plural(failedChecks.length, "change")} no longer in place (${failedChecks[0].label}: expected ` +
            `${failedChecks[0].expected}, found ${failedChecks[0].actual})`,
        );
      }
      if (drift.length) problems.push(`${plural(drift.length, "drifted entity")}: ${drift.map((change) => change.label).join("; ")}`);
      for (const blocker of blockers) problems.push(`Blocker test ${blocker.status === "skipped" ? "could not run" : "failed"}: ${blocker.testName}`);
      project = {
        projectId: result.projectId,
        projectName: snapshot.projectName ?? result.projectName,
        ok,
        snapshotId: snapshot.id,
        checks,
        testSummary: run?.summary,
        drift,
        message: ok
          ? `All ${plural(checks.length, "change")} still in place, no drift` +
            (run ? `; validation ${run.summary.passed}/${run.summary.total} passed.` : ".")
          : problems.join(" · "),
      };
    } catch (error) {
      errored++;
      project = {
        projectId: result.projectId,
        projectName: result.projectName,
        ok: false,
        checks: [],
        drift: [],
        message: `Couldn't capture the project: ${errorMessage(error)}`,
      };
    }
    validation.projects.push(project);
    validation.summary.verified = validation.projects.filter((item) => item.ok).length;
    validation.summary.exceptions = validation.projects.length - validation.summary.verified;
    putDoc(ctx.workspace, VALIDATION_KIND, validation);
  }

  validation.status = errored === targets.length ? "failed" : "completed";
  putDoc(ctx.workspace, VALIDATION_KIND, validation);
  const drifted = validation.projects.filter((item) => item.drift.length > 0).length;
  recordAudit(ctx, {
    action: "validation.complete",
    entityType: "validation",
    entityId: id,
    summary:
      `${id} for ${deployment.id}: ${validation.summary.verified}/${validation.summary.total} projects still verified` +
      (drifted ? `, drift on ${plural(drifted, "project")}` : "") +
      (errored ? `, ${errored} couldn't be captured` : ""),
    detail: {
      deploymentId: deployment.id,
      packageId: pkg.id,
      summary: validation.summary,
      tone: validation.summary.exceptions === 0 ? "good" : "warn",
    },
  });
  return validation;
}
