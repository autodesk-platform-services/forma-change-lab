import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { WorkspaceGate } from "@/components/Gate";
import { ModelSummary } from "@/components/ModelSummary";
import { PermissionMatrix } from "@/components/PermissionMatrix";
import { AssetsView, FolderTreeTable, FormsView, IssuesView, LocationsView, MembersTable, NotCaptured, ProjectSettingsView, ReviewWorkflowsView, RolesCompaniesView, SubmittalsView, TakeoffView, hasDomain } from "@/components/build/ModelViews";
import { SnapshotSelect } from "@/components/build/SnapshotSelect";
import { Button, Callout, Card, EmptyState, Field, KeyValue, LinkButton, Mono, PageHeader, Pill, StatusPill, Tabs, TextLink, Time } from "@/components/ui";
import { getRequestContext } from "@/lib/context";
import { getSnapshot, listSnapshots, snapshotIntegrity, snapshotReferences } from "@/lib/services/snapshots";

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }): Promise<Metadata> {
  const { ctx } = await getRequestContext();
  const { id } = await params;
  const snapshot = ctx ? getSnapshot(ctx, decodeURIComponent(id)) : null;
  return { title: snapshot ? `${snapshot.label} · Snapshot` : "Configuration snapshot" };
}

const TAB_IDS = ["permissions", "folders", "members", "roles", "reviews", "submittals", "other", "warnings"] as const;
type Tab = (typeof TAB_IDS)[number];

function one(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

export default async function SnapshotPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { ctx, configProblems } = await getRequestContext();
  if (!ctx) return <WorkspaceGate configProblems={configProblems} />;
  const { id } = await params;
  const query = await searchParams;
  const snapshot = getSnapshot(ctx, decodeURIComponent(id));
  if (!snapshot) notFound();
  const requested = one(query.tab) ?? "permissions";
  const tab: Tab = (TAB_IDS as readonly string[]).includes(requested) ? requested as Tab : "permissions";
  const model = snapshot.model;
  const integrity = snapshotIntegrity(snapshot);
  const references = snapshotReferences(ctx, snapshot.id);
  const snapshots = listSnapshots(ctx);
  const captured = (domain: Parameters<typeof hasDomain>[1], count: number) => hasDomain(model, domain) ? count : undefined;
  const warnings = [...new Set([...snapshot.warnings, ...model.warnings])];

  return (
    <>
      <PageHeader
        title={snapshot.label}
        breadcrumbs={[{ label: "Configuration snapshots", href: "/snapshots" }, { label: snapshot.label }]}
        subtitle="An immutable capture of configuration. Create a sandbox to edit a working copy, or compare it with another capture."
        meta={<><StatusPill kind="snapshot" value={snapshot.kind} />{snapshot.pinned && <Pill tone="accent">Pinned</Pill>}<Pill>{snapshot.projectName ?? "No project"}</Pill></>}
        actions={<><LinkButton href="#compare">Compare with…</LinkButton><LinkButton href={`/sandboxes/new?from=baseline&snapshot=${encodeURIComponent(snapshot.id)}`} variant="primary">Create sandbox from this baseline</LinkButton></>}
      />

      <div className="space-y-4">
        <Card title="Captured configuration"><ModelSummary model={model} stats={snapshot.stats} domains={snapshot.domains} warnings={[]} showMissingDomains /></Card>

        <Card title="Snapshot integrity" action={<Pill tone={integrity.ok ? "good" : "bad"}>{integrity.ok ? "Hash verified" : "Hash mismatch"}</Pill>}>
          <div className="space-y-3">
            {!integrity.ok && <Callout tone="danger" title="The saved configuration was altered">The current model no longer matches the hash recorded when the snapshot was saved. Capture a new baseline before relying on this evidence.</Callout>}
            <KeyValue columns={3} items={[
              { label: "Created", value: <Time value={snapshot.createdAt} /> },
              { label: "Created by", value: snapshot.createdBy },
              { label: "Snapshot ID", value: <Mono>{snapshot.id}</Mono> },
              { label: "Stored SHA-256", value: <Mono className="break-all">{integrity.expected}</Mono> },
              ...(!integrity.ok ? [{ label: "Current SHA-256", value: <Mono className="break-all">{integrity.actual}</Mono> }] : []),
              ...(snapshot.deploymentId ? [{ label: "Deployment", value: <TextLink href={`/deployments/${encodeURIComponent(snapshot.deploymentId)}`}>{snapshot.deploymentId}</TextLink> }] : []),
            ]} />
          </div>
        </Card>

        <Card title={`References (${references.length})`} subtitle="Snapshots used as baselines or release evidence cannot be deleted.">
          {references.length === 0 ? <p className="text-xs text-adsk-gray">Nothing currently references this snapshot.{snapshot.pinned ? " It is retained because it is pinned." : " It can be deleted from the snapshot list."}</p> : <ul className="list-disc space-y-1 pl-4 text-xs">{references.map((reference) => <li key={reference}>Used as {reference}.</li>)}</ul>}
        </Card>

        <Card id="compare" title="Compare with another snapshot" subtitle="This snapshot is the before state; choose the after state.">
          {snapshots.filter((item) => item.id !== snapshot.id).length === 0 ? <EmptyState title="Capture another snapshot to compare." action={<LinkButton href="/snapshots#capture">Capture a snapshot</LinkButton>} /> : <form method="get" action="/snapshots/compare" className="flex flex-wrap items-end gap-3">
            <input type="hidden" name="a" value={snapshot.id} />
            <Field label="After snapshot" htmlFor="snapshot-compare" className="min-w-0 flex-1"><SnapshotSelect snapshots={snapshots} exclude={snapshot.id} id="snapshot-compare" name="b" placeholder="Choose a snapshot…" required /></Field>
            <Button>Compare snapshots</Button>
          </form>}
        </Card>

        <Tabs active={tab} basePath={`/snapshots/${encodeURIComponent(snapshot.id)}`} label="Captured configuration areas" tabs={[
          { id: "permissions", label: "Permissions", count: captured("permissions", model.permissions.filter((row) => row.actions.length > 0).length) },
          { id: "folders", label: "Folders", count: captured("folders", model.folders.length) },
          { id: "members", label: "Members", count: captured("members", model.members.length) },
          { id: "roles", label: "Roles / companies" },
          { id: "reviews", label: "Reviews", count: captured("reviews", model.reviews.workflows.length) },
          { id: "submittals", label: "Submittals", count: captured("submittals", model.submittals.managerMappings.length) },
          { id: "other", label: "Other domains" },
          { id: "warnings", label: "Warnings", count: warnings.length },
        ]} />

        {tab === "permissions" && <Card title="Folder permissions" subtitle="Bold levels are explicit; gray levels are inherited. This captured matrix is read-only.">
          {!hasDomain(model, "permissions") ? <NotCaptured domain="permissions" /> : !hasDomain(model, "folders") ? <NotCaptured domain="folders">Folder structure is needed to display the permission matrix. Capture again with folders selected.</NotCaptured> : <PermissionMatrix folders={model.folders} permissions={model.permissions} caption={`${snapshot.label} permissions`} />}
        </Card>}
        {tab === "folders" && <Card title="Folder structure" flush={hasDomain(model, "folders")}>
          {hasDomain(model, "folders") ? <FolderTreeTable folders={model.folders} permissions={hasDomain(model, "permissions") ? model.permissions : []} /> : <NotCaptured domain="folders" />}
          {hasDomain(model, "folders") && !hasDomain(model, "permissions") && <p className="px-4 pb-3 text-[11px] text-adsk-gray">Permission grants were not captured; counts cannot establish the folder&apos;s access.</p>}
        </Card>}
        {tab === "members" && <Card title="Project members" flush={hasDomain(model, "members")}>{hasDomain(model, "members") ? <MembersTable model={model} /> : <NotCaptured domain="members" />}</Card>}
        {tab === "roles" && <RolesCompaniesView model={model} />}
        {tab === "reviews" && (hasDomain(model, "reviews") ? <ReviewWorkflowsView model={model} /> : <Card title="Review workflows"><NotCaptured domain="reviews" /></Card>)}
        {tab === "submittals" && (hasDomain(model, "submittals") ? <SubmittalsView model={model} /> : <Card title="Submittals"><NotCaptured domain="submittals" /></Card>)}
        {tab === "other" && <div className="space-y-4"><ProjectSettingsView model={model} /><FormsView model={model} /><AssetsView model={model} /><LocationsView model={model} /><IssuesView model={model} /><TakeoffView model={model} /></div>}
        {tab === "warnings" && <Card title="Capture warnings" subtitle="Review unreadable domains and capture limits before using this snapshot as a baseline.">
          {warnings.length === 0 ? <EmptyState title="No capture warnings." /> : <Callout tone="warn"><ul className="list-disc space-y-1 pl-4">{warnings.map((warning, index) => <li key={index}>{warning}</li>)}</ul></Callout>}
        </Card>}
      </div>
    </>
  );
}
