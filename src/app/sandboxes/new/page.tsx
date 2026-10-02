import type { Metadata } from "next";
import { ActionForm, ConfirmAction } from "@/components/ConfirmAction";
import { LiveWriteNotice, WorkspaceGate } from "@/components/Gate";
import { ChoiceTiles } from "@/components/build/ChoiceTiles";
import { DomainPicker } from "@/components/build/DomainPicker";
import { hrefWith } from "@/components/build/FilterChips";
import { SnapshotSelect } from "@/components/build/SnapshotSelect";
import { Callout, Card, EmptyState, Field, Input, LinkButton, PageHeader, Select, TextLink, Textarea } from "@/components/ui";
import { getRequestContext } from "@/lib/context";
import { getSettings } from "@/lib/services/settings";
import { listSnapshots } from "@/lib/services/snapshots";
import type { ProjectSummary } from "@/lib/sources/types";
import { createSandboxAction } from "../actions";

export const metadata: Metadata = { title: "New sandbox" };

type From = "project" | "template" | "baseline" | "blank";
type Kind = "model" | "project";

function one(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

const FROM_TILES: Array<{ key: From; title: string; description: string }> = [
  { key: "project", title: "An existing Forma project", description: "Capture a live project's configuration now and change a copy of it." },
  { key: "template", title: "A project template", description: "Capture a template — the standard new projects are cut from." },
  { key: "baseline", title: "A stored configuration baseline", description: "Reuse a snapshot Change Lab already holds, exactly as captured." },
  { key: "blank", title: "A blank project", description: "Project Files and Plans roots plus the hub's roles and companies." },
];

export default async function NewSandboxPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { ctx, configProblems, workspace } = await getRequestContext();
  if (!ctx) return <WorkspaceGate configProblems={configProblems} />;
  const query = await searchParams;
  const fromParam = one(query.from);
  const from: From = fromParam === "template" || fromParam === "baseline" || fromParam === "blank" ? fromParam : "project";
  const kind: Kind = one(query.kind) === "project" ? "project" : "model";
  const preselectProject = one(query.project);
  const preselectSnapshot = one(query.snapshot);
  const keep = { from, kind, project: preselectProject, snapshot: preselectSnapshot };

  const settings = getSettings(ctx);

  // Sources: projects come from the hub (a live round trip), snapshots from the store.
  let projects: ProjectSummary[] = [];
  let projectError: string | null = null;
  if (from === "project" || from === "template") {
    try {
      const all = await ctx.source.listProjects({ includeTemplates: from === "template" });
      projects =
        from === "template"
          ? all.filter((project) => project.classification === "template")
          : all.filter((project) => project.classification !== "template");
    } catch (error) {
      projectError = error instanceof Error ? error.message : String(error);
    }
  }
  const snapshots = from === "baseline" ? listSnapshots(ctx) : [];
  // Default template: the one the pinned production baseline was captured from, when there is one.
  const standardTemplate =
    from === "template"
      ? listSnapshots(ctx).find((snapshot) => snapshot.kind === "baseline" && snapshot.pinned && projects.some((project) => project.id === snapshot.projectId))
          ?.projectId
      : undefined;
  const chosenSnapshot = from === "baseline" ? snapshots.find((snapshot) => snapshot.id === preselectSnapshot) : undefined;

  const sourceReady =
    from === "blank" || (from === "baseline" ? snapshots.length > 0 : !projectError && projects.length > 0);

  const productionProjects = projects.filter((project) => !project.isSandbox);
  const sandboxProjects = projects.filter((project) => project.isSandbox);

  const fields = (
    <div className="space-y-4">
      {from === "project" || from === "template" ? (
        <Field
          label={from === "template" ? "Template" : "Project"}
          htmlFor="source-project"
          hint={
            from === "template"
              ? "The template is captured now and stored as a baseline snapshot — the reference this sandbox is measured against."
              : "The project is captured now and stored as a snapshot; the sandbox is measured against that capture."
          }
        >
          <Select id="source-project" name="projectId" required defaultValue={preselectProject ?? standardTemplate ?? projects[0]?.id}>
            {from === "template" ? (
              projects.map((project) => (
                <option key={project.id} value={project.id}>
                  {project.name}
                  {project.jobNumber ? ` (${project.jobNumber})` : ""}
                </option>
              ))
            ) : (
              <>
                <optgroup label="Projects">
                  {productionProjects.map((project) => (
                    <option key={project.id} value={project.id}>
                      {project.name}
                      {project.jobNumber ? ` (${project.jobNumber})` : ""}
                    </option>
                  ))}
                </optgroup>
                {sandboxProjects.length > 0 && (
                  <optgroup label="Sandbox projects">
                    {sandboxProjects.map((project) => (
                      <option key={project.id} value={project.id}>
                        {project.name}
                      </option>
                    ))}
                  </optgroup>
                )}
              </>
            )}
          </Select>
        </Field>
      ) : from === "baseline" ? (
        <Field
          label="Baseline snapshot"
          htmlFor="source-snapshot"
          hint="Reused exactly as stored — no capture. Only the areas this snapshot holds can be represented."
        >
          <SnapshotSelect
            id="source-snapshot"
            name="snapshotId"
            required
            snapshots={snapshots}
            defaultValue={preselectSnapshot ?? snapshots.find((snapshot) => snapshot.kind === "baseline")?.id}
          />
        </Field>
      ) : (
        <Callout tone="info" title="Blank project">
          Starts with the Project Files and Plans roots and, when a template capture exists, the hub&apos;s roles and companies — so the first edits are
          about the new standard, not about recreating /Project Files.
        </Callout>
      )}

      <DomainPicker defaults={chosenSnapshot ? settings.defaultDomains.filter((d) => chosenSnapshot.domains.includes(d)) : settings.defaultDomains} workspace={workspace} available={chosenSnapshot?.domains} />

      <div className="grid gap-3 md:grid-cols-2">
        <Field label="Sandbox name" htmlFor="sandbox-name" hint="Unique in this workspace. Shown on packages and in the release history.">
          <Input id="sandbox-name" name="name" required maxLength={120} placeholder="2027 Standard Project Permissions" />
        </Field>
        <Field label="Description" htmlFor="sandbox-description" hint="What the proposed standard changes, and why.">
          <Textarea
            id="sandbox-description"
            name="description"
            rows={2}
            placeholder="Architects edit Design Coordination; subcontractors lose download on Commercial."
          />
        </Field>
      </div>
      <input type="hidden" name="from" value={from} />
      <input type="hidden" name="kind" value={kind} />
    </div>
  );

  return (
    <>
      <PageHeader
        title="New sandbox"
        breadcrumbs={[{ label: "Sandboxes", href: "/sandboxes" }, { label: "New sandbox" }]}
        subtitle="Start from an existing Forma project, a project template, a stored configuration baseline or a blank project. Change Lab knows the result is a sandbox and keeps its relationship to the source configuration."
        actions={<LinkButton href="/sandboxes">Cancel</LinkButton>}
      />

      <div className="space-y-4">
        <Card title="1. Start from">
          <ChoiceTiles
            label="Start from"
            tiles={FROM_TILES.map((tile) => ({
              ...tile,
              href: hrefWith("/sandboxes/new", { kind }, { from: tile.key }),
              active: tile.key === from,
            }))}
          />
        </Card>

        <Card title="2. Sandbox type">
          <ChoiceTiles
            label="Sandbox type"
            columns={2}
            tiles={[
              {
                key: "model",
                title: "Configuration model (no Forma writes)",
                description: "An isolated model held by Change Lab. Edit, test and package it without touching any project.",
                href: hrefWith("/sandboxes/new", keep, { kind: "model" }),
                active: kind === "model",
              },
              {
                key: "project",
                title: "Also create a sandbox project in Forma",
                description: `Creates “[Change Lab] <name>” in the ${workspace === "live" ? "live hub" : "demo hub"}${
                  from === "template" ? " from the chosen template" : ""
                }, so people can try the standard in a real project.`,
                note: workspace === "live" ? "Writes to Forma after a typed confirmation. Change Lab never deletes projects." : "Demo hub: a synthetic project only.",
                href: hrefWith("/sandboxes/new", keep, { kind: "project" }),
                active: kind === "project",
              },
            ]}
          />
        </Card>

        <Card
          title="3. Source, areas and name"
          subtitle={
            from === "project" || from === "template"
              ? workspace === "live"
                ? "Creating the sandbox captures the source from Forma first. Large projects can take a while; warnings are kept with the snapshot."
                : "Creating the sandbox captures the source from the demo hub first."
              : undefined
          }
        >
          {projectError ? (
            <Callout tone="danger" title="Couldn't list projects">
              {projectError} <TextLink href="/sandboxes/new?from=baseline">Start from a stored baseline instead</TextLink>.
            </Callout>
          ) : !sourceReady ? (
            from === "baseline" ? (
              <EmptyState title="No snapshots yet." action={<LinkButton href="/snapshots" variant="primary">Capture a snapshot</LinkButton>}>
                Capture a project or template first, or start from the project or template directly.
              </EmptyState>
            ) : (
              <EmptyState title={from === "template" ? "No templates in this hub." : "No projects in this hub."}>
                {from === "template" ? "Start from a project or a blank project instead." : "Start from a template or a blank project instead."}
              </EmptyState>
            )
          ) : kind === "project" ? (
            <div className="space-y-3">
              <LiveWriteNotice workspace={workspace} action="Creating the sandbox project" projects={1} />
              <ConfirmAction
                action={createSandboxAction}
                phrase="create project"
                title="Create the sandbox and its Forma project"
                warning={
                  <>
                    Change Lab captures the source, stores the baseline, then creates one project named “[Change Lab] &lt;sandbox name&gt;”
                    {from === "template" ? " from the chosen template" : ""}. The request is audited and never retried. Archive the project in Forma
                    when you no longer need it.
                  </>
                }
                submitLabel="Create sandbox and project"
                pendingLabel="Creating…"
                variant="primary"
              >
                {fields}
              </ConfirmAction>
            </div>
          ) : (
            <ActionForm action={createSandboxAction} submitLabel="Create sandbox" pendingLabel="Creating sandbox…" variant="primary">
              {fields}
            </ActionForm>
          )}
        </Card>
      </div>
    </>
  );
}
