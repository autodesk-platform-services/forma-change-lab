import "server-only";

import type {
  ChangePackage,
  Deployment,
  HomeSummary,
  LifecycleStage,
  ProjectResult,
  TestRun,
  Wave,
} from "../model/types";
import type { ProjectSummary } from "../sources/types";
import { countDocs, listDocs } from "../store";
import type { ServiceContext } from "./context";
import { isSandboxCheck, listDeployments, waveCounts } from "./deployments";
import { releaseHistory } from "./history";
import { listPackages } from "./packages";
import { listPersonas } from "./personas";
import { listSandboxes, sandboxChanges } from "./sandboxes";
import { listTestRuns, listTests } from "./tests";
import { listValidations } from "./validation";

/**
 * The Change Lab home page: where every proposed standard is in the lifecycle,
 * the rollout in progress, and the outcome measures from the brief.
 *
 * Every metric is computed from stored records — nothing is typed in — and its
 * hint says exactly how, so a number on the home page can always be traced
 * back to the runs and deployments behind it. The one estimate (manual hours
 * avoided) says it is an estimate and what it assumes.
 */

/** Minutes of manual admin work one configuration change takes on one project. An assumption, stated in the hint. */
export const MANUAL_MINUTES_PER_CHANGE_PER_PROJECT = 3;

// ---------------------------------------------------------------------------
// Project counts
// ---------------------------------------------------------------------------

type HubCounts = { projects: number; templates: number; at: number };

declare global {
  // eslint-disable-next-line no-var
  var __changeLabHubCounts: Map<string, HubCounts> | undefined;
}

const COUNTS_TTL_MS = 5 * 60 * 1000;

function countsCache(): Map<string, HubCounts> {
  if (!globalThis.__changeLabHubCounts) globalThis.__changeLabHubCounts = new Map();
  return globalThis.__changeLabHubCounts;
}

function countSummaries(projects: Array<Pick<ProjectSummary, "classification" | "isSandbox">>): Omit<HubCounts, "at"> {
  let templates = 0;
  let production = 0;
  for (const project of projects) {
    if (project.classification === "template") templates++;
    else if (!project.isSandbox) production++;
  }
  return { projects: production, templates };
}

/** Refreshes the cached project/template counts from the hub. homeSummary is synchronous, so it reads the cache. */
export async function refreshHubCounts(ctx: ServiceContext): Promise<void> {
  const projects = await ctx.source.listProjects({ includeTemplates: true });
  countsCache().set(ctx.workspace, { ...countSummaries(projects), at: Date.now() });
}

function hubCounts(ctx: ServiceContext): Omit<HubCounts, "at"> {
  const cached = countsCache().get(ctx.workspace);
  if (!cached || Date.now() - cached.at > COUNTS_TTL_MS) {
    // Stale-while-revalidate: this render uses what is known, the next one the hub's answer.
    void refreshHubCounts(ctx).catch(() => undefined);
  }
  if (cached) return cached;
  if (ctx.workspace === "demo") {
    // The demo hub stores one document per project (docs/ARCHITECTURE.md › Demo hub).
    const docs = listDocs<{ summary?: ProjectSummary }>(ctx.workspace, "demoProject");
    return countSummaries(docs.map((doc) => doc.summary ?? {}));
  }
  // Live, before the first answer: the projects Change Lab has seen.
  const seen = new Set<string>();
  for (const deployment of listDeployments(ctx)) {
    for (const wave of deployment.waves) if (!isSandboxCheck(wave)) for (const id of wave.projectIds) seen.add(id);
  }
  return { projects: seen.size, templates: 0 };
}

// ---------------------------------------------------------------------------
// Metric helpers
// ---------------------------------------------------------------------------

function plural(count: number, word: string, suffix = "s"): string {
  return `${count} ${word}${count === 1 ? "" : suffix}`;
}

function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

export function formatDuration(ms: number): string {
  const seconds = Math.round(ms / 1000);
  if (seconds < 90) return `${seconds} s`;
  const minutes = ms / 60000;
  if (minutes < 90) return `${Math.round(minutes)} min`;
  const hours = minutes / 60;
  return `${hours < 10 ? hours.toFixed(1) : Math.round(hours)} h`;
}

function projectWaves(deployment: Deployment): Wave[] {
  return deployment.waves.filter((wave) => !isSandboxCheck(wave) && wave.kind !== "sandbox");
}

/** A project that received at least one write from the deployment (whatever happened later). */
function wasUpdated(result: ProjectResult): boolean {
  return result.apply.some((item) => item.status === "applied");
}

/** Runs before anything was deployed: sandbox and snapshot runs outside any deployment. */
function preProductionRuns(runs: TestRun[]): TestRun[] {
  return runs.filter(
    (run) => (run.target.kind === "sandbox" || run.target.kind === "snapshot") && !run.context?.deploymentId,
  );
}

/** Distinct (target, test) pairs that failed, so re-running the same broken sandbox doesn't inflate the count. */
function distinctFailures(runs: TestRun[], suite?: string): number {
  const seen = new Set<string>();
  for (const run of runs) {
    for (const result of run.results) {
      if (result.status !== "fail") continue;
      if (suite && result.suite !== suite) continue;
      seen.add(`${run.target.kind}:${run.target.id}:${result.testId}`);
    }
  }
  return seen.size;
}

type Metric = HomeSummary["metrics"][number];

function deploymentTimeMetric(deployments: Deployment[]): Metric {
  const durations: number[] = [];
  for (const deployment of deployments) {
    for (const wave of projectWaves(deployment)) {
      if (!wave.startedAt || !wave.completedAt || wave.results.every((r) => r.status === "pending")) continue;
      const ms = Date.parse(wave.completedAt) - Date.parse(wave.startedAt);
      if (Number.isFinite(ms) && ms >= 0) durations.push(ms);
    }
  }
  const value = median(durations);
  return {
    key: "deploymentTime",
    label: "Configuration deployment time",
    value: value === null ? "—" : formatDuration(value),
    hint:
      value === null
        ? "Median time per wave once a wave has run: first project started → last project verified."
        : `Median of ${plural(durations.length, "completed wave")} across ${plural(deployments.length, "deployment")}, ` +
          "first project started → last project verified (capture, write, read-back and tests included).",
  };
}

function projectsPerChangeMetric(deployments: Deployment[]): { metric: Metric; updated: Map<string, number> } {
  const updated = new Map<string, number>();
  for (const deployment of deployments) {
    const count = projectWaves(deployment).flatMap((wave) => wave.results).filter(wasUpdated).length;
    if (count > 0) updated.set(deployment.id, count);
  }
  const packages = new Set(deployments.filter((d) => updated.has(d.id)).map((d) => d.packageId));
  const total = [...updated.values()].reduce((sum, n) => sum + n, 0);
  const average = packages.size ? total / packages.size : null;
  return {
    updated,
    metric: {
      key: "projectsPerChange",
      label: "Projects updated per change",
      value: average === null ? "—" : String(Math.round(average * 10) / 10),
      hint:
        average === null
          ? "Projects that receive at least one write per change package, once something has been deployed."
          : `${plural(total, "project")} received at least one applied write from ` +
            `${plural(packages.size, "change package")}; one approved package replaces a project-by-project edit.`,
    },
  };
}

function failedTestsMetric(runs: TestRun[]): Metric {
  const pre = preProductionRuns(runs);
  const failures = distinctFailures(pre);
  return {
    key: "failedTestsCaught",
    label: "Failed tests caught before production",
    value: String(failures),
    hint:
      `Distinct test failures in ${plural(pre.length, "sandbox or snapshot run")} — found before anything was ` +
      "deployed (re-runs of the same failing test on the same target count once).",
  };
}

function exceptionsMetric(deployments: Deployment[]): Metric {
  let exceptions = 0;
  let accepted = 0;
  let failed = 0;
  for (const deployment of deployments) {
    for (const wave of projectWaves(deployment)) {
      const c = waveCounts(wave);
      exceptions += c.exceptions;
      accepted += c.accepted;
      failed += c.failed;
    }
  }
  return {
    key: "postDeploymentExceptions",
    label: "Post-deployment exceptions",
    value: String(exceptions + failed),
    hint:
      `Projects whose read-back didn't match the package after deployment, across ${plural(deployments.length, "deployment")}: ` +
      `${plural(exceptions, "exception")} (${accepted} accepted), ${failed} failed to process.`,
  };
}

function permissionErrorsMetric(runs: TestRun[]): Metric {
  const pre = preProductionRuns(runs);
  const failures = distinctFailures(pre, "permissions");
  return {
    key: "permissionErrorsBeforeRollout",
    label: "Permission errors identified before rollout",
    value: String(failures),
    hint: `Distinct permission-suite test failures in ${plural(pre.length, "sandbox or snapshot run")}, before any wave wrote to a project.`,
  };
}

function obsoleteMetric(packages: ChangePackage[], deployments: Deployment[]): Metric {
  const current = packages
    .filter((pkg) => pkg.status === "released" || pkg.status === "deploying")
    .sort((a, b) => (b.approvedAt ?? b.createdAt).localeCompare(a.approvedAt ?? a.createdAt))[0];
  if (!current) {
    return {
      key: "obsoleteStandards",
      label: "Projects remaining on obsolete standards",
      value: "—",
      hint: "Projects not yet on the latest released (or deploying) package, once a package is deploying.",
    };
  }
  const targets = new Set(current.deploymentTargets);
  const done = new Set<string>();
  let exceptions = 0;
  for (const deployment of deployments.filter((d) => d.packageId === current.id)) {
    for (const wave of projectWaves(deployment)) {
      for (const result of wave.results) {
        targets.add(result.projectId);
        if (result.status === "verified" || (result.status === "exception" && result.acceptance)) done.add(result.projectId);
        else if (result.status === "exception") exceptions++;
      }
    }
  }
  const remaining = [...targets].filter((id) => !done.has(id)).length;
  return {
    key: "obsoleteStandards",
    label: "Projects remaining on obsolete standards",
    value: String(remaining),
    hint:
      `${current.id} "${current.title}" targets ${plural(targets.size, "project")}; ${done.size} verified on it, ` +
      `${remaining} not yet` + (exceptions ? ` (${plural(exceptions, "open exception")} included)` : "") + ".",
  };
}

function manualHoursMetric(deployments: Deployment[], packages: ChangePackage[], updated: Map<string, number>): Metric {
  const byId = new Map(packages.map((pkg) => [pkg.id, pkg]));
  let changeProjects = 0;
  let changes = 0;
  let projects = 0;
  for (const deployment of deployments) {
    const count = updated.get(deployment.id) ?? 0;
    const pkg = byId.get(deployment.packageId);
    if (!count || !pkg) continue;
    changeProjects += pkg.changes.length * count;
    changes += pkg.changes.length;
    projects += count;
  }
  const hours = (changeProjects * MANUAL_MINUTES_PER_CHANGE_PER_PROJECT) / 60;
  return {
    key: "manualHoursAvoided",
    label: "Manual configuration hours avoided (estimate)",
    value: changeProjects ? `≈ ${hours < 10 ? hours.toFixed(1) : Math.round(hours)} h` : "—",
    hint:
      `Estimate, not a measurement: ${plural(changes, "change")} × ${plural(projects, "project")} updated = ` +
      `${changeProjects} project-changes × ${MANUAL_MINUTES_PER_CHANGE_PER_PROJECT} min of manual admin work each (assumed).`,
  };
}

// ---------------------------------------------------------------------------
// Summary
// ---------------------------------------------------------------------------

export function homeSummary(ctx: ServiceContext): HomeSummary {
  const sandboxes = listSandboxes(ctx);
  const activeSandboxes = sandboxes.filter((sandbox) => sandbox.status === "active");
  const packages = listPackages(ctx);
  const deployments = listDeployments(ctx);
  const runs = listTestRuns(ctx);
  const validations = listValidations(ctx);
  const personas = listPersonas(ctx);
  const hub = hubCounts(ctx);
  const awaitingApproval = packages.filter((pkg) => pkg.status === "in_review").length;
  const active = deployments.filter((d) => d.status === "running" || d.status === "paused");

  let proposed = 0;
  for (const sandbox of sandboxes.filter((item) => item.status !== "archived")) {
    try {
      proposed += sandboxChanges(ctx, sandbox.id).length;
    } catch {
      // A sandbox whose baseline can't be read shows no changes rather than breaking the home page.
    }
  }

  const stage = (stageName: LifecycleStage, count: number, label: string, href: string) => ({
    stage: stageName,
    count,
    label,
    href,
  });
  const lifecycle: HomeSummary["lifecycle"] = [
    stage("Capture", countDocs(ctx.workspace, "snapshot"), "configuration snapshots", "/snapshots"),
    stage("Sandbox", activeSandboxes.length, "active sandboxes", "/sandboxes"),
    stage("Change", proposed, "proposed changes in open sandboxes", "/changes"),
    stage("Test", runs.filter((run) => !run.context?.deploymentId).length, "test runs", "/tests/regression"),
    stage("Compare", personas.length, "personas for access comparison", "/simulate"),
    stage("Approve", awaitingApproval, "packages awaiting approval", "/approvals"),
    stage("Release", active.length, "deployments in progress", "/deployments"),
    stage("Verify", validations.length, "post-release validations", "/validation"),
  ];

  const latest = runs.find((run) => !run.context?.deploymentId) ?? runs[0];
  const focus =
    active[0] ?? deployments.find((d) => d.status === "planned");

  const perChange = projectsPerChangeMetric(deployments);
  const metrics: HomeSummary["metrics"] = [
    deploymentTimeMetric(deployments),
    perChange.metric,
    failedTestsMetric(runs),
    exceptionsMetric(deployments),
    permissionErrorsMetric(runs),
    obsoleteMetric(packages, deployments),
    manualHoursMetric(deployments, packages, perChange.updated),
  ];

  return {
    workspace: ctx.workspace,
    hubLabel: ctx.source.label,
    counts: {
      projects: hub.projects,
      templates: hub.templates,
      snapshots: lifecycle[0].count,
      sandboxes: sandboxes.length,
      activeSandboxes: activeSandboxes.length,
      personas: personas.length,
      tests: listTests(ctx).length,
      packages: packages.length,
      awaitingApproval,
      activeDeployments: active.length,
    },
    lifecycle,
    latestRun: latest
      ? { id: latest.id, label: latest.target.label, summary: latest.summary, at: latest.completedAt }
      : undefined,
    activeDeployment: focus
      ? {
          id: focus.id,
          packageId: focus.packageId,
          title: focus.packageTitle,
          status: focus.status,
          waves: focus.waves.map((wave) => {
            const c = waveCounts(wave);
            return {
              name: wave.name,
              status: wave.status,
              verified: c.verified,
              exceptions: c.exceptions,
              failed: c.failed,
              total: c.total,
            };
          }),
        }
      : undefined,
    metrics,
    recent: releaseHistory(ctx, { limit: 8 }),
  };
}

/** homeSummary with fresh project counts from the hub (await this in the page when a round trip is acceptable). */
export async function loadHomeSummary(ctx: ServiceContext): Promise<HomeSummary> {
  try {
    await refreshHubCounts(ctx);
  } catch {
    // The summary falls back to what the store knows.
  }
  return homeSummary(ctx);
}
