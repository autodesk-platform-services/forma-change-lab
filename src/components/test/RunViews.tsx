import Link from "next/link";
import { SUITE_LABELS, statusMeta, testSummaryText, testSummaryTone } from "@/components/status";
import { Chip, Disclosure, Meter, StatusIcon, StatusPill } from "@/components/ui";
import type { TestResult, TestRun } from "@/lib/model/types";

/** Pieces of the test-run pages. Server-compatible. */

export const TARGET_KIND_LABELS: Record<TestRun["target"]["kind"], string> = {
  sandbox: "Sandbox",
  snapshot: "Snapshot",
  project: "Project capture",
  deployment: "Deployment",
};

/** The page that holds a run's target, when there is one. */
export function targetHref(run: TestRun): string | null {
  switch (run.target.kind) {
    case "sandbox":
      return `/sandboxes/${encodeURIComponent(run.target.id)}`;
    case "snapshot":
      return `/snapshots/${encodeURIComponent(run.target.id)}`;
    case "project":
      return run.snapshotId ? `/snapshots/${encodeURIComponent(run.snapshotId)}` : null;
    case "deployment":
      return `/deployments/${encodeURIComponent(run.target.id)}`;
    default:
      return null;
  }
}

/** "48 passed, 2 failed" — the run header's count line. */
export function runHeadline(run: TestRun): string {
  const parts = [`${run.summary.passed} passed`];
  if (run.summary.failed) parts.push(`${run.summary.failed} failed`);
  if (run.summary.errored) parts.push(`${run.summary.errored} errored`);
  if (run.summary.skipped) parts.push(`${run.summary.skipped} skipped`);
  return parts.join(", ");
}

export function RunSummaryCell({ run }: { run: TestRun }) {
  const tone = testSummaryTone(run.summary);
  return (
    <div className="w-40 space-y-1">
      <Meter
        label={`Run ${run.id}`}
        total={run.summary.total}
        segments={[
          { value: run.summary.passed, tone: "good", label: "passed" },
          { value: run.summary.failed, tone: "bad", label: "failed" },
          { value: run.summary.errored, tone: "warn", label: "errored" },
          { value: run.summary.skipped, tone: "default", label: "skipped" },
        ]}
      />
      <p className={`tnum text-[11px] ${tone === "bad" ? "text-status-fail" : "text-adsk-gray"}`}>{testSummaryText(run.summary)}</p>
    </div>
  );
}

/** Failures and errors first and in full: message, expected vs actual, every evidence line. */
export function FailureList({ results, testHref }: { results: TestResult[]; testHref: (result: TestResult) => string }) {
  const rank = { blocker: 0, major: 1, minor: 2 } as const;
  const failures = results
    .filter((result) => result.status === "fail" || result.status === "error")
    .sort((a, b) => (rank[a.severity] ?? 3) - (rank[b.severity] ?? 3));
  return (
    <ol className="divide-y divide-adsk-offwhite">
      {failures.map((result) => {
        const meta = statusMeta("test", result.status);
        return (
          <li key={result.testId} className="px-4 py-3">
            <div className="flex flex-wrap items-start gap-2">
              <StatusIcon tone={meta.tone} label={meta.label} size="md" />
              <div className="min-w-0 flex-1">
                <p className="flex flex-wrap items-center gap-1.5 text-xs">
                  <Link href={testHref(result)} className="font-medium text-adsk-link hover:underline">
                    {result.testName}
                  </Link>
                  <StatusPill kind="severity" value={result.severity} />
                  <Chip className="text-adsk-gray">{SUITE_LABELS[result.suite] ?? result.suite}</Chip>
                </p>
                <p className="mt-1 text-xs text-status-fail">{result.message}</p>
                {(result.expected !== undefined || result.actual !== undefined) && (
                  <dl className="mt-1.5 grid max-w-3xl grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 text-[11px]">
                    {result.expected !== undefined && (
                      <>
                        <dt className="text-adsk-gray">Expected</dt>
                        <dd className="font-mono text-adsk-black">{result.expected}</dd>
                      </>
                    )}
                    {result.actual !== undefined && (
                      <>
                        <dt className="text-adsk-gray">Actual</dt>
                        <dd className="font-mono text-status-fail">{result.actual}</dd>
                      </>
                    )}
                  </dl>
                )}
                {result.evidence && result.evidence.length > 0 && (
                  <div className="mt-1.5">
                    <p className="font-legend text-[10px] uppercase tracking-wide text-adsk-gray">Evidence</p>
                    <ul className="mt-0.5 space-y-0.5 rounded bg-adsk-offwhite p-2">
                      {result.evidence.map((line, index) => (
                        <li key={index} className="font-mono text-[10px] text-adsk-black">
                          {line}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            </div>
          </li>
        );
      })}
    </ol>
  );
}

/** Tests whose status differs from the previous run on the same target. */
export function RunDelta({ run, previous }: { run: TestRun; previous: TestRun }) {
  const before = new Map(previous.results.map((result) => [result.testId, result]));
  const changed = run.results
    .map((result) => ({ result, was: before.get(result.testId) }))
    .filter(({ result, was }) => !was || was.status !== result.status);
  if (changed.length === 0) {
    return <p className="text-xs text-adsk-gray">Every test has the same result as in {previous.id}.</p>;
  }
  return (
    <Disclosure summary={`${changed.length} test${changed.length === 1 ? "" : "s"} changed since ${previous.id}`} defaultOpen={changed.length <= 6}>
      <ul className="space-y-1">
        {changed.map(({ result, was }) => {
          const now = statusMeta("test", result.status);
          const then = was ? statusMeta("test", was.status) : null;
          return (
            <li key={result.testId} className="flex flex-wrap items-center gap-1.5 text-xs">
              <StatusIcon tone={now.tone} label={now.label} />
              <span className="text-adsk-black">{result.testName}</span>
              <span className="text-[11px] text-adsk-gray">
                {then ? `${then.label} → ${now.label}` : `new in this run (${now.label})`}
              </span>
            </li>
          );
        })}
      </ul>
    </Disclosure>
  );
}
