import type { Change } from "@/lib/model/types";
import { changeCounts, groupChanges, plural } from "@/components/status";
import { Meter, Pill } from "@/components/ui";

/**
 * How a change list reads at a glance: "14 configuration changes", how much of
 * it Change Lab can write through APS versus what needs validation or an
 * administrator's hands, and the release-notes summary per group
 * ("Permissions: Architect gains Edit on …; Subcontractor loses Download on …").
 *
 * Server-compatible and stateless.
 */

export function changeHeading(count: number): string {
  return count === 1 ? "1 configuration change" : `${count.toLocaleString("en-US")} configuration changes`;
}

/** Support-level split as a meter plus the sentence an approver needs. */
export function SupportBreakdown({ changes, className = "" }: { changes: Change[]; className?: string }) {
  const counts = changeCounts(changes);
  if (counts.total === 0) return null;
  const parts: string[] = [];
  if (counts.api) parts.push(`${counts.api} written through the APS API and verified`);
  if (counts.needsValidation) parts.push(`${counts.needsValidation} need validation in a pilot first`);
  if (counts.manual) parts.push(`${plural(counts.manual, "manual step")} for an administrator (still verified)`);
  return (
    <div className={`space-y-1.5 ${className}`}>
      <Meter
        label="Support levels"
        height="md"
        total={counts.total}
        segments={[
          { value: counts.api, tone: "good", label: "API" },
          { value: counts.needsValidation, tone: "warn", label: "needs validation" },
          { value: counts.manual, tone: "default", label: "manual" },
        ]}
      />
      <p className="text-[11px] text-adsk-gray">{parts.join(" · ")}.</p>
      <div className="flex flex-wrap gap-1.5">
        <Pill tone="good" title="Added">+{counts.add} added</Pill>
        <Pill tone="info" title="Modified">~{counts.modify} modified</Pill>
        <Pill tone="bad" title="Removed">−{counts.remove} removed</Pill>
        {counts.highRisk > 0 && <Pill tone="bad">{counts.highRisk} high risk</Pill>}
        {counts.irreversible > 0 && (
          <Pill title="Change Lab cannot undo these automatically; a rollback lists them as blocked.">
            {counts.irreversible} not reversible
          </Pill>
        )}
      </div>
    </div>
  );
}

/**
 * Release notes: one line per group, labels joined by semicolons — the way an
 * administrator would announce the change.
 */
export function ChangeNarrative({ changes, maxPerGroup = 6 }: { changes: Change[]; maxPerGroup?: number }) {
  const groups = groupChanges(changes);
  if (groups.length === 0) return null;
  return (
    <dl className="space-y-1.5 text-xs">
      {groups.map((group) => {
        const shown = group.changes.slice(0, maxPerGroup);
        const more = group.changes.length - shown.length;
        return (
          <div key={group.group} className="flex flex-wrap gap-x-2">
            <dt className="font-legend text-adsk-black">
              {group.group} <span className="tnum font-normal text-adsk-gray">({group.changes.length})</span>:
            </dt>
            <dd className="min-w-0 flex-1 text-adsk-black">
              {shown.map((change) => change.label).join("; ")}
              {more > 0 && <span className="text-adsk-gray">; and {more} more</span>}
            </dd>
          </div>
        );
      })}
    </dl>
  );
}
