import type { Metadata } from "next";
import { AccessTree } from "@/components/AccessTree";
import { AutoSubmitSelect } from "@/components/ConfirmAction";
import { WorkspaceGate } from "@/components/Gate";
import { param, type SearchParams } from "@/components/test/params";
import { modelTargetGroups, referenceSnapshot } from "@/components/test/reference";
import { RoleSimulation } from "@/components/test/RoleSimulation";
import {
  AccessMatrix,
  AccessStats,
  ReviewsMatrix,
  ReviewsTable,
  ToolsMatrix,
  ToolsTable,
  type PersonaSimulation,
} from "@/components/test/Simulation";
import {
  Callout,
  Card,
  Chip,
  Disclosure,
  EmptyState,
  Field,
  KeyValue,
  LinkButton,
  PageHeader,
  Pill,
  RiskBadge,
  StatusIcon,
  SupportBadge,
  SupportLegend,
  Tabs,
  TextLink,
  plural,
} from "@/components/ui";
import { getRequestContext } from "@/lib/context";
import type { Change, Persona, Sandbox, SimulationResult, Snapshot } from "@/lib/model/types";
import { getPersona, listPersonas, simulate } from "@/lib/services/personas";
import { getSandbox, listSandboxes, sandboxBaseline, sandboxChanges } from "@/lib/services/sandboxes";
import { getSnapshot, listSnapshots } from "@/lib/services/snapshots";

export const metadata: Metadata = { title: "Permission simulation" };

type Target =
  | { kind: "sandbox"; id: string; sandbox: Sandbox; label: string }
  | { kind: "snapshot"; id: string; snapshot: Snapshot; label: string };

function resolveTarget(value: string | undefined, sandboxes: Sandbox[], snapshots: Snapshot[], ctx: Parameters<typeof getSandbox>[0]): Target | null {
  if (!value) return null;
  const [kind, ...rest] = value.split(":");
  const id = rest.join(":");
  if (kind === "sandbox") {
    const sandbox = sandboxes.find((candidate) => candidate.id === id) ?? getSandbox(ctx, id);
    return sandbox ? { kind, id: sandbox.id, sandbox, label: sandbox.name } : null;
  }
  if (kind === "snapshot") {
    const snapshot = snapshots.find((candidate) => candidate.id === id) ?? getSnapshot(ctx, id);
    return snapshot ? { kind, id: snapshot.id, snapshot, label: snapshot.label } : null;
  }
  return null;
}

/** Sandbox changes that touch what View As shows (folders, permissions, reviews, submittals, members). */
const VIEW_AS_DOMAINS = new Set(["folders", "permissions", "reviews", "submittals", "members", "roles", "companies"]);

function hrefFor(base: Record<string, string | undefined>, patch: Record<string, string | undefined>): string {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries({ ...base, ...patch })) if (value) query.set(key, value);
  const text = query.toString();
  return text ? `/simulate?${text}` : "/simulate";
}

export default async function SimulatePage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const { ctx, configProblems } = await getRequestContext();
  if (!ctx) return <WorkspaceGate configProblems={configProblems} />;
  const params = await searchParams;

  const personas = listPersonas(ctx);
  const sandboxes = listSandboxes(ctx);
  const snapshots = listSnapshots(ctx);
  if (param(params, "mode") === "role") return <RoleSimulation ctx={ctx} params={params} sandboxes={sandboxes} snapshots={snapshots} />;
  const mode = param(params, "mode") === "matrix" ? "matrix" : "persona";
  const onlyChanged = param(params, "changed") === "1";

  const notices: string[] = [];

  // Persona: the one asked for, else the first.
  const personaParam = param(params, "persona");
  let persona: Persona | null = personaParam ? personas.find((candidate) => candidate.id === personaParam) ?? getPersona(ctx, personaParam) : null;
  if (personaParam && !persona) notices.push(`Persona ${personaParam} was not found in this workspace; showing ${personas[0]?.name ?? "nothing"} instead.`);
  persona = persona ?? personas[0] ?? null;

  // Target: the one asked for, else the most recent active sandbox, else the reference snapshot.
  const targetParam = param(params, "target");
  let target = resolveTarget(targetParam, sandboxes, snapshots, ctx);
  if (targetParam && !target) notices.push(`Target ${targetParam} was not found in this workspace. Demo and live records never mix.`);
  if (!target) {
    const active = sandboxes.find((sandbox) => sandbox.status === "active") ?? sandboxes[0];
    const reference = referenceSnapshot(ctx, snapshots);
    target = active
      ? { kind: "sandbox", id: active.id, sandbox: active, label: active.name }
      : reference
        ? { kind: "snapshot", id: reference.id, snapshot: reference, label: reference.label }
        : null;
  }
  const view = target?.kind === "sandbox" && param(params, "view") === "baseline" ? "baseline" : "working";
  const comparing = target?.kind === "sandbox" && view === "working";

  const base = {
    persona: persona?.id,
    target: target ? `${target.kind}:${target.id}` : undefined,
    view: target?.kind === "sandbox" && view === "baseline" ? "baseline" : undefined,
    mode: mode === "matrix" ? "matrix" : undefined,
    changed: onlyChanged ? "1" : undefined,
  };

  // Labels for the comparison.
  let baselineLabel = "Baseline";
  let captureWarnings: string[] = [];
  let changes: Change[] = [];
  let problem: string | null = null;
  if (target?.kind === "sandbox") {
    try {
      const baseline = sandboxBaseline(ctx, target.sandbox);
      baselineLabel = `Baseline (${baseline.label})`;
      captureWarnings = view === "baseline" ? baseline.warnings : target.sandbox.working.warnings ?? [];
      if (comparing) changes = sandboxChanges(ctx, target.id).filter((change) => VIEW_AS_DOMAINS.has(change.domain));
    } catch (error) {
      problem = error instanceof Error ? error.message : String(error);
    }
  } else if (target?.kind === "snapshot") {
    captureWarnings = target.snapshot.warnings ?? [];
  }

  function run(personaId: string, baseline: boolean): SimulationResult | null {
    if (!target) return null;
    try {
      return simulate(ctx!, { personaId, target: { kind: target.kind, id: target.id }, baseline: baseline || view === "baseline" });
    } catch (error) {
      problem = error instanceof Error ? error.message : String(error);
      return null;
    }
  }

  const after = persona && mode === "persona" ? run(persona.id, false) : null;
  const before = persona && mode === "persona" && comparing ? run(persona.id, true) : null;
  const matrix: PersonaSimulation[] =
    mode === "matrix" && target
      ? personas.flatMap((candidate) => {
          const a = run(candidate.id, false);
          if (!a) return [];
          return [
            {
              persona: { id: candidate.id, name: candidate.name, href: hrefFor(base, { persona: candidate.id, mode: undefined }) },
              after: a,
              before: comparing ? run(candidate.id, true) : null,
            },
          ];
        })
      : [];

  const targetGroups = modelTargetGroups(sandboxes, snapshots);
  const afterLabel = target?.kind === "sandbox" ? (view === "baseline" ? baselineLabel : "Sandbox (working)") : "Snapshot";
  const title = mode === "matrix" ? "Access matrix: every persona" : persona ? `View as: ${persona.name}` : "View as";
  const targetHref = target ? (target.kind === "sandbox" ? `/sandboxes/${target.id}` : `/snapshots/${target.id}`) : null;
  const runTestsHref = target ? `/tests/regression?target=${encodeURIComponent(`${target.kind}:${target.id}`)}` : "/tests/regression";
  const affecting = changes.length;

  return (
    <>
      <PageHeader
        title={title}
        subtitle="Permission simulation: what a persona could see and do, computed from the configuration alone. No Autodesk account is impersonated and nothing is read from or written to Forma."
        meta={
          <>
            {mode === "persona" && persona && (
              <>
                <Pill>{persona.companyName}</Pill>
                {persona.roleNames.map((role) => (
                  <Pill key={role}>{role}</Pill>
                ))}
                {persona.projectAdmin && <Pill tone="accent">Project admin</Pill>}
                {persona.email && <Pill title="USER grants for this address apply too">{persona.email}</Pill>}
              </>
            )}
            {target && (
              <Pill tone={target.kind === "sandbox" ? "info" : "default"}>
                {target.kind === "sandbox" ? "Sandbox" : "Snapshot"}: {target.label}
                {target.kind === "sandbox" && view === "baseline" ? " (baseline)" : ""}
              </Pill>
            )}
          </>
        }
        actions={
          <>
            {persona && mode === "persona" && (
              <LinkButton href={`/personas?edit=${encodeURIComponent(persona.id)}#editor`}>Edit persona</LinkButton>
            )}
            <LinkButton href={hrefFor(base, { mode: "role", persona: undefined, changed: undefined })}>View as role</LinkButton>
            <LinkButton href={runTestsHref} variant="primary">
              Run tests on this {target?.kind ?? "target"}
            </LinkButton>
          </>
        }
      />

      <div className="space-y-4">
        {notices.map((notice) => (
          <Callout key={notice} tone="warn">
            {notice}
          </Callout>
        ))}

        {personas.length === 0 ? (
          <EmptyState
            title="No personas to simulate yet."
            action={
              <LinkButton href="/personas" variant="primary">
                Create personas
              </LinkButton>
            }
          >
            A persona is a company, roles and product access that stand for a kind of member — Subcontractor PM, Owner
            Viewer. Create one, then come back to see what it can reach.
          </EmptyState>
        ) : !target ? (
          <EmptyState
            title="Nothing to simulate against yet."
            action={
              <>
                <LinkButton href="/snapshots" variant="primary">
                  Capture a snapshot
                </LinkButton>
                <LinkButton href="/sandboxes">Create a sandbox</LinkButton>
              </>
            }
          >
            View As runs against a sandbox (before → after) or a stored snapshot.
          </EmptyState>
        ) : (
          <>
            <Card bodyClassName="px-4 py-3">
              <form method="get" action="/simulate" className="grid items-end gap-3 md:grid-cols-[1fr_2fr_1fr]">
                {mode === "matrix" && <input type="hidden" name="mode" value="matrix" />}
                {mode === "matrix" && persona && <input type="hidden" name="persona" value={persona.id} />}
                {onlyChanged && <input type="hidden" name="changed" value="1" />}
                <Field label="View as" htmlFor="sim-persona">
                  <AutoSubmitSelect id="sim-persona" name="persona" defaultValue={persona?.id} disabled={mode === "matrix"}>
                    {personas.map((candidate) => (
                      <option key={candidate.id} value={candidate.id}>
                        {candidate.name}
                      </option>
                    ))}
                  </AutoSubmitSelect>
                </Field>
                <Field label="Against" htmlFor="sim-target">
                  <AutoSubmitSelect id="sim-target" name="target" defaultValue={`${target.kind}:${target.id}`}>
                    {targetGroups.map((group) => (
                      <optgroup key={group.label} label={group.label}>
                        {group.options.map((option) => (
                          <option key={option.value} value={option.value}>
                            {option.label}
                          </option>
                        ))}
                      </optgroup>
                    ))}
                  </AutoSubmitSelect>
                </Field>
                <Field label="Model" htmlFor="sim-view" hint={target.kind === "sandbox" ? undefined : "Snapshots have one model."}>
                  <AutoSubmitSelect id="sim-view" name="view" defaultValue={view} disabled={target.kind !== "sandbox"}>
                    <option value="working">Working copy vs baseline</option>
                    <option value="baseline">Baseline only</option>
                  </AutoSubmitSelect>
                </Field>
              </form>
            </Card>

            <Tabs
              active={mode}
              param="mode"
              basePath="/simulate"
              query={{ persona: base.persona, target: base.target, view: base.view, changed: base.changed }}
              label="Simulation view"
              tabs={[
                { id: "persona", label: persona ? `View as ${persona.name}` : "View as" },
                { id: "matrix", label: "All personas side by side", count: personas.length },
                { id: "role", label: "View as role", href: hrefFor(base, { mode: "role", persona: undefined, changed: undefined }) },
              ]}
            />

            {problem && (
              <Callout tone="danger" title="Simulation failed" role="alert">
                {problem}
              </Callout>
            )}

            {(captureWarnings.length > 0 || (after?.warnings.length ?? 0) > 0) && (
              <Callout tone="warn" title="Read these before trusting the result">
                <ul className="list-disc space-y-0.5 pl-4">
                  {(after?.warnings ?? []).map((warning) => (
                    <li key={`sim-${warning}`}>{warning}</li>
                  ))}
                  {captureWarnings.map((warning) => (
                    <li key={`cap-${warning}`}>Capture: {warning}</li>
                  ))}
                </ul>
              </Callout>
            )}

            {comparing && (
              <Card
                title={`What this sandbox changes (${plural(affecting, "change")} that View As can see)`}
                subtitle={`Comparing ${baselineLabel} → ${target.label} (working copy).`}
                action={targetHref ? <TextLink href={targetHref}>Open sandbox</TextLink> : undefined}
              >
                {affecting === 0 ? (
                  <p className="text-xs text-adsk-gray">
                    No folder, permission, review, submittal or membership changes yet — every persona sees the same as the
                    baseline.
                  </p>
                ) : (
                  <Disclosure summary={`Show the ${plural(affecting, "change")} with their support level`}>
                    <SupportLegend className="mb-2" />
                    <ul className="divide-y divide-adsk-offwhite rounded border border-adsk-lightgray">
                      {changes.map((change) => (
                        <li key={change.id} className="flex flex-wrap items-center gap-2 px-3 py-1.5 text-xs">
                          <span className="min-w-0 flex-1 text-adsk-black">{change.label}</span>
                          <SupportBadge support={change.support} />
                          <RiskBadge risk={change.risk} hideLow />
                          {!change.reversible && <Pill tone="warn">Not reversible</Pill>}
                        </li>
                      ))}
                    </ul>
                  </Disclosure>
                )}
              </Card>
            )}

            {mode === "persona" && persona && after && (
              <>
                <AccessStats files={after.files} compareTo={before?.files} compareLabel="Baseline" />

                <Card
                  title="Files"
                  subtitle={
                    comparing
                      ? "Effective folder access, baseline → sandbox. Access inherits down the tree; a subfolder can add, not take away."
                      : "Effective folder access. Access inherits down the tree; a subfolder can add, not take away."
                  }
                  action={
                    comparing ? (
                      <LinkButton href={hrefFor(base, { changed: onlyChanged ? undefined : "1" })} size="sm">
                        {onlyChanged ? "Show all folders" : "Only folders that change"}
                      </LinkButton>
                    ) : undefined
                  }
                  flush
                >
                  <div className="p-3">
                    <AccessTree
                      files={after.files}
                      compareTo={before?.files}
                      beforeLabel={baselineLabel}
                      afterLabel={afterLabel}
                      onlyChanged={comparing && onlyChanged}
                      emptyLabel={
                        target.kind === "snapshot" && !target.snapshot.domains.includes("folders")
                          ? `Folder structure was not captured in "${target.label}" — file access cannot be simulated here.`
                          : "No folders in this model."
                      }
                    />
                  </div>
                </Card>

                <div className="grid gap-4 xl:grid-cols-2">
                  <Card title="Tools" subtitle="Simulated from product access — APS does not expose tool-level permission templates, so a hub that tightened a tool's template grants less." flush>
                    <ToolsTable tools={after.tools} compareTo={before?.tools} compareLabel="Baseline" />
                  </Card>
                  <div className="space-y-4">
                    <Card title="Reviews" subtitle="Can this persona start a review with each workflow, and on which steps is it a candidate?" flush>
                      {target.kind === "snapshot" && !target.snapshot.domains.includes("reviews") ? (
                        <div className="p-4">
                          <EmptyState title={`Review workflows were not captured in "${target.label}".`} />
                        </div>
                      ) : (
                        <ReviewsTable reviews={after.reviews} compareTo={before?.reviews} compareLabel="Baseline" />
                      )}
                    </Card>
                    <Card title="Submittals">
                      <KeyValue
                        columns={1}
                        items={[
                          {
                            label: "Submittal manager",
                            value: (
                              <span className="inline-flex items-center gap-1.5">
                                <StatusIcon tone={after.submittals.isManager ? "good" : "default"} label={after.submittals.isManager ? "Manager" : "Not a manager"} />
                                {after.submittals.isManager ? "Yes — can manage every submittal" : "No — responds where assigned"}
                                {before && before.submittals.isManager !== after.submittals.isManager && (
                                  <Pill tone="warn">Baseline: {before.submittals.isManager ? "manager" : "not a manager"}</Pill>
                                )}
                              </span>
                            ),
                          },
                          { label: "Basis", value: <span className="text-adsk-gray">{after.submittals.basis}</span> },
                        ]}
                      />
                    </Card>
                  </div>
                </div>
              </>
            )}

            {mode === "matrix" && (
              <>
                <Card
                  title="Folder access by persona"
                  subtitle={comparing ? `${baselineLabel} → ${target.label}. Cells that change are tinted.` : `On ${target.label}.`}
                  action={
                    comparing ? (
                      <LinkButton href={hrefFor(base, { changed: onlyChanged ? undefined : "1" })} size="sm">
                        {onlyChanged ? "Show all folders" : "Only folders that change"}
                      </LinkButton>
                    ) : undefined
                  }
                >
                  <AccessMatrix simulations={matrix} onlyChanged={comparing && onlyChanged} />
                </Card>
                <div className="grid gap-4 xl:grid-cols-2">
                  <Card title="Tools by persona" subtitle="Simulated from product access." flush>
                    <ToolsMatrix simulations={matrix} />
                  </Card>
                  <Card title="Reviews by persona" subtitle="✓ can initiate · steps where the persona is a candidate." flush>
                    <ReviewsMatrix simulations={matrix} />
                  </Card>
                </div>
                {matrix.some((simulation) => simulation.after.warnings.length > 0) && (
                  <Callout tone="warn" title="Persona warnings">
                    <ul className="list-disc space-y-0.5 pl-4">
                      {matrix.flatMap((simulation) =>
                        simulation.after.warnings.map((warning) => (
                          <li key={`${simulation.persona.id}-${warning}`}>
                            <Chip>{simulation.persona.name}</Chip> {warning}
                          </li>
                        )),
                      )}
                    </ul>
                  </Callout>
                )}
              </>
            )}

            <p className="text-[11px] text-adsk-gray">
              Turn what you see into a guarantee: <TextLink href="/tests/regression">add a permission test</TextLink> (e.g.
              “Owner Viewer must never see /Project Files/Commercial”), then{" "}
              <TextLink href={runTestsHref}>run the tests on this {target.kind}</TextLink>.
            </p>
          </>
        )}
      </div>
    </>
  );
}
