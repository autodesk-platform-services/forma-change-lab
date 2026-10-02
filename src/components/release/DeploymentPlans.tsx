import type { Deployment } from "@/lib/model/types";
import { WaveTimeline } from "@/components/WaveTimeline";
import { plural, statusMeta } from "@/components/status";
import { EmptyState, Pill, StatusPill, TextLink, Time } from "@/components/ui";

/**
 * Existing deployments as compact wave chains, each linking to its monitor.
 * Server-compatible. Used by the package page and the wave planner.
 */
export function DeploymentPlans({
  deployments,
  emptyLabel = "No deployments yet.",
  showPackage = false,
}: {
  deployments: Deployment[];
  emptyLabel?: string;
  /** Show which package each deployment rolls out (the wave planner's overview). */
  showPackage?: boolean;
}) {
  if (deployments.length === 0) return <EmptyState title={emptyLabel} />;
  return (
    <ul className="space-y-3">
      {deployments.map((deployment) => {
        const href = `/deployments/${encodeURIComponent(deployment.id)}`;
        const projects = deployment.waves.reduce((sum, wave) => sum + wave.projectIds.length, 0);
        const policy = deployment.policy;
        return (
          <li key={deployment.id} className="rounded-lg border border-adsk-lightgray bg-adsk-white p-3">
            <div className="mb-2 flex flex-wrap items-center gap-2">
              <TextLink href={href} className="font-legend text-xs">
                {deployment.id}
              </TextLink>
              <StatusPill kind="deployment" value={deployment.status} />
              {showPackage && (
                <span className="text-xs text-adsk-black">
                  <TextLink href={`/packages/${encodeURIComponent(deployment.packageId)}`}>{deployment.packageId}</TextLink>{" "}
                  {deployment.packageTitle}
                </span>
              )}
              <span className="text-[11px] text-adsk-gray">
                {plural(deployment.waves.length, "wave")} · {plural(projects, "project")} · planned{" "}
                <Time value={deployment.createdAt} mode="relative" /> by {deployment.createdBy}
              </span>
              <span className="ml-auto flex flex-wrap gap-1">
                <Pill title="The rollout pauses when a wave has more open exceptions than this.">
                  ≤ {policy.maxExceptionsPerWave} exception{policy.maxExceptionsPerWave === 1 ? "" : "s"} per wave
                </Pill>
                {policy.haltOnFailure && <Pill title="A wave stops at the first failed project.">Halt on failure</Pill>}
                {policy.requireManualPromotion && <Pill title="Each wave after the first is started by a person.">Manual promotion</Pill>}
              </span>
            </div>
            {deployment.pause && (
              <p className="mb-2 text-[11px] text-adsk-black">
                <span className="font-medium">{statusMeta("deployment", "paused").label}:</span> {deployment.pause.message}
              </p>
            )}
            <WaveTimeline deployment={deployment} compact waveHref={(_, position) => `${href}?wave=${position}`} />
          </li>
        );
      })}
    </ul>
  );
}
