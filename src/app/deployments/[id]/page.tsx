import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { ActionForm, ConfirmAction } from "@/components/ConfirmAction";
import { LiveWriteNotice, WorkspaceGate } from "@/components/Gate";
import { WaveTimeline, waveStages } from "@/components/WaveTimeline";
import { DeploymentPoller } from "@/components/operate/DeploymentPoller";
import { ProjectResults } from "@/components/operate/ProjectResults";
import { ReleaseLine } from "@/components/operate/ReleaseLine";
import {
  defaultWaveIndex,
  firstParam,
  hrefs,
  isSandboxWave,
  openIssueResults,
  pendingManualSteps,
  rollbackCandidates,
  rollbackHref,
  type SearchParams,
} from "@/components/operate/format";
import { changeCounts, plural, statusLabel, waveCounts } from "@/components/status";
import {
  Callout,
  Card,
  Field,
  KeyValue,
  LinkButton,
  Mono,
  PageHeader,
  Pill,
  StatusPill,
  SupportBadge,
  Tabs,
  TextLink,
  Time,
  inputClass,
} from "@/components/ui";
import { getRequestContext } from "@/lib/context";
import type { ChangePackage, Deployment, ProjectResult, Wave, Workspace } from "@/lib/model/types";
import { deploymentGate, getDeployment, isDeploymentRunning } from "@/lib/services/deployments";
import { getPackage, packageIntegrity } from "@/lib/services/packages";
import { listRollbacks } from "@/lib/services/rollbacks";
import { listValidations } from "@/lib/services/validation";
import {
  acceptExceptionAction,
  cancelDeploymentAction,
  pauseDeploymentAction,
  resumeDeploymentAction,
  retryProjectAction,
  startWaveAction,
} from "../actions";

type Params = Promise<{ id: string }>;

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const { id } = await params;
  return { title: `${decodeURIComponent(id)} · Deployment monitor` };
}

const FINISHED: Deployment["status"][] = ["completed", "cancelled", "rolled_back", "failed"];

const GATE_LABEL: Record<ReturnType<typeof deploymentGate>["state"], string> = {
  planned: "Ready to start",
  running: "Wave running",
  awaiting_promotion: "Awaiting promotion",
  paused: "Paused",
  completed: "Completed",
  failed: "Failed",
  cancelled: "Cancelled",
  rolled_back: "Rolled back",
};

const PAUSE_TITLE: Record<NonNullable<Deployment["pause"]>["reason"], string> = {
  gate: "Paused at the gate",
  halt: "Halted on a failed project",
  manual: "Paused by a person",
};

export default async function DeploymentMonitorPage({ params, searchParams }: { params: Params; searchParams: Promise<SearchParams> }) {
  const { ctx, configProblems } = await getRequestContext();
  if (!ctx) return <WorkspaceGate configProblems={configProblems} />;
  const { id: rawId } = await params;
  const id = decodeURIComponent(rawId);
  const query = await searchParams;

  const deployment = getDeployment(ctx, id);
  if (!deployment) notFound();

  const pkg = getPackage(ctx, deployment.packageId);
  const integrity = pkg ? packageIntegrity(pkg) : null;
  const hashMatches = Boolean(pkg && integrity?.ok && pkg.contentHash === deployment.packageHash);
  const gate = deploymentGate(deployment);
  const running = isDeploymentRunning(ctx, deployment.id);
  const finished = FINISHED.includes(deployment.status);
  const rollbacks = listRollbacks(ctx).filter((rollback) => rollback.deploymentId === deployment.id);
  const validations = listValidations(ctx, { deploymentId: deployment.id });
  const changes = pkg?.changes ?? [];

  const stages = waveStages(deployment);
  if (deployment.status === "paused" && gate.nextWaveIndex !== null && stages[gate.nextWaveIndex]?.status === "pending") {
    // Held at the gate: the next wave reads "Paused", as the release team says it.
    stages[gate.nextWaveIndex] = { ...stages[gate.nextWaveIndex], status: "paused" };
  }

  const requested = Number(firstParam(query.wave));
  const selectedIndex = Number.isInteger(requested) && deployment.waves[requested] ? requested : defaultWaveIndex(deployment);
  const wave = deployment.waves[selectedIndex];
  const nextWave = gate.nextWaveIndex !== null ? deployment.waves[gate.nextWaveIndex] : undefined;

  const open = deployment.waves.flatMap((item) => openIssueResults(item).map((result) => ({ wave: item, result })));
  const accepted = deployment.waves.flatMap((item) =>
    item.results.filter((result) => result.status === "exception" && result.acceptance).map((result) => ({ wave: item, result })),
  );
  const manualSteps = pendingManualSteps(deployment.waves.flatMap((item) => item.results));
  const candidates = rollbackCandidates(deployment);
  const waveCandidates = candidates.filter((candidate) => candidate.wave.index === wave.index).map((candidate) => candidate.result.projectId);
  const openIds = new Set(open.map((item) => item.result.projectId));

  return (
    <>
      <PageHeader
        title={`${deployment.id} · ${deployment.packageTitle}`}
        subtitle="Promote one wave at a time. Each project is captured, written, read back and tested; the gate pauses the rollout when exceptions exceed the policy."
        breadcrumbs={[{ label: "Deployment monitor", href: "/deployments" }, { label: deployment.id }]}
        meta={
          <>
            <StatusPill kind="deployment" value={deployment.status} />
            {GATE_LABEL[gate.state] !== statusLabel("deployment", deployment.status) && (
              <Pill tone={gate.state === "awaiting_promotion" ? "warn" : gate.state === "running" ? "info" : "default"}>
                {GATE_LABEL[gate.state]}
              </Pill>
            )}
            <Pill>
              Package <TextLink href={hrefs.pkg(deployment.packageId)}>{deployment.packageId}</TextLink>
            </Pill>
            {running && <DeploymentPoller ids={[deployment.id]} />}
          </>
        }
        actions={
          <>
            <LinkButton href={hrefs.validate(deployment.id)}>Validate release</LinkButton>
            <LinkButton href={rollbackHref(deployment.id)}>Plan rollback</LinkButton>
          </>
        }
      />

      <div className="space-y-4">
        <StatusBanner deployment={deployment} running={running} gateMessage={gate.message} />

        {!pkg ? (
          <Callout tone="danger" title="Package missing">
            <p>
              {deployment.packageId} is not in this workspace any more, so no wave can start or be retried. The results
              below are the record of what was done.
            </p>
          </Callout>
        ) : (
          !hashMatches &&
          !finished && (
            <Callout tone="danger" title="Package content changed">
              <p>
                {pkg.id} no longer matches the content hash {deployment.id} was planned with. No wave can start and no
                project can be retried. Plan a new deployment from a re-approved package.
              </p>
            </Callout>
          )
        )}

        <Card title="Release waves" subtitle="Select a wave to see its projects.">
          <div className="space-y-3">
            <ReleaseLine packageId={deployment.packageId} stages={stages} />
            <WaveTimeline
              stages={stages}
              activeIndex={selectedIndex}
              waveHref={(_, position) => `${hrefs.deployment(deployment.id)}?wave=${position}#wave-results`}
            />
          </div>
        </Card>

        <div className="grid gap-4 lg:grid-cols-3">
          <div className="lg:col-span-2">
            <NextStep
              deployment={deployment}
              pkg={pkg}
              gate={gate}
              nextWave={nextWave}
              running={running}
              hashMatches={hashMatches}
              openCount={open.length}
              workspace={ctx.workspace}
              hasCandidates={candidates.length > 0}
            />
          </div>
          <ReleaseRecord deployment={deployment} pkg={pkg} hashMatches={hashMatches} rollbacks={rollbacks} validations={validations} />
        </div>

        {(open.length > 0 || accepted.length > 0) && (
          <Card
            id="attention"
            title="Needs attention"
            subtitle={
              open.length > 0
                ? `${plural(open.length, "open exception or failure", "open exceptions or failures")}. Accept with a reason, retry after fixing the project, or roll it back.`
                : "Every exception has been accepted. Accepted exceptions can still be retried or rolled back."
            }
          >
            <div className="space-y-4">
              {open.length > 0 && (
                <LiveWriteNotice workspace={ctx.workspace} action="Retrying a project" projects={1} />
              )}
              {open.map(({ wave: item, result }) => (
                <AttentionItem
                  key={`${item.index}-${result.projectId}`}
                  deployment={deployment}
                  wave={item}
                  result={result}
                  running={running}
                  canWrite={hashMatches}
                />
              ))}
              {accepted.length > 0 && (
                <div>
                  <h3 className="font-legend text-[10px] uppercase tracking-wide text-adsk-gray">Accepted exceptions</h3>
                  <ul className="mt-1 divide-y divide-adsk-offwhite text-xs">
                    {accepted.map(({ wave: item, result }) => (
                      <li key={`${item.index}-${result.projectId}`} className="flex flex-wrap items-baseline justify-between gap-2 py-1.5">
                        <span>
                          <span className="text-adsk-black">{result.projectName}</span>{" "}
                          <span className="text-adsk-gray">
                            · {item.name} · accepted by {result.acceptance?.by} <Time value={result.acceptance?.at} />: “
                            {result.acceptance?.comment}”
                          </span>
                        </span>
                        {result.preSnapshotId && (
                          <TextLink href={rollbackHref(deployment.id, [result.projectId])} className="text-[11px]">
                            Roll back this project
                          </TextLink>
                        )}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          </Card>
        )}

        {manualSteps.length > 0 && (
          <Card
            title="Manual steps pending"
            subtitle="These changes have no write API. An administrator makes them in Forma; Change Lab still verifies them, so retry or validate the project afterwards."
            flush
          >
            <ul className="divide-y divide-adsk-offwhite">
              {manualSteps.map((step) => (
                <li key={step.changeId} className="space-y-1 px-4 py-2.5 text-xs">
                  <div className="flex flex-wrap items-center gap-2">
                    <SupportBadge support="manual" />
                    <span className="text-adsk-black">{step.label}</span>
                  </div>
                  <p className="text-adsk-black">{step.instruction}</p>
                  <p className="text-[11px] text-adsk-gray">
                    Waiting on {plural(step.projects.length, "project")}: {step.projects.slice(0, 6).join(", ")}
                    {step.projects.length > 6 ? ` and ${step.projects.length - 6} more` : ""}
                  </p>
                </li>
              ))}
            </ul>
          </Card>
        )}

        <section id="wave-results" className="scroll-mt-4">
          <Tabs
            param="wave"
            active={String(selectedIndex)}
            label="Wave results"
            tabs={deployment.waves.map((item, position) => ({
              id: String(position),
              label: item.name,
              count: isSandboxWave(item) ? item.results.length : item.projectIds.length,
            }))}
          />
          <WaveResultsCard
            deployment={deployment}
            wave={wave}
            changes={changes}
            openIds={openIds}
            rollbackIds={waveCandidates}
          />
        </section>

        <Controls deployment={deployment} running={running} finished={finished} />
      </div>
    </>
  );
}

// ---------------------------------------------------------------------------
// Sections
// ---------------------------------------------------------------------------

function StatusBanner({ deployment, running, gateMessage }: { deployment: Deployment; running: boolean; gateMessage: string }) {
  if (deployment.status === "paused") {
    const reason = deployment.pause?.reason ?? "manual";
    return (
      <Callout tone="warn" title={PAUSE_TITLE[reason]} role="status">
        <p>{deployment.pause?.message ?? gateMessage}</p>
        {deployment.pause?.at && (
          <p className="text-adsk-gray">
            Since <Time value={deployment.pause.at} /> (<Time value={deployment.pause.at} mode="relative" />).
          </p>
        )}
      </Callout>
    );
  }
  if (running) {
    return (
      <Callout tone="info" title="Wave running" role="status">
        <p>
          {gateMessage} Projects are processed one at a time: capture, write, read back, test. Pausing lets the
          project in progress finish, then stops.
        </p>
      </Callout>
    );
  }
  if (deployment.status === "running" && deployment.waves.some((wave) => wave.status === "running")) {
    return (
      <Callout tone="warn" title="Wave interrupted" role="status">
        <p>
          A wave is marked running but nothing is executing it — Change Lab probably restarted mid-wave. The project
          that was in flight is reported as failed on load; check it before retrying.
        </p>
      </Callout>
    );
  }
  if (deployment.status === "completed") {
    return (
      <Callout tone="success" title="Every wave has run">
        <p>
          {deployment.packageId} is released. Validate the release later to confirm the standard is still in place —
          someone may have changed a project by hand since.
        </p>
      </Callout>
    );
  }
  if (deployment.status === "cancelled") {
    return (
      <Callout tone="info" title="Cancelled">
        <p>No more waves will run. Projects already deployed keep the change; roll them back if they shouldn&apos;t.</p>
      </Callout>
    );
  }
  if (deployment.status === "rolled_back") {
    return (
      <Callout tone="info" title="Rolled back">
        <p>Every deployed project was restored to its pre-deployment snapshot where APS allows. See the rollbacks below.</p>
      </Callout>
    );
  }
  return null;
}

function NextStep({
  deployment,
  pkg,
  gate,
  nextWave,
  running,
  hashMatches,
  openCount,
  workspace,
  hasCandidates,
}: {
  deployment: Deployment;
  pkg: ChangePackage | null;
  gate: ReturnType<typeof deploymentGate>;
  nextWave: Wave | undefined;
  running: boolean;
  hashMatches: boolean;
  openCount: number;
  workspace: Workspace;
  hasCandidates: boolean;
}) {
  if (running) {
    const current = deployment.waves.find((wave) => wave.status === "running");
    const counts = current ? waveCounts(current) : null;
    return (
      <Card title="Next step" subtitle="Nothing to do while the wave runs.">
        <p className="text-xs text-adsk-black">
          {current ? (
            <>
              <strong className="font-legend">{current.name}</strong> is running:{" "}
              {counts ? `${counts.total - counts.pending - counts.running} of ${plural(counts.total, "project")} processed.` : null}
            </>
          ) : (
            "A project retry is running."
          )}
        </p>
        <p className="mt-2 text-[11px] text-adsk-gray">
          The page refreshes every 2 seconds until it finishes. Pause from Deployment controls below if something looks
          wrong.
        </p>
      </Card>
    );
  }

  if ((gate.state === "planned" || gate.state === "awaiting_promotion") && nextWave && pkg) {
    const counts = changeCounts(pkg.changes);
    const sandboxCheck = isSandboxWave(nextWave);
    const projects = nextWave.results.filter((result) => result.status === "pending").length || nextWave.projectIds.length;
    return (
      <Card
        title={gate.state === "planned" ? `Start ${nextWave.name}` : `Promote ${nextWave.name}`}
        subtitle={gate.message}
      >
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-adsk-gray">
            <span>{plural(pkg.changes.length, "change")}:</span>
            {counts.api > 0 && (
              <span className="inline-flex items-center gap-1">
                <SupportBadge support="api" /> {counts.api}
              </span>
            )}
            {counts.needsValidation > 0 && (
              <span className="inline-flex items-center gap-1">
                <SupportBadge support="needs_validation" /> {counts.needsValidation}
              </span>
            )}
            {counts.manual > 0 && (
              <span className="inline-flex items-center gap-1">
                <SupportBadge support="manual" /> {counts.manual}
              </span>
            )}
            <span>· {plural(pkg.validationTestIds.length, "validation test")} after each project</span>
          </div>
          {!sandboxCheck && <LiveWriteNotice workspace={workspace} action={`Starting ${nextWave.name}`} projects={projects} />}
          <ConfirmAction
            action={startWaveAction}
            phrase={deployment.id}
            title={gate.state === "planned" ? `Start ${nextWave.name}` : `Promote to ${nextWave.name}`}
            warning={
              sandboxCheck ? (
                <p>
                  Re-checks that {pkg.id} still matches its sandbox and re-runs the validation tests on the sandbox model.
                  Nothing is written to Forma.
                </p>
              ) : (
                <p>
                  Applies {plural(pkg.changes.length, "change")} to {plural(projects, "project")}, one at a time. Each
                  project gets a pre-deploy snapshot (the rollback target), the write, a read-back and the validation
                  tests. Changes already in place are skipped
                  {counts.manual > 0 ? `; ${plural(counts.manual, "change")} without a write API become manual steps` : ""}.
                </p>
              )
            }
            submitLabel={`Start ${nextWave.name}`}
            pendingLabel="Starting…"
            variant="primary"
            hidden={{ deploymentId: deployment.id, waveIndex: nextWave.index }}
            disabled={!hashMatches}
          />
        </div>
      </Card>
    );
  }

  if (gate.state === "paused") {
    const reason = deployment.pause?.reason ?? "manual";
    return (
      <Card title="Next step" subtitle={nextWave ? `${nextWave.name} is held until the pause is lifted.` : "The deployment is paused."}>
        <div className="space-y-2 text-xs text-adsk-black">
          {reason === "gate" && (
            <>
              <p>
                Resolve the {plural(openCount, "open exception")} in <a className="text-adsk-link hover:underline" href="#attention">Needs attention</a>:
                accept it with a reason, retry it after fixing the project, or roll it back. The gate clears itself
                once open exceptions are within the policy ({deployment.policy.maxExceptionsPerWave} allowed per wave).
              </p>
              <p className="text-adsk-gray">
                Resuming from Deployment controls overrides the gate with the exceptions still open; the override is
                recorded in the release history.
              </p>
            </>
          )}
          {reason === "halt" && (
            <p>
              Retry the failed project once the cause is fixed, then resume and start the wave again to process the
              projects it didn&apos;t reach.
            </p>
          )}
          {reason === "manual" && <p>Resume from Deployment controls when ready. Resuming writes nothing.</p>}
          {nextWave && (
            <p className="text-adsk-gray">
              Next: {nextWave.name} ({plural(isSandboxWave(nextWave) ? 1 : nextWave.projectIds.length, "project")}), started with
              the deployment id typed.
            </p>
          )}
        </div>
      </Card>
    );
  }

  if (gate.state === "completed") {
    return (
      <Card title="Next step" subtitle="Verify the release holds.">
        <p className="text-xs text-adsk-black">
          Post-release validation re-reads every verified project and checks each change is still in place, with no drift.
        </p>
        <div className="mt-3 flex flex-wrap gap-2">
          <LinkButton href={hrefs.validate(deployment.id)} variant="primary">
            Validate release
          </LinkButton>
          <LinkButton href="/history">Release history</LinkButton>
        </div>
      </Card>
    );
  }

  return (
    <Card title="Next step">
      <p className="text-xs text-adsk-black">{gate.message}</p>
      <div className="mt-3 flex flex-wrap gap-2">
        {hasCandidates && <LinkButton href={rollbackHref(deployment.id)}>Plan rollback</LinkButton>}
        <LinkButton href="/history">Release history</LinkButton>
      </div>
    </Card>
  );
}

function ReleaseRecord({
  deployment,
  pkg,
  hashMatches,
  rollbacks,
  validations,
}: {
  deployment: Deployment;
  pkg: ChangePackage | null;
  hashMatches: boolean;
  rollbacks: Array<{ id: string; status: string }>;
  validations: Array<{ id: string; summary: { total: number; verified: number } }>;
}) {
  const policy = deployment.policy;
  return (
    <Card title="Release record">
      <KeyValue
        columns={1}
        items={[
          {
            label: "Package",
            value: (
              <span className="flex flex-wrap items-center gap-1.5">
                <TextLink href={hrefs.pkg(deployment.packageId)}>{deployment.packageId}</TextLink>
                {pkg && <StatusPill kind="package" value={pkg.status} />}
              </span>
            ),
          },
          {
            label: "Content hash",
            hint: "Re-checked before every wave and every retry.",
            value: (
              <span className="flex flex-wrap items-center gap-1.5">
                <Mono>{deployment.packageHash.slice(0, 12)}</Mono>
                <Pill tone={hashMatches ? "good" : "bad"}>{hashMatches ? "Matches the package" : "Mismatch"}</Pill>
              </span>
            ),
          },
          {
            label: "Policy",
            value: (
              <ul className="space-y-0.5">
                <li>
                  Pause when a wave has more than {plural(policy.maxExceptionsPerWave, "open exception")}
                </li>
                <li>{policy.haltOnFailure ? "Stop a wave at the first failed project" : "Continue past failed projects"}</li>
                <li>
                  {policy.requireManualPromotion
                    ? "Each wave after the first is started by a person"
                    : "Waves continue automatically while the gate is clear"}
                </li>
              </ul>
            ),
          },
          {
            label: "Planned",
            value: (
              <>
                {deployment.createdBy} · <Time value={deployment.createdAt} />
              </>
            ),
          },
          { label: "Completed", value: <Time value={deployment.completedAt} /> },
          {
            label: "Validations",
            value:
              validations.length === 0 ? (
                <span className="text-adsk-gray">None yet</span>
              ) : (
                <span className="flex flex-wrap gap-x-2 gap-y-0.5">
                  {validations.slice(0, 5).map((validation) => (
                    <TextLink key={validation.id} href={hrefs.validation(validation.id)}>
                      {validation.id} ({validation.summary.verified}/{validation.summary.total})
                    </TextLink>
                  ))}
                </span>
              ),
          },
          {
            label: "Rollbacks",
            value:
              rollbacks.length === 0 ? (
                <span className="text-adsk-gray">None</span>
              ) : (
                <span className="flex flex-wrap gap-x-2 gap-y-0.5">
                  {rollbacks.map((rollback) => (
                    <TextLink key={rollback.id} href={hrefs.rollback(rollback.id)}>
                      {rollback.id} ({rollback.status})
                    </TextLink>
                  ))}
                </span>
              ),
          },
        ]}
      />
    </Card>
  );
}

function AttentionItem({
  deployment,
  wave,
  result,
  running,
  canWrite,
}: {
  deployment: Deployment;
  wave: Wave;
  result: ProjectResult;
  running: boolean;
  canWrite: boolean;
}) {
  const manual = pendingManualSteps([result]);
  const commentId = `comment-${wave.index}-${result.projectId}`;
  return (
    <article id={`attention-${result.projectId}`} className="scroll-mt-4 rounded border border-adsk-lightgray p-3">
      <header className="flex flex-wrap items-center gap-2">
        <h3 className="text-xs text-adsk-black">{result.projectName}</h3>
        <StatusPill kind="project" value={result.status} />
        <span className="text-[11px] text-adsk-gray">{wave.name}</span>
        <TextLink href={`?wave=${wave.index}#result-${result.projectId}`} className="text-[11px]">
          Evidence
        </TextLink>
      </header>
      <p className="mt-1 text-xs text-adsk-black">{result.message}</p>
      {manual.length > 0 && (
        <ul className="mt-1 space-y-0.5 text-[11px]">
          {manual.map((step) => (
            <li key={step.changeId}>
              <span className="font-legend">Manual step pending:</span> {step.instruction}
            </li>
          ))}
        </ul>
      )}
      <div className="mt-3 grid gap-4 md:grid-cols-3">
        <div>
          {result.status === "exception" ? (
            <ActionForm
              action={acceptExceptionAction}
              submitLabel="Accept exception"
              pendingLabel="Accepting…"
              size="sm"
              hidden={{ deploymentId: deployment.id, waveIndex: wave.index, projectId: result.projectId }}
            >
              <Field
                label="Why is this acceptable?"
                htmlFor={commentId}
                hint="Kept in the release record. The gate re-evaluates once accepted."
              >
                <textarea
                  id={commentId}
                  name="comment"
                  rows={2}
                  required
                  className={inputClass}
                  placeholder="e.g. Project has no Design Coordination folder by design; owner informed."
                />
              </Field>
            </ActionForm>
          ) : (
            <p className="text-[11px] text-adsk-gray">
              A failed project can&apos;t be accepted: it was not processed. Retry it once the cause is fixed.
            </p>
          )}
        </div>
        <div>
          <ConfirmAction
            action={retryProjectAction}
            phrase={deployment.id}
            title={`Retry ${result.projectName}`}
            warning={
              <p>
                Runs this project again: keeps the original rollback baseline, writes only what isn&apos;t in place, reads back
                and re-runs the validation tests. Fix the cause first — a retry is never automatic.
              </p>
            }
            submitLabel="Retry project"
            pendingLabel="Retrying…"
            variant="secondary"
            hidden={{ deploymentId: deployment.id, waveIndex: wave.index, projectId: result.projectId }}
            disabled={running || !canWrite}
          />
        </div>
        <div className="space-y-2 text-[11px] text-adsk-gray">
          <p>
            Restore this project to its pre-deploy snapshot where APS allows. The plan shows exactly what would be
            restored before anything is written.
          </p>
          {result.preSnapshotId ? (
            <LinkButton href={rollbackHref(deployment.id, [result.projectId])} size="sm">
              Plan rollback for this project
            </LinkButton>
          ) : (
            <p>Nothing was written to this project, so there is nothing to roll back.</p>
          )}
        </div>
      </div>
    </article>
  );
}

function WaveResultsCard({
  deployment,
  wave,
  changes,
  openIds,
  rollbackIds,
}: {
  deployment: Deployment;
  wave: Wave;
  changes: ChangePackage["changes"];
  openIds: Set<string>;
  rollbackIds: string[];
}) {
  const counts = waveCounts(wave);
  const sandboxCheck = isSandboxWave(wave);
  const parts = sandboxCheck
    ? ["Re-checks the package against its sandbox; writes nothing"]
    : [
        `${counts.verified} verified`,
        counts.exceptions ? plural(counts.exceptions, "exception") : null,
        counts.failed ? `${counts.failed} failed` : null,
        counts.pending ? `${counts.pending} pending` : null,
        counts.rolledBack ? `${counts.rolledBack} rolled back` : null,
        plural(counts.total, "project"),
      ].filter(Boolean);
  return (
    <Card
      title={
        <span className="flex flex-wrap items-center gap-2">
          {wave.name}
          <StatusPill kind="wave" value={wave.status} />
        </span>
      }
      subtitle={
        <>
          {parts.join(" · ")}
          {wave.startedAt && (
            <>
              {" "}
              · started <Time value={wave.startedAt} />
            </>
          )}
          {wave.completedAt && (
            <>
              {" "}
              · finished <Time value={wave.completedAt} />
            </>
          )}
        </>
      }
      action={
        rollbackIds.length > 0 ? (
          <LinkButton href={rollbackHref(deployment.id, rollbackIds)} size="sm">
            Plan rollback of {wave.name}
          </LinkButton>
        ) : undefined
      }
      flush
    >
      <ProjectResults
        results={wave.results}
        changes={changes}
        emptyLabel={sandboxCheck ? "The sandbox check hasn't run yet." : "No projects in this wave."}
        actions={(result) => (
          <span className="flex flex-col items-start gap-1 text-[11px]">
            {openIds.has(result.projectId) && (
              <a href={`#attention-${result.projectId}`} className="font-legend text-adsk-link hover:underline">
                Resolve
              </a>
            )}
            {!sandboxCheck && result.preSnapshotId && result.status !== "rolled_back" && (
              <TextLink href={rollbackHref(deployment.id, [result.projectId])}>Roll back</TextLink>
            )}
          </span>
        )}
      />
    </Card>
  );
}

function Controls({ deployment, running, finished }: { deployment: Deployment; running: boolean; finished: boolean }) {
  const canPause = deployment.status === "running";
  const canResume = deployment.status === "paused";
  return (
    <Card title="Deployment controls" subtitle="None of these write to Forma. Pause and resume are recorded in the release history.">
      <div className="grid gap-4 md:grid-cols-3">
        <div className="space-y-2">
          <p className="text-xs text-adsk-black">
            <strong className="font-legend">Pause</strong> — the project in progress finishes, nothing else starts.
          </p>
          <ActionForm
            action={pauseDeploymentAction}
            submitLabel="Pause deployment"
            pendingLabel="Pausing…"
            size="sm"
            hidden={{ deploymentId: deployment.id }}
            disabled={!canPause}
          />
          {!canPause && <p className="text-[10px] text-adsk-gray">Only a running deployment can be paused.</p>}
        </div>
        <div className="space-y-2">
          <p className="text-xs text-adsk-black">
            <strong className="font-legend">Resume</strong> — lifts the pause{deployment.pause?.reason === "gate" ? " and overrides the gate" : ""}. Writes
            nothing; the next wave still needs its typed confirmation.
          </p>
          <ActionForm
            action={resumeDeploymentAction}
            submitLabel={deployment.pause?.reason === "gate" ? "Resume and override the gate" : "Resume deployment"}
            pendingLabel="Resuming…"
            size="sm"
            hidden={{ deploymentId: deployment.id }}
            disabled={!canResume}
          />
          {!canResume && <p className="text-[10px] text-adsk-gray">Only a paused deployment can be resumed.</p>}
        </div>
        <div className="space-y-2">
          {finished ? (
            <p className="text-xs text-adsk-gray">
              {deployment.id} is {deployment.status.replace(/_/g, " ")}; there is nothing left to cancel.
            </p>
          ) : (
            <ConfirmAction
              action={cancelDeploymentAction}
              phrase={deployment.id}
              title="Cancel deployment"
              warning={
                <p>
                  Stops the rollout for good: pending projects are skipped{running ? " once the project in progress finishes" : ""}.
                  Projects already deployed keep the change — plan a rollback for them if needed.
                </p>
              }
              submitLabel="Cancel deployment"
              pendingLabel="Cancelling…"
              hidden={{ deploymentId: deployment.id }}
            />
          )}
        </div>
      </div>
    </Card>
  );
}
