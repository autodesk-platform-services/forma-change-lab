import type { Metadata } from "next";
import { IntegrationCompare } from "@/components/test/IntegrationCompare";
import { param, type SearchParams } from "@/components/test/params";
import { testSummaryText } from "@/components/status";
import { Callout, Card, Code, formatDate } from "@/components/ui";
import { getRequestContext } from "@/lib/context";
import type { TestRun } from "@/lib/model/types";
import { getSnapshot } from "@/lib/services/snapshots";
import { getTestRun, listTestRuns } from "@/lib/services/tests";
import { SuitePage } from "../_suite/SuitePage";

export const metadata: Metadata = { title: "Integration tests" };

function hasIntegration(run: TestRun): boolean {
  return run.results.some((result) => result.suite === "integration");
}

export default async function IntegrationTestsPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const params = await searchParams;
  const { ctx } = await getRequestContext();

  let extra = null;
  if (ctx) {
    const runs = listTestRuns(ctx, { limit: 300 }).filter(hasIntegration);
    // A "test profile" run is the integration suite on its own; prefer those over full-suite sandbox runs.
    const profiles = runs.filter((run) => run.suites.length === 1 && run.suites[0] === "integration");
    const pool = profiles.length >= 2 ? profiles : runs;
    const latestPerTarget: TestRun[] = [];
    const seen = new Set<string>();
    for (const run of pool) {
      const key = `${run.target.kind}:${run.target.id}`;
      if (seen.has(key)) continue;
      seen.add(key);
      latestPerTarget.push(run);
    }
    // Default pair: the two most recent configurations, the earlier-captured one on the left (before → after).
    const capturedAt = (run: TestRun) => (run.target.kind === "snapshot" ? getSnapshot(ctx, run.target.id)?.createdAt : undefined) ?? run.startedAt;
    const pair = latestPerTarget.slice(0, 2).sort((x, y) => capturedAt(x).localeCompare(capturedAt(y)));
    const pick = (id: string | undefined) => (id ? getTestRun(ctx, id) : null);
    const a = pick(param(params, "a")) ?? (pair.length === 2 ? pair[0] : null);
    const b = pick(param(params, "b")) ?? (pair.length === 2 ? pair[1] : null);
    const choices = runs.slice(0, 60).map((run) => ({
      value: run.id,
      label: `${run.target.label} · ${run.id} · ${testSummaryText(run.summary)} · ${formatDate(run.startedAt)}`,
    }));
    for (const run of [a, b]) {
      if (run && !choices.some((choice) => choice.value === run.id)) choices.unshift({ value: run.id, label: `${run.target.label} · ${run.id}` });
    }

    extra = (
      <Card
        title={a && b ? `Test profile: ${a.target.label} → ${b.target.label}` : "Test profile"}
        subtitle="The integration suite on two configurations, side by side — what a schema change would break before any project moves."
      >
        <Callout tone="info" title="Why: the Classifications migration" className="mb-3">
          <p>
            Projects moving to the new Forma Classifications schema expose <Code>classification_id</Code> and{" "}
            <Code>classification_system_id</Code> instead of <Code>classification1_id</Code> and{" "}
            <Code>classification1_code</Code>. Nothing errors in Forma — the reports and integrations that read the old
            fields break quietly. Integration tests pin the fields each consumer reads (
            <Code>ExecutiveTakeoff.pbix expects classification1_id</Code>), so a run on a project already on the new
            schema shows which consumers a migration breaks, before you migrate anything.
          </p>
        </Callout>
        <IntegrationCompare a={a} b={b} choices={choices} />
      </Card>
    );
  }

  return (
    <SuitePage
      searchParams={params}
      extra={extra}
      config={{
        path: "/tests/integration",
        title: "Integration tests",
        subtitle:
          "Fields that downstream reports and integrations read — Power BI models, Data Connector extracts, cost dashboards. A configuration change that drops one breaks the consumer, not Forma.",
        suites: ["integration"],
        examples: [
          "ExecutiveTakeoff.pbix expects takeoff_items.classification1_id",
          "Cost dashboard expects takeoff_items.quantity, unit",
          "Classification system \"UniFormat 2010\" exists",
        ],
      }}
    />
  );
}
