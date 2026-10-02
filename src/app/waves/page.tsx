import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { WorkspaceGate } from "@/components/Gate";
import { LifecycleStepper } from "@/components/LifecycleStepper";
import { DeploymentPlans } from "@/components/release/DeploymentPlans";
import { WavePlanner, type PlannerProject, type WaveAssignment } from "@/components/release/WavePlanner";
import { firstParam, isOpenDeployment, listParam, query, type SearchParams } from "@/components/release/params";
import { plural } from "@/components/status";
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
import { listDeployments } from "@/lib/services/deployments";
import { getPackage, listPackages } from "@/lib/services/packages";
import { getSandbox } from "@/lib/services/sandboxes";
import { getSettings } from "@/lib/services/settings";
import type { ProjectSummary } from "@/lib/sources/types";
import { dryCheckProject, type DryCheck } from "../pilots/dry-check";
import { planDeploymentAction } from "./actions";

export const metadata: Metadata = { title: "Release waves" };

const SUBTITLE =
  "Rather than pushing a change to every project at once: sandbox, then a couple of pilots, then a selected wave, then everything else — re-verified and re-tested after each stage.";

const DEFAULT_WAVE_SIZE = 20;

export default async function WavesPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const { ctx, configProblems, workspace } = await getRequestContext();
  if (!ctx) return <WorkspaceGate configProblems={configProblems} />;
  const params = await searchParams;
  const packageId = firstParam(params, "package");
  const deployments = listDeployments(ctx);
  const settings = getSettings(ctx);

  // ---- Overview: packages to plan, existing plans --------------------------
  if (!packageId) {
    const packages = listPackages(ctx);
    const ready = packages.filter(
      (pkg) =>
        pkg.status === "approved" ||
        (pkg.status === "deploying" && !deployments.some((deployment) => deployment.packageId === pkg.id && isOpenDeployment(deployment))),
    );
    return (
      <>
        <PageHeader title="Release waves" subtitle={SUBTITLE} actions={<LinkButton href="/deployments">Deployment monitor</LinkButton>} />
        <div className="mb-4">
          <LifecycleStepper current="Release" compact />
        </div>
        <Card title="Approved packages ready to plan" subtitle="Choose pilots first, or go straight to the planner." flush className="mb-4">
          {ready.length === 0 ? (
            <div className="p-4">
              <EmptyState
                title="No approved package is waiting for a plan."
                action={
                  <LinkButton href="/approvals" variant="primary">
                    Go to approvals
                  </LinkButton>
                }
              >
                Packages appear here once approved. A package with an open deployment is planned already — follow it in the
                deployment monitor.
              </EmptyState>
            </div>
          ) : (
            <Table caption="Packages ready to plan" minWidth="48rem">
              <THead>
                <TH>Package</TH>
                <TH>Status</TH>
                <TH align="right">Targets</TH>
                <TH>Approved</TH>
                <TH>
                  <span className="sr-only">Actions</span>
                </TH>
              </THead>
              <TBody>
                {ready.map((pkg) => (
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
                    <TD nowrap>
                      <span className="flex gap-2">
                        <LinkButton href={`/pilots?package=${encodeURIComponent(pkg.id)}`} size="xs">
                          Choose pilots
                        </LinkButton>
                        <LinkButton href={`/waves?package=${encodeURIComponent(pkg.id)}`} size="xs" variant="primary">
                          Plan waves
                        </LinkButton>
                      </span>
                    </TD>
                  </TR>
                ))}
              </TBody>
            </Table>
          )}
        </Card>
        <Card title="Wave plans" subtitle="Every deployment's stages, newest first. Open one to promote, accept exceptions or retry.">
          <DeploymentPlans deployments={deployments} showPackage emptyLabel="No deployments planned yet." />
        </Card>
      </>
    );
  }

  // ---- Planner for one package ---------------------------------------------
  const pkg = getPackage(ctx, packageId);
  if (!pkg) notFound();
  const pkgDeployments = deployments.filter((deployment) => deployment.packageId === pkg.id);
  const openDeployment = pkgDeployments.find(isOpenDeployment);
  const pilots = listParam(params, "pilots");
  const sandbox = getSandbox(ctx, pkg.sandboxId);

  let hub = new Map<string, ProjectSummary>();
  let projectsError: string | undefined;
  try {
    hub = new Map((await ctx.source.listProjects({ includeTemplates: true })).map((project) => [project.id, project]));
  } catch (error) {
    projectsError = error instanceof Error ? error.message : String(error);
  }

  // Candidates: the package's targets (plus any pilot picked outside them).
  const usingHub = pkg.deploymentTargets.length === 0;
  const candidateIds = usingHub
    ? [...hub.values()]
        .filter((project) => project.classification !== "template" && !project.isSandbox && (project.status ?? "active") === "active")
        .map((project) => project.id)
    : [...pkg.deploymentTargets];
  for (const id of pilots) if (!candidateIds.includes(id)) candidateIds.unshift(id);

  // Earlier deployments of this package: projects already verified there are left out by default.
  const verifiedIn = new Map<string, string>();
  for (const deployment of pkgDeployments) {
    for (const wave of deployment.waves) {
      for (const result of wave.results) {
        if (result.status === "verified" || result.acceptance) verifiedIn.set(result.projectId, deployment.id);
      }
    }
  }

  // Demo only: rehearse every candidate (cheap) so known exceptions show before planning.
  const checks: Map<string, DryCheck> =
    workspace === "demo" && !openDeployment
      ? new Map((await Promise.all(candidateIds.map((id) => dryCheckProject(ctx, id, pkg.changes)))).map((check) => [check.projectId, check]))
      : new Map();

  const initial: Record<string, WaveAssignment> = {};
  const projects: PlannerProject[] = [];
  let placed = 0;
  for (const id of candidateIds) {
    const project = hub.get(id);
    const notes: string[] = [];
    let warn = false;
    let eligible = true;
    if (!project) {
      notes.push(projectsError ? "Project list unavailable" : "Not found in the hub");
      eligible = false;
      warn = true;
    } else {
      if (project.status && project.status !== "active") {
        notes.push(`Project is ${project.status}`);
        eligible = false;
        warn = true;
      }
      if (project.classification === "template") {
        notes.push("Template project");
        eligible = false;
      }
      if (project.platform && project.platform !== "acc") {
        notes.push(`${project.platform.toUpperCase()} project`);
        warn = true;
      }
    }
    const earlier = verifiedIn.get(id);
    if (earlier) {
      notes.push(`Already verified in ${earlier}`);
      eligible = false;
    }
    const check = checks.get(id);
    if (check?.error) {
      notes.push(`Dry check failed: ${check.error}`);
      warn = true;
    } else if (check && check.failures.length > 0) {
      notes.push(
        `Dry check: ${plural(check.failures.length, "change")} would fail (${check.failures.map((failure) => failure.reason).join("; ")}) — expect an exception`,
      );
      warn = true;
    }
    if (pilots.includes(id)) initial[id] = project ? "pilot" : "exclude";
    else if (!eligible) initial[id] = "exclude";
    else initial[id] = placed++ < DEFAULT_WAVE_SIZE ? "wave" : "enterprise";
    projects.push({ id, name: project?.name ?? id, type: project?.type, notes, warn });
  }

  const deployable = pkg.status === "approved" || (pkg.status === "deploying" && !openDeployment);
  const disabledReason = openDeployment
    ? `${pkg.id} already has an open deployment, ${openDeployment.id}.`
    : !deployable
      ? `${pkg.id} is ${pkg.status.replace("_", " ")}; only approved packages can be planned.`
      : undefined;

  const validationCount = pkg.validationTestIds.length;
  const sandboxStage =
    sandbox?.kind === "project" && sandbox.sandboxProjectId
      ? {
          title: "Sandbox",
          detail: `Applies the package to sandbox project ${sandbox.sandboxProjectName ?? sandbox.sandboxProjectId}, verifies it and runs ${plural(validationCount, "validation test")}.`,
        }
      : {
          title: "Sandbox",
          detail: `Re-runs ${plural(validationCount, "validation test")} on the sandbox model and confirms the package still matches the sandbox diff. No projects are written.`,
        };

  return (
    <>
      <PageHeader
        title={`Release waves for ${pkg.id}`}
        subtitle={SUBTITLE}
        breadcrumbs={[
          { label: "Release waves", href: "/waves" },
          { label: pkg.id, href: `/packages/${encodeURIComponent(pkg.id)}` },
          { label: "Plan" },
        ]}
        meta={
          <>
            <StatusPill kind="package" value={pkg.status} />
            <Pill>{pkg.title}</Pill>
            <Pill>{plural(pkg.changes.length, "change")}</Pill>
            <Pill>{plural(pilots.length, "pilot")}</Pill>
          </>
        }
        actions={
          <LinkButton href={`/pilots${query({ package: pkg.id, pilots })}`}>{pilots.length ? "Change pilots" : "Choose pilots"}</LinkButton>
        }
      />
      <div className="mb-4">
        <LifecycleStepper current="Release" compact />
      </div>

      <div className="mb-4 space-y-2">
        {openDeployment && (
          <Callout tone="info" title={`${pkg.id} is already deploying in ${openDeployment.id}`}>
            A package has one open deployment at a time. Promote waves, accept exceptions or retry projects in the{" "}
            <TextLink href={`/deployments/${encodeURIComponent(openDeployment.id)}`}>deployment monitor</TextLink>; cancel it
            there to plan a new one.
          </Callout>
        )}
        {!openDeployment && !deployable && (
          <Callout tone="warn" title={`${pkg.id} isn't approved`}>
            Only approved packages can be planned.{" "}
            <TextLink href={pkg.status === "in_review" ? "/approvals" : `/packages/${encodeURIComponent(pkg.id)}`}>
              {pkg.status === "in_review" ? "Review it in the approval queue" : "Open the package"}
            </TextLink>
            .
          </Callout>
        )}
        {deployable && !openDeployment && pilots.length === 0 && (
          <Callout tone="warn" title="No pilot projects chosen">
            Without pilots the first real projects written are the whole of Wave 1.{" "}
            <TextLink href={`/pilots?package=${encodeURIComponent(pkg.id)}`}>Choose pilot projects</TextLink>, or put a couple
            of projects in the pilot stage below.
          </Callout>
        )}
        {usingHub && (
          <Callout tone="info">
            {pkg.id} has no deployment targets, so every active production project in the hub is listed.
          </Callout>
        )}
        {projectsError && (
          <Callout tone="warn" title="The hub's project list could not be read">
            {projectsError}
          </Callout>
        )}
        {workspace === "demo" && checks.size > 0 && (
          <p className="text-[11px] text-adsk-gray">
            Demo hub: each candidate was dry-checked on this page load; projects where a change would fail are tinted and
            will become exceptions if deployed.
          </p>
        )}
      </div>

      {openDeployment ? (
        <Card title={`${openDeployment.id} wave plan`}>
          <DeploymentPlans deployments={[openDeployment]} />
        </Card>
      ) : (
        <Card
          title="Plan"
          subtitle={`Defaults: chosen pilots in Stage 2, the next ${DEFAULT_WAVE_SIZE} eligible targets in Wave 1, the rest in the enterprise rollout. Policy defaults come from Settings.`}
        >
          <WavePlanner
            packageId={pkg.id}
            action={planDeploymentAction}
            manualPromotionRequired={workspace === "live"}
            projects={projects}
            initial={initial}
            maxProjectsPerWave={settings.maxProjectsPerWave}
            policy={{ maxExceptionsPerWave: settings.maxExceptionsPerWave, haltOnFailure: true, requireManualPromotion: true }}
            sandboxStage={sandboxStage}
            defaultWaveSize={DEFAULT_WAVE_SIZE}
            disabledReason={disabledReason}
          />
        </Card>
      )}

      {pkgDeployments.filter((deployment) => deployment !== openDeployment).length > 0 && (
        <Card title={`Earlier deployments of ${pkg.id}`} className="mt-4">
          <DeploymentPlans deployments={pkgDeployments.filter((deployment) => deployment !== openDeployment)} />
        </Card>
      )}
    </>
  );
}
