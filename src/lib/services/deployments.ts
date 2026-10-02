import "server-only";

import { assertionDomains } from "../engine/assertions";
import { verifyChanges } from "../engine/verify";
import { canonicalJson } from "../model/keys";
import { ALL_DOMAINS } from "../model/model";
import type {
  ApplyResult,
  Change,
  ChangePackage,
  ConfigModel,
  Deployment,
  DeploymentPolicy,
  DeploymentStatus,
  Domain,
  FolderPermission,
  ProjectResult,
  RegressionTest,
  Snapshot,
  TestResult,
  TestRun,
  Wave,
  WaveStatus,
} from "../model/types";
import { getDoc, listDocs, nextSequence, putDoc } from "../store";
import { recordAudit } from "./audit";
import { nowIso, type ServiceContext } from "./context";
import { assertPackageIntegrity, getPackage, requirePackage, setPackageStatus } from "./packages";
import { getSandbox, sandboxChanges } from "./sandboxes";
import { getSettings } from "./settings";
import { captureSnapshot } from "./snapshots";
import { getTest, runTestsOnModel } from "./tests";
import { claimProjectWrite } from "./writes";

/**
 * Deployments: an approved package rolled out in waves.
 *
 * Per project (docs/ARCHITECTURE.md › Deployment execution):
 *   1. capture a pre-deploy snapshot — the rollback target;
 *   2. skip changes already in their `after` state (noop);
 *   3. source.applyChanges — live writes are sequential and never retried;
 *   4. capture a post-deploy snapshot and verify every change against it;
 *   5. run the package's validation tests on the post-deploy model;
 *   6. verified / exception / failed.
 * A deployment is not done when the API returns 200: a project is only
 * "verified" when the read-back shows every change in place.
 *
 * After a wave the gate decides: more open exceptions than the policy allows
 * pauses the rollout; otherwise the next wave waits for a person to promote it.
 *
 * Waves run in the background (startWave returns at once). The promise is kept
 * in a process-wide registry so a second start of the same deployment is
 * refused while one is in flight, and the store is re-read before every write
 * so a pause or cancel from another request is never overwritten.
 */

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type PlanWaveInput = { name: string; kind: Wave["kind"]; projectIds: string[] };

export type PlanDeploymentInput = {
  packageId: string;
  waves: PlanWaveInput[];
  policy?: Partial<DeploymentPolicy>;
  /** Display names for the planned projects (the planner usually has them from listProjects). */
  projectNames?: Record<string, string>;
};

/** Where a deployment stands, in the words the monitor uses. */
export type DeploymentGateState =
  | "planned"
  | "running"
  | "awaiting_promotion"
  | "paused"
  | "completed"
  | "failed"
  | "cancelled"
  | "rolled_back";

export type WaveCounts = {
  total: number;
  verified: number;
  exceptions: number;
  accepted: number;
  failed: number;
  pending: number;
  running: number;
  skipped: number;
  rolledBack: number;
};

const WAVE_KINDS: Array<Wave["kind"]> = ["sandbox", "pilot", "wave", "enterprise"];
const FINISHED_DEPLOYMENT: DeploymentStatus[] = ["completed", "cancelled", "rolled_back", "failed"];

declare global {
  // eslint-disable-next-line no-var
  var __changeLabWaveRuns: Map<string, Promise<Deployment>> | undefined;
}

function registry(): Map<string, Promise<Deployment>> {
  if (!globalThis.__changeLabWaveRuns) globalThis.__changeLabWaveRuns = new Map();
  return globalThis.__changeLabWaveRuns;
}

function runKey(ctx: ServiceContext, id: string): string {
  return `${ctx.workspace}:${id}`;
}

function track(key: string, promise: Promise<Deployment>): void {
  registry().set(key, promise);
  const clear = () => {
    if (registry().get(key) === promise) registry().delete(key);
  };
  promise.then(clear, clear);
}

/** True while a wave (or a retry) of this deployment is executing in this process. */
export function isDeploymentRunning(ctx: ServiceContext, id: string): boolean {
  return registry().has(runKey(ctx, id));
}

/** Resolves when the in-flight wave of a deployment (if any) finishes. For tests and the monitor's API route. */
export async function waitForDeployment(ctx: ServiceContext, id: string): Promise<Deployment | null> {
  const running = registry().get(runKey(ctx, id));
  if (running) {
    try {
      await running;
    } catch {
      // The failure is recorded on the deployment itself.
    }
  }
  return getDeployment(ctx, id);
}

// ---------------------------------------------------------------------------
// Reads and small helpers
// ---------------------------------------------------------------------------

function byNewest(a: Deployment, b: Deployment): number {
  return b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id);
}

export function listDeployments(ctx: ServiceContext): Deployment[] {
  return listDocs<Deployment>(ctx.workspace, "deployment").map((deployment) => recoverInterruptedDeployment(ctx, deployment)).sort(byNewest);
}

export function getDeployment(ctx: ServiceContext, id: string): Deployment | null {
  const deployment = getDoc<Deployment>(ctx.workspace, "deployment", id);
  return deployment ? recoverInterruptedDeployment(ctx, deployment) : null;
}

/**
 * A persisted running wave without a local executor survived a process
 * restart. Recover on reads so the monitor immediately offers deliberate
 * retry instead of polling forever. Pending projects stay pending: recovery
 * never replays a write whose outcome is unknown.
 */
function recoverInterruptedDeployment(ctx: ServiceContext, deployment: Deployment): Deployment {
  if (isDeploymentRunning(ctx, deployment.id)) return deployment;
  const stranded = deployment.waves.filter(
    (wave) => wave.status === "running" || wave.results.some((result) => result.status === "running"),
  );
  if (stranded.length === 0) return deployment;

  const now = nowIso(ctx);
  const message = "Interrupted: Change Lab stopped during execution. Some writes may have completed; check the project before retrying deliberately.";
  for (const wave of stranded) {
    for (const result of wave.results) {
      if (result.status !== "running") continue;
      result.status = "failed";
      result.completedAt = now;
      result.message = message;
    }
    // computeWaveStatus uses the existing wave status for an empty project
    // wave, so clear it first, including interruption before its first write.
    wave.status = "paused";
    wave.status = computeWaveStatus(wave);
    if (waveFinished(wave)) wave.completedAt = now;
  }
  if (!FINISHED_DEPLOYMENT.includes(deployment.status)) {
    deployment.status = "paused";
    deployment.pause = { reason: "halt", message, at: now, waveIndex: stranded[0].index };
  }
  putDoc(ctx.workspace, "deployment", deployment);
  recordAudit(ctx, {
    action: "deployment.interrupted",
    entityType: "deployment",
    entityId: deployment.id,
    summary: `${deployment.id}: recovered interrupted execution; no writes retried`,
    detail: { waveIndexes: stranded.map((wave) => wave.index), tone: "bad" },
  });
  return deployment;
}

export function requireDeployment(ctx: ServiceContext, id: string): Deployment {
  const deployment = getDeployment(ctx, id);
  if (!deployment) throw new Error(`Deployment ${id} not found.`);
  return deployment;
}

/**
 * Read-modify-write against the store, synchronously, so nothing can
 * interleave: the background executor and a pause request both go through here.
 */
export function updateDeployment(ctx: ServiceContext, id: string, fn: (deployment: Deployment) => void): Deployment {
  const deployment = requireDeployment(ctx, id);
  fn(deployment);
  return putDoc(ctx.workspace, "deployment", deployment);
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function plural(count: number, word: string, suffix = "s"): string {
  return `${count} ${word}${count === 1 ? "" : suffix}`;
}

/** The "Sandbox" wave of a model sandbox has no projects: it re-checks the sandbox itself. */
export function isSandboxCheck(wave: Wave): boolean {
  return wave.kind === "sandbox" && wave.projectIds.length === 0;
}

export function waveCounts(wave: Wave): WaveCounts {
  const counts: WaveCounts = {
    total: isSandboxCheck(wave) ? Math.max(1, wave.results.length) : wave.projectIds.length,
    verified: 0,
    exceptions: 0,
    accepted: 0,
    failed: 0,
    pending: 0,
    running: 0,
    skipped: 0,
    rolledBack: 0,
  };
  for (const result of wave.results) {
    if (result.status === "verified") counts.verified++;
    else if (result.status === "exception") {
      counts.exceptions++;
      if (result.acceptance) counts.accepted++;
    } else if (result.status === "failed") counts.failed++;
    else if (result.status === "pending") counts.pending++;
    else if (result.status === "running") counts.running++;
    else if (result.status === "skipped") counts.skipped++;
    else if (result.status === "rolled_back") counts.rolledBack++;
  }
  if (isSandboxCheck(wave) && wave.results.length === 0) counts.pending = 1;
  return counts;
}

/** Exceptions nobody has accepted, plus failures: what the gate counts. */
export function openIssues(wave: Wave): number {
  return wave.results.filter(
    (result) => result.status === "failed" || (result.status === "exception" && !result.acceptance),
  ).length;
}

export function computeWaveStatus(wave: Wave): WaveStatus {
  const results = wave.results;
  if (results.length === 0) return isSandboxCheck(wave) ? "pending" : wave.status;
  const c = waveCounts(wave);
  if (c.running > 0) return "running";
  if (c.pending === results.length) return "pending";
  if (c.rolledBack === results.length) return "rolled_back";
  if (c.skipped === results.length) return "skipped";
  if (c.failed > 0) return "failed";
  if (c.pending > 0) return "paused";
  if (c.exceptions > 0) return "passed_with_exceptions";
  return "passed";
}

/** Every project processed (nothing pending or running). */
export function waveFinished(wave: Wave): boolean {
  if (wave.status === "running") return false;
  if (isSandboxCheck(wave)) return wave.results.length > 0 && wave.results.every((r) => r.status !== "running");
  return wave.results.every((result) => result.status !== "pending" && result.status !== "running");
}

/** The deployment's state for the monitor, including "awaiting promotion" (which DeploymentStatus can't express). */
export function deploymentGate(
  deployment: Deployment,
): { state: DeploymentGateState; nextWaveIndex: number | null; message: string } {
  const next = deployment.waves.find((wave) => !waveFinished(wave));
  const nextWaveIndex = next ? next.index : null;
  switch (deployment.status) {
    case "planned":
      return { state: "planned", nextWaveIndex, message: next ? `Ready to start ${next.name}.` : "Planned." };
    case "paused":
      return { state: "paused", nextWaveIndex, message: deployment.pause?.message ?? "Paused." };
    case "completed":
      return { state: "completed", nextWaveIndex: null, message: "Every wave has run." };
    case "cancelled":
      return { state: "cancelled", nextWaveIndex: null, message: "Cancelled." };
    case "rolled_back":
      return { state: "rolled_back", nextWaveIndex: null, message: "Rolled back." };
    case "failed":
      return { state: "failed", nextWaveIndex, message: "Failed." };
    default: {
      const running = deployment.waves.find((wave) => wave.status === "running");
      if (running) return { state: "running", nextWaveIndex: running.index, message: `${running.name} is running.` };
      return {
        state: "awaiting_promotion",
        nextWaveIndex,
        message: next ? `Waiting for a person to promote ${next.name}.` : "Waiting for promotion.",
      };
    }
  }
}

// ---------------------------------------------------------------------------
// Planning
// ---------------------------------------------------------------------------

function pendingResult(projectId: string, projectName: string): ProjectResult {
  return { projectId, projectName, status: "pending", apply: [], verification: [], message: "Waiting for this wave to start." };
}

/** Fills names for planned projects the planner didn't name. Best effort, after the fact. */
async function fillProjectNames(ctx: ServiceContext, id: string): Promise<void> {
  const deployment = getDeployment(ctx, id);
  if (!deployment) return;
  const unnamed = deployment.waves.some((wave) => wave.results.some((result) => result.projectName === result.projectId));
  if (!unnamed) return;
  const projects = await ctx.source.listProjects({ includeTemplates: true });
  const names = new Map(projects.map((project) => [project.id, project.name]));
  updateDeployment(ctx, id, (fresh) => {
    for (const wave of fresh.waves) {
      for (const result of wave.results) {
        if (result.projectName === result.projectId && names.has(result.projectId)) {
          result.projectName = names.get(result.projectId) as string;
        }
      }
    }
  });
}

export function planDeployment(ctx: ServiceContext, input: PlanDeploymentInput): Deployment {
  const pkg = requirePackage(ctx, input.packageId);
  // "deploying" with no open deployment = an earlier rollout was cancelled part
  // way; the rest of the projects can still be planned.
  if (pkg.status !== "approved" && pkg.status !== "deploying") {
    throw new Error(
      `${pkg.id} is ${pkg.status.replace("_", " ")}. Only approved packages can be deployed` +
        (pkg.status === "in_review" ? " — it is still waiting for approval." : "."),
    );
  }
  assertPackageIntegrity(ctx, pkg, "planning a deployment");
  const active = listDeployments(ctx).find(
    (deployment) => deployment.packageId === pkg.id && !FINISHED_DEPLOYMENT.includes(deployment.status),
  );
  if (active) throw new Error(`${pkg.id} already has an open deployment, ${active.id} (${active.status}).`);

  const settings = getSettings(ctx);
  const sandbox = getSandbox(ctx, pkg.sandboxId);
  const requested = (input.waves ?? []).map((wave) => ({
    name: (wave.name ?? "").trim().replace(/\s+/g, " "),
    kind: wave.kind,
    projectIds: [...new Set((wave.projectIds ?? []).map((id) => String(id).trim()).filter(Boolean))],
  }));

  // Every rollout starts in the sandbox. A model sandbox has no project to
  // write to, so its wave re-runs the tests on the sandbox model instead.
  if (!requested.some((wave) => wave.kind === "sandbox")) {
    requested.unshift({
      name: "Sandbox",
      kind: "sandbox",
      projectIds: sandbox?.kind === "project" && sandbox.sandboxProjectId ? [sandbox.sandboxProjectId] : [],
    });
  }

  const problems: string[] = [];
  const seen = new Map<string, string>();
  requested.forEach((wave, index) => {
    const label = wave.name || `Wave ${index + 1}`;
    if (!wave.name) problems.push(`Wave ${index + 1} needs a name.`);
    if (!WAVE_KINDS.includes(wave.kind)) problems.push(`${label}: unknown wave kind "${String(wave.kind)}".`);
    if (wave.kind === "sandbox") {
      if (index !== 0) problems.push(`${label}: the sandbox wave must come first.`);
      if (sandbox?.kind !== "project" && wave.projectIds.length > 0) {
        problems.push(`${label}: ${pkg.id} comes from a model sandbox, so its sandbox wave has no projects.`);
      }
    } else if (wave.projectIds.length === 0) {
      problems.push(`${label} has no projects.`);
    }
    if (wave.projectIds.length > settings.maxProjectsPerWave) {
      problems.push(`${label} has ${wave.projectIds.length} projects; the limit is ${settings.maxProjectsPerWave} per wave (Settings).`);
    }
    for (const projectId of wave.projectIds) {
      const other = seen.get(projectId);
      if (other !== undefined) {
        const name = input.projectNames?.[projectId] ?? projectId;
        problems.push(`${name} is in both ${other} and ${label}; a project deploys in one wave only.`);
      } else seen.set(projectId, label);
    }
  });
  if (requested.filter((wave) => wave.kind !== "sandbox").length === 0) {
    problems.push("Add at least one wave of projects.");
  }
  if (problems.length > 0) throw new Error(problems.join(" "));

  const policy: DeploymentPolicy = {
    maxExceptionsPerWave: Math.max(0, input.policy?.maxExceptionsPerWave ?? settings.maxExceptionsPerWave),
    haltOnFailure: input.policy?.haltOnFailure ?? true,
    requireManualPromotion: input.policy?.requireManualPromotion ?? true,
  };
  if (ctx.workspace === "live" && !policy.requireManualPromotion) {
    throw new Error("Live waves require manual promotion and a typed confirmation for each wave.");
  }

  const id = `DEP-${String(nextSequence(ctx.workspace, "deployment")).padStart(4, "0")}`;
  const deployment: Deployment = {
    id,
    packageId: pkg.id,
    packageTitle: pkg.title,
    packageHash: pkg.contentHash as string,
    status: "planned",
    policy,
    waves: requested.map(
      (wave, index): Wave => ({
        index,
        name: wave.name,
        kind: wave.kind,
        projectIds: wave.projectIds,
        status: "pending",
        results: wave.projectIds.map((projectId) => pendingResult(projectId, input.projectNames?.[projectId] ?? projectId)),
      }),
    ),
    createdAt: nowIso(ctx),
    createdBy: ctx.actor.name,
  };
  putDoc(ctx.workspace, "deployment", deployment);
  const projectCount = deployment.waves.reduce((sum, wave) => sum + wave.projectIds.length, 0);
  recordAudit(ctx, {
    action: "deployment.plan",
    entityType: "deployment",
    entityId: id,
    summary: `Planned ${id} for ${pkg.id} "${pkg.title}": ${plural(deployment.waves.length, "wave")}, ${plural(projectCount, "project")}`,
    detail: {
      packageId: pkg.id,
      packageHash: deployment.packageHash,
      policy,
      waves: deployment.waves.map((wave) => ({ name: wave.name, kind: wave.kind, projects: wave.projectIds.length })),
    },
  });
  void fillProjectNames(ctx, id).catch(() => undefined);
  return deployment;
}

// ---------------------------------------------------------------------------
// Starting a wave
// ---------------------------------------------------------------------------

/**
 * Validates and marks a wave running. Synchronous on purpose: the check that
 * no other wave of this deployment is in flight and the registration that
 * follows it can't be interleaved by another request.
 */
function beginWave(ctx: ServiceContext, id: string, waveIndex: number, options: { promotion?: boolean } = {}): Deployment {
  const deployment = requireDeployment(ctx, id);
  if (FINISHED_DEPLOYMENT.includes(deployment.status)) {
    throw new Error(`${id} is ${deployment.status.replace("_", " ")}; no more waves can start.`);
  }
  if (deployment.status === "paused") {
    throw new Error(`${id} is paused${deployment.pause ? `: ${deployment.pause.message}` : "."} Resume it before starting a wave.`);
  }
  // An automatic promotion runs inside the registered executor, so it is the one in flight.
  if (!options.promotion && isDeploymentRunning(ctx, id)) throw new Error(`A wave of ${id} is already running.`);
  const wave = deployment.waves[waveIndex];
  if (!wave) throw new Error(`${id} has no wave ${waveIndex + 1}.`);
  for (const earlier of deployment.waves.slice(0, waveIndex)) {
    if (!waveFinished(earlier)) throw new Error(`${earlier.name} hasn't finished yet; waves run in order.`);
    if (earlier.results.some((result) => result.status === "failed")) {
      throw new Error(`${earlier.name} has failed projects. Retry them deliberately or cancel before promoting another wave.`);
    }
  }

  const now = nowIso(ctx);
  if (wave.results.some((result) => result.status === "failed")) {
    throw new Error(`${wave.name} has failed projects. Retry them deliberately before continuing this wave.`);
  }
  const startable = isSandboxCheck(wave)
    ? wave.results.length === 0
    : wave.results.some((result) => result.status === "pending");
  if (!startable) {
    throw new Error(`${wave.name} has already run (${wave.status.replace(/_/g, " ")}). Retry individual projects instead.`);
  }

  const pkg = requirePackage(ctx, deployment.packageId);
  if (ctx.workspace === "live" && !deployment.policy.requireManualPromotion) {
    throw new Error("Live waves require manual promotion and a typed confirmation for each wave. Plan a new deployment.");
  }
  if (pkg.status !== "approved" && pkg.status !== "deploying") {
    throw new Error(`${pkg.id} is ${pkg.status.replace("_", " ")}; only approved packages deploy.`);
  }
  assertPackageIntegrity(ctx, pkg, `starting ${wave.name} of ${id}`);
  if (pkg.contentHash !== deployment.packageHash) {
    throw new Error(`${pkg.id} was re-sealed with different content after ${id} was planned. Plan a new deployment.`);
  }

  deployment.status = "running";
  deployment.pause = undefined;
  wave.status = "running";
  wave.startedAt = wave.startedAt ?? now;
  wave.completedAt = undefined;
  putDoc(ctx.workspace, "deployment", deployment);
  if (pkg.status === "approved") setPackageStatus(ctx, pkg.id, "deploying", `${id} started`);
  recordAudit(ctx, {
    action: "deployment.wave_start",
    entityType: "deployment",
    entityId: id,
    summary: `Started ${wave.name} of ${id} (${isSandboxCheck(wave) ? "sandbox check" : plural(wave.projectIds.length, "project")})`,
    detail: { waveIndex, packageId: pkg.id, packageHash: pkg.contentHash },
  });
  return deployment;
}

/**
 * Starts a wave in the background and returns at once. `confirm` must be the
 * deployment id, typed by the person promoting the wave: this writes to Forma.
 */
export function startWave(ctx: ServiceContext, deploymentId: string, waveIndex: number, input: { confirm: string }): Deployment {
  const existing = requireDeployment(ctx, deploymentId);
  if ((input?.confirm ?? "").trim() !== existing.id) {
    throw new Error(`Type ${existing.id} to confirm. Starting a wave writes to every project in it.`);
  }
  const deployment = beginWave(ctx, deploymentId, waveIndex);
  // Defer execution until it is registered: its first store read must never
  // mistake this newly started wave for work interrupted by a restart.
  const promise = Promise.resolve().then(() => runWaves(ctx, deploymentId, waveIndex)).catch((error) => recoverFromCrash(ctx, deploymentId, waveIndex, error));
  track(runKey(ctx, deploymentId), promise);
  return deployment;
}

/** The awaitable form of startWave (seed, tests). Same checks, minus the typed confirmation. */
export async function executeWave(ctx: ServiceContext, deploymentId: string, waveIndex: number): Promise<Deployment> {
  if (ctx.workspace === "live") throw new Error("Live waves must be started with a typed confirmation through startWave.");
  beginWave(ctx, deploymentId, waveIndex);
  const promise = Promise.resolve().then(() => runWaves(ctx, deploymentId, waveIndex)).catch((error) => {
    recoverFromCrash(ctx, deploymentId, waveIndex, error);
    throw error;
  });
  track(runKey(ctx, deploymentId), promise);
  return promise;
}

/** A bug must not leave a deployment stuck "running": pause it, say why, keep the evidence. */
function recoverFromCrash(ctx: ServiceContext, id: string, waveIndex: number, error: unknown): Deployment {
  console.error(`Deployment ${id} wave ${waveIndex + 1} stopped unexpectedly:`, error);
  const message = `Stopped unexpectedly: ${errorMessage(error)}`;
  const deployment = updateDeployment(ctx, id, (fresh) => {
    // Every wave, not just the one started: automatic promotion may have moved on.
    for (const wave of fresh.waves) {
      const stuck = wave.results.filter((result) => result.status === "running");
      for (const result of stuck) {
        result.status = "failed";
        result.message = `${message}. Some writes may have completed — check the project before retrying.`;
        result.completedAt = nowIso(ctx);
      }
      if (stuck.length > 0 || wave.status === "running") wave.status = computeWaveStatus(wave);
    }
    if (!FINISHED_DEPLOYMENT.includes(fresh.status)) {
      fresh.status = "paused";
      fresh.pause = { reason: "halt", message, at: nowIso(ctx), waveIndex };
    }
  });
  recordAudit(ctx, {
    action: "deployment.error",
    entityType: "deployment",
    entityId: id,
    summary: `${id} paused: ${message}`,
    detail: { waveIndex, tone: "bad" },
  });
  return deployment;
}

// ---------------------------------------------------------------------------
// Executing
// ---------------------------------------------------------------------------

type Fixtures = { tests: RegressionTest[]; missingTests: string[] };

function loadFixtures(ctx: ServiceContext, pkg: ChangePackage): Fixtures {
  const tests: RegressionTest[] = [];
  const missingTests: string[] = [];
  for (const id of pkg.validationTestIds) {
    const test = getTest(ctx, id);
    if (test) tests.push(test);
    else missingTests.push(id);
  }
  return { tests, missingTests };
}

/**
 * What to capture around a deployment: the domains the package touches, what
 * those need to be verified (permissions hang off folders), and what the
 * validation tests read — a test against an uncaptured domain is skipped,
 * which would let a broken project through as "verified".
 */
export function deploymentDomains(changes: Change[], tests: RegressionTest[]): Domain[] {
  const set = new Set<Domain>(changes.map((change) => change.domain));
  for (const test of tests) for (const domain of assertionDomains(test.assertion)) set.add(domain);
  if (set.has("permissions")) {
    set.add("folders");
    // Project administrators are excluded from "no user-level permissions".
    set.add("members");
  }
  if (["members", "permissions", "reviews", "submittals"].some((domain) => set.has(domain as Domain))) {
    set.add("roles");
    set.add("companies");
  }
  return ALL_DOMAINS.filter((domain) => set.has(domain));
}

function sameChange(a: Change, b: Change): boolean {
  return (
    canonicalJson({ entity: a.entity, key: a.key, op: a.op, before: a.before, after: a.after }) ===
    canonicalJson({ entity: b.entity, key: b.key, op: b.op, before: b.before, after: b.after })
  );
}

function blockingFailures(results: TestResult[], tests: RegressionTest[]): TestResult[] {
  return results.filter((result) => result.severity === "blocker" && (
    result.status === "fail" || result.status === "error" ||
    (result.status === "skipped" && tests.some((test) => test.id === result.testId && test.enabled))
  ));
}

/** Runs the package's validation tests on a model and stores the run (target kind "deployment"). */
function validationRun(
  ctx: ServiceContext,
  input: {
    deployment: Deployment;
    pkg: ChangePackage;
    wave: Wave;
    fixtures: Fixtures;
    model: ConfigModel;
    label: string;
    projectId?: string;
    snapshotId?: string;
  },
): TestRun | null {
  if (input.fixtures.tests.length === 0) return null;
  return runTestsOnModel(ctx, {
    target: {
      kind: "deployment",
      id: input.deployment.id,
      label: `${input.deployment.id} · ${input.wave.name} · ${input.label}`,
      projectId: input.projectId,
    },
    model: input.model,
    testIds: input.fixtures.tests.map((test) => test.id),
    snapshotId: input.snapshotId,
    context: {
      packageId: input.pkg.id,
      deploymentId: input.deployment.id,
      waveIndex: input.wave.index,
      phase: "post",
    },
  });
}

/**
 * A permission write on a folder the project doesn't have can only fail.
 * Saying so before writing gives a precise message instead of a source error.
 * Only trusted when the folder walk was complete (a truncated capture can't
 * prove a folder is absent) and the package doesn't create the folder itself.
 */
function preflight(change: Change, model: ConfigModel, addedFolders: Set<string>): string | null {
  if (change.entity !== "permission" || change.op === "remove") return null;
  if (!model.domains.includes("folders")) return null;
  if (model.warnings.some((warning) => /truncat|limit|stopped/i.test(warning))) return null;
  const row = (change.after ?? change.before) as Partial<FolderPermission> | null;
  const key = row?.folderKey;
  if (!key || addedFolders.has(key) || model.folders.some((folder) => folder.key === key)) return null;
  return `Folder ${row?.folderPath ?? key} does not exist in this project, so the permission can't be set. Nothing was written.`;
}

function summarizeOutcome(input: {
  changes: Change[];
  apply: ApplyResult[];
  verification: ProjectResult["verification"];
  run: TestRun | null;
  fixtures: Fixtures;
  supportOf: (change: Change) => Change["support"];
}): { status: "verified" | "exception"; message: string } {
  const problems: string[] = [];
  input.changes.forEach((change, index) => {
    const check = input.verification[index];
    if (check?.ok) return;
    const applied = input.apply[index];
    if (applied?.status === "manual" || (input.supportOf(change) === "manual" && applied?.status !== "failed")) {
      problems.push(`Manual step pending: ${change.label}`);
    } else if (applied?.status === "failed") {
      problems.push(`${change.label}: ${applied.message}`);
    } else {
      problems.push(`${change.label}: expected ${check?.expected ?? "the new state"}, found ${check?.actual ?? "nothing"}`);
    }
  });
  const blockers = input.run ? blockingFailures(input.run.results, input.fixtures.tests) : [];
  for (const blocker of blockers) problems.push(`Blocker test ${blocker.status === "skipped" ? "could not run" : "failed"}: ${blocker.testName}`);

  if (problems.length > 0) return { status: "exception", message: problems.join(" · ") };

  const counts = { applied: 0, noop: 0, manual: 0 };
  for (const result of input.apply) {
    if (result.status === "applied") counts.applied++;
    else if (result.status === "noop") counts.noop++;
    else if (result.status === "manual") counts.manual++;
  }
  const parts = [`${counts.applied} applied`];
  if (counts.noop) parts.push(`${counts.noop} already in place`);
  if (counts.manual) parts.push(`${counts.manual} done by hand`);
  let message = `${parts.join(", ")}; all ${input.changes.length} changes verified by read-back`;
  if (input.run) {
    const summary = input.run.summary;
    message += `; validation ${summary.passed}/${summary.total} passed`;
    if (summary.failed) message += ` (${summary.failed} non-blocker failure${summary.failed === 1 ? "" : "s"})`;
  }
  if (input.fixtures.missingTests.length) {
    message += `; ${plural(input.fixtures.missingTests.length, "validation test")} no longer exist`;
  }
  return { status: "verified", message: message + "." };
}

/** Steps 1–6 for one project. Never throws: problems become the result's status and message. */
async function deployProject(
  ctx: ServiceContext,
  deployment: Deployment,
  pkg: ChangePackage,
  wave: Wave,
  projectId: string,
  fixtures: Fixtures,
): Promise<ProjectResult> {
  let release: () => void;
  try {
    release = claimProjectWrite(ctx, projectId, `deployment ${deployment.id}`);
  } catch (error) {
    const previous = wave.results.find((result) => result.projectId === projectId);
    return {
      projectId, projectName: previous?.projectName ?? projectId, status: "failed",
      preSnapshotId: previous?.preSnapshotId, apply: [], verification: [],
      message: `${errorMessage(error)} Nothing was written by this attempt.`,
      startedAt: nowIso(ctx), completedAt: nowIso(ctx),
    };
  }
  try {
    return await deployProjectUnlocked(ctx, deployment, pkg, wave, projectId, fixtures);
  } finally {
    release();
  }
}

async function deployProjectUnlocked(
  ctx: ServiceContext,
  deployment: Deployment,
  pkg: ChangePackage,
  wave: Wave,
  projectId: string,
  fixtures: Fixtures,
): Promise<ProjectResult> {
  const startedAt = nowIso(ctx);
  const previous = wave.results.find((result) => result.projectId === projectId);
  let projectName = previous?.projectName ?? projectId;
  const domains = deploymentDomains(pkg.changes, fixtures.tests);
  const done = (result: Omit<ProjectResult, "projectId" | "projectName" | "startedAt" | "completedAt">): ProjectResult => ({
    projectId,
    projectName,
    preSnapshotId: previous?.preSnapshotId,
    ...result,
    startedAt,
    completedAt: nowIso(ctx),
  });

  // 1. Pre-deploy snapshot: the state a rollback restores.
  let pre: Snapshot;
  try {
    pre = await captureSnapshot(ctx, {
      projectId,
      domains,
      kind: "pre-deploy",
      label: `Pre-deploy ${deployment.id} · ${projectName}`,
      deploymentId: deployment.id,
    });
  } catch (error) {
    return done({
      status: "failed",
      apply: [],
      verification: [],
      message: `Pre-deploy capture failed: ${errorMessage(error)}. Nothing was written.`,
    });
  }
  projectName = pre.projectName ?? projectName;
  // Retain the first baseline across retries. Capturing the partially written
  // project for retry preflight must not erase the original rollback target.
  const rollbackSnapshotId = previous?.preSnapshotId ?? pre.id;
  updateDeployment(ctx, deployment.id, (fresh) => {
    const running = fresh.waves[wave.index].results.find((result) => result.projectId === projectId);
    if (running) running.preSnapshotId = rollbackSnapshotId;
  });

  // 2. Changes already in their target state are not written again.
  const preChecks = verifyChanges(pkg.changes, pre.model);
  const addedFolders = new Set(
    pkg.changes.filter((change) => change.entity === "folder" && change.op === "add").map((change) => change.key),
  );
  const apply: ApplyResult[] = new Array(pkg.changes.length);
  const toSend: Array<{ index: number; change: Change }> = [];
  pkg.changes.forEach((change, index) => {
    if (preChecks[index]?.ok) {
      apply[index] = { changeId: change.id, label: change.label, status: "noop", message: "Already in the target state; nothing written." };
      return;
    }
    const refusal = preflight(change, pre.model, addedFolders);
    if (refusal) {
      apply[index] = { changeId: change.id, label: change.label, status: "failed", message: refusal };
      return;
    }
    toSend.push({ index, change });
  });

  // 3. Write. The source applies sequentially and never retries.
  if (toSend.length > 0) {
    try {
      const results = await ctx.source.applyChanges(projectId, toSend.map((item) => item.change));
      toSend.forEach((item, position) => {
        const result =
          results[position]?.changeId === item.change.id
            ? results[position]
            : results.find((candidate) => candidate.changeId === item.change.id);
        apply[item.index] = result ?? {
          changeId: item.change.id,
          label: item.change.label,
          status: "failed",
          message: "The hub returned no result for this change.",
        };
      });
    } catch (error) {
      for (const item of toSend) {
        apply[item.index] = {
          changeId: item.change.id,
          label: item.change.label,
          status: "failed",
          message: `Apply stopped: ${errorMessage(error)}. Some writes may have completed; the read-back below shows what is in place.`,
        };
      }
    }
  }

  // 4. Read back and verify.
  let post: Snapshot;
  try {
    post = await captureSnapshot(ctx, {
      projectId,
      domains,
      kind: "post-deploy",
      label: `Post-deploy ${deployment.id} · ${projectName}`,
      deploymentId: deployment.id,
    });
  } catch (error) {
    return done({
      status: "failed",
      preSnapshotId: rollbackSnapshotId,
      apply,
      verification: [],
      message:
        `Post-deploy capture failed: ${errorMessage(error)}. ` +
        `${toSend.length ? "Changes were sent but could not be verified" : "Nothing was written"} — check the project.`,
    });
  }
  const verification = verifyChanges(pkg.changes, post.model);

  // 5. Validation tests on what the project holds now.
  let run: TestRun | null = null;
  let runError: string | null = null;
  try {
    run = validationRun(ctx, { deployment, pkg, wave, fixtures, model: post.model, label: projectName, projectId, snapshotId: post.id });
  } catch (error) {
    runError = errorMessage(error);
  }

  // 6. Outcome.
  const outcome = summarizeOutcome({
    changes: pkg.changes,
    apply,
    verification,
    run,
    fixtures,
    supportOf: (change) => ctx.source.supportFor(change),
  });
  return done({
    status: runError ? "exception" : outcome.status,
    preSnapshotId: rollbackSnapshotId,
    postSnapshotId: post.id,
    apply,
    verification,
    testRunId: run?.id,
    testSummary: run?.summary,
    message: runError ? `${outcome.message} Validation tests could not run: ${runError}` : outcome.message,
  });
}

/**
 * The sandbox wave of a model sandbox: confirm the package still matches the
 * sandbox's diff, and re-run the validation tests on the sandbox model.
 */
async function checkSandbox(
  ctx: ServiceContext,
  deployment: Deployment,
  pkg: ChangePackage,
  wave: Wave,
  fixtures: Fixtures,
): Promise<ProjectResult> {
  const startedAt = nowIso(ctx);
  const sandbox = getSandbox(ctx, pkg.sandboxId);
  if (!sandbox) {
    return {
      projectId: pkg.sandboxId,
      projectName: "Sandbox",
      status: "failed",
      apply: [],
      verification: [],
      message: `Sandbox ${pkg.sandboxId} no longer exists, so the package can't be checked against it.`,
      startedAt,
      completedAt: nowIso(ctx),
    };
  }
  let current: Map<string, Change>;
  try {
    current = new Map(sandboxChanges(ctx, sandbox.id).map((change) => [change.id, change]));
  } catch (error) {
    return {
      projectId: sandbox.id,
      projectName: sandbox.name,
      status: "failed",
      apply: [],
      verification: [],
      message: `Couldn't diff sandbox "${sandbox.name}": ${errorMessage(error)}`,
      startedAt,
      completedAt: nowIso(ctx),
    };
  }
  const verification = pkg.changes.map((change) => {
    const now = current.get(change.id);
    const ok = Boolean(now) && sameChange(now as Change, change);
    return {
      changeId: change.id,
      label: change.label,
      ok,
      expected: "in the sandbox diff",
      actual: !now ? "no longer in the sandbox" : ok ? "matches the sandbox" : "differs from the sandbox",
    };
  });
  let run: TestRun | null = null;
  let runError: string | null = null;
  try {
    run = validationRun(ctx, { deployment, pkg, wave, fixtures, model: sandbox.working, label: sandbox.name });
  } catch (error) {
    runError = errorMessage(error);
  }
  const problems: string[] = [];
  const drifted = verification.filter((check) => !check.ok);
  if (drifted.length) problems.push(`${plural(drifted.length, "packaged change")} no longer match the sandbox (${drifted[0].label})`);
  if (run) for (const blocker of blockingFailures(run.results, fixtures.tests)) problems.push(`Blocker test ${blocker.status === "skipped" ? "could not run" : "failed"}: ${blocker.testName}`);
  if (runError) problems.push(`Validation tests could not run: ${runError}`);
  const summary = run?.summary;
  return {
    projectId: sandbox.id,
    projectName: sandbox.name,
    status: problems.length ? "exception" : "verified",
    apply: [],
    verification,
    testRunId: run?.id,
    testSummary: summary,
    message: problems.length
      ? problems.join(" · ")
      : `Package matches the sandbox diff (${plural(pkg.changes.length, "change")})` +
        (summary ? `; validation ${summary.passed}/${summary.total} passed on the sandbox model.` : "."),
    startedAt,
    completedAt: nowIso(ctx),
  };
}

function setResult(wave: Wave, result: ProjectResult): void {
  const index = wave.results.findIndex((candidate) => candidate.projectId === result.projectId);
  if (index >= 0) wave.results[index] = result;
  else wave.results.push(result);
}

/** Runs a wave, then — when the policy doesn't require manual promotion — the ones after it. */
async function runWaves(ctx: ServiceContext, id: string, waveIndex: number): Promise<Deployment> {
  let index = waveIndex;
  for (;;) {
    const { deployment, continueTo } = await runWave(ctx, id, index);
    if (continueTo === null) return deployment;
    try {
      beginWave(ctx, id, continueTo, { promotion: true });
    } catch (error) {
      recordAudit(ctx, {
        action: "deployment.promotion_blocked",
        entityType: "deployment",
        entityId: id,
        summary: `${id}: automatic promotion stopped — ${errorMessage(error)}`,
        detail: { waveIndex: continueTo, tone: "warn" },
      });
      return requireDeployment(ctx, id);
    }
    index = continueTo;
  }
}

async function runWave(
  ctx: ServiceContext,
  id: string,
  waveIndex: number,
): Promise<{ deployment: Deployment; continueTo: number | null }> {
  const planned = requireDeployment(ctx, id);
  const pkg = requirePackage(ctx, planned.packageId);
  const fixtures = loadFixtures(ctx, pkg);
  const wave = planned.waves[waveIndex];
  let halted = false;
  let stoppedBy: "paused" | "cancelled" | null = null;

  if (isSandboxCheck(wave)) {
    const result = await checkSandbox(ctx, planned, pkg, wave, fixtures);
    updateDeployment(ctx, id, (fresh) => setResult(fresh.waves[waveIndex], result));
  } else {
    for (const projectId of wave.projectIds) {
      const fresh = requireDeployment(ctx, id);
      if (fresh.status === "cancelled") {
        stoppedBy = "cancelled";
        break;
      }
      if (fresh.status === "paused") {
        stoppedBy = "paused";
        break;
      }
      const freshWave = fresh.waves[waveIndex];
      const existing = freshWave.results.find((result) => result.projectId === projectId);
      if (existing && existing.status !== "pending") continue;

      updateDeployment(ctx, id, (doc) =>
        setResult(doc.waves[waveIndex], {
          ...(existing ?? pendingResult(projectId, projectId)),
          status: "running",
          startedAt: nowIso(ctx),
          message: "Deploying…",
        }),
      );
      const result = await deployProject(ctx, fresh, pkg, freshWave, projectId, fixtures);
      updateDeployment(ctx, id, (doc) => setResult(doc.waves[waveIndex], result));
      const requests = result.apply.map((item) => item.request).filter(Boolean);
      recordAudit(ctx, {
        action: "deployment.project",
        entityType: "deployment",
        entityId: id,
        summary: `${id} · ${wave.name}: ${result.projectName} ${result.status}${result.status === "verified" ? "" : ` — ${result.message}`}`,
        detail: {
          waveIndex,
          projectId,
          status: result.status,
          apply: result.apply.map((item) => ({ changeId: item.changeId, status: item.status })),
          requests,
          preSnapshotId: result.preSnapshotId,
          postSnapshotId: result.postSnapshotId,
          testRunId: result.testRunId,
          tone: result.status === "verified" ? "good" : result.status === "exception" ? "warn" : "bad",
        },
      });
      if (result.status === "failed" && planned.policy.haltOnFailure) {
        halted = true;
        break;
      }
    }
  }
  return finishWave(ctx, id, waveIndex, { halted, stoppedBy });
}

/** Closes a wave and applies the gate. */
function finishWave(
  ctx: ServiceContext,
  id: string,
  waveIndex: number,
  input: { halted: boolean; stoppedBy: "paused" | "cancelled" | null },
): { deployment: Deployment; continueTo: number | null } {
  // Written inside the store callback; an object so TypeScript doesn't narrow it away.
  const outcome: {
    gate: "paused" | "halted" | "completed" | "promotion" | "stopped";
    open: number;
    continueTo: number | null;
  } = { gate: "promotion", open: 0, continueTo: null };
  const deployment = updateDeployment(ctx, id, (fresh) => {
    const wave = fresh.waves[waveIndex];
    const now = nowIso(ctx);
    // A pause or cancel that arrived while the last project was in flight
    // still wins: the gate must not overwrite a person's decision.
    const stoppedBy =
      input.stoppedBy ?? (fresh.status === "cancelled" ? "cancelled" : fresh.status === "paused" ? "paused" : null);
    if (stoppedBy === "cancelled") {
      for (const result of wave.results) {
        if (result.status === "pending") {
          result.status = "skipped";
          result.message = "Skipped: the deployment was cancelled.";
        }
      }
    }
    wave.status = computeWaveStatus(wave);
    if (waveFinished(wave)) wave.completedAt = now;
    outcome.open = openIssues(wave);
    if (stoppedBy) {
      outcome.gate = "stopped";
      return;
    }
    if (input.halted) {
      fresh.status = "paused";
      fresh.pause = {
        reason: "halt",
        message: `${wave.name} stopped at the first failed project (halt on failure). Retry it, then resume and start the wave again.`,
        at: now,
        waveIndex,
      };
      outcome.gate = "halted";
      return;
    }
    if (outcome.open > fresh.policy.maxExceptionsPerWave) {
      fresh.status = "paused";
      fresh.pause = {
        reason: "gate",
        message:
          `${wave.name} has ${plural(outcome.open, "unresolved exception")}; the policy allows ${fresh.policy.maxExceptionsPerWave}. ` +
          `Accept, retry or roll back the exceptions before promoting the next wave.`,
        at: now,
        waveIndex,
      };
      outcome.gate = "paused";
      return;
    }
    if (waveIndex === fresh.waves.length - 1) {
      fresh.status = "completed";
      fresh.completedAt = now;
      fresh.pause = undefined;
      outcome.gate = "completed";
      return;
    }
    fresh.status = "running";
    fresh.pause = undefined;
    outcome.gate = "promotion";
    if (!fresh.policy.requireManualPromotion) outcome.continueTo = waveIndex + 1;
  });

  const wave = deployment.waves[waveIndex];
  const c = waveCounts(wave);
  const tally = isSandboxCheck(wave)
    ? wave.results[0]?.message ?? "sandbox check"
    : `${c.verified}/${c.total} verified` +
      (c.exceptions ? `, ${plural(c.exceptions, "exception")}` : "") +
      (c.failed ? `, ${c.failed} failed` : "") +
      (c.skipped ? `, ${c.skipped} skipped` : "");
  recordAudit(ctx, {
    action: "deployment.wave_complete",
    entityType: "deployment",
    entityId: id,
    summary: `${id} · ${wave.name} ${wave.status.replace(/_/g, " ")}: ${tally}`,
    detail: {
      waveIndex,
      status: wave.status,
      counts: c,
      durationMs: wave.startedAt && wave.completedAt ? Date.parse(wave.completedAt) - Date.parse(wave.startedAt) : undefined,
      tone:
        wave.status === "passed"
          ? "good"
          : wave.status === "passed_with_exceptions" || wave.status === "paused"
            ? "warn"
            : wave.status === "failed"
              ? "bad"
              : "default",
    },
  });
  if (outcome.gate === "paused" || outcome.gate === "halted") {
    recordAudit(ctx, {
      action: "deployment.pause",
      entityType: "deployment",
      entityId: id,
      summary:
        outcome.gate === "paused"
          ? `${id} paused at the gate after ${wave.name}: ${plural(outcome.open, "open exception")} (policy allows ${deployment.policy.maxExceptionsPerWave})`
          : `${id} halted in ${wave.name} at the first failed project`,
      detail: { waveIndex, reason: deployment.pause?.reason, openIssues: outcome.open, tone: "warn" },
    });
  } else if (outcome.gate === "completed") {
    completeRelease(ctx, deployment);
  }
  return { deployment, continueTo: outcome.continueTo };
}

function completeRelease(ctx: ServiceContext, deployment: Deployment): void {
  const pkg = getPackage(ctx, deployment.packageId);
  if (pkg && (pkg.status === "deploying" || pkg.status === "approved")) {
    if (pkg.status === "approved") setPackageStatus(ctx, pkg.id, "deploying", `${deployment.id} started`);
    setPackageStatus(ctx, pkg.id, "released", `${deployment.id} completed`);
  }
  recordAudit(ctx, {
    action: "deployment.complete",
    entityType: "deployment",
    entityId: deployment.id,
    summary: `${deployment.id} completed: ${deployment.packageId} "${deployment.packageTitle}" released`,
    detail: { tone: "good" },
  });
}

/**
 * Re-applies the gate after an exception was accepted or a project retried.
 * Only a gate pause clears itself; a person's pause or a halt stays until resumed.
 */
function reevaluateGate(ctx: ServiceContext, deployment: Deployment, waveIndex: number): "cleared" | "completed" | null {
  if (deployment.status !== "paused" || deployment.pause?.reason !== "gate" || deployment.pause.waveIndex !== waveIndex) {
    return null;
  }
  const wave = deployment.waves[waveIndex];
  if (openIssues(wave) > deployment.policy.maxExceptionsPerWave) return null;
  deployment.pause = undefined;
  if (deployment.waves.every(waveFinished)) {
    deployment.status = "completed";
    deployment.completedAt = nowIso(ctx);
    return "completed";
  }
  deployment.status = "running";
  return "cleared";
}

function afterGate(ctx: ServiceContext, deployment: Deployment, gate: "cleared" | "completed" | null, why: string): void {
  if (gate === "cleared") {
    recordAudit(ctx, {
      action: "deployment.gate_clear",
      entityType: "deployment",
      entityId: deployment.id,
      summary: `${deployment.id} gate cleared (${why}); the next wave can be promoted`,
      detail: { tone: "good" },
    });
  } else if (gate === "completed") {
    completeRelease(ctx, deployment);
  }
}

// ---------------------------------------------------------------------------
// Exceptions, retries, pause / resume / cancel
// ---------------------------------------------------------------------------

export function acceptException(
  ctx: ServiceContext,
  deploymentId: string,
  waveIndex: number,
  projectId: string,
  comment: string,
): Deployment {
  const text = (comment ?? "").trim();
  if (!text) throw new Error("Say why this exception is acceptable; the reason is kept in the release record.");
  let projectName = projectId;
  let gate: "cleared" | "completed" | null = null;
  const deployment = updateDeployment(ctx, deploymentId, (fresh) => {
    if (fresh.status === "cancelled" || fresh.status === "rolled_back") {
      throw new Error(`${deploymentId} is ${fresh.status.replace("_", " ")}.`);
    }
    const wave = fresh.waves[waveIndex];
    if (!wave) throw new Error(`${deploymentId} has no wave ${waveIndex + 1}.`);
    const result = wave.results.find((candidate) => candidate.projectId === projectId);
    if (!result) throw new Error(`Project ${projectId} is not in ${wave.name}.`);
    projectName = result.projectName;
    if (result.status !== "exception") {
      throw new Error(`${result.projectName} is ${result.status.replace("_", " ")}; only exceptions can be accepted.`);
    }
    if (result.acceptance) throw new Error(`${result.projectName}'s exception was already accepted by ${result.acceptance.by}.`);
    result.acceptance = { by: ctx.actor.name, at: nowIso(ctx), comment: text };
    gate = reevaluateGate(ctx, fresh, waveIndex);
  });
  recordAudit(ctx, {
    action: "deployment.accept_exception",
    entityType: "deployment",
    entityId: deploymentId,
    summary: `${deploymentId}: accepted the exception on ${projectName} — ${text}`,
    detail: { waveIndex, projectId, comment: text, tone: "good" },
  });
  afterGate(ctx, deployment, gate, `exception on ${projectName} accepted`);
  return requireDeployment(ctx, deploymentId);
}

/**
 * Runs one project again (exception or failure only). This writes to Forma, so
 * it goes through the same integrity check as a wave, and is refused while a
 * wave of the deployment is running.
 */
export async function retryProject(
  ctx: ServiceContext,
  deploymentId: string,
  waveIndex: number,
  projectId: string,
  input?: { confirm: string },
): Promise<Deployment> {
  const deployment = requireDeployment(ctx, deploymentId);
  if (ctx.workspace === "live" && (input?.confirm ?? "").trim() !== deployment.id) {
    throw new Error(`Type ${deployment.id} to confirm. Retrying a project writes to it again.`);
  }
  if (deployment.status === "cancelled" || deployment.status === "rolled_back") {
    throw new Error(`${deploymentId} is ${deployment.status.replace("_", " ")}.`);
  }
  if (isDeploymentRunning(ctx, deploymentId)) {
    throw new Error(`A wave of ${deploymentId} is running. Wait for it to finish before retrying a project.`);
  }
  const wave = deployment.waves[waveIndex];
  if (!wave) throw new Error(`${deploymentId} has no wave ${waveIndex + 1}.`);
  const previous = wave.results.find((candidate) => candidate.projectId === projectId);
  if (!previous) throw new Error(`Project ${projectId} is not in ${wave.name}.`);
  if (previous.status !== "exception" && previous.status !== "failed") {
    throw new Error(`${previous.projectName} is ${previous.status.replace("_", " ")}; only exceptions and failures can be retried.`);
  }
  const pkg = requirePackage(ctx, deployment.packageId);
  assertPackageIntegrity(ctx, pkg, `retrying ${previous.projectName}`);
  if (pkg.contentHash !== deployment.packageHash) {
    throw new Error(`${pkg.id} was re-sealed with different content after ${deploymentId} was planned.`);
  }

  updateDeployment(ctx, deploymentId, (fresh) =>
    setResult(fresh.waves[waveIndex], { ...previous, status: "running", acceptance: undefined, message: "Retrying…" }),
  );
  recordAudit(ctx, {
    action: "deployment.retry",
    entityType: "deployment",
    entityId: deploymentId,
    summary: `${deploymentId}: retrying ${previous.projectName} (was ${previous.status})`,
    detail: { waveIndex, projectId, previous: previous.message },
  });

  const promise = Promise.resolve().then(async (): Promise<Deployment> => {
    const fixtures = loadFixtures(ctx, pkg);
    const fresh = requireDeployment(ctx, deploymentId);
    let result: ProjectResult;
    try {
      result = isSandboxCheck(fresh.waves[waveIndex])
        ? await checkSandbox(ctx, fresh, pkg, fresh.waves[waveIndex], fixtures)
        : await deployProject(ctx, fresh, pkg, fresh.waves[waveIndex], projectId, fixtures);
    } catch (error) {
      result = {
        ...previous,
        status: "failed",
        acceptance: undefined,
        message: `Retry stopped unexpectedly: ${errorMessage(error)}`,
        completedAt: nowIso(ctx),
      };
    }
    let gate: "cleared" | "completed" | null = null;
    const updated = updateDeployment(ctx, deploymentId, (doc) => {
      const target = doc.waves[waveIndex];
      setResult(target, { ...result, message: `Retried: ${result.message}` });
      target.status = computeWaveStatus(target);
      if (waveFinished(target)) target.completedAt = nowIso(ctx);
      gate = reevaluateGate(ctx, doc, waveIndex);
    });
    recordAudit(ctx, {
      action: "deployment.project",
      entityType: "deployment",
      entityId: deploymentId,
      summary: `${deploymentId} · ${wave.name}: retry of ${result.projectName} ${result.status}${result.status === "verified" ? "" : ` — ${result.message}`}`,
      detail: {
        waveIndex,
        projectId,
        retry: true,
        status: result.status,
        requests: result.apply.map((item) => item.request).filter(Boolean),
        tone: result.status === "verified" ? "good" : result.status === "exception" ? "warn" : "bad",
      },
    });
    afterGate(ctx, updated, gate, `${result.projectName} verified on retry`);
    return requireDeployment(ctx, deploymentId);
  });
  track(runKey(ctx, deploymentId), promise);
  return promise;
}

export function pauseDeployment(ctx: ServiceContext, id: string): Deployment {
  const deployment = updateDeployment(ctx, id, (fresh) => {
    if (fresh.status !== "running") {
      throw new Error(`${id} is ${fresh.status.replace("_", " ")}; only a running deployment can be paused.`);
    }
    fresh.status = "paused";
    fresh.pause = {
      reason: "manual",
      message: `Paused by ${ctx.actor.name}.`,
      at: nowIso(ctx),
      waveIndex: fresh.waves.find((wave) => wave.status === "running")?.index,
    };
  });
  const running = isDeploymentRunning(ctx, id);
  recordAudit(ctx, {
    action: "deployment.pause",
    entityType: "deployment",
    entityId: id,
    summary: `Paused ${id}${running ? " — the project in progress finishes, then the wave stops" : ""}`,
    detail: { reason: "manual", tone: "warn" },
  });
  return deployment;
}

/**
 * Lifts a pause. Resuming never writes anything: a wave that was stopped part
 * way is continued by starting it again (with the typed confirmation).
 */
export function resumeDeployment(ctx: ServiceContext, id: string): Deployment {
  let open = 0;
  let completed = false;
  const deployment = updateDeployment(ctx, id, (fresh) => {
    if (fresh.status !== "paused") throw new Error(`${id} is ${fresh.status.replace("_", " ")}, not paused.`);
    if (fresh.waves.some((wave) => wave.results.some((result) => result.status === "failed"))) {
      throw new Error(`${id} has failed projects. Retry them deliberately or cancel before resuming; an unknown write outcome cannot be released.`);
    }
    open = fresh.waves.reduce((sum, wave) => sum + openIssues(wave), 0);
    fresh.pause = undefined;
    if (fresh.waves.every(waveFinished)) {
      fresh.status = "completed";
      fresh.completedAt = nowIso(ctx);
      completed = true;
    } else {
      fresh.status = "running";
    }
  });
  recordAudit(ctx, {
    action: "deployment.resume",
    entityType: "deployment",
    entityId: id,
    summary: `Resumed ${id}${open ? ` with ${plural(open, "open exception")}` : ""}`,
    detail: { openIssues: open, tone: open ? "warn" : "default" },
  });
  if (completed) completeRelease(ctx, deployment);
  return requireDeployment(ctx, id);
}

export function cancelDeployment(ctx: ServiceContext, id: string): Deployment {
  let wroteAnything = false;
  const deployment = updateDeployment(ctx, id, (fresh) => {
    if (FINISHED_DEPLOYMENT.includes(fresh.status)) {
      throw new Error(`${id} is ${fresh.status.replace("_", " ")} and can't be cancelled.`);
    }
    fresh.status = "cancelled";
    fresh.pause = undefined;
    fresh.completedAt = nowIso(ctx);
    for (const wave of fresh.waves) {
      if (wave.status === "running") continue; // the executor skips its remaining projects
      for (const result of wave.results) {
        if (result.status === "pending") {
          result.status = "skipped";
          result.message = "Skipped: the deployment was cancelled.";
        }
      }
      if (wave.status === "pending" || wave.status === "paused") wave.status = computeWaveStatus(wave);
      if (isSandboxCheck(wave) && wave.results.length === 0) wave.status = "skipped";
    }
    wroteAnything = fresh.waves.some((wave) =>
      wave.results.some((result) => result.apply.some((item) => item.status === "applied")),
    );
  });
  const pkg = getPackage(ctx, deployment.packageId);
  if (pkg?.status === "deploying" && !wroteAnything && !isDeploymentRunning(ctx, id)) {
    setPackageStatus(ctx, pkg.id, "approved", `${id} was cancelled before anything was written`);
  }
  recordAudit(ctx, {
    action: "deployment.cancel",
    entityType: "deployment",
    entityId: id,
    summary: `Cancelled ${id}${wroteAnything ? " — projects already deployed keep the change (roll them back if needed)" : ""}`,
    detail: { wroteAnything, tone: "bad" },
  });
  return deployment;
}
