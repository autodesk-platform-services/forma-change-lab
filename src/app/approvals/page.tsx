import type { Metadata } from "next";
import { DiffList } from "@/components/DiffList";
import { WorkspaceGate } from "@/components/Gate";
import { TestSummaryBar } from "@/components/TestResultsTable";
import { decidePackageAction } from "@/app/packages/actions";
import { ApprovalProgress, ChangeMix, DecisionForm, IntegrityPill } from "@/components/release/PackageViews";
import { groupChanges, plural } from "@/components/status";
import {
  Callout,
  Card,
  Disclosure,
  EmptyState,
  LinkButton,
  PageHeader,
  Pill,
  Stat,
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
import type { Approval, ChangePackage } from "@/lib/model/types";
import { approvalState, listPackages, packageIntegrity } from "@/lib/services/packages";
import { compareAccess, getPersona } from "@/lib/services/personas";
import { getSettings } from "@/lib/services/settings";
import { getTestRun } from "@/lib/services/tests";

export const metadata: Metadata = { title: "Approvals" };

function isAuthorDecision(pkg: ChangePackage, approval: Approval): boolean {
  return approval.approverId ? approval.approverId === pkg.createdById : approval.approver === pkg.createdBy;
}

export default async function ApprovalsPage() {
  const { ctx, configProblems } = await getRequestContext();
  if (!ctx) return <WorkspaceGate configProblems={configProblems} />;

  const settings = getSettings(ctx);
  const packages = listPackages(ctx);
  const queue = packages
    .filter((pkg) => pkg.status === "in_review")
    .sort((a, b) => (a.submittedAt ?? a.createdAt).localeCompare(b.submittedAt ?? b.createdAt));
  const drafts = packages.filter((pkg) => pkg.status === "draft");
  const decisions = packages
    .flatMap((pkg) => pkg.approvals.map((approval) => ({ pkg, approval })))
    .sort((a, b) => b.approval.at.localeCompare(a.approval.at));
  const recent = decisions.slice(0, 25);
  const approvedReady = packages.filter((pkg) => pkg.status === "approved");

  return (
    <>
      <PageHeader
        title="Approvals"
        subtitle="Packages waiting for a decision, with what changed, how they tested and who they affect. Integrity is re-checked before any decision is recorded."
        actions={<LinkButton href="/packages">All packages</LinkButton>}
      />

      <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Awaiting decision" value={queue.length} tone={queue.length ? "warn" : "default"} />
        <Stat
          label="Approved, not deployed"
          value={approvedReady.length}
          hint={approvedReady.length ? "Ready for pilots and waves" : undefined}
          href={approvedReady.length ? "/waves" : undefined}
        />
        <Stat label="Approvals required" value={settings.requiredApprovals} hint="Per package" href="/settings" />
        <Stat
          label="Self-approval"
          value={settings.allowSelfApproval ? "Allowed" : "Disabled"}
          hint={settings.allowSelfApproval ? "Flagged in history when used" : "Authors can't approve their own package"}
          tone={settings.allowSelfApproval ? "warn" : "good"}
          href="/settings"
        />
      </div>

      <section aria-labelledby="queue-title" className="space-y-4">
        <h2 id="queue-title" className="text-sm text-adsk-black">
          Review queue <span className="text-adsk-gray">· oldest submission first</span>
        </h2>
        {queue.length === 0 ? (
          <EmptyState
            title="Nothing is waiting for approval."
            action={
              drafts.length > 0 ? (
                <LinkButton href="/packages?status=draft" variant="primary">
                  {plural(drafts.length, "draft package")} to submit
                </LinkButton>
              ) : (
                <LinkButton href="/packages/new" variant="primary">
                  Package a sandbox
                </LinkButton>
              )
            }
          >
            A package appears here once its author submits it. Submission seals its content with a hash and requires a
            clean test run on its sandbox.
          </EmptyState>
        ) : (
          queue.map((pkg) => {
            const state = approvalState(ctx, pkg);
            const integrity = packageIntegrity(pkg);
            const run = pkg.testRunId ? getTestRun(ctx, pkg.testRunId) : null;
            const failing = (run?.results ?? []).filter((result) => result.status === "fail" || result.status === "error");
            const groups = groupChanges(pkg.changes);
            const personas = pkg.affectedPersonaIds.map((personaId) => {
              const persona = getPersona(ctx, personaId);
              let changed: number | null = null;
              try {
                changed = persona ? compareAccess(ctx, { personaId, sandboxId: pkg.sandboxId }).length : null;
              } catch {
                changed = null;
              }
              return { personaId, name: persona?.name ?? personaId, changed };
            });
            const href = `/packages/${encodeURIComponent(pkg.id)}`;
            return (
              <Card
                key={pkg.id}
                id={pkg.id}
                title={
                  <span className="flex flex-wrap items-center gap-2">
                    <TextLink href={href}>{pkg.id}</TextLink>
                    <span>{pkg.title}</span>
                    <IntegrityPill integrity={integrity} />
                  </span>
                }
                subtitle={
                  <>
                    Drafted by {pkg.createdBy} · submitted <Time value={pkg.submittedAt} mode="relative" /> ·{" "}
                    {plural(pkg.deploymentTargets.length, "target project")}
                  </>
                }
                action={<ApprovalProgress required={state.required} approvedBy={state.approvedBy} />}
              >
                {pkg.description && <p className="mb-3 max-w-prose text-xs text-adsk-black">{pkg.description}</p>}
                <div className="grid gap-4 lg:grid-cols-3">
                  <div>
                    <p className="mb-1.5 font-legend text-[10px] uppercase tracking-wide text-adsk-gray">What changed</p>
                    <ul className="mb-2 space-y-0.5 text-xs">
                      {groups.map((group) => (
                        <li key={group.group} className="flex justify-between gap-2">
                          <span>{group.group}</span>
                          <span className="tnum text-adsk-gray">{group.changes.length}</span>
                        </li>
                      ))}
                    </ul>
                    <ChangeMix changes={pkg.changes} />
                    <Disclosure summary={`Show the ${plural(pkg.changes.length, "change")}`} className="mt-2">
                      <DiffList changes={pkg.changes} compact name={`changes-${pkg.id}`} />
                    </Disclosure>
                  </div>
                  <div>
                    <p className="mb-1.5 font-legend text-[10px] uppercase tracking-wide text-adsk-gray">Test results</p>
                    {pkg.testSummary ? (
                      <TestSummaryBar summary={pkg.testSummary} label={`Run ${pkg.testRunId}`} />
                    ) : (
                      <p className="text-xs text-adsk-gray">No test summary sealed.</p>
                    )}
                    {pkg.testRunId && (
                      <p className="mt-1 text-[11px]">
                        <TextLink href={`/tests/runs/${encodeURIComponent(pkg.testRunId)}`}>Run {pkg.testRunId}</TextLink>{" "}
                        <span className="text-adsk-gray">· {plural(pkg.validationTestIds.length, "validation test")} re-run per wave</span>
                      </p>
                    )}
                    {failing.length > 0 && (
                      <ul className="mt-2 space-y-1 text-[11px]">
                        {failing.map((result) => (
                          <li key={result.testId} className="flex items-start gap-1.5">
                            <StatusPill kind="severity" value={result.severity} />
                            <span className="text-status-fail">{result.testName}</span>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                  <div>
                    <p className="mb-1.5 font-legend text-[10px] uppercase tracking-wide text-adsk-gray">Affected personas</p>
                    {personas.length === 0 ? (
                      <p className="text-xs text-adsk-gray">None recorded.</p>
                    ) : (
                      <ul className="space-y-1 text-xs">
                        {personas.map((item) => (
                          <li key={item.personaId} className="flex items-center justify-between gap-2">
                            <span>{item.name}</span>
                            {item.changed === null ? (
                              <Pill tone="warn">Not simulated</Pill>
                            ) : item.changed > 0 ? (
                              <Pill tone="info">{plural(item.changed, "folder")} change</Pill>
                            ) : (
                              <Pill>No folder change</Pill>
                            )}
                          </li>
                        ))}
                      </ul>
                    )}
                    <p className="mt-2 text-[11px]">
                      <TextLink href={`${href}#decision`}>Access deltas and full evidence</TextLink>
                    </p>
                  </div>
                </div>
                <div className="mt-4 border-t border-adsk-lightgray pt-3">
                  {!integrity.ok && (
                    <Callout tone="danger" className="mb-3" title="Integrity check failed">
                      The content no longer matches the hash sealed at submission. Approval is refused; request changes to
                      send it back to draft.
                    </Callout>
                  )}
                  <DecisionForm
                    action={decidePackageAction}
                    packageId={pkg.id}
                    canApprove={state.canApprove}
                    reason={state.reason}
                    isAuthor={state.isAuthor}
                    selfApprovalAllowed={state.selfApprovalAllowed}
                    actorName={ctx.actor.name}
                  />
                </div>
              </Card>
            );
          })
        )}
      </section>

      <Card title="Recent decisions" subtitle="Every approval, rejection and change request, newest first." className="mt-6" flush>
        {recent.length === 0 ? (
          <div className="p-4">
            <EmptyState title="No decisions yet." />
          </div>
        ) : (
          <Table caption="Recent approval decisions" minWidth="56rem">
            <THead>
              <TH>When</TH>
              <TH>Package</TH>
              <TH>Decision</TH>
              <TH>Approver</TH>
              <TH>Comment</TH>
              <TH>Package now</TH>
            </THead>
            <TBody>
              {recent.map(({ pkg, approval }, index) => (
                <TR key={`${pkg.id}-${approval.at}-${index}`}>
                  <TD nowrap muted>
                    <Time value={approval.at} />
                  </TD>
                  <TD className="max-w-[18rem]">
                    <TextLink href={`/packages/${encodeURIComponent(pkg.id)}`}>{pkg.id}</TextLink>{" "}
                    <span className="text-adsk-gray">{pkg.title}</span>
                  </TD>
                  <TD nowrap>
                    <StatusPill kind="approval" value={approval.decision} />
                  </TD>
                  <TD nowrap>
                    {approval.approver}
                    {isAuthorDecision(pkg, approval) && (
                      <Pill tone="warn" className="ml-1" title="The package author decided on their own package.">
                        Author
                      </Pill>
                    )}
                  </TD>
                  <TD className="max-w-[28rem]">{approval.comment || <span className="text-adsk-gray">—</span>}</TD>
                  <TD nowrap>
                    <StatusPill kind="package" value={pkg.status} />
                  </TD>
                </TR>
              ))}
            </TBody>
          </Table>
        )}
      </Card>
    </>
  );
}
