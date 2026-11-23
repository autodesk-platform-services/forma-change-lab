import { archiveSandboxAction } from "@/app/sandboxes/[id]/actions";
import { ConfirmAction } from "@/components/ConfirmAction";
import { ModelSummary } from "@/components/ModelSummary";
import {
  Card,
  DomainChips,
  EmptyState,
  KeyValue,
  Mono,
  StatusPill,
  TBody,
  TD,
  TH,
  THead,
  TR,
  Table,
  TextLink,
  Time,
} from "@/components/ui";
import type { WorkbenchData } from "./shared";

const SOURCE_LABELS: Record<string, string> = {
  project: "An existing Forma project",
  template: "A project template",
  baseline: "A stored configuration baseline",
  blank: "A blank project",
  sandbox: "Another sandbox",
};

export function OverviewTab({ sandbox, baseline, changes, editable }: WorkbenchData) {
  const edits = [...sandbox.edits].reverse();
  return (
    <div className="space-y-4">
      <div className="grid gap-4 lg:grid-cols-3">
        <Card
          className="lg:col-span-2"
          title="Relationship to the source configuration"
          subtitle="Change Lab knows this is a sandbox. The proposed change is always baseline → working model, recomputed on every view, so it never drifts from what was edited."
        >
          <KeyValue
            columns={3}
            items={[
              { label: "Started from", value: SOURCE_LABELS[sandbox.source.kind] ?? sandbox.source.kind },
              { label: "Source project", value: sandbox.source.projectName ?? (sandbox.source.kind === "blank" ? "None (blank model)" : "—") },
              {
                label: "Baseline snapshot",
                value: (
                  <span className="space-x-1.5">
                    <TextLink href={`/snapshots/${baseline.id}`}>{baseline.label}</TextLink>
                    <StatusPill kind="snapshot" value={baseline.kind} />
                  </span>
                ),
                hint: "The configuration this sandbox is measured against",
              },
              { label: "Baseline hash", value: <Mono>{baseline.hash.slice(0, 16)}…</Mono> },
              { label: "Baseline captured", value: <Time value={baseline.createdAt} /> },
              {
                label: "Sandbox type",
                value: <StatusPill kind="sandboxKind" value={sandbox.kind} />,
              },
              {
                label: "Sandbox project in Forma",
                value:
                  sandbox.kind === "project" ? (
                    <span>
                      {sandbox.sandboxProjectName ?? "—"} {sandbox.sandboxProjectId && <Mono muted>{sandbox.sandboxProjectId}</Mono>}
                    </span>
                  ) : (
                    "None — a configuration model only"
                  ),
              },
              { label: "Created", value: <><Time value={sandbox.createdAt} /> by {sandbox.createdBy}</> },
              { label: "Last change", value: <Time value={sandbox.updatedAt} mode="relative" /> },
            ]}
          />
          <div className="mt-4 flex flex-wrap items-center gap-2">
            <span className="font-legend text-[10px] uppercase tracking-wide text-adsk-gray">Represented</span>
            <DomainChips domains={sandbox.domains} showMissing />
          </div>
          {sandbox.description && <p className="mt-3 max-w-prose text-xs text-adsk-black">{sandbox.description}</p>}
        </Card>
        <Card title="Proposed change" subtitle="Baseline compared with the working model.">
          <p className="tnum text-2xl font-semibold text-adsk-black">{changes.length}</p>
          <p className="text-xs text-adsk-gray">
            configuration change{changes.length === 1 ? "" : "s"} from {sandbox.edits.length} edit{sandbox.edits.length === 1 ? "" : "s"}
          </p>
          <div className="mt-3 flex flex-col gap-1 text-xs">
            <TextLink href={`/sandboxes/${sandbox.id}?tab=changes`}>Review the changes →</TextLink>
            <TextLink href={`/changes?source=sandbox:${sandbox.id}`}>See persona impact in the change explorer →</TextLink>
            <TextLink href={`/sandboxes/${sandbox.id}?tab=tests`}>Run the tests →</TextLink>
          </div>
        </Card>
      </div>

      <Card title="Working model" subtitle="What this sandbox holds now. Domains that were not represented show “—”, never 0.">
        <ModelSummary model={sandbox.working} showMissingDomains />
      </Card>

      <Card title="Edit log" subtitle="Every edit, newest first. Reverting a change or resetting the sandbox is audited too." flush>
        {edits.length === 0 ? (
          <div className="p-4">
            <EmptyState title="No edits yet.">Use the Permissions, Folders, Members, Reviews, Submittals and More tabs to shape the new standard.</EmptyState>
          </div>
        ) : (
          <Table caption="Sandbox edit log">
            <THead>
              <TH>When</TH>
              <TH>Who</TH>
              <TH>Edit</TH>
            </THead>
            <TBody>
              {edits.map((entry, index) => (
                <TR key={`${entry.at}-${index}`}>
                  <TD nowrap muted>
                    <Time value={entry.at} />
                  </TD>
                  <TD nowrap>{entry.by}</TD>
                  <TD>{entry.summary}</TD>
                </TR>
              ))}
            </TBody>
          </Table>
        )}
      </Card>

      {editable && (
        <Card title="Archive this sandbox" subtitle="Archived sandboxes stay readable for the record, but can no longer be edited, tested or packaged.">
          <ConfirmAction
            action={archiveSandboxAction}
            phrase="archive"
            title={`Archive "${sandbox.name}"`}
            warning={<>Archiving can&apos;t be undone from Change Lab. Packages already created from this sandbox are not affected.</>}
            submitLabel="Archive sandbox"
            pendingLabel="Archiving…"
            hidden={{ sandboxId: sandbox.id }}
          />
        </Card>
      )}
    </div>
  );
}
