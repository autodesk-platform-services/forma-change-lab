import Link from "next/link";
import { AutoSubmitSelect } from "@/components/ConfirmAction";
import { statusMeta, summarizeResults, testSummaryText } from "@/components/status";
import { EmptyState, Field, StatusIcon, TBody, TD, TH, THead, TR, Table, Time } from "@/components/ui";
import type { TestResult, TestRun } from "@/lib/model/types";

/**
 * Two integration runs side by side — typically the same suite on a legacy
 * configuration and on a project already on a new schema. Server-compatible.
 */

function verdict(results: TestResult[]): { pass: boolean; text: string } {
  const failed = results.filter((result) => result.status === "fail" || result.status === "error").length;
  return failed === 0 ? { pass: true, text: "PASS" } : { pass: false, text: "FAIL" };
}

function RunColumn({ run, results }: { run: TestRun; results: TestResult[] }) {
  const outcome = verdict(results);
  // Blockers first: the failure that stops a release is the one to read.
  const rank = { blocker: 0, major: 1, minor: 2 } as const;
  const failures = results
    .filter((result) => result.status === "fail" || result.status === "error")
    .sort((x, y) => (rank[x.severity] ?? 3) - (rank[y.severity] ?? 3));
  return (
    <div className={`rounded border px-3 py-2.5 ${outcome.pass ? "border-status-pass/60 bg-status-pass/10" : "border-status-fail bg-status-fail/5"}`}>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <p className="text-xs text-adsk-black">
          <span className="font-medium">{run.target.label}</span>:{" "}
          <span className={`font-legend ${outcome.pass ? "text-adsk-black" : "text-status-fail"}`}>{outcome.text}</span>
        </p>
        <Link href={`/tests/runs/${encodeURIComponent(run.id)}`} className="font-mono text-[11px] text-adsk-link hover:underline">
          {run.id}
        </Link>
      </div>
      <p className="mt-0.5 text-[11px] text-adsk-gray">
        {testSummaryText(summarizeResults(results))} ·{" "}
        <Time value={run.startedAt} mode="relative" />
      </p>
      {failures.length > 0 && (
        <ul className="mt-1.5 space-y-0.5">
          {failures.map((failure) => (
            <li key={failure.testId} className="text-xs text-status-fail">
              <span aria-hidden="true" className="mr-1">
                ✕
              </span>
              {failure.message}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function IntegrationCompare({
  a,
  b,
  choices,
}: {
  a: TestRun | null;
  b: TestRun | null;
  /** Integration runs to pick from (id, label). */
  choices: Array<{ value: string; label: string }>;
}) {
  if (!a || !b) {
    return (
      <EmptyState title="Run the integration suite on two configurations to compare them.">
        For a schema migration, run it on a snapshot of a project still on the legacy schema and on one already on the
        new schema (or a sandbox that models it). The two runs then line up here, test by test.
      </EmptyState>
    );
  }
  const only = (run: TestRun) => run.results.filter((result) => result.suite === "integration");
  const left = only(a);
  const right = only(b);
  const names = new Map<string, string>();
  for (const result of [...left, ...right]) names.set(result.testId, result.testName);
  const byId = (results: TestResult[]) => new Map(results.map((result) => [result.testId, result]));
  const leftById = byId(left);
  const rightById = byId(right);

  return (
    <div className="space-y-3">
      <form method="get" action="/tests/integration" className="grid gap-3 md:grid-cols-2">
        <Field label="Configuration A" htmlFor="cmp-a">
          <AutoSubmitSelect id="cmp-a" name="a" defaultValue={a.id}>
            {choices.map((choice) => (
              <option key={choice.value} value={choice.value}>
                {choice.label}
              </option>
            ))}
          </AutoSubmitSelect>
        </Field>
        <Field label="Configuration B" htmlFor="cmp-b">
          <AutoSubmitSelect id="cmp-b" name="b" defaultValue={b.id}>
            {choices.map((choice) => (
              <option key={choice.value} value={choice.value}>
                {choice.label}
              </option>
            ))}
          </AutoSubmitSelect>
        </Field>
      </form>

      <div className="grid gap-3 md:grid-cols-2">
        <RunColumn run={a} results={left} />
        <RunColumn run={b} results={right} />
      </div>

      <div className="rounded border border-adsk-lightgray">
        <Table caption="Integration results side by side" minWidth="44rem">
          <THead>
            <TH>Test</TH>
            <TH>{a.target.label}</TH>
            <TH>{b.target.label}</TH>
          </THead>
          <TBody>
            {[...names.entries()].map(([testId, name]) => {
              const l = leftById.get(testId);
              const r = rightById.get(testId);
              const differs = l?.status !== r?.status;
              return (
                <TR key={testId} tone={differs ? "warn" : undefined}>
                  <TD className="font-medium">{name}</TD>
                  {[l, r].map((result, index) => {
                    const meta = result ? statusMeta("test", result.status) : null;
                    return (
                      <TD key={index}>
                        {result && meta ? (
                          <span className="flex items-start gap-1.5">
                            <StatusIcon tone={meta.tone} label={meta.label} />
                            <span className={result.status === "fail" || result.status === "error" ? "text-status-fail" : ""}>
                              {result.status === "pass" ? meta.label : result.message}
                              {result.actual && result.status !== "pass" && (
                                <span className="block font-mono text-[10px] text-adsk-gray">Actual: {result.actual}</span>
                              )}
                            </span>
                          </span>
                        ) : (
                          <span className="text-adsk-gray">Not in this run</span>
                        )}
                      </TD>
                    );
                  })}
                </TR>
              );
            })}
          </TBody>
        </Table>
      </div>
    </div>
  );
}
