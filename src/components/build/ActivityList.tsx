import Link from "next/link";
import type { ReleaseHistoryEntry } from "@/lib/model/types";
import { HISTORY_KIND_LABELS, historyTone } from "@/components/status";
import { EmptyState, StatusDot, Time } from "@/components/ui";

/**
 * Release-history entries as a dense timeline (home page, sandbox overview).
 * Relative times read the clock, so this is for server components only.
 */
export function ActivityList({
  entries,
  emptyLabel = "No activity yet.",
  emptyHint,
}: {
  entries: ReleaseHistoryEntry[];
  emptyLabel?: string;
  emptyHint?: string;
}) {
  if (entries.length === 0) {
    return (
      <div className="p-4">
        <EmptyState title={emptyLabel}>{emptyHint}</EmptyState>
      </div>
    );
  }
  return (
    <ol className="divide-y divide-adsk-offwhite">
      {entries.map((entry, index) => (
        <li key={`${entry.at}-${index}`} className="flex items-start gap-2.5 px-4 py-2">
          <span className="mt-1.5">
            <StatusDot tone={historyTone(entry.tone)} label={entry.tone && entry.tone !== "default" ? entry.tone : undefined} />
          </span>
          <div className="min-w-0 flex-1">
            <p className="text-xs text-adsk-black">
              {entry.href ? (
                <Link href={entry.href} className="hover:underline">
                  {entry.title}
                </Link>
              ) : (
                entry.title
              )}
            </p>
            <p className="mt-0.5 truncate text-[11px] text-adsk-gray" title={entry.detail}>
              <span className="font-legend uppercase tracking-wide text-[10px]">{HISTORY_KIND_LABELS[entry.kind] ?? entry.kind}</span>
              {entry.detail ? ` · ${entry.detail}` : ""}
              {entry.actor ? ` · ${entry.actor}` : ""}
            </p>
          </div>
          <span className="shrink-0 pt-0.5 text-[11px] text-adsk-gray">
            <Time value={entry.at} mode="relative" />
          </span>
        </li>
      ))}
    </ol>
  );
}
