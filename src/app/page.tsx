import type { Metadata } from "next";
import { WorkspaceGate } from "@/components/Gate";
import { LifecycleStepper } from "@/components/LifecycleStepper";
import { TestSummaryBar } from "@/components/TestResultsTable";
import { WaveTimeline } from "@/components/WaveTimeline";
import { HISTORY_KIND_LABELS, historyTone, plural, testSummaryText, testSummaryTone, type Tone } from "@/components/status";
import { Card, EmptyState, LinkButton, PageHeader, Pill, Stat, StatusIcon, StatusPill, TextLink, Time } from "@/components/ui";
import { getRequestContext } from "@/lib/context";
import type { Sandbox, TestRun } from "@/lib/model/types";
import { loadHomeSummary } from "@/lib/services/dashboard";
import { listPackages } from "@/lib/services/packages";
import { listSandboxes, sandboxChanges } from "@/lib/services/sandboxes";
import { getTestRun } from "@/lib/services/tests";

export const metadata: Metadata = { title: "Change Lab home" };

export default async function HomePage() {
  const { ctx, configProblems } = await getRequestContext();
  if (!ctx) return <WorkspaceGate configProblems={configProblems} />;
  const summary = await loadHomeSummary(ctx);
  const awaiting = listPackages(ctx).filter((pkg) => pkg.status === "in_review");
  const attention = listSandboxes(ctx).filter((sandbox) => sandbox.status !== "archived").flatMap<{ sandbox: Sandbox; run: TestRun | null; reason: string; tone: Tone }>((sandbox) => {
    const run = sandbox.lastTestRunId ? getTestRun(ctx, sandbox.lastTestRunId) : null;
    if (run && (run.summary.failed > 0 || run.summary.errored > 0)) {
      return [{ sandbox, run, reason: testSummaryText(run.summary), tone: testSummaryTone(run.summary) }];
    }
    try {
      if (!run && sandboxChanges(ctx, sandbox.id).length > 0) {
        return [{ sandbox, run, reason: "Changes need a test run", tone: "warn" as const }];
      }
    } catch {
      return [{ sandbox, run, reason: "Baseline cannot be read", tone: "bad" as const }];
    }
    return [];
  });
  const deployment = summary.activeDeployment;

  return (
    <>
      <PageHeader
        title="Forma Change Lab"
        subtitle="Explore configuration testing and release management with a fully synthetic Forma hub."
        meta={<><Pill>{summary.hubLabel}</Pill><Pill>{plural(summary.counts.projects, "project")} · {plural(summary.counts.templates, "template")}</Pill></>}
        actions={<><LinkButton href="/snapshots#capture">Capture a baseline</LinkButton><LinkButton href="/sandboxes/new?from=template" variant="primary">Build a proposed standard</LinkButton></>}
      />
      <div className="space-y-4">
        <Card title="From capture to verified release" subtitle="Open each stage to inspect the work behind its count.">
          <LifecycleStepper stages={summary.lifecycle} showRollback />
        </Card>

        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          {summary.metrics.map((metric) => <Stat key={metric.key} label={metric.label} value={metric.value} hint={metric.hint} />)}
        </div>

        <Card
          title={deployment ? `${deployment.id} · ${deployment.title}` : "Active deployment"}
          subtitle={deployment ? "Each wave must be applied, read back and tested before the next is promoted." : undefined}
          action={deployment ? <><StatusPill kind="deployment" value={deployment.status} /><TextLink href={`/deployments/${encodeURIComponent(deployment.id)}`}>Open deployment →</TextLink></> : <TextLink href="/deployments">Deployments →</TextLink>}
        >
          {deployment ? <WaveTimeline stages={deployment.waves} compact waveHref={(_, index) => `/deployments/${encodeURIComponent(deployment.id)}?wave=${index}`} /> : <EmptyState title="No deployment in progress." action={<LinkButton href="/packages">Review change packages</LinkButton>}>Approve a tested package, then plan its pilots and release waves.</EmptyState>}
        </Card>

        <div className="grid gap-4 lg:grid-cols-3">
          <Card title="Latest test run" action={<TextLink href="/tests/runs">All runs →</TextLink>}>
            {summary.latestRun ? <div className="space-y-3">
              <p><TextLink href={`/tests/runs/${encodeURIComponent(summary.latestRun.id)}`} className="font-legend">{summary.latestRun.label}</TextLink></p>
              <TestSummaryBar summary={summary.latestRun.summary} label={`Run ${summary.latestRun.id}`} />
              <p className="text-[11px] text-adsk-gray"><Time value={summary.latestRun.at} mode="relative" /></p>
            </div> : <EmptyState title="No test runs yet." action={<LinkButton href="/tests/regression">Run regression tests</LinkButton>} />}
          </Card>

          <Card title={`Sandboxes needing attention (${attention.length})`} action={<TextLink href="/sandboxes">Sandboxes →</TextLink>}>
            {attention.length === 0 ? <EmptyState title="No sandboxes need attention." /> : <ul className="divide-y divide-adsk-offwhite">
              {attention.map(({ sandbox, run, reason, tone }) => <li key={sandbox.id} className="space-y-1 py-2 first:pt-0">
                <TextLink href={`/sandboxes/${encodeURIComponent(sandbox.id)}?tab=tests`}>{sandbox.name}</TextLink>
                <p><Pill tone={tone}>{reason}</Pill></p>
                {run && <TextLink href={`/tests/runs/${encodeURIComponent(run.id)}`} className="text-[11px]">Inspect failures →</TextLink>}
              </li>)}
            </ul>}
          </Card>

          <Card title={`Packages awaiting approval (${awaiting.length})`} action={<TextLink href="/approvals">Approvals →</TextLink>}>
            {awaiting.length === 0 ? <EmptyState title="No packages await approval." /> : <ul className="divide-y divide-adsk-offwhite">
              {awaiting.map((pkg) => <li key={pkg.id} className="space-y-1 py-2 first:pt-0">
                <TextLink href={`/packages/${encodeURIComponent(pkg.id)}`}>{pkg.id} · {pkg.title}</TextLink>
                <p className="text-[11px] text-adsk-gray">{plural(pkg.changes.length, "configuration change")} · submitted <Time value={pkg.submittedAt} mode="relative" /></p>
                <StatusPill kind="package" value={pkg.status} />
              </li>)}
            </ul>}
          </Card>
        </div>

        <Card title="Recent activity" action={<TextLink href="/history">Release history →</TextLink>} flush>
          {summary.recent.length === 0 ? <div className="p-4"><EmptyState title="No activity yet." /></div> : <ol className="divide-y divide-adsk-offwhite">
            {summary.recent.map((entry, index) => <li key={`${entry.at}-${index}`} className="flex items-start gap-3 px-4 py-2.5">
              <span className="pt-0.5"><StatusIcon tone={historyTone(entry.tone)} label={entry.tone === "bad" ? "Failure" : entry.tone === "warn" ? "Needs attention" : "Recorded"} /></span>
              <div className="min-w-0 flex-1">
                <p>{entry.href ? <TextLink href={entry.href}>{entry.title}</TextLink> : entry.title}</p>
                <p className="text-[11px] text-adsk-gray">{entry.detail}{entry.actor ? ` · ${entry.actor}` : ""}</p>
              </div>
              <div className="shrink-0 space-y-1 text-right"><Pill>{HISTORY_KIND_LABELS[entry.kind]}</Pill><p className="text-[10px] text-adsk-gray"><Time value={entry.at} mode="relative" /></p></div>
            </li>)}
          </ol>}
        </Card>
      </div>
    </>
  );
}
