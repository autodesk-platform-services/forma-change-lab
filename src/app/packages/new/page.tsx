import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { WorkspaceGate } from "@/components/Gate";
import { LifecycleStepper } from "@/components/LifecycleStepper";
import { PackageFields } from "@/components/release/PackageFields";
import { StickyForm } from "@/components/release/StickyForm";
import { firstParam, type SearchParams } from "@/components/release/params";
import { testSummaryText, testSummaryTone } from "@/components/status";
import {
  Callout,
  Card,
  EmptyState,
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
import { listPackages } from "@/lib/services/packages";
import { getSandbox, listSandboxes, sandboxChanges } from "@/lib/services/sandboxes";
import { getTestRun } from "@/lib/services/tests";
import { createPackageAction } from "../actions";
import { loadPackageFormData } from "../form-data";

export const metadata: Metadata = { title: "New change package" };

const SUBTITLE =
  "Freeze a sandbox's tested change — the changes, the tests that validate it, where it may go and who it affects — so it can be reviewed and approved.";

export default async function NewPackagePage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const { ctx, configProblems } = await getRequestContext();
  if (!ctx) return <WorkspaceGate configProblems={configProblems} />;
  const params = await searchParams;
  const sandboxId = firstParam(params, "sandbox");
  const crumbs = [{ label: "Change packages", href: "/packages" }, { label: "New package" }];

  // Step 1: choose the sandbox.
  if (!sandboxId) {
    const sandboxes = listSandboxes(ctx).filter((sandbox) => sandbox.status !== "archived");
    const packages = listPackages(ctx);
    return (
      <>
        <PageHeader title="New change package" subtitle={SUBTITLE} breadcrumbs={crumbs} />
        <div className="mb-4">
          <LifecycleStepper current="Approve" compact />
        </div>
        <Card title="Choose the sandbox to package" subtitle="A package always comes from one sandbox: its diff against the sandbox baseline." flush>
          {sandboxes.length === 0 ? (
            <div className="p-4">
              <EmptyState
                title="No active sandboxes."
                action={
                  <LinkButton href="/sandboxes/new?from=template" variant="primary">
                    Create a sandbox
                  </LinkButton>
                }
              >
                Packages are cut from a sandbox. Create one from a template or a production project, make the change, run
                the tests, then come back here.
              </EmptyState>
            </div>
          ) : (
            <Table caption="Sandboxes" minWidth="52rem">
              <THead>
                <TH>Sandbox</TH>
                <TH>Status</TH>
                <TH align="right">Changes</TH>
                <TH>Latest test run</TH>
                <TH>Packages</TH>
                <TH>Updated</TH>
                <TH>
                  <span className="sr-only">Action</span>
                </TH>
              </THead>
              <TBody>
                {sandboxes.map((sandbox) => {
                  let changeCount: number | null = null;
                  try {
                    changeCount = sandboxChanges(ctx, sandbox.id).length;
                  } catch {
                    changeCount = null;
                  }
                  const run = sandbox.lastTestRunId ? getTestRun(ctx, sandbox.lastTestRunId) : null;
                  const fromIt = packages.filter((pkg) => pkg.sandboxId === sandbox.id);
                  return (
                    <TR key={sandbox.id}>
                      <TD className="max-w-[22rem]">
                        <TextLink href={`/sandboxes/${encodeURIComponent(sandbox.id)}`} className="font-medium">
                          {sandbox.name}
                        </TextLink>
                        {sandbox.description && <p className="line-clamp-1 text-[11px] text-adsk-gray">{sandbox.description}</p>}
                      </TD>
                      <TD>
                        <StatusPill kind="sandbox" value={sandbox.status} />
                      </TD>
                      <TD align="right">{changeCount === null ? "—" : changeCount}</TD>
                      <TD nowrap>
                        {run ? (
                          <Pill tone={testSummaryTone(run.summary)}>{testSummaryText(run.summary)}</Pill>
                        ) : (
                          <span className="text-[11px] text-adsk-gray">Not run since last edit</span>
                        )}
                      </TD>
                      <TD>
                        {fromIt.length === 0 ? (
                          <span className="text-[11px] text-adsk-gray">None</span>
                        ) : (
                          <span className="flex flex-wrap gap-1">
                            {fromIt.map((pkg) => (
                              <TextLink key={pkg.id} href={`/packages/${encodeURIComponent(pkg.id)}`} className="text-[11px]">
                                {pkg.id}
                              </TextLink>
                            ))}
                          </span>
                        )}
                      </TD>
                      <TD nowrap muted>
                        <Time value={sandbox.updatedAt} mode="relative" />
                      </TD>
                      <TD>
                        <LinkButton
                          href={`/packages/new?sandbox=${encodeURIComponent(sandbox.id)}`}
                          size="xs"
                          variant={changeCount ? "primary" : "secondary"}
                          disabled={!changeCount}
                          title={changeCount ? undefined : "This sandbox has no changes against its baseline."}
                        >
                          Package it
                        </LinkButton>
                      </TD>
                    </TR>
                  );
                })}
              </TBody>
            </Table>
          )}
        </Card>
      </>
    );
  }

  const sandbox = getSandbox(ctx, sandboxId);
  if (!sandbox) notFound();
  const data = await loadPackageFormData(ctx, sandbox);
  const header = (
    <PageHeader
      title={`Package “${sandbox.name}”`}
      subtitle={SUBTITLE}
      breadcrumbs={crumbs}
      meta={
        <>
          <StatusPill kind="sandbox" value={sandbox.status} />
          <StatusPill kind="sandboxKind" value={sandbox.kind} />
          <Pill>{data.changes.length} changes</Pill>
        </>
      }
      actions={<LinkButton href={`/sandboxes/${encodeURIComponent(sandbox.id)}`}>Back to the sandbox</LinkButton>}
    />
  );

  if (sandbox.status === "archived") {
    return (
      <>
        {header}
        <Callout tone="warn" title="Archived sandboxes can't be packaged">
          Archiving freezes a sandbox for the record. Create a new sandbox from the same baseline to package this change.
        </Callout>
      </>
    );
  }
  if (data.changes.length === 0) {
    return (
      <>
        {header}
        <EmptyState
          title="This sandbox has no changes against its baseline."
          action={
            <LinkButton href={`/sandboxes/${encodeURIComponent(sandbox.id)}`} variant="primary">
              Make changes in the sandbox
            </LinkButton>
          }
        >
          A package carries the diff between the sandbox and the baseline it was cut from. There is nothing to release yet.
        </EmptyState>
      </>
    );
  }

  const failed = data.lastRun ? data.lastRun.results.filter((result) => result.status === "fail" || result.status === "error") : [];
  const blockers = failed.filter((result) => result.severity === "blocker");
  const existing = listPackages(ctx).filter((pkg) => pkg.sandboxId === sandbox.id && pkg.status !== "rejected" && pkg.status !== "superseded");

  return (
    <>
      {header}
      <div className="mb-4">
        <LifecycleStepper current="Approve" compact />
      </div>

      <div className="mb-4 space-y-2">
        {!data.lastRun ? (
          <Callout tone="warn" title="No test run since the sandbox's last edit">
            You can draft the package now, but it can&apos;t be submitted for review until the tests have run on this
            sandbox. <TextLink href={`/sandboxes/${encodeURIComponent(sandbox.id)}`}>Run the tests on the sandbox</TextLink>.
          </Callout>
        ) : blockers.length > 0 ? (
          <Callout tone="danger" title={`${blockers.length} blocker test${blockers.length === 1 ? "" : "s"} failed in run ${data.lastRun.id}`}>
            <p>Submission will be refused until the sandbox is fixed and re-tested:</p>
            <ul className="list-disc pl-4">
              {blockers.map((result) => (
                <li key={result.testId}>
                  {result.testName} — {result.message}
                </li>
              ))}
            </ul>
          </Callout>
        ) : failed.length > 0 ? (
          <Callout tone="warn" title={`${failed.length} non-blocker test${failed.length === 1 ? "" : "s"} failed in run ${data.lastRun.id}`}>
            The package can still be submitted; approvers will see the failures.
          </Callout>
        ) : (
          <Callout tone="success" title={`Run ${data.lastRun.id}: ${testSummaryText(data.lastRun.summary)}`}>
            The sandbox&apos;s latest run is clean, so the package can be submitted once drafted.
          </Callout>
        )}
        {existing.length > 0 && (
          <Callout tone="info">
            This sandbox already has {existing.length === 1 ? "a package" : "packages"}:{" "}
            {existing.map((pkg, index) => (
              <span key={pkg.id}>
                {index > 0 && ", "}
                <TextLink href={`/packages/${encodeURIComponent(pkg.id)}`}>{pkg.id}</TextLink> ({pkg.status.replace("_", " ")})
              </span>
            ))}
            . A new package is fine when it ships a different subset of changes.
          </Callout>
        )}
        {data.projectsError && (
          <Callout tone="warn" title="The hub's project list could not be read">
            {data.projectsError} Deployment targets can be added later while the package is a draft.
          </Callout>
        )}
      </div>

      <Card>
        <StickyForm
          action={createPackageAction}
          hidden={{ sandboxId: sandbox.id }}
          buttons={[{ label: "Create draft package", pendingLabel: "Creating…" }]}
          footer="Creates a draft. Nothing is sent to Forma; submit it for review from the package page."
        >
          <PackageFields
            sandbox={sandbox}
            changes={data.changes}
            tests={data.tests}
            lastRun={data.lastRun}
            selectedTestIds={data.passedTestIds}
            projects={data.projects}
            selectedTargets={[]}
            presets={data.presets}
            personas={data.personas}
            selectedPersonaIds={data.affectedPersonaIds}
            title={sandbox.name}
            description={sandbox.description}
          />
        </StickyForm>
      </Card>
    </>
  );
}
