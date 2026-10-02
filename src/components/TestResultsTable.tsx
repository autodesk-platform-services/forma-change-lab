import Link from "next/link";
import type { TestResult, TestSummary } from "@/lib/model/types";
import { SUITE_HINTS, SUITE_LABELS, groupResultsBySuite, statusMeta, summarizeResults, testSummaryText } from "./status";
import { Disclosure, EmptyState, Meter, StatusIcon, StatusPill } from "./ui";

/**
 * Regression-test results grouped by suite, failures first. Each row: status
 * icon, test, severity, the evaluator's message, expected vs actual, and the
 * evidence (e.g. the grants that produced a persona's access) behind a
 * disclosure.
 *
 * Server-compatible.
 */

/** Pass / fail / error / skipped as a stacked bar plus the counts in words. */
export function TestSummaryBar({ summary, label }: { summary: TestSummary; label?: string }) {
  return (
    <div className="space-y-1">
      <Meter
        label={label ?? "Test results"}
        total={summary.total}
        segments={[
          { value: summary.passed, tone: "good", label: "passed" },
          { value: summary.failed, tone: "bad", label: "failed" },
          { value: summary.errored, tone: "warn", label: "errored" },
          { value: summary.skipped, tone: "default", label: "skipped" },
        ]}
      />
      <p className="tnum text-[11px] text-adsk-gray">{testSummaryText(summary)}</p>
    </div>
  );
}

function SuiteCounts({ summary }: { summary: TestSummary }) {
  return (
    <span className="tnum text-[10px] text-adsk-gray">
      {summary.passed}/{summary.total} passed
      {summary.failed > 0 && <span className="text-status-fail"> · {summary.failed} failed</span>}
      {summary.errored > 0 && <span className="text-status-fail"> · {summary.errored} errored</span>}
      {summary.skipped > 0 && <> · {summary.skipped} skipped</>}
    </span>
  );
}

function ResultRow({ result, testHref }: { result: TestResult; testHref?: (testId: string) => string }) {
  const meta = statusMeta("test", result.status);
  const failing = result.status === "fail" || result.status === "error";
  return (
    <tr className={`border-b border-adsk-offwhite align-top ${failing ? "bg-status-fail/5" : ""}`}>
      <td className="w-8 py-1.5 pl-3 pr-2">
        <StatusIcon tone={meta.tone} label={meta.label} />
      </td>
      <th scope="row" className="py-1.5 pr-3 text-left font-normal">
        {testHref ? (
          <Link href={testHref(result.testId)} className="text-adsk-link hover:underline">
            {result.testName}
          </Link>
        ) : (
          <span className="text-adsk-black">{result.testName}</span>
        )}
      </th>
      <td className="py-1.5 pr-3">
        <StatusPill kind="severity" value={result.severity} />
      </td>
      <td className="py-1.5 pr-3">
        <p className={failing ? "text-status-fail" : "text-adsk-black"}>{result.message}</p>
        {(result.expected !== undefined || result.actual !== undefined) && (
          <dl className="mt-0.5 grid grid-cols-[auto_1fr] gap-x-2 text-[11px]">
            {result.expected !== undefined && (
              <>
                <dt className="text-adsk-gray">Expected</dt>
                <dd className="font-mono text-adsk-black">{result.expected}</dd>
              </>
            )}
            {result.actual !== undefined && (
              <>
                <dt className="text-adsk-gray">Actual</dt>
                <dd className={`font-mono ${failing ? "text-status-fail" : "text-adsk-black"}`}>{result.actual}</dd>
              </>
            )}
          </dl>
        )}
        {result.evidence && result.evidence.length > 0 && (
          <Disclosure summary={`Evidence (${result.evidence.length})`} className="mt-1">
            <ul className="space-y-0.5 rounded bg-adsk-offwhite p-2">
              {result.evidence.map((line, index) => (
                <li key={index} className="font-mono text-[10px] text-adsk-gray">
                  {line}
                </li>
              ))}
            </ul>
          </Disclosure>
        )}
      </td>
    </tr>
  );
}

export function TestResultsTable({
  results,
  groupBySuite = true,
  hidePassed = false,
  testHref,
  emptyLabel = "No test results.",
}: {
  results: TestResult[];
  /** Default true. False renders one table in the given order. */
  groupBySuite?: boolean;
  /** Only failures, errors and skips. */
  hidePassed?: boolean;
  /** Link each test name, e.g. (id) => `/tests/regression/${id}`. */
  testHref?: (testId: string) => string;
  emptyLabel?: string;
}) {
  const shown = hidePassed ? results.filter((result) => result.status !== "pass") : results;
  if (shown.length === 0) {
    return <EmptyState title={hidePassed && results.length > 0 ? "Every test passed." : emptyLabel} />;
  }
  const groups = groupBySuite
    ? groupResultsBySuite(shown)
    : [{ suite: null, results: shown, summary: summarizeResults(shown) }];

  return (
    <div className="overflow-hidden rounded-lg border border-adsk-lightgray bg-adsk-white">
      {groups.map((group) => (
        <section key={group.suite ?? "all"} className="border-b border-adsk-lightgray last:border-b-0">
          {group.suite && (
            <header className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5 bg-adsk-offwhite px-3 py-1.5">
              <h3 className="text-xs text-adsk-black" title={SUITE_HINTS[group.suite]}>
                {SUITE_LABELS[group.suite]}
              </h3>
              <SuiteCounts summary={group.summary} />
            </header>
          )}
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left text-xs" style={{ minWidth: "40rem" }}>
              <caption className="sr-only">{group.suite ? `${SUITE_LABELS[group.suite]} test results` : "Test results"}</caption>
              <thead className="sr-only">
                <tr>
                  <th scope="col">Status</th>
                  <th scope="col">Test</th>
                  <th scope="col">Severity</th>
                  <th scope="col">Result</th>
                </tr>
              </thead>
              <tbody>
                {group.results.map((result) => (
                  <ResultRow key={result.testId} result={result} testHref={testHref} />
                ))}
              </tbody>
            </table>
          </div>
        </section>
      ))}
    </div>
  );
}
