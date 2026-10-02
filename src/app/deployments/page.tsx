import type { Metadata } from "next";
import { WorkspaceGate } from "@/components/Gate";
import { WaveTimeline, waveStages } from "@/components/WaveTimeline";
import { DeploymentPoller } from "@/components/operate/DeploymentPoller";
import { firstParam, hrefs, type SearchParams } from "@/components/operate/format";
import { Card, EmptyState, LinkButton, PageHeader, Pill, StatusPill, Tabs, TextLink, Time } from "@/components/ui";
import { statusLabel } from "@/components/status";
import { getRequestContext } from "@/lib/context";
import type { Deployment } from "@/lib/model/types";
import { deploymentGate, isDeploymentRunning, listDeployments, openIssues } from "@/lib/services/deployments";

export const metadata: Metadata = { title: "Deployment monitor" };

const ACTIVE = new Set<Deployment["status"]>(["planned", "running", "paused"]);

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

function startedAt(deployment: Deployment): string | undefined {
  return deployment.waves
    .map((wave) => wave.startedAt)
    .filter((value): value is string => Boolean(value))
    .sort()[0];
}

export default async function DeploymentsPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const { ctx, configProblems } = await getRequestContext();
  if (!ctx) return <WorkspaceGate configProblems={configProblems} />;
  const query = await searchParams;

  const deployments = listDeployments(ctx);
  const active = deployments.filter((deployment) => ACTIVE.has(deployment.status));
  const finished = deployments.filter((deployment) => !ACTIVE.has(deployment.status));
  const requested = firstParam(query.tab);
  const tab = requested === "finished" || requested === "all" || requested === "active" ? requested : active.length > 0 ? "active" : "all";
  const shown = tab === "active" ? active : tab === "finished" ? finished : deployments;
  const running = deployments.filter((deployment) => isDeploymentRunning(ctx, deployment.id)).map((deployment) => deployment.id);

  return (
    <>
      <PageHeader
        title="Deployment monitor"
        subtitle="Every rollout of an approved package, wave by wave. A project counts as verified only after Change Lab reads it back — an API 200 is not enough."
        actions={
          <>
            {running.length > 0 && <DeploymentPoller ids={running} />}
            <LinkButton href="/waves" variant="primary">
              Plan a deployment
            </LinkButton>
          </>
        }
      />

      {deployments.length === 0 ? (
        <EmptyState
          title="No deployments yet."
          action={
            <>
              <LinkButton href="/packages" variant="primary">
                Change packages
              </LinkButton>
              <LinkButton href="/waves">Release waves</LinkButton>
            </>
          }
        >
          A deployment starts from an approved change package: plan its waves (sandbox, pilot projects, wave 1,
          enterprise rollout) on Release waves, then promote each wave from here.
        </EmptyState>
      ) : (
        <>
          <Tabs
            active={tab}
            label="Deployment filter"
            tabs={[
              { id: "active", label: "Active", count: active.length },
              { id: "finished", label: "Finished", count: finished.length },
              { id: "all", label: "All", count: deployments.length },
            ]}
          />
          {shown.length === 0 ? (
            <EmptyState title={tab === "active" ? "Nothing is rolling out right now." : "No finished deployments yet."}>
              {tab === "active" ? "Finished deployments are under the Finished tab." : "Active deployments are under the Active tab."}
            </EmptyState>
          ) : (
            <div className="space-y-4">
              {shown.map((deployment) => {
                const gate = deploymentGate(deployment);
                const open = deployment.waves.reduce((sum, wave) => sum + openIssues(wave), 0);
                const stages = waveStages(deployment);
                // Held at the gate: the next wave reads "Paused", as the release team says it.
                if (deployment.status === "paused" && gate.nextWaveIndex !== null && stages[gate.nextWaveIndex]?.status === "pending") {
                  stages[gate.nextWaveIndex] = { ...stages[gate.nextWaveIndex], status: "paused" };
                }
                return (
                  <Card
                    key={deployment.id}
                    title={
                      <TextLink href={hrefs.deployment(deployment.id)} className="text-adsk-black">
                        {deployment.id} · {deployment.packageTitle}
                      </TextLink>
                    }
                    subtitle={gate.message}
                    action={
                      <>
                        <StatusPill kind="deployment" value={deployment.status} />
                        {GATE_LABEL[gate.state] !== statusLabel("deployment", deployment.status) && (
                          <Pill tone={gate.state === "awaiting_promotion" ? "warn" : gate.state === "running" ? "info" : "default"}>
                            {GATE_LABEL[gate.state]}
                          </Pill>
                        )}
                        <LinkButton href={hrefs.deployment(deployment.id)} size="sm" variant={ACTIVE.has(deployment.status) ? "primary" : "secondary"}>
                          Open monitor
                        </LinkButton>
                      </>
                    }
                    footer={
                      <span className="flex flex-wrap gap-x-5 gap-y-1">
                        <span>
                          Package <TextLink href={hrefs.pkg(deployment.packageId)}>{deployment.packageId}</TextLink>
                        </span>
                        <span>
                          Planned by {deployment.createdBy} <Time value={deployment.createdAt} mode="relative" />
                        </span>
                        <span>
                          Started <Time value={startedAt(deployment)} />
                        </span>
                        <span>
                          Completed <Time value={deployment.completedAt} />
                        </span>
                        {open > 0 && (
                          <span className="text-adsk-black">
                            {open} open exception{open === 1 ? "" : "s"} or failure{open === 1 ? "" : "s"}
                          </span>
                        )}
                      </span>
                    }
                  >
                    <WaveTimeline
                      stages={stages}
                      compact
                      waveHref={(_, position) => `${hrefs.deployment(deployment.id)}?wave=${position}`}
                    />
                  </Card>
                );
              })}
            </div>
          )}
        </>
      )}
    </>
  );
}
