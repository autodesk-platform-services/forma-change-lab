import type { Metadata } from "next";
import Link from "next/link";
import { ActionForm } from "@/components/ConfirmAction";
import { WorkspaceGate } from "@/components/Gate";
import { DomainPicker } from "@/components/build/DomainPicker";
import { FilterChips, hrefWith } from "@/components/build/FilterChips";
import { MODEL_STAT_FIELDS, plural, statusLabel } from "@/components/status";
import {
  Callout,
  Card,
  Checkbox,
  Disclosure,
  DomainChips,
  EmptyState,
  Field,
  Input,
  LinkButton,
  Mono,
  PageHeader,
  Pill,
  Select,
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
import { getRequestContext } from "@/lib/context";
import type { Snapshot, SnapshotKind } from "@/lib/model/types";
import { getSettings } from "@/lib/services/settings";
import { listSnapshots, snapshotReferences } from "@/lib/services/snapshots";
import type { ProjectSummary } from "@/lib/sources/types";
import { captureSnapshotAction, deleteSnapshotAction, setPinnedAction } from "./actions";

export const metadata: Metadata = { title: "Configuration snapshots" };

const KINDS: SnapshotKind[] = ["baseline", "capture", "sandbox", "pre-deploy", "post-deploy", "pre-rollback"];

function one(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

/** "25 folders · 31 permissions · 34 members", skipping what wasn't captured. */
function statsLine(snapshot: Snapshot): string {
  const captured = new Set(snapshot.domains);
  const parts = MODEL_STAT_FIELDS.filter((field) => ["folders", "permissions", "members", "reviewWorkflows"].includes(field.key))
    .filter((field) => field.domains.some((domain) => captured.has(domain)))
    .map((field) => `${snapshot.stats[field.key]} ${field.label.toLowerCase()}`);
  return parts.length ? parts.join(" · ") : "—";
}

export default async function SnapshotsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { ctx, configProblems, workspace } = await getRequestContext();
  if (!ctx) return <WorkspaceGate configProblems={configProblems} />;
  const query = await searchParams;
  const kindParam = one(query.kind);
  const kind = KINDS.includes(kindParam as SnapshotKind) ? (kindParam as SnapshotKind) : undefined;
  const deleted = one(query.deleted);

  const all = listSnapshots(ctx);
  const shown = kind ? all.filter((snapshot) => snapshot.kind === kind) : all;
  const settings = getSettings(ctx);
  const today = new Date().toISOString().slice(0, 10).replace(/-/g, ".");

  let projects: ProjectSummary[] = [];
  let projectError: string | null = null;
  try {
    projects = await ctx.source.listProjects({ includeTemplates: true });
  } catch (error) {
    projectError = error instanceof Error ? error.message : String(error);
  }
  const templates = projects.filter((project) => project.classification === "template");
  const production = projects.filter((project) => project.classification !== "template");

  return (
    <>
      <PageHeader
        title="Configuration snapshots"
        subtitle="Immutable, hashed copies of a project's configuration — the evidence every sandbox, package, deployment and rollback is measured against."
        actions={
          <>
            <LinkButton href="#capture" variant="primary">
              Capture a snapshot
            </LinkButton>
            <LinkButton href="/snapshots/compare">Compare two snapshots</LinkButton>
          </>
        }
      />

      {deleted && (
        <Callout tone="success" role="status" className="mb-4">
          Deleted “{deleted}”.
        </Callout>
      )}

      <div className="space-y-4">
        <Card
          title={`Snapshots (${all.length})`}
          subtitle="Pinned snapshots, and snapshots a sandbox, package, deployment or rollback points at, can't be deleted."
          flush
        >
          <div className="border-b border-adsk-offwhite px-4 py-2.5">
            <FilterChips
              label="Kind"
              chips={[
                { key: "all", label: "All", href: hrefWith("/snapshots", {}, {}), active: !kind, count: all.length },
                ...KINDS.filter((value) => all.some((snapshot) => snapshot.kind === value)).map((value) => ({
                  key: value,
                  label: statusLabel("snapshot", value),
                  href: hrefWith("/snapshots", {}, { kind: value }),
                  active: kind === value,
                  count: all.filter((snapshot) => snapshot.kind === value).length,
                })),
              ]}
            />
          </div>
          {shown.length === 0 ? (
            <div className="p-4">
              <EmptyState title={all.length ? "No snapshots of this kind." : "No snapshots yet."}>
                Capture a project or template below. Change Lab captures, for example, “Production baseline {today}” of your standard template.
              </EmptyState>
            </div>
          ) : (
            <Table caption="Configuration snapshots" minWidth="68rem">
              <THead>
                <TH>Snapshot</TH>
                <TH>Kind</TH>
                <TH>Captured</TH>
                <TH>Contents</TH>
                <TH>Hash</TH>
                <TH>Created</TH>
                <TH align="right">Actions</TH>
              </THead>
              <TBody>
                {shown.map((snapshot) => {
                  const refs = snapshot.pinned ? [] : snapshotReferences(ctx, snapshot.id);
                  const kept = snapshot.pinned ? "Pinned. Unpin it first." : refs.length ? `In use: ${refs.join("; ")}.` : null;
                  return (
                    <TR key={snapshot.id}>
                      <TD className="max-w-[22rem]">
                        <Link href={`/snapshots/${snapshot.id}`} className="font-legend text-adsk-black hover:underline">
                          {snapshot.label}
                        </Link>
                        <span className="block text-[11px] text-adsk-gray">
                          {snapshot.projectName ?? "No project"}
                          {snapshot.deploymentId && (
                            <>
                              {" · "}
                              <TextLink href={`/deployments/${encodeURIComponent(snapshot.deploymentId)}`}>{snapshot.deploymentId}</TextLink>
                            </>
                          )}
                        </span>
                        {snapshot.warnings.length > 0 && (
                          <Pill tone="warn" className="mt-0.5">
                            {plural(snapshot.warnings.length, "warning")}
                          </Pill>
                        )}
                      </TD>
                      <TD>
                        <span className="flex flex-wrap gap-1">
                          <StatusPill kind="snapshot" value={snapshot.kind} />
                          {snapshot.pinned && (
                            <Pill tone="accent" title="Pinned snapshots can't be deleted">
                              Pinned
                            </Pill>
                          )}
                        </span>
                      </TD>
                      <TD className="max-w-[14rem]">
                        <details>
                          <summary className="cursor-pointer text-[11px] text-adsk-link hover:underline">{plural(snapshot.domains.length, "area")}</summary>
                          <DomainChips domains={snapshot.domains} className="mt-1" />
                        </details>
                      </TD>
                      <TD muted className="max-w-[16rem] text-[11px]">
                        {statsLine(snapshot)}
                      </TD>
                      <TD>
                        <Mono muted>{snapshot.hash.slice(0, 10)}</Mono>
                      </TD>
                      <TD muted nowrap>
                        <Time value={snapshot.createdAt} mode="relative" />
                        <span className="block text-[10px]">{snapshot.createdBy}</span>
                      </TD>
                      <TD align="right">
                        <div className="flex flex-wrap items-start justify-end gap-x-2 gap-y-1">
                          <TextLink href={`/snapshots/compare?a=${encodeURIComponent(snapshot.id)}`} className="pt-0.5 text-[11px]">
                            Compare
                          </TextLink>
                          <TextLink href={`/sandboxes/new?from=baseline&snapshot=${encodeURIComponent(snapshot.id)}`} className="pt-0.5 text-[11px]">
                            Sandbox
                          </TextLink>
                          <ActionForm
                            action={setPinnedAction}
                            hidden={{ snapshotId: snapshot.id, pinned: snapshot.pinned ? "false" : "true" }}
                            submitLabel={snapshot.pinned ? "Unpin" : "Pin"}
                            pendingLabel="…"
                            size="xs"
                            className="max-w-[14rem] text-left"
                          />
                          {kept ? (
                            <span className="max-w-[14rem] pt-0.5 text-left text-[10px] text-adsk-gray" title={kept}>
                              Can&apos;t delete: {snapshot.pinned ? "pinned" : `${plural(refs.length, "reference")}`}
                            </span>
                          ) : (
                            <Disclosure summary="Delete" className="text-left">
                              <ActionForm
                                action={deleteSnapshotAction}
                                hidden={{ snapshotId: snapshot.id }}
                                submitLabel="Delete permanently"
                                pendingLabel="Deleting…"
                                size="xs"
                                variant="danger"
                                className="max-w-[14rem]"
                              />
                            </Disclosure>
                          )}
                        </div>
                      </TD>
                    </TR>
                  );
                })}
              </TBody>
            </Table>
          )}
        </Card>

        <Card
          id="capture"
          title="Capture a snapshot"
          subtitle={
            workspace === "live"
              ? "Reads the project from Forma as you — never writes. Large projects can take a while; areas that can't be read are kept as warnings, not as empty."
              : "Reads the project from the demo hub. Capturing never writes to a project."
          }
        >
          {projectError ? (
            <Callout tone="danger" title="Couldn't list projects">
              {projectError}
            </Callout>
          ) : projects.length === 0 ? (
            <EmptyState title="No projects in this hub." />
          ) : (
            <ActionForm action={captureSnapshotAction} submitLabel="Capture snapshot" pendingLabel="Capturing…" variant="primary">
              <div className="grid gap-3 md:grid-cols-3">
                <Field label="Project or template" htmlFor="capture-project">
                  <Select id="capture-project" name="projectId" required defaultValue={templates[0]?.id ?? production[0]?.id}>
                    {templates.length > 0 && (
                      <optgroup label="Templates">
                        {templates.map((project) => (
                          <option key={project.id} value={project.id}>
                            {project.name}
                          </option>
                        ))}
                      </optgroup>
                    )}
                    <optgroup label="Projects">
                      {production.map((project) => (
                        <option key={project.id} value={project.id}>
                          {project.name}
                          {project.isSandbox ? " (sandbox)" : ""}
                        </option>
                      ))}
                    </optgroup>
                  </Select>
                </Field>
                <Field label="Label" htmlFor="capture-label" hint="Leave empty for “<project> capture <date>”.">
                  <Input id="capture-label" name="label" maxLength={160} placeholder={`Production baseline ${today}`} />
                </Field>
                <Field label="Kind" htmlFor="capture-kind" hint="A baseline is the production standard changes are measured against.">
                  <Select id="capture-kind" name="kind" defaultValue="capture">
                    <option value="capture">Capture</option>
                    <option value="baseline">Baseline</option>
                  </Select>
                </Field>
              </div>
              <DomainPicker defaults={settings.defaultDomains} workspace={workspace} legend="What to capture" />
              <Checkbox name="pinned" label="Pin this snapshot" hint="Pinned snapshots can't be deleted. Pin the baselines your standards are measured against." />
            </ActionForm>
          )}
        </Card>
      </div>
    </>
  );
}
