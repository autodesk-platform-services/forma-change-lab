import type { Metadata } from "next";
import Link from "next/link";
import { ActionForm, AutoSubmitSelect } from "@/components/ConfirmAction";
import { WorkspaceGate } from "@/components/Gate";
import { StepHeading } from "@/components/operate/Notices";
import {
  deployedResults,
  firstParam,
  hrefs,
  listParam,
  rollbackHref,
  type SearchParams,
} from "@/components/operate/format";
import { plural } from "@/components/status";
import {
  Callout,
  Card,
  EmptyState,
  Field,
  LinkButton,
  PageHeader,
  Pill,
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
import type { Deployment, Rollback } from "@/lib/model/types";
import { isDeploymentRunning, listDeployments } from "@/lib/services/deployments";
import { listRollbacks } from "@/lib/services/rollbacks";
import { planRollbackAction } from "./actions";

export const metadata: Metadata = { title: "Rollback" };

function rollbackTotals(rollback: Rollback): { changes: number; blocked: number } {
  return {
    changes: rollback.items.reduce((sum, item) => sum + item.changes.length, 0),
    blocked: rollback.items.reduce((sum, item) => sum + item.blocked.length, 0),
  };
}

function candidateCount(deployment: Deployment): number {
  return deployedResults(deployment).filter(({ result }) => result.status !== "rolled_back").length;
}

export default async function RollbackPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const { ctx, configProblems } = await getRequestContext();
  if (!ctx) return <WorkspaceGate configProblems={configProblems} />;
  const query = await searchParams;

  const deployments = listDeployments(ctx);
  const rollbacks = listRollbacks(ctx);
  const requested = firstParam(query.deployment);
  const selected =
    deployments.find((deployment) => deployment.id === requested) ??
    (requested ? undefined : deployments.find((deployment) => candidateCount(deployment) > 0));
  const preselected = new Set(listParam(query.projects));

  const deployed = selected ? deployedResults(selected) : [];
  const openPlan = selected
    ? rollbacks.find((rollback) => rollback.deploymentId === selected.id && (rollback.status === "planned" || rollback.status === "running"))
    : undefined;
  const running = selected ? isDeploymentRunning(ctx, selected.id) : false;
  const waves = selected
    ? selected.waves
        .map((wave) => ({ wave, rows: deployed.filter((row) => row.wave.index === wave.index) }))
        .filter((group) => group.rows.length > 0)
    : [];
  const checkedCount = deployed.filter(({ result }) => preselected.has(result.projectId) && result.status !== "rolled_back").length;

  return (
    <>
      <PageHeader
        title="Rollback"
        subtitle="Where the applicable APS APIs allow reversal, a project's pre-deployment snapshot becomes the rollback target. Change Lab shows exactly what it intends to restore before anything is written."
        actions={<LinkButton href="/deployments">Deployment monitor</LinkButton>}
      />

      <Callout tone="info" title="Partial by design" className="mb-4">
        <p>
          Not every Forma configuration is currently writable, or reversibly writable, through APS — so a universal
          rollback would be &ldquo;needs validation&rdquo;. Partial rollback of the supported configuration objects is
          already useful: everything Change Lab can&apos;t reverse is listed as blocked, with the reason and what to do by
          hand. Anything edited since the deployment is left alone.
        </p>
      </Callout>

      {requested && !selected && (
        <Callout tone="danger" title="Deployment not found" className="mb-4">
          <p>{requested} doesn&apos;t exist in this workspace. Choose one below.</p>
        </Callout>
      )}

      <div className="space-y-4">
        <Card title={<StepHeading step={1}>Choose a deployment</StepHeading>}>
          {deployments.length === 0 ? (
            <EmptyState title="Nothing has been deployed, so there is nothing to roll back." action={<LinkButton href="/deployments">Deployment monitor</LinkButton>} />
          ) : (
            <form method="get" className="flex flex-wrap items-end gap-3">
              <Field label="Deployment" htmlFor="deployment" className="min-w-[20rem] flex-1">
                <AutoSubmitSelect id="deployment" name="deployment" defaultValue={selected?.id ?? ""}>
                  {!selected && <option value="">Choose a deployment…</option>}
                  {deployments.map((deployment) => (
                    <option key={deployment.id} value={deployment.id}>
                      {deployment.id} · {deployment.packageTitle} — {plural(candidateCount(deployment), "deployed project")} (
                      {deployment.status.replace(/_/g, " ")})
                    </option>
                  ))}
                </AutoSubmitSelect>
              </Field>
            </form>
          )}
        </Card>

        {selected && (
          <Card
            title={<StepHeading step={2}>Choose projects to roll back</StepHeading>}
            subtitle={`${selected.id} · ${selected.packageId} ${selected.packageTitle}`}
            action={
              <>
                <StatusPill kind="deployment" value={selected.status} />
                <LinkButton href={hrefs.deployment(selected.id)} size="sm">
                  Open the monitor
                </LinkButton>
              </>
            }
          >
            {openPlan ? (
              <Callout tone="warn" title={`${openPlan.id} is already ${openPlan.status}`} className="mb-3">
                <p>
                  One rollback at a time per deployment.{" "}
                  <TextLink href={hrefs.rollback(openPlan.id)}>Review {openPlan.id}</TextLink> — execute or discard it
                  before planning another.
                </p>
              </Callout>
            ) : running ? (
              <Callout tone="warn" title="A wave is running" className="mb-3">
                <p>Pause the deployment and let the project in progress finish before planning a rollback.</p>
              </Callout>
            ) : null}

            {deployed.length === 0 ? (
              <EmptyState title={`${selected.id} hasn't written to any project yet.`}>
                Only projects a wave processed have a pre-deploy snapshot to restore.
              </EmptyState>
            ) : (
              <ActionForm
                action={planRollbackAction}
                submitLabel="Plan rollback"
                pendingLabel="Reading the projects…"
                variant="primary"
                hidden={{ deploymentId: selected.id }}
                disabled={Boolean(openPlan) || running}
              >
                <p className="text-xs text-adsk-black">
                  Planning re-reads each chosen project and compares three states per package change: before the
                  deployment, what the deployment wrote, and now. Nothing is written until you execute the plan.
                  {checkedCount > 0 && <> {plural(checkedCount, "project")} preselected.</>}
                </p>
                <div className="space-y-3">
                  {waves.map(({ wave, rows }) => {
                    const ids = rows.filter(({ result }) => result.status !== "rolled_back").map(({ result }) => result.projectId);
                    const exceptionIds = rows
                      .filter(({ result }) => result.status === "exception" || result.status === "failed")
                      .map(({ result }) => result.projectId);
                    return (
                      <div key={wave.index} className="overflow-hidden rounded border border-adsk-lightgray">
                        <div className="flex flex-wrap items-center justify-between gap-2 bg-adsk-offwhite px-3 py-1.5">
                          <h3 className="flex items-center gap-2 text-xs text-adsk-black">
                            {wave.name} <StatusPill kind="wave" value={wave.status} />
                          </h3>
                          <span className="flex flex-wrap gap-3 text-[11px]">
                            {ids.length > 0 && (
                              <Link href={rollbackHref(selected.id, ids)} scroll={false} className="text-adsk-link hover:underline">
                                Select all {ids.length}
                              </Link>
                            )}
                            {exceptionIds.length > 0 && (
                              <Link href={rollbackHref(selected.id, exceptionIds)} scroll={false} className="text-adsk-link hover:underline">
                                Exceptions only ({exceptionIds.length})
                              </Link>
                            )}
                            <Link href={rollbackHref(selected.id)} scroll={false} className="text-adsk-link hover:underline">
                              Clear
                            </Link>
                          </span>
                        </div>
                        <Table caption={`${wave.name} projects`} minWidth="44rem" className="relative">
                          <THead>
                            <TH>
                              <span className="sr-only">Roll back</span>
                            </TH>
                            <TH>Project</TH>
                            <TH>Deployment result</TH>
                            <TH>Rollback target</TH>
                            <TH>Deployed</TH>
                          </THead>
                          <TBody>
                            {rows.map(({ result }) => {
                              const inputId = `project-${result.projectId}`;
                              const done = result.status === "rolled_back";
                              const checked = !done && preselected.has(result.projectId);
                              return (
                                <TR key={result.projectId} tone={result.status === "exception" ? "warn" : result.status === "failed" ? "bad" : undefined}>
                                  <TD className="w-8">
                                    <input
                                      // Keyed by the preselection so "Select all" / "Clear" links re-apply defaultChecked.
                                      key={`${result.projectId}:${checked}`}
                                      id={inputId}
                                      type="checkbox"
                                      name="projectIds"
                                      value={result.projectId}
                                      defaultChecked={checked}
                                      disabled={done}
                                      className="mt-0.5 accent-adsk-yellow"
                                    />
                                  </TD>
                                  <TD>
                                    <label htmlFor={inputId} className={done ? "text-adsk-gray" : "cursor-pointer text-adsk-black"}>
                                      {result.projectName}
                                    </label>
                                  </TD>
                                  <TD>
                                    <span className="flex flex-wrap items-center gap-1.5">
                                      <StatusPill kind="project" value={result.status} />
                                      {result.acceptance && <Pill tone="good">Accepted</Pill>}
                                    </span>
                                  </TD>
                                  <TD nowrap className="text-[11px]">
                                    {result.preSnapshotId ? (
                                      <TextLink href={hrefs.snapshot(result.preSnapshotId)}>Pre-deploy snapshot</TextLink>
                                    ) : (
                                      "—"
                                    )}
                                  </TD>
                                  <TD muted nowrap>
                                    <Time value={result.completedAt} />
                                  </TD>
                                </TR>
                              );
                            })}
                          </TBody>
                        </Table>
                      </div>
                    );
                  })}
                </div>
              </ActionForm>
            )}
          </Card>
        )}

        <Card title="Rollbacks" subtitle="Newest first." flush>
          {rollbacks.length === 0 ? (
            <div className="p-4">
              <EmptyState title="No rollbacks yet.">
                Plan one above. A plan only reads projects; it is executed separately, after you have reviewed it.
              </EmptyState>
            </div>
          ) : (
            <Table caption="Rollbacks" minWidth="56rem">
              <THead>
                <TH>Rollback</TH>
                <TH>Deployment</TH>
                <TH>Status</TH>
                <TH align="right">Projects</TH>
                <TH align="right">Inverse changes</TH>
                <TH align="right">Blocked</TH>
                <TH>Planned</TH>
                <TH>Executed</TH>
              </THead>
              <TBody>
                {rollbacks.map((rollback) => {
                  const totals = rollbackTotals(rollback);
                  return (
                    <TR key={rollback.id}>
                      <TD nowrap>
                        <TextLink href={hrefs.rollback(rollback.id)}>{rollback.id}</TextLink>
                      </TD>
                      <TD nowrap>
                        <TextLink href={hrefs.deployment(rollback.deploymentId)}>{rollback.deploymentId}</TextLink>{" "}
                        <span className="text-adsk-gray">· {rollback.packageId}</span>
                      </TD>
                      <TD>
                        <StatusPill kind="rollback" value={rollback.status} />
                      </TD>
                      <TD align="right">{rollback.items.length}</TD>
                      <TD align="right">{totals.changes}</TD>
                      <TD align="right" className={totals.blocked > 0 ? "text-adsk-black" : "text-adsk-gray"}>
                        {totals.blocked}
                      </TD>
                      <TD muted nowrap>
                        {rollback.createdBy} · <Time value={rollback.createdAt} mode="relative" />
                      </TD>
                      <TD muted nowrap>
                        <Time value={rollback.executedAt} />
                      </TD>
                    </TR>
                  );
                })}
              </TBody>
            </Table>
          )}
        </Card>
      </div>
    </>
  );
}
