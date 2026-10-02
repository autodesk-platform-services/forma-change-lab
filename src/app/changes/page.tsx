import type { Metadata } from "next";
import { AutoSubmitSelect } from "@/components/ConfirmAction";
import { DiffList } from "@/components/DiffList";
import { WorkspaceGate } from "@/components/Gate";
import { ChangeSupportSummary, ComparisonCoverage } from "@/components/build/ComparisonSummary";
import { FilterChips, hrefWith } from "@/components/build/FilterChips";
import { PersonaImpactList } from "@/components/build/PersonaImpactList";
import { SnapshotSelect } from "@/components/build/SnapshotSelect";
import { sortImpacts, workflowImpact, type PersonaImpact } from "@/components/build/impact";
import { groupChanges, plural, statusLabel } from "@/components/status";
import { Button, Callout, Card, EmptyState, Field, LinkButton, PageHeader, TextLink } from "@/components/ui";
import { getRequestContext } from "@/lib/context";
import { applyChanges } from "@/lib/engine/apply";
import { comparePersonaAccess, simulatePersona } from "@/lib/engine/simulate";
import { pickDomains } from "@/lib/model/model";
import type { Change, ConfigModel } from "@/lib/model/types";
import { getPackage, listPackages, packageIntegrity } from "@/lib/services/packages";
import { compareAccess, listPersonas } from "@/lib/services/personas";
import { getSandbox, listSandboxes, sandboxBaseline, sandboxChanges } from "@/lib/services/sandboxes";
import { compareSnapshots, getSnapshot, listSnapshots, snapshotIntegrity } from "@/lib/services/snapshots";

export const metadata: Metadata = { title: "Change explorer" };

type Query = Record<string, string | string[] | undefined>;
type Comparison = { title: string; href?: string; changes: Change[]; before: ConfigModel; after: ConfigModel; beforeLabel: string; afterLabel: string; sandboxId?: string };

function one(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

export default async function ChangesPage({ searchParams }: { searchParams: Promise<Query> }) {
  const { ctx, configProblems } = await getRequestContext();
  if (!ctx) return <WorkspaceGate configProblems={configProblems} />;
  const query = await searchParams;
  const sandboxes = listSandboxes(ctx);
  const packages = listPackages(ctx);
  const snapshots = listSnapshots(ctx);
  const personas = listPersonas(ctx);
  const preferred = sandboxes.find((sandbox) => sandbox.status === "active") ?? sandboxes[0];
  const aId = one(query.a);
  const bId = one(query.b);
  const source = one(query.source) ?? (aId || bId ? "snapshots" : preferred ? `sandbox:${preferred.id}` : packages[0] ? `package:${packages[0].id}` : "snapshots");
  const sourceOptions = new Set(["snapshots", ...sandboxes.map((sandbox) => `sandbox:${sandbox.id}`), ...packages.map((pkg) => `package:${pkg.id}`)]);
  let comparison: Comparison | null = null;
  let sourceError: string | null = null;
  const integrityWarnings: string[] = [];

  try {
    if (source.startsWith("sandbox:")) {
      const sandbox = getSandbox(ctx, source.slice("sandbox:".length));
      if (!sandbox) throw new Error("That sandbox was not found in this workspace. Demo and live records never mix.");
      const baseline = sandboxBaseline(ctx, sandbox);
      if (!snapshotIntegrity(baseline).ok) integrityWarnings.push(`Baseline “${baseline.label}” no longer matches its stored hash.`);
      comparison = { title: sandbox.name, href: `/sandboxes/${encodeURIComponent(sandbox.id)}`, changes: sandboxChanges(ctx, sandbox.id), before: baseline.model, after: sandbox.working, beforeLabel: "Baseline", afterLabel: "Working model", sandboxId: sandbox.id };
    } else if (source.startsWith("package:")) {
      const pkg = getPackage(ctx, source.slice("package:".length));
      if (!pkg) throw new Error("That package was not found in this workspace. Demo and live records never mix.");
      const baseline = getSnapshot(ctx, pkg.baselineSnapshotId);
      if (!baseline) throw new Error(`The baseline snapshot of ${pkg.id} is missing.`);
      if (!snapshotIntegrity(baseline).ok) integrityWarnings.push(`Baseline “${baseline.label}” no longer matches its stored hash.`);
      if (pkg.contentHash && !packageIntegrity(pkg).ok) integrityWarnings.push(`${pkg.id} no longer matches its submitted content hash.`);
      // A package may include only some edits; later sandbox edits must never change its impact.
      comparison = { title: `${pkg.id} · ${pkg.title}`, href: `/packages/${encodeURIComponent(pkg.id)}`, changes: pkg.changes, before: baseline.model, after: applyChanges(baseline.model, pkg.changes), beforeLabel: "Package baseline", afterLabel: "Packaged changes" };
    } else if (source === "snapshots") {
      if (aId && bId) {
        const { a, b, changes } = compareSnapshots(ctx, aId, bId);
        for (const snapshot of [a, b]) if (!snapshotIntegrity(snapshot).ok) integrityWarnings.push(`Snapshot “${snapshot.label}” no longer matches its stored hash.`);
        comparison = { title: `${a.label} → ${b.label}`, href: hrefWith("/snapshots/compare", {}, { a: a.id, b: b.id }), changes, before: a.model, after: b.model, beforeLabel: a.label, afterLabel: b.label };
      }
    } else {
      throw new Error("Choose a sandbox, a change package, or two snapshots to explore.");
    }
  } catch (error) {
    sourceError = error instanceof Error ? error.message : String(error);
  }

  const changes = comparison?.changes ?? [];
  const groups = groupChanges(changes);
  const groupParam = one(query.group);
  const group = groups.some((item) => item.group === groupParam) ? groupParam : undefined;
  const supportParam = one(query.support);
  const support = ["api", "needs_validation", "manual"].includes(supportParam ?? "") ? supportParam : undefined;
  const riskParam = one(query.risk);
  const risk = ["low", "medium", "high"].includes(riskParam ?? "") ? riskParam : undefined;
  const opParam = one(query.op);
  const op = ["add", "modify", "remove"].includes(opParam ?? "") ? opParam : undefined;
  const keep = { source, a: source === "snapshots" ? aId : undefined, b: source === "snapshots" ? bId : undefined, group, support, risk, op };
  const shown = changes.filter((change) => (!group || change.group === group) && (!support || change.support === support) && (!risk || change.risk === risk) && (!op || change.op === op));
  const filtersActive = Boolean(group || support || risk || op);
  const chips = (key: "group" | "support" | "risk" | "op", values: Array<{ key: string; label: string }>) => [
    { key: "all", label: "All", active: !keep[key], href: hrefWith("/changes", keep, { [key]: undefined }), count: changes.length },
    ...values.map((item) => ({ ...item, active: keep[key] === item.key, href: hrefWith("/changes", keep, { [key]: item.key }), count: changes.filter((change) => change[key] === item.key).length })),
  ];

  let impacts: PersonaImpact[] = [];
  if (comparison) {
    const { before, after, sandboxId, beforeLabel, afterLabel } = comparison;
    const common = before.domains.filter((domain) => after.domains.includes(domain));
    const beforeModel = pickDomains(before, common);
    const afterModel = pickDomains(after, common);
    impacts = sortImpacts(personas.map((persona): PersonaImpact => {
      try {
        const was = simulatePersona(beforeModel, persona, { modelLabel: beforeLabel });
        const now = simulatePersona(afterModel, persona, { modelLabel: afterLabel });
        const folders = common.includes("folders") && common.includes("permissions")
          ? sandboxId ? compareAccess(ctx, { personaId: persona.id, sandboxId }) : comparePersonaAccess(beforeModel, afterModel, persona)
          : [];
        const warning = [...new Set([...was.warnings, ...now.warnings])];
        return { persona, folders, workflow: workflowImpact(was, now), warnings: warning, error: !common.some((domain) => ["permissions", "reviews", "submittals"].includes(domain)) ? "Neither side has shared captured access or workflow configuration." : undefined };
      } catch (error) {
        return { persona, folders: [], workflow: [], error: error instanceof Error ? error.message : String(error) };
      }
    }));
  }

  return (
    <>
      <PageHeader title="Change explorer" subtitle="Inspect the configuration diff, its write support and the access changes each test persona would experience." actions={<LinkButton href="/snapshots/compare">Compare snapshots</LinkButton>} />
      <div className="space-y-4">
        <Card title="Choose the change source" subtitle="A sandbox compares baseline → working. A package shows its saved changes. Snapshots compare before → after.">
          <form method="get" action="/changes" className="space-y-3">
            <Field label="Source" htmlFor="change-source">
              <AutoSubmitSelect id="change-source" name="source" defaultValue={source}>
                {!sourceOptions.has(source) && <option value={source}>Unavailable source</option>}
                {sandboxes.length > 0 && <optgroup label="Sandboxes">{sandboxes.map((sandbox) => <option key={sandbox.id} value={`sandbox:${sandbox.id}`}>{sandbox.name}{sandbox.status === "archived" ? " (archived)" : ""}</option>)}</optgroup>}
                {packages.length > 0 && <optgroup label="Change packages">{packages.map((pkg) => <option key={pkg.id} value={`package:${pkg.id}`}>{pkg.id} · {pkg.title}</option>)}</optgroup>}
                <option value="snapshots">Two snapshots</option>
              </AutoSubmitSelect>
            </Field>
          </form>
          {source === "snapshots" && <form method="get" action="/changes" className="mt-3 grid items-end gap-3 md:grid-cols-[1fr_1fr_auto]">
              <input type="hidden" name="source" value="snapshots" />
              <Field label="Before snapshot" htmlFor="change-before"><SnapshotSelect snapshots={snapshots} id="change-before" name="a" defaultValue={aId} placeholder="Choose before…" required /></Field>
              <Field label="After snapshot" htmlFor="change-after"><SnapshotSelect snapshots={snapshots} id="change-after" name="b" defaultValue={bId} placeholder="Choose after…" required /></Field>
              <Button variant="primary">Explore changes</Button>
          </form>}
        </Card>

        {sourceError && <Callout tone="danger" title="The change source could not be read">{sourceError}</Callout>}
        {integrityWarnings.length > 0 && <Callout tone="danger" title="Content integrity warning"><ul className="list-disc pl-4">{integrityWarnings.map((warning, index) => <li key={index}>{warning}</li>)}</ul></Callout>}

        {comparison ? <>
          <Card title={`${plural(changes.length, "configuration change")}`} subtitle={comparison.href ? <TextLink href={comparison.href}>{comparison.title}</TextLink> : comparison.title}>
            <div className="space-y-3"><ChangeSupportSummary changes={changes} /><ComparisonCoverage before={comparison.before} after={comparison.after} /></div>
          </Card>

          <Card title="Filter changes" action={filtersActive ? <TextLink href={hrefWith("/changes", keep, { group: undefined, support: undefined, risk: undefined, op: undefined })}>Clear filters</TextLink> : undefined}>
            <div className="space-y-2">
              <FilterChips label="Group" chips={chips("group", groups.map((item) => ({ key: item.group, label: item.group })))} />
              <FilterChips label="Support" chips={chips("support", [{ key: "api", label: "API" }, { key: "needs_validation", label: "Needs validation" }, { key: "manual", label: "Manual" }])} />
              <FilterChips label="Risk" chips={chips("risk", ["low", "medium", "high"].map((value) => ({ key: value, label: statusLabel("risk", value as Change["risk"]) })))} />
              <FilterChips label="Operation" chips={chips("op", ["add", "modify", "remove"].map((value) => ({ key: value, label: statusLabel("op", value as Change["op"]) })))} />
            </div>
          </Card>

          {filtersActive && <p className="text-[11px] text-adsk-gray">Showing {shown.length} of {changes.length} configuration changes. Persona impact below uses the whole change source.</p>}
          <DiffList changes={shown} emptyLabel={filtersActive ? "No changes match these filters." : "No configuration changes in the shared captured domains."} />

          <Card title="Persona impact" subtitle="Effective folder access and review/submittal participation before → after. Simulated from configuration; no Autodesk account is impersonated.">
            <PersonaImpactList impacts={impacts} beforeLabel={comparison.beforeLabel} afterLabel={comparison.afterLabel} simulateHref={comparison.sandboxId ? (personaId) => hrefWith("/simulate", {}, { persona: personaId, target: `sandbox:${comparison.sandboxId}` }) : undefined} />
          </Card>
        </> : !sourceError && <EmptyState title={snapshots.length ? "Choose two snapshots to explore their changes." : "No change source yet."} action={<LinkButton href="/snapshots#capture">Capture a baseline</LinkButton>}>Create a sandbox, save a package or capture snapshots in this workspace.</EmptyState>}
      </div>
    </>
  );
}
