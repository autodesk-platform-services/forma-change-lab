import type { ChangePackage, TestRun } from "@/lib/model/types";
import type { ReactNode } from "react";
import { testSummaryText } from "@/components/status";
import {
  Callout,
  Card,
  EmptyState,
  LinkButton,
  StatusIcon,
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
import { changeHeading } from "../ChangeSummary";
import type { WorkbenchData } from "./shared";

export function PackageTab({
  sandbox,
  changes,
  editable,
  latestRun,
  packages,
}: WorkbenchData & { latestRun: TestRun | null; packages: ChangePackage[] }) {
  const blockers = latestRun ? latestRun.results.filter((result) => result.severity === "blocker" && (result.status === "fail" || result.status === "error")) : [];
  const otherFailures = latestRun ? latestRun.results.filter((result) => result.severity !== "blocker" && (result.status === "fail" || result.status === "error")) : [];
  const ready = editable && changes.length > 0 && Boolean(latestRun);

  const checks: Array<{ ok: boolean; warn?: boolean; label: string; detail: ReactNode }> = [
    {
      ok: editable,
      label: "Sandbox is open",
      detail: editable ? "Active or packaged sandboxes can be packaged again." : "Archived sandboxes can't be packaged.",
    },
    {
      ok: changes.length > 0,
      label: changes.length > 0 ? changeHeading(changes.length) : "No changes",
      detail: changes.length > 0 ? "You can package all of them or a chosen subset." : "The working model matches its baseline: there is nothing to package.",
    },
    {
      ok: Boolean(latestRun),
      label: latestRun ? `Tested — run ${latestRun.id}` : "Not tested since the last edit",
      detail: latestRun ? testSummaryText(latestRun.summary) : "A package is reviewed against a test run of the sandbox exactly as it is now.",
    },
    {
      ok: blockers.length === 0,
      warn: Boolean(latestRun) && blockers.length === 0 && otherFailures.length > 0,
      label: !latestRun ? "Blocker tests: unknown until the tests run" : blockers.length ? `${blockers.length} blocker test${blockers.length === 1 ? "" : "s"} failing` : "No blocker failures",
      detail: blockers.length
        ? `A draft can be created, but it can't be submitted for approval until these pass: ${blockers.map((result) => `“${result.testName}”`).join(", ")}.`
        : otherFailures.length
          ? `${otherFailures.length} non-blocker failure${otherFailures.length === 1 ? "" : "s"} will be shown to approvers.`
          : "Approvers see the full run.",
    },
  ];

  return (
    <div className="space-y-4">
      <Card
        title="Package this change"
        subtitle="A change package freezes the sandbox's changes with the test run that validated them. Approved packages are immutable and hashed."
        action={
          ready ? (
            <LinkButton href={`/packages/new?sandbox=${encodeURIComponent(sandbox.id)}`} variant="primary">
              Create a change package
            </LinkButton>
          ) : (
            <LinkButton href={`/sandboxes/${sandbox.id}?tab=tests`} variant={changes.length > 0 && editable ? "primary" : "secondary"}>
              Run the tests first
            </LinkButton>
          )
        }
      >
        <ul className="space-y-2">
          {checks.map((check) => (
            <li key={check.label} className="flex items-start gap-2 text-xs">
              <StatusIcon tone={check.ok ? (check.warn ? "warn" : "good") : "bad"} label={check.ok ? "Ready" : "Blocked"} />
              <div>
                <p className="text-adsk-black">{check.label}</p>
                <p className="text-[11px] text-adsk-gray">{check.detail}</p>
              </div>
            </li>
          ))}
        </ul>
        {!ready && editable && changes.length > 0 && !latestRun && (
          <Callout tone="warn" className="mt-3">
            Packaging is blocked: run the tests on this sandbox first. Any later edit clears the run again.
          </Callout>
        )}
      </Card>

      <Card title="Packages from this sandbox" flush>
        {packages.length === 0 ? (
          <div className="p-4">
            <EmptyState title="No packages from this sandbox yet." />
          </div>
        ) : (
          <Table caption="Change packages from this sandbox">
            <THead>
              <TH>Package</TH>
              <TH>Status</TH>
              <TH align="right">Changes</TH>
              <TH>Test run</TH>
              <TH>Created</TH>
            </THead>
            <TBody>
              {packages.map((pkg) => (
                <TR key={pkg.id}>
                  <TD>
                    <TextLink href={`/packages/${encodeURIComponent(pkg.id)}`}>
                      {pkg.id} · {pkg.title}
                    </TextLink>
                  </TD>
                  <TD>
                    <StatusPill kind="package" value={pkg.status} />
                  </TD>
                  <TD align="right">{pkg.changes.length}</TD>
                  <TD muted>{pkg.testRunId ? <TextLink href={`/tests/runs/${encodeURIComponent(pkg.testRunId)}`}>{pkg.testRunId}</TextLink> : "—"}</TD>
                  <TD muted nowrap>
                    <Time value={pkg.createdAt} mode="relative" />
                  </TD>
                </TR>
              ))}
            </TBody>
          </Table>
        )}
      </Card>
    </div>
  );
}
