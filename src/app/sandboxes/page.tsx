import type { Metadata } from "next";
import Link from "next/link";
import { WorkspaceGate } from "@/components/Gate";
import { changeCounts, plural, testSummaryText, testSummaryTone } from "@/components/status";
import {
  Card,
  DomainChips,
  EmptyState,
  LinkButton,
  Pill,
  PageHeader,
  StatusPill,
  TBody,
  TD,
  TH,
  THead,
  TR,
  Table,
  Tabs,
  TextLink,
  Time,
} from "@/components/ui";
import { getRequestContext } from "@/lib/context";
import type { Change, Sandbox, TestRun } from "@/lib/model/types";
import { listSandboxes, sandboxChanges } from "@/lib/services/sandboxes";
import { getSnapshot } from "@/lib/services/snapshots";
import { getTestRun, listTestRuns } from "@/lib/services/tests";

export const metadata: Metadata = { title: "Sandboxes" };

const SOURCE_LABELS: Record<string, string> = {
  project: "Project",
  template: "Template",
  baseline: "Baseline",
  blank: "Blank",
  sandbox: "Sandbox",
};

type Row = {
  sandbox: Sandbox;
  changes: Change[] | null;
  changeError?: string;
  run: TestRun | null;
  staleRun: TestRun | null;
  baselineLabel?: string;
};

export default async function SandboxesPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { ctx, configProblems } = await getRequestContext();
  if (!ctx) return <WorkspaceGate configProblems={configProblems} />;
  const query = await searchParams;
  const view = query.view === "archived" ? "archived" : "open";

  const all = listSandboxes(ctx);
  const rows: Row[] = all.map((sandbox) => {
    let changes: Change[] | null = null;
    let changeError: string | undefined;
    try {
      changes = sandboxChanges(ctx, sandbox.id);
    } catch (error) {
      changeError = error instanceof Error ? error.message : String(error);
    }
    const run = sandbox.lastTestRunId ? getTestRun(ctx, sandbox.lastTestRunId) : null;
    const staleRun = run ? null : (listTestRuns(ctx, { targetId: sandbox.id, limit: 1 })[0] ?? null);
    return { sandbox, changes, changeError, run, staleRun, baselineLabel: getSnapshot(ctx, sandbox.baselineSnapshotId)?.label };
  });
  const open = rows.filter((row) => row.sandbox.status !== "archived");
  const archived = rows.filter((row) => row.sandbox.status === "archived");
  const shown = view === "archived" ? archived : open;

  const createActions = (
    <>
      <LinkButton href="/sandboxes/new?from=project" variant="primary">
        Create from project
      </LinkButton>
      <LinkButton href="/sandboxes/new?from=template">Create from template</LinkButton>
      <LinkButton href="/sandboxes/new?from=baseline">From a baseline</LinkButton>
      <LinkButton href="/sandboxes/new?from=blank">Blank</LinkButton>
    </>
  );

  return (
    <>
      <PageHeader
        title="Sandboxes"
        subtitle="Where a proposed standard is built: an isolated copy of a project's configuration, measured against the baseline it was cut from, tested before anyone approves it."
        actions={createActions}
      />

      <Tabs
        active={view}
        param="view"
        basePath="/sandboxes"
        label="Sandbox lists"
        tabs={[
          { id: "open", label: "Open", count: open.length },
          { id: "archived", label: "Archived", count: archived.length },
        ]}
      />

      <Card flush>
        {shown.length === 0 ? (
          <div className="p-4">
            {view === "archived" ? (
              <EmptyState title="No archived sandboxes." />
            ) : (
              <EmptyState title="No sandboxes yet." action={createActions}>
                Start from an existing project, a project template, a stored baseline or a blank project. Nothing is written to Forma unless you
                choose to create a sandbox project.
              </EmptyState>
            )}
          </div>
        ) : (
          <Table caption="Sandboxes" minWidth="60rem">
            <THead>
              <TH>Sandbox</TH>
              <TH>Source</TH>
              <TH>Type</TH>
              <TH>Represented</TH>
              <TH align="right">Changes</TH>
              <TH>Last test run</TH>
              <TH>Status</TH>
              <TH>Updated</TH>
            </THead>
            <TBody>
              {shown.map(({ sandbox, changes, changeError, run, staleRun, baselineLabel }) => {
                const counts = changes ? changeCounts(changes) : null;
                return (
                  <TR key={sandbox.id}>
                    <TD className="max-w-[20rem]">
                      <Link href={`/sandboxes/${sandbox.id}`} className="font-legend text-adsk-black hover:underline">
                        {sandbox.name}
                      </Link>
                      {sandbox.description && <p className="mt-0.5 line-clamp-2 text-[11px] text-adsk-gray">{sandbox.description}</p>}
                    </TD>
                    <TD>
                      <span className="text-adsk-black">{SOURCE_LABELS[sandbox.source.kind] ?? sandbox.source.kind}</span>
                      {sandbox.source.projectName && <span className="block text-[11px] text-adsk-gray">{sandbox.source.projectName}</span>}
                      {baselineLabel && (
                        <TextLink href={`/snapshots/${sandbox.baselineSnapshotId}`} className="block text-[11px]">
                          {baselineLabel}
                        </TextLink>
                      )}
                    </TD>
                    <TD>
                      <StatusPill kind="sandboxKind" value={sandbox.kind} />
                      {sandbox.sandboxProjectName && <span className="mt-0.5 block text-[10px] text-adsk-gray">{sandbox.sandboxProjectName}</span>}
                    </TD>
                    <TD className="max-w-[16rem]">
                      <details>
                        <summary className="cursor-pointer text-[11px] text-adsk-link hover:underline">{plural(sandbox.domains.length, "area")}</summary>
                        <DomainChips domains={sandbox.domains} className="mt-1" />
                      </details>
                    </TD>
                    <TD align="right">
                      {counts ? (
                        <Link href={`/sandboxes/${sandbox.id}?tab=changes`} className="hover:underline" title="Open the change list">
                          <span className="tnum font-semibold text-adsk-black">{counts.total}</span>
                          {counts.total > 0 && (
                            <span className="block text-[10px] text-adsk-gray">
                              {counts.api} API · {counts.needsValidation} validate · {counts.manual} manual
                            </span>
                          )}
                        </Link>
                      ) : (
                        <span className="text-status-fail" title={changeError}>
                          Baseline missing
                        </span>
                      )}
                    </TD>
                    <TD>
                      {run ? (
                        <span className="space-y-0.5">
                          <Pill tone={testSummaryTone(run.summary)}>{testSummaryText(run.summary)}</Pill>
                          <TextLink href={`/tests/runs/${encodeURIComponent(run.id)}`} className="block text-[10px]">
                            Run {run.id}
                          </TextLink>
                        </span>
                      ) : staleRun ? (
                        <span>
                          <Pill tone="warn" title={`Run ${staleRun.id}: ${testSummaryText(staleRun.summary)}`}>
                            Edited since run {staleRun.id}
                          </Pill>
                        </span>
                      ) : (
                        <span className="text-[11px] text-adsk-gray">Not tested</span>
                      )}
                    </TD>
                    <TD>
                      <StatusPill kind="sandbox" value={sandbox.status} />
                    </TD>
                    <TD muted nowrap>
                      <Time value={sandbox.updatedAt} mode="relative" />
                      <span className="block text-[10px]">{sandbox.createdBy}</span>
                    </TD>
                  </TR>
                );
              })}
            </TBody>
          </Table>
        )}
      </Card>

      <p className="mt-3 text-[11px] text-adsk-gray">
        Next in the lifecycle: review a sandbox&apos;s changes in the <TextLink href="/changes">change explorer</TextLink>, check access with{" "}
        <TextLink href="/simulate">permission simulation</TextLink>, then package what passes in <TextLink href="/packages">change packages</TextLink>.
      </p>
    </>
  );
}
