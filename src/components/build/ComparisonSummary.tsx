import { changeCounts } from "@/components/status";
import { Callout, DomainChips, Pill, SupportBadge, SupportLegend } from "@/components/ui";
import { DOMAIN_LABELS } from "@/lib/model/model";
import type { Change, ConfigModel } from "@/lib/model/types";

/** Keep the support mix visible even when the change list is filtered. */
export function ChangeSupportSummary({ changes }: { changes: Change[] }) {
  const counts = changeCounts(changes);
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-3 text-xs">
        <span className="flex items-center gap-1.5"><SupportBadge support="api" /><span>{counts.api}</span></span>
        <span className="flex items-center gap-1.5"><SupportBadge support="needs_validation" /><span>{counts.needsValidation}</span></span>
        <span className="flex items-center gap-1.5"><SupportBadge support="manual" /><span>{counts.manual}</span></span>
        {counts.highRisk > 0 && <Pill tone="warn">{counts.highRisk} high risk</Pill>}
        {counts.irreversible > 0 && <Pill>{counts.irreversible} not reversible</Pill>}
      </div>
      <SupportLegend />
    </div>
  );
}

/** A missing domain cannot establish that its configuration is unchanged. */
export function ComparisonCoverage({ before, after }: { before: ConfigModel; after: ConfigModel }) {
  const shared = before.domains.filter((domain) => after.domains.includes(domain));
  const unmatched = [...new Set([...before.domains, ...after.domains])].filter((domain) => !shared.includes(domain));
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-[11px] text-adsk-gray">Compared in both</span>
        {shared.length > 0 ? <DomainChips domains={shared} /> : <Pill tone="warn">No shared captured domains</Pill>}
      </div>
      {unmatched.length > 0 && (
        <Callout tone="warn" title="Some domains cannot be compared">
          {unmatched.map((domain) => DOMAIN_LABELS[domain]).join(", ")} were captured on only one side and are excluded from the diff.
        </Callout>
      )}
    </div>
  );
}
