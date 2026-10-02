import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { ActionForm } from "@/components/ConfirmAction";
import { DiffList } from "@/components/DiffList";
import { WorkspaceGate } from "@/components/Gate";
import { TestSummaryBar } from "@/components/TestResultsTable";
import { CheckList } from "@/components/operate/ChangeEvidence";
import { hrefs, rollbackHref, shortReason, sumSummaries, tallyChecks } from "@/components/operate/format";
import { plural, testSummaryText, testSummaryTone, verificationCounts } from "@/components/status";
import {
  Callout,
  Card,
  Disclosure,
  EmptyState,
  LinkButton,
  PageHeader,
  Pill,
  Stat,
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
import { getDeployment } from "@/lib/services/deployments";
import { getPackage } from "@/lib/services/packages";
import { getValidation } from "@/lib/services/validation";
import { runValidationAction } from "../actions";

type Params = Promise<{ id: string }>;

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const { id } = await params;
  return { title: `${decodeURIComponent(id)} · Post-release validation` };
}

export default async function ValidationDetailPage({ params }: { params: Params }) {
  const { ctx, configProblems } = await getRequestContext();
  if (!ctx) return <WorkspaceGate configProblems={configProblems} />;
  const { id: rawId } = await params;
  const id = decodeURIComponent(rawId);

  const validation = getValidation(ctx, id);
  if (!validation) notFound();
  const pkg = getPackage(ctx, validation.packageId);
  const deployment = getDeployment(ctx, validation.deploymentId);

  // Exceptions first, then by name: the page leads with what needs a person.
  const projects = [...validation.projects].sort((a, b) => Number(a.ok) - Number(b.ok) || a.projectName.localeCompare(b.projectName));
  const exceptions = projects.filter((project) => !project.ok);
  const drifted = projects.filter((project) => project.drift.length > 0);
  const tallies = tallyChecks(projects, pkg?.changes ?? []);
  const tests = sumSummaries(projects.map((project) => project.testSummary));
  const failedChecks = projects.reduce((sum, project) => sum + project.checks.filter((check) => !check.ok).length, 0);
  const rollbackIds = exceptions
    .filter((project) => project.snapshotId)
    .map((project) => project.projectId)
    .filter((projectId) =>
      deployment?.waves.some((wave) => wave.results.some((result) => result.projectId === projectId && result.preSnapshotId && result.status !== "rolled_back")),
    );
  const allGood = validation.status === "completed" && exceptions.length === 0;

  return (
    <>
      <PageHeader
        title={`${validation.id} · ${validation.deploymentId}`}
        subtitle="Projects read back after the release: each package change re-verified, drift since deployment listed, validation tests re-run on the fresh capture."
        breadcrumbs={[{ label: "Post-release validation", href: "/validation" }, { label: validation.id }]}
        meta={
          <>
            <StatusPill kind="validation" value={validation.status} />
            <Pill>
              Package <TextLink href={hrefs.pkg(validation.packageId)}>{validation.packageId}</TextLink>
            </Pill>
            <Pill>
              Deployment <TextLink href={hrefs.deployment(validation.deploymentId)}>{validation.deploymentId}</TextLink>
            </Pill>
            <span className="text-[11px] text-adsk-gray">
              Run by {validation.createdBy} <Time value={validation.createdAt} mode="relative" />
            </span>
          </>
        }
        actions={
          <>
            <ActionForm
              action={runValidationAction}
              submitLabel="Validate again"
              pendingLabel="Reading projects back…"
              hidden={{ deploymentId: validation.deploymentId, previousValidationId: validation.id }}
              disabled={validation.status === "running"}
            />
            {rollbackIds.length > 0 && (
              <LinkButton href={rollbackHref(validation.deploymentId, rollbackIds)}>Plan rollback for exceptions</LinkButton>
            )}
          </>
        }
      />

      <div className="space-y-4">
        <Card>
          <div className="flex flex-wrap items-start gap-x-8 gap-y-3">
            <div>
              <p className="font-legend text-[10px] uppercase tracking-wide text-adsk-gray">Deployment verified</p>
              <p className="tnum font-legend text-3xl text-adsk-black">
                {validation.summary.verified} / {validation.summary.total}
              </p>
              <p className="text-[11px] text-adsk-gray">
                {validation.status === "running"
                  ? "Still reading projects back…"
                  : allGood
                    ? "Every re-checked project still holds the release."
                    : `${plural(exceptions.length, "project")} no longer hold the release as deployed.`}
              </p>
            </div>
            <div className="min-w-[18rem] flex-1">
              {exceptions.length === 0 ? (
                <p className="flex items-center gap-2 text-xs text-adsk-black">
                  <StatusIcon tone="good" label="Verified" size="md" />
                  {validation.status === "completed"
                    ? "No exceptions: every change is still in place and nothing the package touched has drifted."
                    : "No exceptions so far."}
                </p>
              ) : (
                <ul className="space-y-1">
                  {exceptions.map((project) => (
                    <li key={project.projectId} className="flex items-start gap-2 text-xs">
                      <StatusIcon tone="warn" label="Exception" />
                      <span>
                        <a href={`#project-${project.projectId}`} className="font-legend text-adsk-link hover:underline">
                          {project.projectName}
                        </a>{" "}
                        <span className="text-adsk-gray">—</span> {shortReason(project.message)}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        </Card>

        {validation.status === "failed" && (
          <Callout tone="danger" title="Validation couldn't read the projects">
            <p>None of the projects could be captured. The messages below say why; fix access and validate again.</p>
          </Callout>
        )}

        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <Stat label="Projects re-checked" value={validation.summary.total} />
          <Stat label="Still verified" value={validation.summary.verified} tone={allGood ? "good" : "default"} />
          <Stat
            label="Checks failed"
            value={failedChecks}
            tone={failedChecks > 0 ? "bad" : "default"}
            hint={`across ${plural(projects.reduce((sum, project) => sum + project.checks.length, 0), "check")}`}
          />
          <Stat label="Projects with drift" value={drifted.length} tone={drifted.length > 0 ? "warn" : "default"} />
        </div>

        <div className="grid gap-4 lg:grid-cols-3">
          <Card title="Checks by what they prove" subtitle="Each package change becomes one check per project." className="lg:col-span-2" flush>
            {tallies.length === 0 ? (
              <div className="p-4">
                <EmptyState title="No checks were recorded." />
              </div>
            ) : (
              <Table caption="Checks by category">
                <THead>
                  <TH>Check</TH>
                  <TH align="right">Passed</TH>
                  <TH>Failures</TH>
                </THead>
                <TBody>
                  {tallies.map((tally) => (
                    <TR key={tally.category} tone={tally.ok < tally.total ? "warn" : undefined}>
                      <TD>
                        <span className="flex items-center gap-1.5">
                          <StatusIcon tone={tally.ok === tally.total ? "good" : "bad"} label={tally.ok === tally.total ? "All passed" : "Failures"} />
                          {tally.category}
                        </span>
                      </TD>
                      <TD align="right" nowrap className="tnum">
                        {tally.ok} / {tally.total}
                      </TD>
                      <TD className="text-[11px]">
                        {tally.failures.length === 0 ? (
                          <span className="text-adsk-gray">—</span>
                        ) : (
                          <ul className="space-y-0.5">
                            {tally.failures.slice(0, 4).map((failure) => (
                              <li key={`${failure.projectName}-${failure.check.changeId}`}>
                                <span className="text-adsk-black">{failure.projectName}</span>{" "}
                                <span className="text-adsk-gray">
                                  — {failure.check.label}: expected {failure.check.expected}, found {failure.check.actual}
                                </span>
                              </li>
                            ))}
                            {tally.failures.length > 4 && <li className="text-adsk-gray">and {tally.failures.length - 4} more</li>}
                          </ul>
                        )}
                      </TD>
                    </TR>
                  ))}
                </TBody>
              </Table>
            )}
          </Card>
          <Card title="Validation tests" subtitle={pkg ? `${plural(pkg.validationTestIds.length, "test")} from ${pkg.id}, per project.` : undefined}>
            {tests ? (
              <TestSummaryBar summary={tests} label="Validation tests across projects" />
            ) : (
              <p className="text-xs text-adsk-gray">The package has no validation tests, so only the change checks ran.</p>
            )}
          </Card>
        </div>

        {drifted.length > 0 && (
          <Card
            title="Drift since deployment"
            subtitle="Entities the package touched that changed again after the deployment verified them — a hand edit in Forma, or another tool."
          >
            <div className="space-y-4">
              <SupportLegend />
              {drifted.map((project) => (
                <div key={project.projectId}>
                  <h3 className="mb-1.5 text-xs text-adsk-black">
                    {project.projectName} <span className="text-adsk-gray">· {plural(project.drift.length, "change")}</span>
                  </h3>
                  <DiffList changes={project.drift} name={`drift-${project.projectId}`} />
                </div>
              ))}
            </div>
          </Card>
        )}

        <Card title="Projects" subtitle="Exceptions first. Open a project to see every check." flush>
          {projects.length === 0 ? (
            <div className="p-4">
              <EmptyState title="No projects were re-checked yet." />
            </div>
          ) : (
            <Table caption="Projects re-checked" minWidth="60rem" className="relative">
              <THead>
                <TH>Project</TH>
                <TH>Result</TH>
                <TH>Checks</TH>
                <TH>Drift</TH>
                <TH>Tests</TH>
                <TH>Capture</TH>
                <TH>Message</TH>
              </THead>
              <TBody>
                {projects.map((project) => {
                  const counts = verificationCounts(project.checks);
                  return (
                    <TR key={project.projectId} id={`project-${project.projectId}`} tone={project.ok ? undefined : "warn"}>
                      <TD className="max-w-[14rem]">{project.projectName}</TD>
                      <TD>
                        <Pill tone={project.ok ? "good" : "warn"}>{project.ok ? "Verified" : "Exception"}</Pill>
                      </TD>
                      <TD nowrap className={counts.failed > 0 ? "text-status-fail" : undefined}>
                        {project.checks.length === 0 ? "—" : `${counts.ok} / ${counts.total}`}
                      </TD>
                      <TD nowrap>{project.drift.length === 0 ? <span className="text-adsk-gray">none</span> : plural(project.drift.length, "entity", "entities")}</TD>
                      <TD nowrap>
                        {project.testSummary ? (
                          <Pill tone={testSummaryTone(project.testSummary)}>{testSummaryText(project.testSummary)}</Pill>
                        ) : (
                          <span className="text-adsk-gray">—</span>
                        )}
                      </TD>
                      <TD nowrap className="text-[11px]">
                        {project.snapshotId ? <TextLink href={hrefs.snapshot(project.snapshotId)}>Snapshot</TextLink> : <span className="text-adsk-gray">not captured</span>}
                      </TD>
                      <TD className="min-w-[20rem] max-w-[32rem]">
                        <span className="text-adsk-black">{project.message}</span>
                        {project.checks.length > 0 && (
                          <Disclosure summary={`All ${plural(project.checks.length, "check")}`} className="mt-1">
                            <CheckList checks={project.checks} />
                          </Disclosure>
                        )}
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
