import Link from "next/link";
import type { ReactNode } from "react";
import type { Deployment, ProjectResult, Wave, WaveStatus } from "@/lib/model/types";
import {
  applyCounts,
  formatDateTime,
  statusMeta,
  testSummaryText,
  testSummaryTone,
  verificationCounts,
  waveCounts,
} from "./status";
import { Disclosure, EmptyState, Meter, Mono, Pill, StatusPill, TBody, TD, TH, THead, TR, Table } from "./ui";

/**
 * Release waves as a horizontal chain (Sandbox → Pilot projects → Wave 1 →
 * Enterprise rollout), and the per-project result table behind each wave.
 *
 * A project only counts as verified when every applicable change was applied
 * and read back — an API 200 is not enough — so the counts here are the
 * verification outcome, not the write outcome.
 *
 * Server-compatible.
 */

/** One stage in the chain. Deployment waves map to this; so does HomeSummary.activeDeployment.waves. */
export type WaveStage = {
  index?: number;
  name: string;
  kind?: Wave["kind"];
  status: WaveStatus;
  verified: number;
  exceptions: number;
  failed: number;
  total: number;
  startedAt?: string;
  completedAt?: string;
};

/** Stages for a deployment, with counts from each wave's project results. */
export function waveStages(deployment: Pick<Deployment, "waves">): WaveStage[] {
  return deployment.waves.map((wave) => {
    const counts = waveCounts(wave);
    return {
      index: wave.index,
      name: wave.name,
      kind: wave.kind,
      status: wave.status,
      verified: counts.verified,
      exceptions: counts.exceptions,
      failed: counts.failed,
      total: counts.total,
      startedAt: wave.startedAt,
      completedAt: wave.completedAt,
    };
  });
}

/** The wave a person should look at: running, else paused, else the first pending one. */
function focusIndex(stages: WaveStage[]): number {
  const running = stages.findIndex((stage) => stage.status === "running");
  if (running >= 0) return running;
  const paused = stages.findIndex((stage) => stage.status === "paused");
  if (paused >= 0) return paused;
  return stages.findIndex((stage) => stage.status === "pending");
}

export function WaveTimeline({
  deployment,
  stages,
  activeIndex,
  waveHref,
  compact = false,
}: {
  deployment?: Pick<Deployment, "waves">;
  /** Overrides `deployment` (e.g. HomeSummary.activeDeployment.waves). */
  stages?: WaveStage[];
  /** Highlighted stage (position in the list). Defaults to the running / paused / next pending wave. */
  activeIndex?: number;
  /** Link for each stage, e.g. (stage, i) => `/deployments/DEP-0007?wave=${i}`. */
  waveHref?: (stage: WaveStage, position: number) => string | undefined;
  /** Name, status and meter only. */
  compact?: boolean;
}) {
  const list = stages ?? (deployment ? waveStages(deployment) : []);
  if (list.length === 0) return <EmptyState title="No waves planned." />;
  const focus = activeIndex ?? focusIndex(list);

  return (
    <ol className="flex items-stretch gap-0 overflow-x-auto pb-1" aria-label="Release waves">
      {list.map((stage, position) => {
        const meta = statusMeta("wave", stage.status);
        const pending = Math.max(stage.total - stage.verified - stage.exceptions - stage.failed, 0);
        const href = waveHref?.(stage, position);
        const isFocus = position === focus;
        const body = (
          <>
            <div className={`h-1 rounded-t-lg ${isFocus ? "bg-adsk-yellow" : "bg-transparent"}`} aria-hidden="true" />
            <div className="space-y-2 px-3 pb-3 pt-2">
              <div className="flex flex-wrap items-start justify-between gap-x-2 gap-y-1">
                <div className="min-w-0">
                  {stage.kind && !compact && (
                    <p className="text-[9px] font-medium uppercase tracking-wider text-adsk-gray">{statusMeta("waveKind", stage.kind).label}</p>
                  )}
                  <p className="truncate font-legend text-xs text-adsk-black" title={stage.name}>
                    {stage.name}
                  </p>
                </div>
                <StatusPill kind="wave" value={stage.status} />
              </div>
              <Meter
                label={`${stage.name}: ${meta.label}`}
                total={stage.total}
                segments={[
                  { value: stage.verified, tone: "good", label: "verified" },
                  { value: stage.exceptions, tone: "warn", label: "exceptions" },
                  { value: stage.failed, tone: "bad", label: "failed" },
                ]}
              />
              <p className="tnum text-[11px] text-adsk-gray">
                <span className="text-adsk-black">{stage.verified}</span> verified
                {stage.exceptions > 0 && (
                  <>
                    {" · "}
                    <span className="text-adsk-black">{stage.exceptions}</span> exception{stage.exceptions === 1 ? "" : "s"}
                  </>
                )}
                {stage.failed > 0 && (
                  <>
                    {" · "}
                    <span className="text-status-fail">{stage.failed}</span> failed
                  </>
                )}
                {" · "}
                {stage.total} project{stage.total === 1 ? "" : "s"}
                {pending > 0 && stage.status !== "pending" && <> · {pending} to go</>}
              </p>
              {!compact && (stage.completedAt || stage.startedAt) && (
                <p className="text-[10px] text-adsk-gray">
                  {stage.completedAt ? `Finished ${formatDateTime(stage.completedAt)}` : `Started ${formatDateTime(stage.startedAt)}`}
                </p>
              )}
            </div>
          </>
        );
        const frame = `block w-56 shrink-0 rounded-lg border bg-adsk-white ${isFocus ? "border-adsk-gray" : "border-adsk-lightgray"}`;
        return (
          <li key={`${stage.name}-${position}`} className="flex items-center" aria-current={isFocus ? "step" : undefined}>
            {position > 0 && (
              <span aria-hidden="true" className="flex w-6 shrink-0 items-center justify-center text-adsk-gray">
                →
              </span>
            )}
            {href ? (
              <Link href={href} className={`${frame} hover:border-adsk-black`}>
                {body}
              </Link>
            ) : (
              <div className={frame}>{body}</div>
            )}
          </li>
        );
      })}
    </ol>
  );
}

function ApplyCell({ result }: { result: ProjectResult }) {
  if (result.apply.length === 0) return <span className="text-adsk-gray">—</span>;
  const counts = applyCounts(result.apply);
  return (
    <span className="flex flex-wrap gap-1">
      {counts.applied > 0 && <Pill tone="good">{counts.applied} applied</Pill>}
      {counts.noop > 0 && <Pill title={statusMeta("apply", "noop").hint}>{counts.noop} in place</Pill>}
      {counts.manual > 0 && (
        <Pill tone="warn" title={statusMeta("apply", "manual").hint}>
          {counts.manual} manual
        </Pill>
      )}
      {counts.skipped > 0 && <Pill>{counts.skipped} skipped</Pill>}
      {counts.failed > 0 && <Pill tone="bad">{counts.failed} failed</Pill>}
    </span>
  );
}

function VerificationCell({ result }: { result: ProjectResult }) {
  if (result.verification.length === 0) return <span className="text-adsk-gray">—</span>;
  const counts = verificationCounts(result.verification);
  return (
    <span className={`tnum whitespace-nowrap ${counts.failed > 0 ? "text-status-fail" : "text-adsk-black"}`}>
      {counts.ok} / {counts.total} checks
      {counts.failed > 0 && <span className="block text-[10px]">{counts.failed} mismatch{counts.failed === 1 ? "" : "es"}</span>}
    </span>
  );
}

function ResultDetails({ result }: { result: ProjectResult }) {
  const failedChecks = result.verification.filter((check) => !check.ok);
  if (result.apply.length === 0 && result.verification.length === 0) return null;
  return (
    <Disclosure summary="Apply and verification detail" className="mt-1">
      <div className="space-y-3">
        {result.apply.length > 0 && (
          <div>
            <p className="font-legend text-[10px] uppercase tracking-wide text-adsk-gray">Apply</p>
            <ul className="mt-1 space-y-1">
              {result.apply.map((apply) => (
                <li key={apply.changeId} className="text-[11px]">
                  <span className="flex flex-wrap items-center gap-1.5">
                    <StatusPill kind="apply" value={apply.status} />
                    <span className="text-adsk-black">{apply.label}</span>
                  </span>
                  {apply.message && <span className="block text-adsk-gray">{apply.message}</span>}
                  {apply.request && (
                    <Mono muted className="block break-all text-[10px]">
                      {apply.request}
                    </Mono>
                  )}
                </li>
              ))}
            </ul>
          </div>
        )}
        {failedChecks.length > 0 && (
          <div>
            <p className="font-legend text-[10px] uppercase tracking-wide text-adsk-gray">Verification mismatches</p>
            <ul className="mt-1 space-y-1">
              {failedChecks.map((check) => (
                <li key={check.changeId} className="text-[11px]">
                  <span className="text-adsk-black">{check.label}</span>
                  <span className="block text-adsk-gray">
                    expected <span className="font-mono text-adsk-black">{check.expected}</span> · actual{" "}
                    <span className="font-mono text-status-fail">{check.actual}</span>
                  </span>
                </li>
              ))}
            </ul>
          </div>
        )}
        {failedChecks.length === 0 && result.verification.length > 0 && (
          <p className="text-[11px] text-adsk-gray">All {result.verification.length} verification checks matched.</p>
        )}
      </div>
    </Disclosure>
  );
}

/** Per-project results for one wave: status, apply, verification, tests, message. */
export function ProjectResultsTable({
  results,
  projectHref,
  testRunHref,
  actions,
  emptyLabel = "No project results yet.",
}: {
  results: ProjectResult[];
  projectHref?: (result: ProjectResult) => string | undefined;
  testRunHref?: (testRunId: string) => string;
  /** Per-row controls (accept exception, retry…), rendered in a last column. */
  actions?: (result: ProjectResult) => ReactNode;
  emptyLabel?: string;
}) {
  if (results.length === 0) return <EmptyState title={emptyLabel} />;
  return (
    <Table caption="Project results" minWidth="60rem">
      <THead>
        <TH>Project</TH>
        <TH>Status</TH>
        <TH>Apply</TH>
        <TH>Verification</TH>
        <TH>Tests</TH>
        <TH>Message</TH>
        <TH>Finished</TH>
        {actions && <TH>
          <span className="sr-only">Actions</span>
        </TH>}
      </THead>
      <TBody>
        {results.map((result) => {
          const href = projectHref?.(result);
          const tone = result.status === "failed" ? "bad" : result.status === "exception" ? "warn" : undefined;
          return (
            <TR key={result.projectId} tone={tone}>
              <TD className="max-w-[16rem]">
                {href ? (
                  <Link href={href} className="text-adsk-link hover:underline">
                    {result.projectName}
                  </Link>
                ) : (
                  <span>{result.projectName}</span>
                )}
              </TD>
              <TD>
                <StatusPill kind="project" value={result.status} />
              </TD>
              <TD>
                <ApplyCell result={result} />
              </TD>
              <TD>
                <VerificationCell result={result} />
              </TD>
              <TD nowrap>
                {result.testSummary ? (
                  result.testRunId && testRunHref ? (
                    <Link href={testRunHref(result.testRunId)} className="hover:underline">
                      <Pill tone={testSummaryTone(result.testSummary)}>{testSummaryText(result.testSummary)}</Pill>
                    </Link>
                  ) : (
                    <Pill tone={testSummaryTone(result.testSummary)}>{testSummaryText(result.testSummary)}</Pill>
                  )
                ) : (
                  <span className="text-adsk-gray">—</span>
                )}
              </TD>
              <TD className="min-w-[16rem] max-w-[28rem]">
                <span className="text-adsk-black">{result.message || "—"}</span>
                <ResultDetails result={result} />
              </TD>
              <TD nowrap muted>
                {result.completedAt ? formatDateTime(result.completedAt) : result.startedAt ? "running" : "—"}
              </TD>
              {actions && <TD>{actions(result)}</TD>}
            </TR>
          );
        })}
      </TBody>
    </Table>
  );
}
