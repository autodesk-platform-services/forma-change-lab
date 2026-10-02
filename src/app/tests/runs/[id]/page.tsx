import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { ActionForm } from "@/components/ConfirmAction";
import { WorkspaceGate } from "@/components/Gate";
import { TestResultsTable, TestSummaryBar } from "@/components/TestResultsTable";
import { suitePagePath } from "@/components/test/assertion-form";
import { FailureList, RunDelta, TARGET_KIND_LABELS, runHeadline, targetHref } from "@/components/test/RunViews";
import { SUITE_LABELS, durationBetween, testSummaryTone } from "@/components/status";
import { Callout, Card, Chip, KeyValue, LinkButton, PageHeader, Pill, TextLink, Time } from "@/components/ui";
import { getRequestContext } from "@/lib/context";
import type { TestRun } from "@/lib/model/types";
import { getDeployment } from "@/lib/services/deployments";
import { getSnapshot } from "@/lib/services/snapshots";
import { getTestRun, listTestRuns } from "@/lib/services/tests";
import { rerunTestRunAction } from "../../actions";

function decode(id: string): string {
  try {
    return decodeURIComponent(id);
  } catch {
    return id;
  }
}

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }): Promise<Metadata> {
  const { id } = await params;
  return { title: `Test run ${decode(id)}` };
}

function rerunLabel(run: TestRun): string {
  switch (run.target.kind) {
    case "deployment":
      return "Re-run on the post-deploy snapshot";
    case "project":
      return "Re-run with a fresh capture";
    default:
      return "Re-run";
  }
}

export default async function TestRunPage({ params }: { params: Promise<{ id: string }> }) {
  const { ctx, configProblems } = await getRequestContext();
  if (!ctx) return <WorkspaceGate configProblems={configProblems} />;
  const { id } = await params;
  const run = getTestRun(ctx, decode(id));
  if (!run) notFound();

  const failures = run.results.filter((result) => result.status === "fail" || result.status === "error");
  const tone = testSummaryTone(run.summary);
  const href = targetHref(run);
  const snapshot = run.snapshotId ? getSnapshot(ctx, run.snapshotId) : null;
  const deployment = run.context?.deploymentId ? getDeployment(ctx, run.context.deploymentId) : null;
  const wave = deployment && run.context?.waveIndex !== undefined ? deployment.waves.find((candidate) => candidate.index === run.context?.waveIndex) : undefined;
  const suiteById = new Map(run.results.map((result) => [result.testId, result.suite]));
  const testHref = (testId: string) => `${suitePagePath(suiteById.get(testId) ?? "permissions")}#test-${testId}`;

  // The previous run on the same target (and, for deployments, the same project).
  const previous = listTestRuns(ctx, { targetId: run.target.id }).find(
    (candidate) =>
      candidate.id !== run.id &&
      candidate.target.kind === run.target.kind &&
      (candidate.target.projectId ?? "") === (run.target.projectId ?? "") &&
      candidate.startedAt <= run.startedAt,
  );

  return (
    <>
      <PageHeader
        title={`Test run ${run.id} — ${runHeadline(run)}`}
        subtitle="One set of tests evaluated against one model, kept as evidence. Failures come first, with what was expected, what was found and the grants or fields behind it."
        breadcrumbs={[
          { label: "Test runs", href: "/tests/runs" },
          { label: run.id },
        ]}
        meta={
          <>
            <Pill tone={tone === "bad" ? "bad" : tone === "good" ? "good" : "default"}>
              {failures.length === 0 ? (run.summary.passed > 0 ? "All tests passed" : "Nothing passed or failed") : `${failures.length} need attention`}
            </Pill>
            <Pill>
              {TARGET_KIND_LABELS[run.target.kind]}: {run.target.label}
            </Pill>
            {run.suites.map((suite) => (
              <Chip key={suite}>{SUITE_LABELS[suite] ?? suite}</Chip>
            ))}
          </>
        }
        actions={
          <>
            {run.target.kind === "sandbox" && (
              <LinkButton href={`/simulate?target=${encodeURIComponent(`sandbox:${run.target.id}`)}`}>View as on this sandbox</LinkButton>
            )}
            <ActionForm action={rerunTestRunAction} hidden={{ runId: run.id }} submitLabel={rerunLabel(run)} pendingLabel="Running…" variant="primary" />
          </>
        }
      />

      <div className="space-y-4">
        <Card>
          <div className="space-y-4">
            <TestSummaryBar summary={run.summary} label={`Run ${run.id}`} />
            <KeyValue
              columns={4}
              items={[
                {
                  label: "Target",
                  value: href ? <TextLink href={href}>{run.target.label}</TextLink> : run.target.label,
                },
                {
                  label: "Model evaluated",
                  value: snapshot ? (
                    <TextLink href={`/snapshots/${snapshot.id}`}>{snapshot.label}</TextLink>
                  ) : run.target.kind === "sandbox" ? (
                    "The sandbox's working copy at run time"
                  ) : run.snapshotId ? (
                    `${run.snapshotId} (deleted)`
                  ) : (
                    "—"
                  ),
                },
                {
                  label: "Context",
                  value: run.context ? (
                    <span className="flex flex-wrap gap-x-2">
                      {run.context.packageId && <TextLink href={`/packages/${run.context.packageId}`}>{run.context.packageId}</TextLink>}
                      {run.context.deploymentId && (
                        <TextLink href={`/deployments/${run.context.deploymentId}${run.context.waveIndex !== undefined ? `?wave=${run.context.waveIndex}` : ""}`}>
                          {run.context.deploymentId}
                        </TextLink>
                      )}
                      {wave && <span>{wave.name}</span>}
                      {run.context.phase && <span className="text-adsk-gray">{run.context.phase === "post" ? "after the wave" : run.context.phase}</span>}
                    </span>
                  ) : (
                    "Run by hand"
                  ),
                },
                { label: "Triggered by", value: run.triggeredBy },
                { label: "Started", value: <Time value={run.startedAt} /> },
                { label: "Took", value: durationBetween(run.startedAt, run.completedAt) },
                {
                  label: "Previous run on this target",
                  value: previous ? <TextLink href={`/tests/runs/${encodeURIComponent(previous.id)}`}>{previous.id}</TextLink> : "None",
                },
              ]}
            />
            {previous && <RunDelta run={run} previous={previous} />}
          </div>
        </Card>

        {run.summary.skipped > 0 && (
          <Callout tone="info" title={`${run.summary.skipped} skipped`}>
            Skipped tests are disabled, or read a domain this model did not capture. A skip is never a pass.
          </Callout>
        )}

        {failures.length > 0 ? (
          <Card title={`Failed (${failures.length})`} subtitle="Blockers first. Each failure explains itself: the message, expected vs actual, and the evidence." flush>
            <FailureList results={run.results} testHref={(result) => testHref(result.testId)} />
          </Card>
        ) : (
          <Callout tone="success" title="Nothing failed">
            {run.target.kind === "sandbox" ? (
              <>
                Every evaluated test passed on this sandbox. Next: check what each persona gains or loses in{" "}
                <TextLink href={`/simulate?mode=matrix&target=${encodeURIComponent(`sandbox:${run.target.id}`)}`}>View As</TextLink>, then
                package the changes from the <TextLink href={`/sandboxes/${run.target.id}`}>sandbox</TextLink>.
              </>
            ) : (
              "Every evaluated test passed on this model."
            )}
          </Callout>
        )}

        <section className="space-y-2">
          <h2 className="text-sm text-adsk-black">All results</h2>
          <TestResultsTable results={run.results} testHref={testHref} />
        </section>
      </div>
    </>
  );
}
