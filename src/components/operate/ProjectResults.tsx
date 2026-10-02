import Link from "next/link";
import type { ReactNode } from "react";
import type { Change, ProjectResult } from "@/lib/model/types";
import { applyCounts, formatDateTime, statusMeta, testSummaryText, testSummaryTone, verificationCounts } from "@/components/status";
import { Disclosure, EmptyState, Pill, StatusPill, TBody, TD, TH, THead, TR, Table, TextLink } from "@/components/ui";
import { ChangeEvidence } from "./ChangeEvidence";
import { hrefs } from "./format";

/**
 * Per-project results for one wave, with the evidence behind each outcome:
 * apply results (and the request lines sent), every verification check
 * (expected vs actual), the validation test run, and the pre/post-deploy
 * snapshots — the pre-deploy one is the rollback target.
 *
 * The shared ProjectResultsTable shows mismatched checks only and no
 * snapshot links; the monitor needs both, so Operate keeps its own table.
 *
 * Server-compatible.
 */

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

export function ProjectResults({
  results,
  changes,
  actions,
  emptyLabel = "No project results yet.",
}: {
  results: ProjectResult[];
  /** The package's changes: labels and support levels for the evidence table. */
  changes: Change[];
  /** Per-row controls / links, last column. */
  actions?: (result: ProjectResult) => ReactNode;
  emptyLabel?: string;
}) {
  if (results.length === 0) return <EmptyState title={emptyLabel} />;
  return (
    // "relative" keeps the sr-only header (absolutely positioned) inside the scroll box; otherwise it widens the page.
    <Table caption="Project results" minWidth="72rem" className="relative">
      <THead>
        <TH>Project</TH>
        <TH>Status</TH>
        <TH>Apply</TH>
        <TH>Verification</TH>
        <TH>Tests</TH>
        <TH>Snapshots</TH>
        <TH>Message</TH>
        <TH>Finished</TH>
        {actions && (
          <TH>
            <span className="sr-only">Actions</span>
          </TH>
        )}
      </THead>
      <TBody>
        {results.map((result) => {
          const tone =
            result.status === "failed" ? "bad" : result.status === "exception" && !result.acceptance ? "warn" : undefined;
          return (
            <TR key={result.projectId} tone={tone} id={`result-${result.projectId}`}>
              <TD className="max-w-[14rem]">
                <span className="text-adsk-black">{result.projectName}</span>
              </TD>
              <TD nowrap>
                <span className="flex flex-col items-start gap-1">
                  <StatusPill kind="project" value={result.status} />
                  {result.acceptance && (
                    <Pill tone="good" title={`${result.acceptance.by}: ${result.acceptance.comment}`}>
                      Accepted
                    </Pill>
                  )}
                </span>
              </TD>
              <TD>
                <ApplyCell result={result} />
              </TD>
              <TD>
                <VerificationCell result={result} />
              </TD>
              <TD nowrap>
                {result.testSummary ? (
                  result.testRunId ? (
                    <Link href={hrefs.testRun(result.testRunId)} className="hover:underline" title={`Test run ${result.testRunId}`}>
                      <Pill tone={testSummaryTone(result.testSummary)}>{testSummaryText(result.testSummary)}</Pill>
                    </Link>
                  ) : (
                    <Pill tone={testSummaryTone(result.testSummary)}>{testSummaryText(result.testSummary)}</Pill>
                  )
                ) : (
                  <span className="text-adsk-gray">—</span>
                )}
              </TD>
              <TD nowrap className="text-[11px]">
                {result.preSnapshotId || result.postSnapshotId ? (
                  <span className="flex flex-col gap-0.5">
                    {result.preSnapshotId && (
                      <TextLink href={hrefs.snapshot(result.preSnapshotId)}>
                        <span title="Captured before the write: the rollback target">Pre-deploy</span>
                      </TextLink>
                    )}
                    {result.postSnapshotId && <TextLink href={hrefs.snapshot(result.postSnapshotId)}>Post-deploy</TextLink>}
                  </span>
                ) : (
                  <span className="text-adsk-gray">—</span>
                )}
              </TD>
              <TD className="min-w-[18rem] max-w-[30rem]">
                <span className="text-adsk-black">{result.message || "—"}</span>
                {result.acceptance && (
                  <span className="mt-0.5 block text-[11px] text-adsk-gray">
                    Accepted by {result.acceptance.by} {formatDateTime(result.acceptance.at)}: “{result.acceptance.comment}”
                  </span>
                )}
                {(result.apply.length > 0 || result.verification.length > 0) && (
                  <Disclosure summary="Apply and verification detail" className="mt-1">
                    <ChangeEvidence changes={changes} apply={result.apply} verification={result.verification} layout="list" />
                  </Disclosure>
                )}
              </TD>
              <TD nowrap muted>
                {result.completedAt ? formatDateTime(result.completedAt) : result.status === "running" ? "running" : "—"}
              </TD>
              {actions && <TD nowrap>{actions(result)}</TD>}
            </TR>
          );
        })}
      </TBody>
    </Table>
  );
}
