import Link from "next/link";
import type { LifecycleStage } from "@/lib/model/types";
import { LIFECYCLE_HINTS, LIFECYCLE_STAGES, formatCount } from "./status";

/**
 * Capture → Sandbox → Change → Test → Compare → Approve → Release → Verify.
 *
 * With `current`, earlier stages read as done and the current one carries the
 * yellow accent. `stages` adds counts and links per stage — HomeSummary.lifecycle
 * fits as-is. Server-compatible.
 */

export type LifecycleStageInfo = {
  stage: LifecycleStage;
  count?: number;
  /** Caption under the stage, e.g. "3 active sandboxes". */
  label?: string;
  href?: string;
};

export function LifecycleStepper({
  current,
  stages,
  showRollback = false,
  compact = false,
  label = "Change lifecycle",
}: {
  current?: LifecycleStage;
  stages?: LifecycleStageInfo[];
  /** Append the optional "→ Rollback" step (muted). */
  showRollback?: boolean;
  /** Numbers and names only. */
  compact?: boolean;
  label?: string;
}) {
  const byStage = new Map((stages ?? []).map((info) => [info.stage, info]));
  const currentIndex = current ? LIFECYCLE_STAGES.indexOf(current) : -1;

  return (
    <nav aria-label={label}>
      <ol className="flex flex-wrap items-start gap-y-3">
        {LIFECYCLE_STAGES.map((stage, index) => {
          const info = byStage.get(stage);
          const state = currentIndex < 0 ? "idle" : index < currentIndex ? "done" : index === currentIndex ? "current" : "upcoming";
          const circle =
            state === "current"
              ? "border-adsk-lightgray bg-adsk-yellow text-adsk-black"
              : state === "done"
                ? "border-adsk-black bg-adsk-black text-adsk-white"
                : state === "upcoming"
                  ? "border-adsk-lightgray bg-adsk-white text-adsk-gray"
                  : "border-adsk-lightgray bg-adsk-white text-adsk-black";
          const name = state === "upcoming" ? "text-adsk-gray" : "text-adsk-black";
          const content = (
            <span className="flex flex-col items-center gap-1 px-1 text-center">
              <span
                className={`tnum flex h-6 w-6 items-center justify-center rounded-full border font-legend text-[11px] ${circle}`}
                aria-hidden="true"
              >
                {state === "done" ? "✓" : index + 1}
              </span>
              <span className={`font-legend text-[11px] leading-tight ${name}`}>{stage}</span>
              {!compact && info && (info.count !== undefined || info.label) && (
                <span className="tnum max-w-[7rem] text-[10px] leading-tight text-adsk-gray">
                  {info.count !== undefined && <span className="text-adsk-black">{formatCount(info.count)} </span>}
                  {info.label}
                </span>
              )}
              {state !== "idle" && <span className="sr-only">({state})</span>}
            </span>
          );
          return (
            <li
              key={stage}
              className="flex items-start"
              aria-current={state === "current" ? "step" : undefined}
              title={LIFECYCLE_HINTS[stage]}
            >
              {index > 0 && <span aria-hidden="true" className="mt-3 h-px w-5 shrink-0 bg-adsk-lightgray sm:w-8" />}
              {info?.href ? (
                <Link href={info.href} className="rounded hover:bg-adsk-offwhite">
                  {content}
                </Link>
              ) : (
                content
              )}
            </li>
          );
        })}
        {showRollback && (
          <li className="flex items-start" title="Reverse a release where APS allows. Never universal.">
            <span aria-hidden="true" className="mt-3 h-px w-5 shrink-0 border-t border-dashed border-adsk-gray sm:w-8" />
            <span className="flex flex-col items-center gap-1 px-1 text-center">
              <span
                aria-hidden="true"
                className="flex h-6 w-6 items-center justify-center rounded-full border border-dashed border-adsk-gray text-[11px] text-adsk-gray"
              >
                ↺
              </span>
              <span className="font-legend text-[11px] leading-tight text-adsk-gray">Rollback</span>
            </span>
          </li>
        )}
      </ol>
    </nav>
  );
}
