import { modelStats } from "@/lib/model/model";
import type { ConfigModel, Domain, ModelStats } from "@/lib/model/types";
import { MODEL_STAT_FIELDS, formatCount, formatDateTime } from "./status";
import { Callout, DomainChips } from "./ui";

/**
 * Compact picture of a captured configuration: counts per entity, the
 * domains that were captured, and capture warnings. A count whose domain was
 * not captured shows "—", never 0 — absent is "not captured", not "empty".
 *
 * Pass a ConfigModel, or stats + domains (+ warnings) from a Snapshot.
 * Server-compatible.
 */
export function ModelSummary({
  model,
  stats,
  domains,
  warnings,
  compact = false,
  showDomains = true,
  showMissingDomains = false,
}: {
  model?: ConfigModel;
  stats?: ModelStats;
  domains?: Domain[];
  warnings?: string[];
  /** Fewer, smaller tiles; no capture time. */
  compact?: boolean;
  showDomains?: boolean;
  /** List uncaptured domains as muted chips. */
  showMissingDomains?: boolean;
}) {
  const resolvedStats = stats ?? (model ? modelStats(model) : null);
  const resolvedDomains = domains ?? model?.domains ?? [];
  const resolvedWarnings = warnings ?? model?.warnings ?? [];
  const captured = new Set(resolvedDomains);

  return (
    <div className="space-y-3">
      {resolvedStats && (
        <dl
          className={`grid gap-2 ${
            compact ? "grid-cols-3 sm:grid-cols-4 lg:grid-cols-6" : "grid-cols-2 sm:grid-cols-3 lg:grid-cols-6"
          }`}
        >
          {MODEL_STAT_FIELDS.map((field) => {
            const isCaptured = field.domains.some((domain) => captured.has(domain));
            const value = resolvedStats[field.key];
            return (
              <div
                key={field.key}
                className={`rounded border border-adsk-lightgray bg-adsk-white ${compact ? "px-2 py-1.5" : "px-3 py-2"}`}
              >
                <dt className="truncate text-[10px] font-medium uppercase tracking-wide text-adsk-gray" title={field.label}>
                  {field.label}
                </dt>
                <dd
                  className={`tnum font-semibold ${compact ? "text-sm" : "text-lg"} ${isCaptured ? "text-adsk-black" : "text-adsk-gray"}`}
                  title={isCaptured ? undefined : "Not captured"}
                >
                  {isCaptured ? formatCount(value) : "—"}
                  {!isCaptured && <span className="sr-only">not captured</span>}
                </dd>
              </div>
            );
          })}
        </dl>
      )}

      {showDomains && (
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-legend text-[10px] uppercase tracking-wide text-adsk-gray">Captured</span>
          <DomainChips domains={resolvedDomains} showMissing={showMissingDomains} />
        </div>
      )}

      {!compact && model?.capturedAt && (
        <p className="text-[11px] text-adsk-gray">
          Captured {formatDateTime(model.capturedAt)}
          {model.source.projectName ? ` from ${model.source.projectName}` : ""}
        </p>
      )}

      {resolvedWarnings.length > 0 && (
        <Callout tone="warn" title={`${resolvedWarnings.length} capture warning${resolvedWarnings.length === 1 ? "" : "s"}`}>
          <ul className="list-disc space-y-0.5 pl-4">
            {resolvedWarnings.map((warning, index) => (
              <li key={index}>{warning}</li>
            ))}
          </ul>
        </Callout>
      )}
    </div>
  );
}
