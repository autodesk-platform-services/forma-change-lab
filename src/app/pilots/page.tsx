import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { WorkspaceGate } from "@/components/Gate";
import { LifecycleStepper } from "@/components/LifecycleStepper";
import { firstParam, isOpenDeployment, listParam, type SearchParams } from "@/components/release/params";
import { formatDuration, plural } from "@/components/status";
import {
  Callout,
  Card,
  Checkbox,
  EmptyState,
  LinkButton,
  PageHeader,
  Pill,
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
  buttonClass,
} from "@/components/ui";
import { getRequestContext } from "@/lib/context";
import type { ChangePackage, Deployment, ProjectResultStatus } from "@/lib/model/types";
import { listDeployments } from "@/lib/services/deployments";
import { getPackage, listPackages } from "@/lib/services/packages";
import type { ProjectSummary } from "@/lib/sources/types";
import { dryCheckProject, type DryCheck } from "./dry-check";

export const metadata: Metadata = { title: "Pilot projects" };

const SUBTITLE =
  "Pick the first real projects an approved package goes to. Pilots are small on purpose: if the change breaks something, it breaks there first.";

/** A live capture is real APS reads; cap how many one page load runs. */
const LIVE_CHECK_LIMIT = 6;

type Placement = { deployment: Deployment; waveName: string; waveIndex: number; status?: ProjectResultStatus };

function deployable(pkg: ChangePackage, openDeployment: Deployment | undefined): boolean {
  return pkg.status === "approved" || (pkg.status === "deploying" && !openDeployment);
}

export default async function PilotsPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const { ctx, configProblems, workspace } = await getRequestContext();
  if (!ctx) return <WorkspaceGate configProblems={configProblems} />;
  const params = await searchParams;
  const packageId = firstParam(params, "package");
  const deployments = listDeployments(ctx);

  // ---- No package: choose one --------------------------------------------
  if (!packageId) {
    const packages = listPackages(ctx).filter((pkg) => pkg.status === "approved" || pkg.status === "deploying");
    const waiting = listPackages(ctx).filter((pkg) => pkg.status === "in_review");
    return (
      <>
        <PageHeader title="Pilot projects" subtitle={SUBTITLE} />
        <div className="mb-4">
          <LifecycleStepper current="Release" compact />
        </div>
        <Card title="Approved packages" subtitle="Pilots are chosen per package, from its deployment targets." flush>
          {packages.length === 0 ? (
            <div className="p-4">
              <EmptyState
                title="No approved packages."
                action={
                  <LinkButton href={waiting.length ? "/approvals" : "/packages"} variant="primary">
                    {waiting.length ? `Review ${plural(waiting.length, "waiting package")}` : "Go to change packages"}
                  </LinkButton>
                }
              >
                A package has to be approved before it can be piloted on real projects.
              </EmptyState>
            </div>
          ) : (
            <Table caption="Approved packages" minWidth="48rem">
              <THead>
                <TH>Package</TH>
                <TH>Status</TH>
                <TH align="right">Targets</TH>
                <TH>Approved</TH>
                <TH>Deployment</TH>
                <TH>
                  <span className="sr-only">Action</span>
                </TH>
              </THead>
              <TBody>
                {packages.map((pkg) => {
                  const open = deployments.find((deployment) => deployment.packageId === pkg.id && isOpenDeployment(deployment));
                  return (
                    <TR key={pkg.id}>
                      <TD>
                        <TextLink href={`/packages/${encodeURIComponent(pkg.id)}`}>{pkg.id}</TextLink> {pkg.title}
                      </TD>
                      <TD>
                        <StatusPill kind="package" value={pkg.status} />
                      </TD>
                      <TD align="right">{pkg.deploymentTargets.length}</TD>
                      <TD nowrap muted>
                        <Time value={pkg.approvedAt} mode="relative" />
                      </TD>
                      <TD>
                        {open ? (
                          <TextLink href={`/deployments/${encodeURIComponent(open.id)}`}>
                            {open.id} ({open.status})
                          </TextLink>
                        ) : (
                          <span className="text-adsk-gray">None open</span>
                        )}
                      </TD>
                      <TD>
                        {open ? (
                          <LinkButton href={`/deployments/${encodeURIComponent(open.id)}`} size="xs">
                            Monitor
                          </LinkButton>
                        ) : (
                          <LinkButton href={`/pilots?package=${encodeURIComponent(pkg.id)}`} size="xs" variant="primary">
                            Choose pilots
                          </LinkButton>
                        )}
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

  // ---- A package ---------------------------------------------------------
  const pkg = getPackage(ctx, packageId);
  if (!pkg) notFound();
  const pkgDeployments = deployments.filter((deployment) => deployment.packageId === pkg.id);
  const openDeployment = pkgDeployments.find(isOpenDeployment);
  const canPlan = deployable(pkg, openDeployment);

  let projects = new Map<string, ProjectSummary>();
  let projectsError: string | undefined;
  try {
    projects = new Map((await ctx.source.listProjects({ includeTemplates: true })).map((project) => [project.id, project]));
  } catch (error) {
    projectsError = error instanceof Error ? error.message : String(error);
  }

  // Where each target already sits: this package's deployments, and other packages' open ones.
  const placements = new Map<string, Placement[]>();
  const elsewhere = new Map<string, Placement[]>();
  for (const deployment of deployments) {
    const mine = deployment.packageId === pkg.id;
    if (!mine && !isOpenDeployment(deployment)) continue;
    for (const wave of deployment.waves) {
      for (const projectId of wave.projectIds) {
        const status = wave.results.find((result) => result.projectId === projectId)?.status;
        const target = mine ? placements : elsewhere;
        target.set(projectId, [...(target.get(projectId) ?? []), { deployment, waveName: wave.name, waveIndex: wave.index, status }]);
      }
    }
  }

  // Dry checks: every candidate in the demo hub (cheap), only on request in live (real APS reads).
  const requestedChecks = [...listParam(params, "checked"), ...listParam(params, "check")];
  const submitted = firstParam(params, "picked") === "1";
  const urlPilots = listParam(params, "pilots");
  const checkSelected = requestedChecks.includes("__selected");
  let checkIds: string[];
  let limited = false;
  if (workspace === "demo") {
    checkIds = pkg.deploymentTargets.filter((id) => projects.has(id));
  } else {
    const wanted = [
      ...new Set([...requestedChecks.filter((id) => id !== "__selected"), ...(checkSelected ? urlPilots : [])]),
    ].filter((id) => pkg.deploymentTargets.includes(id) && projects.has(id));
    limited = wanted.length > LIVE_CHECK_LIMIT;
    checkIds = wanted.slice(0, LIVE_CHECK_LIMIT);
  }
  const checks = new Map<string, DryCheck>(
    (await Promise.all(checkIds.map((id) => dryCheckProject(ctx, id, pkg.changes)))).map((check) => [check.projectId, check]),
  );

  const candidates = pkg.deploymentTargets.map((projectId) => {
    const project = projects.get(projectId);
    const mine = placements.get(projectId) ?? [];
    const other = elsewhere.get(projectId) ?? [];
    const check = checks.get(projectId);
    const reasons: string[] = [];
    if (!project) reasons.push("not found in the hub");
    else {
      if (project.status && project.status !== "active") reasons.push(`project is ${project.status}`);
      if (project.classification === "template") reasons.push("a template, not a production project");
      if (project.isSandbox) reasons.push("a Change Lab sandbox project");
    }
    if (mine.length > 0) reasons.push(`already in ${mine[0].deployment.id}`);
    return { projectId, project, mine, other, check, eligible: reasons.length === 0, reasons };
  });

  const eligibleClean = candidates.filter((candidate) => candidate.eligible && candidate.check && !candidate.check.error && candidate.check.failures.length === 0);
  const selected = new Set(
    submitted || urlPilots.length > 0 ? urlPilots : workspace === "demo" ? eligibleClean.slice(0, 2).map((candidate) => candidate.projectId) : [],
  );
  const suggested = !submitted && urlPilots.length === 0 && selected.size > 0;
  const eligibleCount = candidates.filter((candidate) => candidate.eligible).length;
  const wouldFail = candidates.filter((candidate) => candidate.check && candidate.check.failures.length > 0).length;

  return (
    <>
      <PageHeader
        title={`Pilot projects for ${pkg.id}`}
        subtitle={SUBTITLE}
        breadcrumbs={[
          { label: "Pilot projects", href: "/pilots" },
          { label: pkg.id, href: `/packages/${encodeURIComponent(pkg.id)}` },
          { label: "Pilots" },
        ]}
        meta={
          <>
            <StatusPill kind="package" value={pkg.status} />
            <Pill>{pkg.title}</Pill>
            <Pill>{plural(pkg.changes.length, "change")}</Pill>
            <Pill>{plural(pkg.deploymentTargets.length, "candidate")}</Pill>
          </>
        }
        actions={<LinkButton href={`/packages/${encodeURIComponent(pkg.id)}`}>Back to {pkg.id}</LinkButton>}
      />
      <div className="mb-4">
        <LifecycleStepper current="Release" compact />
      </div>

      <div className="mb-4 space-y-2">
        {pkg.status === "draft" || pkg.status === "in_review" ? (
          <Callout tone="warn" title={`${pkg.id} isn't approved yet`}>
            You can look at candidates and dry-check them now, but pilots can only be planned once the package is approved.{" "}
            <TextLink href={pkg.status === "in_review" ? "/approvals" : `/packages/${encodeURIComponent(pkg.id)}`}>
              {pkg.status === "in_review" ? "Go to approvals" : "Submit it for review"}
            </TextLink>
            .
          </Callout>
        ) : openDeployment ? (
          <Callout tone="info" title={`${pkg.id} is already deploying in ${openDeployment.id}`}>
            Its pilots were chosen when {openDeployment.id} was planned. A package has one open deployment at a time.{" "}
            <TextLink href={`/deployments/${encodeURIComponent(openDeployment.id)}`}>Open the deployment monitor</TextLink>.
          </Callout>
        ) : !canPlan ? (
          <Callout tone="warn">{pkg.id} is {pkg.status.replace("_", " ")}; only approved packages are deployed.</Callout>
        ) : null}
        {projectsError && (
          <Callout tone="warn" title="The hub's project list could not be read">
            {projectsError}
          </Callout>
        )}
        <Callout tone="info" title="How the rollout is staged">
          <p>
            Rather than pushing the change to every project at once: <strong>Stage 1</strong> the sandbox,{" "}
            <strong>Stage 2</strong> two or so pilot projects, <strong>Stage 3</strong> a selected wave (about 20),{" "}
            <strong>Stage 4</strong> every remaining eligible project. After each stage Change Lab re-reads the projects,
            verifies every change and runs the package&apos;s validation tests again.
          </p>
        </Callout>
        {workspace === "demo" ? (
          <p className="text-[11px] text-adsk-gray">
            Demo hub: every candidate was dry-checked on this page load (a capture of the domains the package touches, then
            the same precheck a live write runs). Nothing was written.
          </p>
        ) : (
          <p className="text-[11px] text-adsk-gray">
            Live hub: a dry check captures the project from Forma (read-only, as you), so it runs only when you ask, at most{" "}
            {LIVE_CHECK_LIMIT} per page load.
          </p>
        )}
      </div>

      {pkg.deploymentTargets.length === 0 ? (
        <EmptyState
          title={`${pkg.id} has no deployment targets.`}
          action={
            pkg.status === "draft" ? (
              <LinkButton href={`/packages/${encodeURIComponent(pkg.id)}?edit=1`} variant="primary">
                Choose targets in the draft
              </LinkButton>
            ) : (
              <LinkButton href={`/waves?package=${encodeURIComponent(pkg.id)}`} variant="primary">
                Plan waves from the hub&apos;s projects
              </LinkButton>
            )
          }
        >
          Pilots are picked from a package&apos;s candidate targets.
        </EmptyState>
      ) : (
        <form method="get" action="/pilots">
          <input type="hidden" name="package" value={pkg.id} />
          <input type="hidden" name="picked" value="1" />
          {workspace === "live" && checks.size > 0 && <input type="hidden" name="checked" value={[...checks.keys()].join(",")} />}
          <Card
            title="Candidates"
            subtitle={`${eligibleCount} of ${pkg.deploymentTargets.length} eligible${wouldFail ? ` · ${plural(wouldFail, "project")} would have exceptions` : ""}. Suggested pilots are eligible projects whose dry check is clean.`}
            flush
            action={
              workspace === "live" ? (
                <button type="submit" name="check" value="__selected" className={buttonClass("secondary", "sm")}>
                  Dry-check the selected projects
                </button>
              ) : undefined
            }
          >
            {limited && (
              <div className="p-3">
                <Callout tone="warn">
                  Only the first {LIVE_CHECK_LIMIT} requested projects were checked on this load. Check the rest in smaller
                  batches.
                </Callout>
              </div>
            )}
            <Table caption="Pilot candidates" minWidth="72rem">
              <THead>
                <TH>
                  <span className="sr-only">Pilot</span>
                </TH>
                <TH>Project</TH>
                <TH>Eligibility</TH>
                <TH>Platform</TH>
                <TH>Deployments</TH>
                <TH>Dry check</TH>
              </THead>
              <TBody>
                {candidates.map((candidate) => {
                  const { project, check } = candidate;
                  const tone = check && (check.error || check.failures.length > 0) ? "warn" : undefined;
                  return (
                    <TR key={candidate.projectId} tone={tone}>
                      <TD className="w-8">
                        <Checkbox
                          name="pilots"
                          value={candidate.projectId}
                          defaultChecked={selected.has(candidate.projectId)}
                          disabled={!project}
                          aria-label={`Pilot ${project?.name ?? candidate.projectId}`}
                          label={<span className="sr-only">Use as pilot</span>}
                        />
                      </TD>
                      <TD className="max-w-[18rem]">
                        <span className="font-medium">{project?.name ?? candidate.projectId}</span>
                        {project && (
                          <p className="text-[11px] text-adsk-gray">
                            {[project.type, project.jobNumber, project.memberCount !== undefined ? plural(project.memberCount, "member") : null]
                              .filter(Boolean)
                              .join(" · ")}
                          </p>
                        )}
                        {suggested && selected.has(candidate.projectId) && (
                          <Pill tone="accent" className="mt-0.5">
                            Suggested pilot
                          </Pill>
                        )}
                      </TD>
                      <TD>
                        {candidate.eligible ? (
                          <span className="inline-flex items-center gap-1.5">
                            <StatusIcon tone="good" label="Eligible" /> Eligible
                          </span>
                        ) : (
                          <span className="inline-flex items-start gap-1.5">
                            <StatusIcon tone={project ? "warn" : "bad"} label="Not eligible" />
                            <span className="text-[11px]">{candidate.reasons.join("; ")}</span>
                          </span>
                        )}
                      </TD>
                      <TD nowrap>
                        {project?.platform ? (
                          <Pill
                            tone={project.platform === "acc" ? "good" : "warn"}
                            title={project.platform === "acc" ? "Autodesk Construction Cloud" : "Not ACC: permission writes behave differently"}
                          >
                            {project.platform.toUpperCase()}
                          </Pill>
                        ) : (
                          <span className="text-adsk-gray">—</span>
                        )}
                      </TD>
                      <TD className="max-w-[16rem]">
                        {candidate.mine.length === 0 && candidate.other.length === 0 ? (
                          <span className="text-adsk-gray">None</span>
                        ) : (
                          <ul className="space-y-0.5">
                            {candidate.mine.map((placement) => (
                              <li key={`${placement.deployment.id}-${placement.waveIndex}`} className="flex flex-wrap items-center gap-1">
                                <TextLink
                                  href={`/deployments/${encodeURIComponent(placement.deployment.id)}?wave=${placement.waveIndex}`}
                                  className="whitespace-nowrap text-[11px]"
                                >
                                  {placement.deployment.id} · {placement.waveName}
                                </TextLink>
                                {placement.status && <StatusPill kind="project" value={placement.status} />}
                              </li>
                            ))}
                            {candidate.other.map((placement) => (
                              <li key={`${placement.deployment.id}-${placement.waveIndex}`} className="text-[11px] text-adsk-gray">
                                Also in{" "}
                                <TextLink href={`/deployments/${encodeURIComponent(placement.deployment.id)}`}>
                                  {placement.deployment.id}
                                </TextLink>{" "}
                                ({placement.deployment.packageId}, {placement.deployment.status})
                              </li>
                            ))}
                          </ul>
                        )}
                      </TD>
                      <TD className="min-w-[20rem]">
                        {check ? (
                          <DryCheckCell check={check} />
                        ) : project ? (
                          <button
                            type="submit"
                            name="check"
                            value={candidate.projectId}
                            className={buttonClass("secondary", "xs")}
                            title="Captures this project from Forma (read-only) and prechecks every change"
                          >
                            Dry check
                          </button>
                        ) : (
                          <span className="text-adsk-gray">—</span>
                        )}
                      </TD>
                    </TR>
                  );
                })}
              </TBody>
            </Table>
          </Card>

          <div className="mt-4 flex flex-wrap items-center gap-3">
            <button
              type="submit"
              formAction="/waves"
              disabled={!canPlan}
              className={buttonClass("primary", "md")}
              title={canPlan ? "Selected pilots become Stage 2 of the wave plan" : "Only approved packages without an open deployment can be planned"}
            >
              Plan release waves with the selected pilots
            </button>
            <span className="text-[11px] text-adsk-gray">
              Nothing is written yet. The wave planner builds Sandbox → Pilot → Wave 1 → Enterprise from these.
            </span>
          </div>
        </form>
      )}
    </>
  );
}

function DryCheckCell({ check }: { check: DryCheck }) {
  if (check.error) {
    return (
      <span className="inline-flex items-start gap-1.5 text-[11px]">
        <StatusIcon tone="bad" label="Dry check failed" />
        <span className="text-status-fail">Could not capture: {check.error}</span>
      </span>
    );
  }
  const total = check.wouldApply + check.alreadyInPlace + check.failures.length;
  return (
    <div className="space-y-1 text-[11px]">
      <p className="flex flex-wrap items-center gap-1.5">
        <StatusIcon tone={check.failures.length ? "warn" : "good"} label={check.failures.length ? "Would have exceptions" : "Clean"} />
        <span>
          {check.failures.length === 0
            ? `All ${total} changes can apply`
            : `${check.failures.length} of ${total} change${total === 1 ? "" : "s"} would fail`}
          {check.alreadyInPlace > 0 ? ` · ${check.alreadyInPlace} already in place` : ""}
        </span>
        <span className="text-adsk-gray">({formatDuration(check.durationMs)})</span>
      </p>
      {check.failures.length > 0 && (
        <ul className="space-y-0.5 pl-5">
          {check.failures.map((failure) => (
            <li key={failure.changeId}>
              <span className="text-adsk-black">{failure.label}</span>
              <span className="text-status-fail"> — {failure.reason}</span>
            </li>
          ))}
        </ul>
      )}
      {check.warnings.length > 0 && <p className="pl-5 text-adsk-gray">{check.warnings.join(" · ")}</p>}
    </div>
  );
}
