import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { ActionForm, ConfirmAction } from "@/components/ConfirmAction";
import { DiffList } from "@/components/DiffList";
import { LiveWriteNotice, WorkspaceGate } from "@/components/Gate";
import { ChangeEvidence } from "@/components/operate/ChangeEvidence";
import { hrefs, rollbackHref } from "@/components/operate/format";
import { changeCounts, plural, verificationCounts } from "@/components/status";
import {
  Callout,
  Card,
  EmptyState,
  LinkButton,
  PageHeader,
  Pill,
  Stat,
  StatusPill,
  SupportBadge,
  SupportLegend,
  TextLink,
  Time,
} from "@/components/ui";
import { getRequestContext } from "@/lib/context";
import type { ProjectResult, Rollback, RollbackItem } from "@/lib/model/types";
import { getDeployment, isDeploymentRunning } from "@/lib/services/deployments";
import { getRollback } from "@/lib/services/rollbacks";
import { discardRollbackAction, executeRollbackAction, replanRollbackAction } from "../actions";

type Params = Promise<{ id: string }>;

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const { id } = await params;
  return { title: `${decodeURIComponent(id)} · Rollback` };
}

function totals(rollback: Rollback) {
  const items = rollback.items;
  const actionable = items.filter((item) => item.changes.length > 0);
  return {
    projects: items.length,
    actionable: actionable.length,
    changes: items.reduce((sum, item) => sum + item.changes.length, 0),
    blocked: items.reduce((sum, item) => sum + item.blocked.length, 0),
    unchanged: items.reduce((sum, item) => sum + (item.unchanged?.length ?? 0), 0),
    rolledBack: items.filter((item) => item.status === "rolled_back").length,
    partial: items.filter((item) => item.status === "partial").length,
    failed: items.filter((item) => item.status === "failed").length,
    skipped: items.filter((item) => item.status === "skipped").length,
  };
}

export default async function RollbackPlanPage({ params }: { params: Params }) {
  const { ctx, configProblems } = await getRequestContext();
  if (!ctx) return <WorkspaceGate configProblems={configProblems} />;
  const { id: rawId } = await params;
  const id = decodeURIComponent(rawId);

  const rollback = getRollback(ctx, id);
  if (!rollback) notFound();
  const deployment = getDeployment(ctx, rollback.deploymentId);
  const results = new Map<string, ProjectResult>();
  for (const wave of deployment?.waves ?? []) for (const result of wave.results) results.set(result.projectId, result);
  const sum = totals(rollback);
  const planned = rollback.status === "planned";
  const executed = Boolean(rollback.executedAt) && rollback.status !== "planned";
  const running = deployment ? isDeploymentRunning(ctx, deployment.id) : false;
  const allChanges = rollback.items.flatMap((item) => item.changes);
  const support = changeCounts(allChanges);
  // Planned items first, then the rest; within each, projects with blocked items lead.
  const items = [...rollback.items].sort(
    (a, b) => Number(b.changes.length > 0) - Number(a.changes.length > 0) || b.blocked.length - a.blocked.length || a.projectName.localeCompare(b.projectName),
  );
  const openByDefault = items.length <= 3;

  return (
    <>
      <PageHeader
        title={`${rollback.id} · Rollback ${rollback.packageId}`}
        subtitle="Exactly what Change Lab intends to restore, per project, before anything is written — and, once executed, what it wrote and read back."
        breadcrumbs={[{ label: "Rollback", href: "/rollback" }, { label: rollback.id }]}
        meta={
          <>
            <StatusPill kind="rollback" value={rollback.status} />
            <Pill>
              Deployment <TextLink href={hrefs.deployment(rollback.deploymentId)}>{rollback.deploymentId}</TextLink>
            </Pill>
            <Pill>
              Package <TextLink href={hrefs.pkg(rollback.packageId)}>{rollback.packageId}</TextLink>
            </Pill>
            <span className="text-[11px] text-adsk-gray">
              Planned by {rollback.createdBy} <Time value={rollback.createdAt} mode="relative" />
              {rollback.executedAt && (
                <>
                  {" "}
                  · executed <Time value={rollback.executedAt} />
                </>
              )}
            </span>
          </>
        }
        actions={
          <>
            <LinkButton href={hrefs.deployment(rollback.deploymentId)}>Deployment monitor</LinkButton>
            {executed && <LinkButton href={hrefs.validate(rollback.deploymentId)}>Validate release</LinkButton>}
          </>
        }
      />

      <div className="space-y-4">
        <Card>
          <p className="font-legend text-sm text-adsk-black">
            {planned ? "Rollback" : executed ? "Rolled back" : "Rollback"} {rollback.packageId} on {plural(sum.projects, "project")}
            {planned && sum.actionable < sum.projects ? ` (${sum.actionable} with something to restore)` : ""}.
          </p>
          <p className="mt-1 max-w-3xl text-xs text-adsk-gray">
            {planned
              ? "Each project's pre-deployment snapshot is the target. Only entities still exactly as the deployment left them are reverted; anything edited since, or without a reversible write, is listed as blocked with the reason."
              : rollback.status === "cancelled"
                ? "This plan was discarded. Nothing was written to any project."
                : rollback.status === "running"
                  ? "Running: projects are restored one at a time, then read back."
                  : `${sum.rolledBack} rolled back${sum.partial ? `, ${sum.partial} partial` : ""}${sum.failed ? `, ${sum.failed} failed` : ""}${sum.skipped ? `, ${sum.skipped} with nothing to restore` : ""}. Every restored project was read back and verified.`}
          </p>
        </Card>

        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <Stat label="Projects" value={sum.projects} hint={planned ? `${sum.actionable} with inverse changes` : undefined} />
          <Stat label="Inverse changes" value={sum.changes} hint="Writes back to the pre-deploy state" />
          <Stat label="Blocked" value={sum.blocked} tone={sum.blocked > 0 ? "warn" : "default"} hint="Can't be reversed here — see why" />
          <Stat label="Nothing to restore" value={sum.unchanged} hint="Already in the pre-deploy state" />
        </div>

        <Callout tone="info" title="Never a universal rollback">
          <p>
            Not every Forma configuration is currently writable, or reversibly writable, through APS. Change Lab never
            deletes folders, and settings without a write API stay manual — those appear as blocked, with what to do by
            hand. Partial rollback of the supported configuration objects is still a real undo.
          </p>
        </Callout>

        {planned && (
          <Card title="Execute" subtitle="Review the projects below first. The plan runs once.">
            <div className="space-y-3">
              {allChanges.length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-adsk-gray">
                  <span>{plural(allChanges.length, "inverse change")}:</span>
                  {support.api > 0 && (
                    <span className="inline-flex items-center gap-1">
                      <SupportBadge support="api" /> {support.api}
                    </span>
                  )}
                  {support.needsValidation > 0 && (
                    <span className="inline-flex items-center gap-1">
                      <SupportBadge support="needs_validation" /> {support.needsValidation}
                    </span>
                  )}
                  {support.manual > 0 && (
                    <span className="inline-flex items-center gap-1">
                      <SupportBadge support="manual" /> {support.manual}
                    </span>
                  )}
                </div>
              )}
              <LiveWriteNotice workspace={ctx.workspace} action={`Executing ${rollback.id}`} projects={sum.actionable} />
              {running && (
                <Callout tone="warn" title={`A wave of ${rollback.deploymentId} is running`}>
                  <p>Wait for it to stop before rolling back.</p>
                </Callout>
              )}
              <div className="grid gap-4 lg:grid-cols-3">
                <ConfirmAction
                  className="lg:col-span-2"
                  action={executeRollbackAction}
                  phrase={rollback.id}
                  title={`Execute ${rollback.id}`}
                  warning={
                    <p>
                      For each of {plural(sum.actionable, "project")}: re-reads it (a pre-rollback snapshot), drops any
                      inverse change whose starting point moved since planning, writes the rest one at a time — never
                      retried — then reads the project back and verifies.{" "}
                      {sum.blocked > 0 && `${plural(sum.blocked, "blocked item")} stay as they are.`}
                    </p>
                  }
                  submitLabel={`Execute ${rollback.id}`}
                  pendingLabel="Rolling back…"
                  hidden={{ rollbackId: rollback.id }}
                  disabled={running}
                />
                <div className="space-y-2">
                  <p className="text-xs text-adsk-black">
                    <strong className="font-legend">Discard plan</strong> — withdraws it without touching any project, so
                    another can be planned.
                  </p>
                  <ActionForm
                    action={discardRollbackAction}
                    submitLabel="Discard plan"
                    pendingLabel="Discarding…"
                    size="sm"
                    hidden={{ rollbackId: rollback.id }}
                  />
                </div>
              </div>
            </div>
          </Card>
        )}

        {(rollback.status === "cancelled" || rollback.status === "partial" || rollback.status === "failed") && (
          <Card
            title="Plan again"
            subtitle={
              rollback.status === "cancelled"
                ? "Re-reads the same projects and computes a fresh plan."
                : "Projects edited since, or restored by hand, are re-read; the new plan shows what is left."
            }
          >
            <ActionForm
              action={replanRollbackAction}
              submitLabel="Plan this rollback again"
              pendingLabel="Reading the projects…"
              size="sm"
              hidden={{ rollbackId: rollback.id }}
            />
          </Card>
        )}

        <section className="space-y-2" aria-labelledby="rollback-projects">
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div>
              <h2 id="rollback-projects" className="text-sm text-adsk-black">
                Projects
              </h2>
              <p className="text-xs text-adsk-gray">
                {planned ? "What will be restored on each project, and what can't be." : "What was restored on each project, and how it read back."}
              </p>
            </div>
            <SupportLegend />
          </div>
          {items.length === 0 ? (
            <EmptyState title="This rollback has no projects." action={<LinkButton href={rollbackHref(rollback.deploymentId)}>Plan a rollback</LinkButton>} />
          ) : (
            items.map((item) => (
              <RollbackItemCard
                key={item.projectId}
                item={item}
                result={results.get(item.projectId)}
                planned={planned}
                defaultOpen={openByDefault || item.blocked.length > 0 || item.status === "failed" || item.status === "partial"}
              />
            ))
          )}
        </section>
      </div>
    </>
  );
}

function RollbackItemCard({
  item,
  result,
  planned,
  defaultOpen,
}: {
  item: RollbackItem;
  result: ProjectResult | undefined;
  planned: boolean;
  defaultOpen: boolean;
}) {
  const verification = verificationCounts(item.verification);
  const unchanged = item.unchanged ?? [];
  return (
    <details className="group rounded-lg border border-adsk-lightgray bg-adsk-white" open={defaultOpen || undefined}>
      <summary className="flex cursor-pointer flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2.5">
        <span aria-hidden="true" className="inline-block text-adsk-gray transition-transform group-open:rotate-90">
          ›
        </span>
        <span className="font-legend text-xs text-adsk-black">{item.projectName}</span>
        <StatusPill kind="rollbackItem" value={item.status} />
        <span className="tnum text-[11px] text-adsk-gray">
          {plural(item.changes.length, "change")} to restore
          {item.blocked.length > 0 && <> · <span className="text-adsk-black">{item.blocked.length} blocked</span></>}
          {unchanged.length > 0 && <> · {unchanged.length} unchanged</>}
          {item.verification.length > 0 && (
            <>
              {" "}
              · read back {verification.ok}/{verification.total}
            </>
          )}
        </span>
        <span className="ml-auto flex flex-wrap gap-3 text-[11px]">
          {result?.preSnapshotId && <TextLink href={hrefs.snapshot(result.preSnapshotId)}>Pre-deploy snapshot (target)</TextLink>}
          {item.preRollbackSnapshotId && <TextLink href={hrefs.snapshot(item.preRollbackSnapshotId)}>Pre-rollback snapshot</TextLink>}
        </span>
      </summary>
      <div className="space-y-3 border-t border-adsk-lightgray px-4 py-3">
        {planned || item.apply.length === 0 ? (
          <div>
            <h3 className="mb-1.5 font-legend text-[10px] uppercase tracking-wide text-adsk-gray">
              {planned ? "Will restore" : "Inverse changes"}
            </h3>
            <DiffList
              changes={item.changes}
              name={`rb-${item.projectId}`}
              emptyLabel={item.blocked.length > 0 ? "Nothing here can be restored automatically." : "Nothing to restore: the project is already in its pre-deployment state."}
            />
          </div>
        ) : (
          <div>
            <h3 className="mb-1.5 font-legend text-[10px] uppercase tracking-wide text-adsk-gray">Restored and read back</h3>
            <ChangeEvidence changes={item.changes} apply={item.apply} verification={item.verification} />
          </div>
        )}

        {item.blocked.length > 0 && (
          <div>
            <h3 className="mb-1.5 font-legend text-[10px] uppercase tracking-wide text-adsk-gray">
              Blocked — not reversed by Change Lab
            </h3>
            <ul className="divide-y divide-status-warn/30 rounded border border-status-warn bg-status-warn/10">
              {item.blocked.map((entry) => (
                <li key={entry.changeId} className="px-3 py-1.5 text-xs">
                  <span className="text-adsk-black">{entry.label}</span>
                  <span className="block text-[11px] text-adsk-gray">{entry.reason}</span>
                </li>
              ))}
            </ul>
          </div>
        )}

        {unchanged.length > 0 && (
          <details className="group/unchanged">
            <summary className="inline-flex cursor-pointer items-center gap-1 text-[11px] text-adsk-link hover:underline">
              <span aria-hidden="true" className="inline-block transition-transform group-open/unchanged:rotate-90">
                ›
              </span>
              {plural(unchanged.length, "package change")} need nothing here
            </summary>
            <ul className="mt-1.5 space-y-0.5 text-[11px]">
              {unchanged.map((entry) => (
                <li key={entry.changeId}>
                  <span className="text-adsk-black">{entry.label}</span> <span className="text-adsk-gray">— {entry.reason}</span>
                </li>
              ))}
            </ul>
          </details>
        )}
      </div>
    </details>
  );
}
