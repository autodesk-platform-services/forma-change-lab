import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { ActionForm } from "@/components/ConfirmAction";
import { DiffList } from "@/components/DiffList";
import { WorkspaceGate } from "@/components/Gate";
import { LifecycleStepper } from "@/components/LifecycleStepper";
import { TestResultsTable, TestSummaryBar } from "@/components/TestResultsTable";
import { DeploymentPlans } from "@/components/release/DeploymentPlans";
import { AccessDeltaList, PackageFields } from "@/components/release/PackageFields";
import {
  ApprovalProgress,
  ApprovalTimeline,
  ChangeMix,
  DecisionForm,
  IntegrityDetails,
  IntegrityPill,
} from "@/components/release/PackageViews";
import { StickyForm } from "@/components/release/StickyForm";
import { firstParam, isOpenDeployment, type SearchParams } from "@/components/release/params";
import { SUITE_LABELS, changeCounts, plural, statusMeta, testSummaryText } from "@/components/status";
import {
  Callout,
  Card,
  Disclosure,
  EmptyState,
  KeyValue,
  LinkButton,
  Mono,
  PageHeader,
  Pill,
  StatusIcon,
  StatusPill,
  SupportLegend,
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
import type { ChangePackage, LifecycleStage, PackageStatus, TestRun } from "@/lib/model/types";
import { listDeployments } from "@/lib/services/deployments";
import { approvalState, getPackage, packageIntegrity } from "@/lib/services/packages";
import { compareAccess, getPersona } from "@/lib/services/personas";
import { getSandbox } from "@/lib/services/sandboxes";
import { getSettings } from "@/lib/services/settings";
import { getSnapshot } from "@/lib/services/snapshots";
import { getTest, getTestRun } from "@/lib/services/tests";
import type { ProjectSummary } from "@/lib/sources/types";
import { decidePackageAction, submitPackageAction, updateDraftAction } from "../actions";
import { loadPackageFormData } from "../form-data";

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }): Promise<Metadata> {
  const { id } = await params;
  return { title: decodeURIComponent(id) };
}

const STAGE: Record<PackageStatus, LifecycleStage> = {
  draft: "Approve",
  in_review: "Approve",
  approved: "Release",
  rejected: "Approve",
  deploying: "Release",
  released: "Verify",
  rolled_back: "Verify",
  superseded: "Verify",
};

function pkgHref(pkg: ChangePackage, query = ""): string {
  return `/packages/${encodeURIComponent(pkg.id)}${query}`;
}

export default async function PackagePage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<SearchParams>;
}) {
  const { ctx, configProblems } = await getRequestContext();
  if (!ctx) return <WorkspaceGate configProblems={configProblems} />;
  const { id: rawId } = await params;
  const query = await searchParams;
  const pkg = getPackage(ctx, decodeURIComponent(rawId));
  if (!pkg) notFound();

  const notice = firstParam(query, "notice");
  const error = firstParam(query, "error");
  const editing = firstParam(query, "edit") === "1" && pkg.status === "draft";

  const integrity = packageIntegrity(pkg);
  const approvals = approvalState(ctx, pkg);
  const settings = getSettings(ctx);
  const sandbox = getSandbox(ctx, pkg.sandboxId);
  const baseline = getSnapshot(ctx, pkg.baselineSnapshotId);
  const deployments = listDeployments(ctx).filter((deployment) => deployment.packageId === pkg.id);
  const openDeployment = deployments.find(isOpenDeployment);

  // A sealed package cites its run; a draft is reviewed against the sandbox's latest run on submit.
  const sealedRun: TestRun | null = pkg.testRunId ? getTestRun(ctx, pkg.testRunId) : null;
  const sandboxRun: TestRun | null = sandbox?.lastTestRunId ? getTestRun(ctx, sandbox.lastTestRunId) : null;
  const run = pkg.testRunId ? sealedRun : sandboxRun;
  const blockers = (sandboxRun?.results ?? []).filter(
    (result) => result.severity === "blocker" && (result.status === "fail" || result.status === "error"),
  );

  let projectNames = new Map<string, ProjectSummary>();
  let projectsError: string | undefined;
  try {
    projectNames = new Map((await ctx.source.listProjects({ includeTemplates: true })).map((project) => [project.id, project]));
  } catch (cause) {
    projectsError = cause instanceof Error ? cause.message : String(cause);
  }

  const header = (
    <PageHeader
      title={`${pkg.id} · ${pkg.title}`}
      subtitle="What this change package carries, the evidence behind it, and where it stands. It is immutable after approval."
      breadcrumbs={[{ label: "Change packages", href: "/packages" }, { label: pkg.id }]}
      meta={
        <>
          <StatusPill kind="package" value={pkg.status} />
          <IntegrityPill integrity={integrity} />
          <Pill>{plural(pkg.changes.length, "change")}</Pill>
          <Pill>{plural(pkg.deploymentTargets.length, "target")}</Pill>
        </>
      }
      actions={
        <>
          {pkg.status === "draft" && !editing && <LinkButton href={pkgHref(pkg, "?edit=1")}>Edit draft</LinkButton>}
          {pkg.status === "in_review" && (
            <LinkButton href="#decision" variant="primary">
              Review and decide
            </LinkButton>
          )}
          {(pkg.status === "approved" || (pkg.status === "deploying" && !openDeployment)) && (
            <>
              <LinkButton href={`/pilots?package=${encodeURIComponent(pkg.id)}`}>Choose pilot projects</LinkButton>
              <LinkButton href={`/waves?package=${encodeURIComponent(pkg.id)}`} variant="primary">
                Plan deployment
              </LinkButton>
            </>
          )}
          {openDeployment && (
            <LinkButton href={`/deployments/${encodeURIComponent(openDeployment.id)}`} variant="primary">
              Monitor {openDeployment.id}
            </LinkButton>
          )}
        </>
      }
    />
  );

  const messages = (
    <>
      {notice && (
        <Callout tone="success" role="status" className="mb-4">
          {notice}
        </Callout>
      )}
      {error && (
        <Callout tone="danger" role="alert" className="mb-4">
          {error}
        </Callout>
      )}
    </>
  );

  // ---- Edit draft -------------------------------------------------------
  if (editing) {
    if (!sandbox) {
      return (
        <>
          {header}
          <Callout tone="danger" title="The package's sandbox is missing">
            Sandbox {pkg.sandboxId} no longer exists in this workspace, so the draft&apos;s changes can&apos;t be re-selected.
          </Callout>
        </>
      );
    }
    const data = await loadPackageFormData(ctx, sandbox, { excludePackageId: pkg.id });
    const current = new Set(data.changes.map((change) => change.id));
    const missing = pkg.changes.filter((change) => !current.has(change.id));
    return (
      <>
        {header}
        {messages}
        <Callout tone="info" className="mb-4">
          Editing re-selects the changes from the sandbox as it is now, so the draft picks up any later sandbox edits.
          Nothing is sealed until you submit. <TextLink href={pkgHref(pkg)}>Back to the package</TextLink>
        </Callout>
        <Card>
          <StickyForm
            action={updateDraftAction}
            hidden={{ packageId: pkg.id }}
            buttons={[{ label: "Save draft", pendingLabel: "Saving…" }]}
            footer={<TextLink href={pkgHref(pkg)}>Done editing</TextLink>}
          >
            <PackageFields
              sandbox={sandbox}
              changes={data.changes}
              selectedChangeIds={pkg.changes.map((change) => change.id).filter((changeId) => current.has(changeId))}
              missingChanges={missing}
              tests={data.tests}
              lastRun={data.lastRun}
              selectedTestIds={pkg.validationTestIds}
              projects={data.projects}
              selectedTargets={pkg.deploymentTargets}
              presets={data.presets}
              personas={data.personas}
              selectedPersonaIds={pkg.affectedPersonaIds}
              title={pkg.title}
              description={pkg.description}
            />
          </StickyForm>
        </Card>
      </>
    );
  }

  // ---- Read view --------------------------------------------------------
  const counts = changeCounts(pkg.changes);
  const tests = pkg.validationTestIds.map((testId) => ({ id: testId, test: getTest(ctx, testId) }));
  const personas = pkg.affectedPersonaIds.map((personaId) => {
    const persona = getPersona(ctx, personaId);
    if (!persona) return { id: personaId, persona: null, deltas: null, error: "Persona no longer exists." };
    try {
      return { id: personaId, persona, deltas: compareAccess(ctx, { personaId, sandboxId: pkg.sandboxId }), error: undefined };
    } catch (cause) {
      return { id: personaId, persona, deltas: null, error: cause instanceof Error ? cause.message : String(cause) };
    }
  });
  const runResult = (testId: string) => run?.results.find((result) => result.testId === testId);

  return (
    <>
      {header}
      {messages}
      <div className="mb-4">
        <LifecycleStepper current={STAGE[pkg.status]} compact />
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        <Card title="What this package carries" className="lg:col-span-2">
          {pkg.description ? (
            <p className="mb-4 max-w-prose whitespace-pre-line text-xs text-adsk-black">{pkg.description}</p>
          ) : (
            <p className="mb-4 text-xs text-adsk-gray">No description.</p>
          )}
          <KeyValue
            columns={3}
            items={[
              {
                label: "Source baseline",
                value: baseline ? (
                  <TextLink href={`/snapshots/${encodeURIComponent(baseline.id)}`}>{baseline.label}</TextLink>
                ) : (
                  <Mono>{pkg.baselineSnapshotId}</Mono>
                ),
                hint: "The snapshot the sandbox was cut from. The changes are measured against it.",
              },
              {
                label: "Sandbox",
                value: sandbox ? (
                  <TextLink href={`/sandboxes/${encodeURIComponent(sandbox.id)}`}>{sandbox.name}</TextLink>
                ) : (
                  <span className="text-adsk-gray">{pkg.sandboxId} (missing)</span>
                ),
              },
              {
                label: "Created",
                value: (
                  <>
                    <Time value={pkg.createdAt} /> by {pkg.createdBy}
                  </>
                ),
              },
              {
                label: "Changed settings",
                value: `${plural(counts.total, "change")} · ${counts.api} API · ${counts.needsValidation} needs validation · ${counts.manual} manual`,
              },
              {
                label: "Test results",
                value: run ? (
                  <TextLink href={`/tests/runs/${encodeURIComponent(run.id)}`}>
                    {pkg.testRunId ? "" : "Latest sandbox run "}
                    {run.id}: {testSummaryText(run.summary)}
                  </TextLink>
                ) : pkg.testSummary ? (
                  testSummaryText(pkg.testSummary)
                ) : (
                  <span className="text-adsk-gray">No run yet</span>
                ),
              },
              {
                label: "Validation rules",
                value: `${plural(pkg.validationTestIds.length, "test")} re-run after every wave`,
              },
              {
                label: "Affected personas",
                value:
                  personas.length === 0
                    ? "None recorded"
                    : personas.map((item) => item.persona?.name ?? item.id).join(", "),
              },
              {
                label: "Deployment target",
                value: `${plural(pkg.deploymentTargets.length, "project")}`,
              },
              {
                label: "Approver",
                value: pkg.approvedBy ? (
                  <>
                    {pkg.approvedBy} · <Time value={pkg.approvedAt} />
                  </>
                ) : approvals.approvedBy.length > 0 ? (
                  `${approvals.approvedBy.join(", ")} (${approvals.approvedBy.length} of ${approvals.required})`
                ) : (
                  <span className="text-adsk-gray">
                    Not approved · {approvals.required} required
                    {approvals.required !== settings.requiredApprovals ? ` (Settings now require ${settings.requiredApprovals})` : ""}
                  </span>
                ),
              },
            ]}
          />
        </Card>

        <Card title="Integrity" subtitle="Content hash, sealed at submit, re-verified now.">
          <IntegrityDetails pkg={pkg} integrity={integrity} />
        </Card>
      </div>

      {/* Next step for this status */}
      <div className="mt-4">
        {pkg.status === "draft" && (
          <Card title="Submit for review" subtitle="Seals the content with a hash and sends it to the approval queue.">
            <div className="space-y-3">
              {!sandbox ? (
                <Callout tone="danger">The package&apos;s sandbox is missing, so it can&apos;t be submitted.</Callout>
              ) : !sandboxRun ? (
                <Callout tone="warn" title="The sandbox has no test run since its last edit">
                  Submission needs one: a package is reviewed against the sandbox&apos;s latest run.{" "}
                  <TextLink href={`/sandboxes/${encodeURIComponent(sandbox.id)}`}>Run the tests on the sandbox</TextLink>.
                </Callout>
              ) : blockers.length > 0 ? (
                <Callout tone="danger" title={`${plural(blockers.length, "blocker test")} failed in run ${sandboxRun.id}`}>
                  <ul className="list-disc pl-4">
                    {blockers.map((result) => (
                      <li key={result.testId}>
                        {result.testName} — {result.message}
                      </li>
                    ))}
                  </ul>
                  <p>Submitting will be refused. Fix the sandbox and re-run the tests first.</p>
                </Callout>
              ) : (
                <Callout tone="success">
                  Run {sandboxRun.id} on the sandbox: {testSummaryText(sandboxRun.summary)}. Ready to submit.
                </Callout>
              )}
              {pkg.approvals.length > 0 && (
                <Callout tone="warn" title="Changes were requested">
                  {pkg.approvals[pkg.approvals.length - 1].approver}: “{pkg.approvals[pkg.approvals.length - 1].comment}”
                </Callout>
              )}
              <ActionForm
                action={submitPackageAction}
                hidden={{ packageId: pkg.id }}
                submitLabel="Submit for review"
                pendingLabel="Submitting…"
                variant="primary"
              />
            </div>
          </Card>
        )}

        {pkg.status === "in_review" && (
          <Card
            id="decision"
            title="Decision"
            subtitle={`${approvals.remaining === 0 ? "Enough approvals" : `${plural(approvals.remaining, "more approval")} needed`} · integrity is re-checked before your decision is recorded.`}
            action={<ApprovalProgress required={approvals.required} approvedBy={approvals.approvedBy} />}
          >
            <DecisionForm
              action={decidePackageAction}
              packageId={pkg.id}
              canApprove={approvals.canApprove}
              reason={approvals.reason}
              isAuthor={approvals.isAuthor}
              selfApprovalAllowed={approvals.selfApprovalAllowed}
              actorName={ctx.actor.name}
            />
          </Card>
        )}

        {(pkg.status === "approved" || (pkg.status === "deploying" && !openDeployment)) && (
          <Callout tone="success" title={pkg.status === "approved" ? "Approved and immutable" : "Part-deployed, no open deployment"}>
            <p>
              {pkg.status === "approved"
                ? "Next: pick pilot projects, then plan the release waves. Change Lab re-runs the validation tests after every stage."
                : "An earlier deployment stopped part way. The remaining projects can be planned in a new deployment."}
            </p>
            <div className="mt-2 flex flex-wrap gap-2">
              <LinkButton href={`/pilots?package=${encodeURIComponent(pkg.id)}`} size="sm">
                Choose pilot projects
              </LinkButton>
              <LinkButton href={`/waves?package=${encodeURIComponent(pkg.id)}`} size="sm" variant="primary">
                Plan deployment
              </LinkButton>
            </div>
          </Callout>
        )}

        {openDeployment && (
          <Callout tone="info" title={`Deploying in ${openDeployment.id}`}>
            {openDeployment.pause ? `Paused: ${openDeployment.pause.message}` : statusMeta("deployment", openDeployment.status).hint}{" "}
            <TextLink href={`/deployments/${encodeURIComponent(openDeployment.id)}`}>Open the deployment monitor</TextLink>.
          </Callout>
        )}

        {pkg.status === "released" && (
          <Callout tone="success" title="Released">
            Every wave completed. Re-verify the release against Forma any time from{" "}
            <TextLink href="/validation">post-release validation</TextLink>.
          </Callout>
        )}
        {pkg.status === "rejected" && (
          <Callout tone="danger" title="Rejected">
            A rejection is final. Fix the sandbox and{" "}
            {sandbox ? (
              <TextLink href={`/packages/new?sandbox=${encodeURIComponent(sandbox.id)}`}>create a new package</TextLink>
            ) : (
              "create a new package"
            )}
            .
          </Callout>
        )}
      </div>

      <Card title="Changed settings" subtitle="Exactly what a deployment applies, in release-note form." className="mt-4" action={<ChangeMix changes={pkg.changes} />}>
        <SupportLegend className="mb-3" />
        <DiffList changes={pkg.changes} emptyLabel="This package carries no changes." />
      </Card>

      <div className="mt-4 grid gap-4 lg:grid-cols-2">
        <Card
          title="Test results"
          subtitle={
            pkg.testRunId
              ? `The run sealed into the package at submission.`
              : "Drafts are reviewed against the sandbox's latest run when submitted."
          }
          action={
            run ? (
              <LinkButton href={`/tests/runs/${encodeURIComponent(run.id)}`} size="sm">
                Open run {run.id}
              </LinkButton>
            ) : undefined
          }
        >
          {run ? (
            <div className="space-y-3">
              <TestSummaryBar summary={run.summary} label={`Run ${run.id}`} />
              <p className="text-[11px] text-adsk-gray">
                {run.target.label} · <Time value={run.completedAt} /> · by {run.triggeredBy}
              </p>
              <TestResultsTable results={run.results} hidePassed />
              <Disclosure summary={`All ${run.results.length} results`}>
                <TestResultsTable results={run.results} />
              </Disclosure>
            </div>
          ) : pkg.testSummary ? (
            <div className="space-y-2">
              <TestSummaryBar summary={pkg.testSummary} />
              <p className="text-[11px] text-adsk-gray">Run {pkg.testRunId} is no longer stored; the summary was sealed with the package.</p>
            </div>
          ) : (
            <EmptyState title="No test run yet.">
              {sandbox && (
                <>
                  Run the tests on <TextLink href={`/sandboxes/${encodeURIComponent(sandbox.id)}`}>{sandbox.name}</TextLink> before
                  submitting.
                </>
              )}
            </EmptyState>
          )}
        </Card>

        <Card title="Validation rules" subtitle="Regression tests every deployment wave runs again, on every project." flush>
          {tests.length === 0 ? (
            <div className="p-4">
              <EmptyState title="No validation tests.">
                Deployments will verify by read-back only.{" "}
                {pkg.status === "draft" && <TextLink href={pkgHref(pkg, "?edit=1")}>Add tests to the draft</TextLink>}
              </EmptyState>
            </div>
          ) : (
            <Table caption="Validation tests">
              <THead>
                <TH>Test</TH>
                <TH>Suite</TH>
                <TH>Severity</TH>
                <TH>In run</TH>
              </THead>
              <TBody>
                {tests.map(({ id, test }) => {
                  const result = runResult(id);
                  const meta = result ? statusMeta("test", result.status) : null;
                  return (
                    <TR key={id}>
                      <TD>
                        {test ? test.name : <span className="text-status-fail">Test {id} was deleted</span>}
                        {test && !test.enabled && <Pill className="ml-1">Disabled</Pill>}
                      </TD>
                      <TD muted>{test ? SUITE_LABELS[test.suite] : "—"}</TD>
                      <TD>{test ? <StatusPill kind="severity" value={test.severity} /> : "—"}</TD>
                      <TD>{meta ? <StatusIcon tone={meta.tone} label={meta.label} /> : <span className="text-adsk-gray">—</span>}</TD>
                    </TR>
                  );
                })}
              </TBody>
            </Table>
          )}
        </Card>
      </div>

      <Card
        title="Affected personas"
        subtitle="Simulated folder access, sandbox baseline → working model. Computed from the sandbox as it is now."
        className="mt-4"
      >
        {personas.length === 0 ? (
          <EmptyState title="No affected personas recorded.">
            Nobody&apos;s simulated folder access changes, or none were chosen.{" "}
            <TextLink href="/simulate">Check access in the permission simulator</TextLink>.
          </EmptyState>
        ) : (
          <ul className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">
            {personas.map((item) => (
              <li key={item.id} className="rounded border border-adsk-lightgray p-3">
                <p className="text-xs font-medium text-adsk-black">{item.persona?.name ?? item.id}</p>
                {item.persona && (
                  <p className="mb-1.5 text-[11px] text-adsk-gray">
                    {item.persona.companyName} · {item.persona.roleNames.join(", ")}
                  </p>
                )}
                {item.deltas ? <AccessDeltaList deltas={item.deltas} /> : <p className="text-[11px] text-adsk-gray">{item.error}</p>}
              </li>
            ))}
          </ul>
        )}
      </Card>

      <div className="mt-4 grid gap-4 lg:grid-cols-2">
        <Card title="Deployment targets" subtitle="Candidate projects. Pilots and waves are picked from these." flush>
          {projectsError && (
            <div className="p-3">
              <Callout tone="warn">Project names could not be read from the hub: {projectsError}</Callout>
            </div>
          )}
          {pkg.deploymentTargets.length === 0 ? (
            <div className="p-4">
              <EmptyState title="No deployment targets.">
                {pkg.status === "draft" ? (
                  <TextLink href={pkgHref(pkg, "?edit=1")}>Choose target projects in the draft</TextLink>
                ) : (
                  "Waves can still be planned from the hub's projects."
                )}
              </EmptyState>
            </div>
          ) : (
            <div className="max-h-[24rem] overflow-y-auto">
              <Table caption="Deployment targets">
                <THead sticky>
                  <TH>Project</TH>
                  <TH>Type</TH>
                  <TH>Deployed in</TH>
                </THead>
                <TBody>
                  {pkg.deploymentTargets.map((projectId) => {
                    const project = projectNames.get(projectId);
                    const placements = deployments.flatMap((deployment) =>
                      deployment.waves
                        .filter((wave) => wave.projectIds.includes(projectId))
                        .map((wave) => ({ deployment, wave, result: wave.results.find((r) => r.projectId === projectId) })),
                    );
                    return (
                      <TR key={projectId}>
                        <TD>
                          {project ? project.name : <span className="text-status-fail" title={projectId}>Not found in the hub</span>}
                        </TD>
                        <TD muted>{project?.type ?? "—"}</TD>
                        <TD>
                          {placements.length === 0 ? (
                            <span className="text-adsk-gray">—</span>
                          ) : (
                            placements.map(({ deployment, wave, result }) => (
                              <span key={`${deployment.id}-${wave.index}`} className="mr-2 inline-flex items-center gap-1">
                                <TextLink href={`/deployments/${encodeURIComponent(deployment.id)}?wave=${wave.index}`} className="whitespace-nowrap text-[11px]">
                                  {deployment.id} · {wave.name}
                                </TextLink>
                                {result && <StatusPill kind="project" value={result.status} />}
                              </span>
                            ))
                          )}
                        </TD>
                      </TR>
                    );
                  })}
                </TBody>
              </Table>
            </div>
          )}
        </Card>

        <Card
          title="Approvals"
          subtitle={`${approvals.required} required · self-approval ${approvals.selfApprovalAllowed ? "allowed (flagged)" : "disabled"}`}
          action={pkg.submittedAt ? <ApprovalProgress required={approvals.required} approvedBy={approvals.approvedBy} /> : undefined}
        >
          <ApprovalTimeline pkg={pkg} emptyLabel={pkg.status === "draft" ? "Not submitted yet." : "No decisions yet."} />
        </Card>
      </div>

      <Card
        title="Deployments of this package"
        subtitle="Each wave re-checks the content hash, applies, reads back and re-runs the validation tests."
        className="mt-4"
      >
        <DeploymentPlans
          deployments={deployments}
          emptyLabel={pkg.status === "approved" ? "Not deployed yet. Plan the release waves to start." : "No deployments."}
        />
      </Card>
    </>
  );
}
