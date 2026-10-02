import type { Metadata } from "next";
import { DiffList } from "@/components/DiffList";
import { WorkspaceGate } from "@/components/Gate";
import { ChangeSupportSummary, ComparisonCoverage } from "@/components/build/ComparisonSummary";
import { SnapshotSelect } from "@/components/build/SnapshotSelect";
import { groupChanges, plural } from "@/components/status";
import { Button, Callout, Card, DomainChips, EmptyState, Field, KeyValue, LinkButton, PageHeader, Pill, StatusPill, TextLink, Time } from "@/components/ui";
import { getRequestContext } from "@/lib/context";
import { compareSnapshots, listSnapshots, snapshotIntegrity } from "@/lib/services/snapshots";

export const metadata: Metadata = { title: "Compare configuration snapshots" };

function one(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

function compareHref(a: string, b: string): string {
  return `/snapshots/compare?${new URLSearchParams({ a, b }).toString()}`;
}

export default async function CompareSnapshotsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { ctx, configProblems } = await getRequestContext();
  if (!ctx) return <WorkspaceGate configProblems={configProblems} />;
  const query = await searchParams;
  const snapshots = listSnapshots(ctx);
  const aId = one(query.a);
  const bId = one(query.b);
  let comparison: ReturnType<typeof compareSnapshots> | null = null;
  let error: string | null = null;
  if (aId && bId) {
    try {
      comparison = compareSnapshots(ctx, aId, bId);
    } catch (problem) {
      error = problem instanceof Error ? problem.message : String(problem);
    }
  } else if ((aId && !snapshots.some((snapshot) => snapshot.id === aId)) || (bId && !snapshots.some((snapshot) => snapshot.id === bId))) {
    error = "The selected snapshot was not found in this workspace. Demo and live records never mix.";
  }
  const changes = comparison?.changes ?? [];
  const altered = comparison ? [comparison.a, comparison.b].filter((snapshot) => !snapshotIntegrity(snapshot).ok) : [];
  const warnings = comparison ? [...new Set([...comparison.a.warnings, ...comparison.b.warnings])] : [];

  return (
    <>
      <PageHeader title="Compare configuration snapshots" subtitle="Before → after: the configuration changes needed to turn the first snapshot into the second. Only domains captured on both sides are compared." actions={<LinkButton href="/snapshots">Configuration snapshots</LinkButton>} />
      <div className="space-y-4">
        <Card title="Choose the snapshots" subtitle="Use a production baseline to review a proposed standard, or two release captures to inspect drift.">
          {snapshots.length === 0 ? <EmptyState title="No snapshots yet." action={<LinkButton href="/snapshots#capture">Capture a snapshot</LinkButton>} /> : <form method="get" action="/snapshots/compare" className="grid items-end gap-3 md:grid-cols-[1fr_1fr_auto]">
            <Field label="Before snapshot" htmlFor="compare-before"><SnapshotSelect snapshots={snapshots} id="compare-before" name="a" defaultValue={snapshots.some((snapshot) => snapshot.id === aId) ? aId : undefined} placeholder="Choose before…" required /></Field>
            <Field label="After snapshot" htmlFor="compare-after"><SnapshotSelect snapshots={snapshots} id="compare-after" name="b" defaultValue={snapshots.some((snapshot) => snapshot.id === bId) ? bId : undefined} placeholder="Choose after…" required /></Field>
            <Button variant="primary">Compare snapshots</Button>
          </form>}
          {comparison && <p className="mt-3"><TextLink href={compareHref(comparison.b.id, comparison.a.id)}>Swap before and after</TextLink></p>}
        </Card>

        {error && <Callout tone="danger" title="Snapshots could not be compared">{error}</Callout>}
        {altered.length > 0 && <Callout tone="danger" title="Snapshot integrity warning">{altered.map((snapshot) => `“${snapshot.label}”`).join(" and ")} no longer match their saved hashes. Capture new evidence before relying on this comparison.</Callout>}

        {comparison ? <>
          <div className="grid gap-4 md:grid-cols-2">
            {[{ label: "Before", snapshot: comparison.a }, { label: "After", snapshot: comparison.b }].map(({ label, snapshot }) => <Card key={label} title={label} action={<StatusPill kind="snapshot" value={snapshot.kind} />}>
              <p className="mb-3 font-legend"><TextLink href={`/snapshots/${encodeURIComponent(snapshot.id)}`}>{snapshot.label}</TextLink></p>
              <KeyValue columns={2} items={[{ label: "Project", value: snapshot.projectName ?? "No project" }, { label: "Captured", value: <Time value={snapshot.createdAt} /> }]} />
              <DomainChips domains={snapshot.domains} className="mt-3" />
            </Card>)}
          </div>
          <Card title={plural(changes.length, "configuration change")} action={<TextLink href={`/changes?${new URLSearchParams({ source: "snapshots", a: comparison.a.id, b: comparison.b.id }).toString()}`}>Filter changes and inspect persona impact →</TextLink>}>
            <div className="space-y-3">
              <ChangeSupportSummary changes={changes} />
              <ComparisonCoverage before={comparison.a.model} after={comparison.b.model} />
              {changes.length > 0 && <div className="flex flex-wrap gap-1.5" aria-label="Configuration change counts by group">{groupChanges(changes).map((group) => <Pill key={group.group}>{group.group}: {group.changes.length}</Pill>)}</div>}
            </div>
          </Card>
          {aId === bId && <Callout tone="info">Both pickers refer to the same snapshot, so its configuration is unchanged.</Callout>}
          {warnings.length > 0 && <Callout tone="warn" title="Capture warnings"><ul className="list-disc space-y-1 pl-4">{warnings.map((warning, index) => <li key={index}>{warning}</li>)}</ul></Callout>}
          <DiffList changes={changes} emptyLabel="No configuration changes in the shared captured domains." />
        </> : !error && snapshots.length > 0 && <EmptyState title="Choose a before and an after snapshot." />}
      </div>
    </>
  );
}
