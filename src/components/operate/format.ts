import type {
  Change,
  Deployment,
  ProjectResult,
  ReleaseValidationProject,
  TestSummary,
  VerificationCheck,
  Wave,
} from "@/lib/model/types";

/**
 * Pure helpers for the Operate pages (deployment monitor, validation,
 * rollback, history). Types-only imports, so server and client code can both
 * use them.
 */

export type SearchParams = Record<string, string | string[] | undefined>;

/** First value of a search param. */
export function firstParam(value: string | string[] | undefined): string | undefined {
  if (Array.isArray(value)) return value[0];
  return value === "" ? undefined : value;
}

/** A list param: repeated (`?projects=a&projects=b`) or comma-separated (`?projects=a,b`). */
export function listParam(value: string | string[] | undefined): string[] {
  const raw = Array.isArray(value) ? value : value ? [value] : [];
  return [
    ...new Set(
      raw
        .flatMap((item) => item.split(","))
        .map((item) => item.trim())
        .filter(Boolean),
    ),
  ];
}

export function errorText(error: unknown): string {
  return error instanceof Error && error.message ? error.message : String(error);
}

/** The "Sandbox" wave of a model sandbox has no projects: it re-checks the sandbox itself (mirrors services/deployments). */
export function isSandboxWave(wave: Pick<Wave, "kind" | "projectIds">): boolean {
  return wave.kind === "sandbox" && wave.projectIds.length === 0;
}

/** Every project result a deployment wrote to (it has a pre-deploy snapshot), with its wave. */
export function deployedResults(deployment: Deployment): Array<{ wave: Wave; result: ProjectResult }> {
  const rows: Array<{ wave: Wave; result: ProjectResult }> = [];
  for (const wave of deployment.waves) {
    if (isSandboxWave(wave)) continue;
    for (const result of wave.results) if (result.preSnapshotId) rows.push({ wave, result });
  }
  return rows;
}

/** Projects a rollback can be planned for: deployed, and not already rolled back. */
export function rollbackCandidates(deployment: Deployment): Array<{ wave: Wave; result: ProjectResult }> {
  return deployedResults(deployment).filter(({ result }) => result.status !== "rolled_back");
}

/** Exceptions nobody has accepted, plus failures — what the wave gate counts (mirrors services/deployments). */
export function openIssueResults(wave: Wave): ProjectResult[] {
  return wave.results.filter((result) => result.status === "failed" || (result.status === "exception" && !result.acceptance));
}

/** The wave to show by default: running, then the one the deployment paused on, then the last with results. */
export function defaultWaveIndex(deployment: Deployment): number {
  const running = deployment.waves.findIndex((wave) => wave.status === "running");
  if (running >= 0) return running;
  if (deployment.pause?.waveIndex !== undefined && deployment.waves[deployment.pause.waveIndex]) return deployment.pause.waveIndex;
  for (let index = deployment.waves.length - 1; index >= 0; index--) {
    if (deployment.waves[index].results.some((result) => result.status !== "pending")) return index;
  }
  return 0;
}

export function rollbackHref(deploymentId: string, projectIds: string[] = []): string {
  const params = new URLSearchParams({ deployment: deploymentId });
  if (projectIds.length > 0) params.set("projects", projectIds.join(","));
  return `/rollback?${params.toString()}`;
}

/** Pre-deploy snapshot links etc. — kept here so every Operate page links the same way. */
export const hrefs = {
  deployment: (id: string) => `/deployments/${encodeURIComponent(id)}`,
  pkg: (id: string) => `/packages/${encodeURIComponent(id)}`,
  snapshot: (id: string) => `/snapshots/${encodeURIComponent(id)}`,
  testRun: (id: string) => `/tests/runs/${encodeURIComponent(id)}`,
  validation: (id: string) => `/validation/${encodeURIComponent(id)}`,
  rollback: (id: string) => `/rollback/${encodeURIComponent(id)}`,
  validate: (deploymentId: string) => `/validation?deployment=${encodeURIComponent(deploymentId)}`,
};

/**
 * What a verification check proves, in the words of the release brief:
 * "Expected permission exists", "Old permission removed", "Review workflow
 * created", "User assigned expected role", "Folder hierarchy correct",
 * "Required configuration present".
 */
export function checkCategory(change: Pick<Change, "entity" | "op"> | undefined): string {
  if (!change) return "Required configuration present";
  switch (change.entity) {
    case "permission":
      return change.op === "remove" ? "Old permission removed" : "Expected permission exists";
    case "reviewWorkflow":
      return change.op === "remove" ? "Review workflow removed" : change.op === "add" ? "Review workflow created" : "Review workflow updated";
    case "member":
      return change.op === "remove" ? "User removed" : "User assigned expected role";
    case "folder":
      return "Folder hierarchy correct";
    case "submittalManager":
      return change.op === "remove" ? "Old submittal manager removed" : "Submittal manager assigned";
    default:
      return "Required configuration present";
  }
}

export type CategoryTally = { category: string; ok: number; total: number; failures: Array<{ projectName: string; check: VerificationCheck }> };

/** Checks across projects, grouped by what they prove. */
export function tallyChecks(projects: ReleaseValidationProject[], changes: Change[]): CategoryTally[] {
  const byId = new Map(changes.map((change) => [change.id, change]));
  const tallies = new Map<string, CategoryTally>();
  for (const project of projects) {
    for (const check of project.checks) {
      const category = checkCategory(byId.get(check.changeId));
      const tally = tallies.get(category) ?? { category, ok: 0, total: 0, failures: [] };
      tally.total += 1;
      if (check.ok) tally.ok += 1;
      else tally.failures.push({ projectName: project.projectName, check });
      tallies.set(category, tally);
    }
  }
  return [...tallies.values()];
}

/** The first clause of a service message: "Project A — permission conflict" style one-liners. */
export function shortReason(message: string): string {
  const first = message.split(" · ")[0]?.trim() ?? "";
  return first.length > 160 ? `${first.slice(0, 157)}…` : first;
}

export function sumSummaries(summaries: Array<TestSummary | undefined>): TestSummary | null {
  const present = summaries.filter((summary): summary is TestSummary => Boolean(summary));
  if (present.length === 0) return null;
  return present.reduce<TestSummary>(
    (sum, summary) => ({
      total: sum.total + summary.total,
      passed: sum.passed + summary.passed,
      failed: sum.failed + summary.failed,
      errored: sum.errored + summary.errored,
      skipped: sum.skipped + summary.skipped,
    }),
    { total: 0, passed: 0, failed: 0, errored: 0, skipped: 0 },
  );
}

/** Manual steps still open in a set of results: one entry per change, with its instruction and the projects waiting on it. */
export function pendingManualSteps(
  results: ProjectResult[],
): Array<{ changeId: string; label: string; instruction: string; projects: string[] }> {
  const steps = new Map<string, { changeId: string; label: string; instruction: string; projects: string[] }>();
  for (const result of results) {
    for (const apply of result.apply) {
      if (apply.status !== "manual") continue;
      const check = result.verification.find((candidate) => candidate.changeId === apply.changeId);
      if (check?.ok) continue; // done by hand and read back
      const step = steps.get(apply.changeId) ?? { changeId: apply.changeId, label: apply.label, instruction: apply.message, projects: [] };
      step.projects.push(result.projectName);
      steps.set(apply.changeId, step);
    }
  }
  return [...steps.values()];
}
