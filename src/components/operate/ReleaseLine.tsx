import { Fragment } from "react";
import type { WaveStage } from "@/components/WaveTimeline";
import { statusMeta, type Tone } from "@/components/status";
import { StatusIcon } from "@/components/ui";

/**
 * The deployment in one line, the way an administrator reports it:
 * "Deployment CP-0024 — Sandbox ✓ passed — Pilot projects ✓ 2/2 verified —
 * Wave 1 ✓ 19 verified / ! 1 exception — Enterprise rollout paused".
 *
 * Server-compatible.
 */

type Part = { tone: Tone; text: string };

function stageParts(stage: WaveStage): Part[] {
  const meta = statusMeta("wave", stage.status);
  if (stage.status === "pending" || stage.status === "paused" || stage.status === "skipped" || stage.status === "running") {
    if (stage.verified + stage.exceptions + stage.failed === 0) return [{ tone: meta.tone, text: meta.label.toLowerCase() }];
  }
  // The sandbox check is one result: passed or not.
  if (stage.kind === "sandbox" && stage.total <= 1) {
    return [{ tone: meta.tone, text: meta.label.toLowerCase() }];
  }
  const parts: Part[] = [{ tone: stage.verified > 0 ? "good" : "default", text: `${stage.verified}/${stage.total} verified` }];
  if (stage.exceptions > 0) parts.push({ tone: "warn", text: `${stage.exceptions} exception${stage.exceptions === 1 ? "" : "s"}` });
  if (stage.failed > 0) parts.push({ tone: "bad", text: `${stage.failed} failed` });
  if (stage.status === "running") parts.push({ tone: "info", text: "running" });
  if (stage.status === "paused") parts.push({ tone: "warn", text: "paused" });
  if (stage.status === "rolled_back") parts.push({ tone: "warn", text: "rolled back" });
  return parts;
}

export function ReleaseLine({ packageId, stages }: { packageId: string; stages: WaveStage[] }) {
  return (
    <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-adsk-black" aria-label="Deployment summary">
      <span>
        Deployment <strong className="font-legend">{packageId}</strong>
      </span>
      {stages.map((stage, position) => (
        <Fragment key={`${stage.name}-${position}`}>
          <span aria-hidden="true" className="text-adsk-gray">
            —
          </span>
          <span className="inline-flex flex-wrap items-center gap-1">
            <span className="font-legend">{stage.name}</span>
            {stageParts(stage).map((part, index) => (
              <span key={index} className="inline-flex items-center gap-1">
                {index > 0 && <span className="text-adsk-gray">/</span>}
                <StatusIcon tone={part.tone} label={part.text} />
                <span className="tnum">{part.text}</span>
              </span>
            ))}
          </span>
        </Fragment>
      ))}
    </p>
  );
}
