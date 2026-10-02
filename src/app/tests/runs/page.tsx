import type { Metadata } from "next";
import Link from "next/link";
import { AutoSubmitSelect } from "@/components/ConfirmAction";
import { WorkspaceGate } from "@/components/Gate";
import { param, type SearchParams } from "@/components/test/params";
import { RunSummaryCell, TARGET_KIND_LABELS, targetHref } from "@/components/test/RunViews";
import { SUITE_LABELS } from "@/components/status";
import { Card, Chip, EmptyState, Field, LinkButton, PageHeader, Pill, TBody, TD, TH, THead, TR, Table, TextLink, Time, plural } from "@/components/ui";
import { getRequestContext } from "@/lib/context";
import type { TestRun } from "@/lib/model/types";
import { listTestRuns } from "@/lib/services/tests";

export const metadata: Metadata = { title: "Test runs" };

const KINDS: Array<TestRun["target"]["kind"]> = ["sandbox", "snapshot", "project", "deployment"];
const PAGE_SIZE = 100;

export default async function TestRunsPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const { ctx, configProblems } = await getRequestContext();
  if (!ctx) return <WorkspaceGate configProblems={configProblems} />;
  const params = await searchParams;
  const kindParam = param(params, "kind");
  const kind = KINDS.find((candidate) => candidate === kindParam);
  const result = param(params, "result");
  const targetId = param(params, "target");

  const all = listTestRuns(ctx, targetId ? { targetId } : {});
  const filtered = all.filter(
    (run) =>
      (!kind || run.target.kind === kind) &&
      (result !== "failed" || run.summary.failed + run.summary.errored > 0),
  );
  const runs = filtered.slice(0, PAGE_SIZE);
  const failing = all.filter((run) => run.summary.failed + run.summary.errored > 0).length;

  return (
    <>
      <PageHeader
        title="Test runs"
        subtitle="Every run is kept as evidence: packages cite the run that validated their sandbox, deployments cite the run after every project."
        breadcrumbs={[{ label: "Regression tests", href: "/tests/regression" }, { label: "Test runs" }]}
        meta={
          <>
            <Pill>{plural(all.length, "run")}</Pill>
            {failing > 0 && <Pill tone="bad">{failing} with failures</Pill>}
            {targetId && <Pill tone="info">Target {all[0]?.target.label ?? targetId}</Pill>}
          </>
        }
        actions={
          <LinkButton href="/tests/regression" variant="primary">
            Run tests
          </LinkButton>
        }
      />

      <Card
        title="Runs"
        subtitle={filtered.length > runs.length ? `Newest ${runs.length} of ${filtered.length}.` : undefined}
        action={
          <form method="get" action="/tests/runs" className="flex flex-wrap items-end gap-2">
            {targetId && <input type="hidden" name="target" value={targetId} />}
            <Field label="Target" htmlFor="runs-kind" className="w-40">
              <AutoSubmitSelect id="runs-kind" name="kind" defaultValue={kind ?? ""}>
                <option value="">All targets</option>
                {KINDS.map((candidate) => (
                  <option key={candidate} value={candidate}>
                    {TARGET_KIND_LABELS[candidate]}
                  </option>
                ))}
              </AutoSubmitSelect>
            </Field>
            <Field label="Result" htmlFor="runs-result" className="w-36">
              <AutoSubmitSelect id="runs-result" name="result" defaultValue={result === "failed" ? "failed" : ""}>
                <option value="">Any result</option>
                <option value="failed">With failures</option>
              </AutoSubmitSelect>
            </Field>
            {(kind || result || targetId) && (
              <LinkButton href="/tests/runs" size="sm" variant="ghost">
                Clear
              </LinkButton>
            )}
          </form>
        }
        flush
      >
        {runs.length === 0 ? (
          <div className="p-4">
            <EmptyState
              title={all.length === 0 ? "No test runs yet." : "No runs match these filters."}
              action={
                all.length === 0 ? (
                  <LinkButton href="/tests/regression" variant="primary">
                    Run the regression suite
                  </LinkButton>
                ) : undefined
              }
            >
              {all.length === 0
                ? "Run tests against a sandbox before packaging it; deployments add a run per project automatically."
                : undefined}
            </EmptyState>
          </div>
        ) : (
          <Table caption="Test runs" minWidth="60rem">
            <THead>
              <TH>Run</TH>
              <TH>Target</TH>
              <TH>Suites</TH>
              <TH>Result</TH>
              <TH>Context</TH>
              <TH>Started</TH>
              <TH>By</TH>
            </THead>
            <TBody>
              {runs.map((run) => {
                const href = targetHref(run);
                const failed = run.summary.failed + run.summary.errored > 0;
                return (
                  <TR key={run.id} tone={failed ? "bad" : undefined}>
                    <TD nowrap>
                      <Link href={`/tests/runs/${encodeURIComponent(run.id)}`} className="font-mono text-[11px] text-adsk-link hover:underline">
                        {run.id}
                      </Link>
                    </TD>
                    <TD>
                      <span className="block text-[10px] uppercase tracking-wide text-adsk-gray">{TARGET_KIND_LABELS[run.target.kind]}</span>
                      {href ? <TextLink href={href}>{run.target.label}</TextLink> : run.target.label}
                    </TD>
                    <TD>
                      <span className="flex flex-wrap gap-1">
                        {run.suites.map((suite) => (
                          <Chip key={suite}>{SUITE_LABELS[suite] ?? suite}</Chip>
                        ))}
                      </span>
                    </TD>
                    <TD>
                      <RunSummaryCell run={run} />
                    </TD>
                    <TD muted className="text-[11px]">
                      {run.context ? (
                        <span className="flex flex-wrap gap-x-2">
                          {run.context.packageId && <TextLink href={`/packages/${run.context.packageId}`}>{run.context.packageId}</TextLink>}
                          {run.context.deploymentId && <TextLink href={`/deployments/${run.context.deploymentId}`}>{run.context.deploymentId}</TextLink>}
                          {run.context.phase && <span>{run.context.phase === "post" ? "after the wave" : run.context.phase}</span>}
                        </span>
                      ) : (
                        "—"
                      )}
                    </TD>
                    <TD muted nowrap>
                      <Time value={run.startedAt} mode="relative" />
                    </TD>
                    <TD muted nowrap>
                      {run.triggeredBy}
                    </TD>
                  </TR>
                );
              })}
            </TBody>
          </Table>
        )}
      </Card>
    </>
  );
}
