import type { ApplyResult, Change, VerificationCheck } from "@/lib/model/types";
import type { Tone } from "@/components/status";
import { EmptyState, Mono, StatusIcon, StatusPill, SupportBadge, TBody, TD, TH, THead, TR, Table } from "@/components/ui";

/**
 * Per-change evidence for one project: what Change Lab sent (apply status,
 * the hub's answer, the exact request line) next to what it read back
 * (expected vs actual). A write only counts once the read-back matches.
 *
 * `layout="table"` for full-width sections (rollback results); `"list"` for
 * narrow places such as a disclosure inside a results-table cell.
 *
 * Server-compatible.
 */

type Row = {
  id: string;
  label: string;
  change?: Change;
  applied?: ApplyResult;
  check?: VerificationCheck;
  manualPending: boolean;
  tone?: Tone;
};

function rows(changes: Change[] | undefined, apply: ApplyResult[], verification: VerificationCheck[]): Row[] {
  const byChange = new Map((changes ?? []).map((change) => [change.id, change]));
  const applyById = new Map(apply.map((item) => [item.changeId, item]));
  const checkById = new Map(verification.map((check) => [check.changeId, check]));
  const seen = new Set<string>();
  const out: Row[] = [];
  for (const id of [...(changes ?? []).map((change) => change.id), ...apply.map((a) => a.changeId), ...verification.map((c) => c.changeId)]) {
    if (seen.has(id)) continue;
    seen.add(id);
    const applied = applyById.get(id);
    const check = checkById.get(id);
    if (!applied && !check) continue;
    const change = byChange.get(id);
    const manualPending = applied?.status === "manual" && !check?.ok;
    const tone: Tone | undefined =
      check && !check.ok ? (manualPending ? "warn" : "bad") : applied?.status === "failed" ? "bad" : undefined;
    out.push({ id, label: change?.label ?? applied?.label ?? check?.label ?? id, change, applied, check, manualPending, tone });
  }
  return out;
}

function ApplyPart({ row }: { row: Row }) {
  const { applied, manualPending } = row;
  if (!applied) return <span className="text-[11px] text-adsk-gray">Not attempted</span>;
  return (
    <div className="space-y-0.5">
      <span className="flex flex-wrap items-center gap-1.5">
        <StatusPill kind="apply" value={applied.status} />
        {manualPending && <span className="font-legend text-[11px] text-adsk-black">Manual step pending</span>}
      </span>
      {applied.message && <p className={`text-[11px] ${manualPending ? "text-adsk-black" : "text-adsk-gray"}`}>{applied.message}</p>}
      {applied.request && (
        <Mono muted className="block break-all text-[10px]">
          {applied.request}
        </Mono>
      )}
    </div>
  );
}

function ReadBackPart({ row }: { row: Row }) {
  const { check, manualPending } = row;
  if (!check) return <span className="text-[11px] text-adsk-gray">Not read back</span>;
  return (
    <span className="flex items-start gap-1.5">
      <StatusIcon tone={check.ok ? "good" : manualPending ? "warn" : "bad"} label={check.ok ? "Matches" : "Mismatch"} />
      <span className="text-[11px] text-adsk-gray">
        expected <span className="font-mono text-adsk-black">{check.expected}</span> · actual{" "}
        <span className={`font-mono ${check.ok ? "text-adsk-black" : "text-status-fail"}`}>{check.actual}</span>
      </span>
    </span>
  );
}

const ROW_TINT: Partial<Record<Tone, string>> = { bad: "bg-status-fail/5", warn: "bg-status-warn/10" };

export function ChangeEvidence({
  changes,
  apply,
  verification,
  layout = "table",
  emptyLabel = "Nothing was attempted on this project.",
}: {
  /** The package (or inverse) changes, for labels and the honest support level. */
  changes?: Change[];
  apply: ApplyResult[];
  verification: VerificationCheck[];
  layout?: "table" | "list";
  emptyLabel?: string;
}) {
  const list = rows(changes, apply, verification);
  if (list.length === 0) return <EmptyState title={emptyLabel} />;

  if (layout === "list") {
    return (
      <ul className="divide-y divide-adsk-offwhite rounded border border-adsk-lightgray bg-adsk-white">
        {list.map((row) => (
          <li key={row.id} className={`space-y-1 px-2 py-1.5 ${row.tone ? ROW_TINT[row.tone] ?? "" : ""}`}>
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[11px] text-adsk-black">{row.label}</span>
              {row.change && <SupportBadge support={row.change.support} />}
            </div>
            <ApplyPart row={row} />
            <ReadBackPart row={row} />
          </li>
        ))}
      </ul>
    );
  }

  return (
    // "relative" keeps any absolutely positioned sr-only text inside the scroll box.
    <Table caption="Apply and verification per change" minWidth="52rem" className="relative">
      <THead>
        <TH>Change</TH>
        <TH>Apply</TH>
        <TH>Read back</TH>
      </THead>
      <TBody>
        {list.map((row) => (
          <TR key={row.id} tone={row.tone}>
            <TD className="min-w-[16rem] max-w-[24rem]">
              <span className="text-adsk-black">{row.label}</span>
              {row.change && (
                <span className="mt-0.5 flex flex-wrap items-center gap-1">
                  <SupportBadge support={row.change.support} />
                </span>
              )}
            </TD>
            <TD className="min-w-[16rem] max-w-[28rem]">
              <ApplyPart row={row} />
            </TD>
            <TD className="min-w-[12rem]">
              <ReadBackPart row={row} />
            </TD>
          </TR>
        ))}
      </TBody>
    </Table>
  );
}

/** Verification checks only (validation re-checks): expected vs actual, mismatches first. */
export function CheckList({ checks, emptyLabel = "No checks." }: { checks: VerificationCheck[]; emptyLabel?: string }) {
  if (checks.length === 0) return <p className="text-[11px] text-adsk-gray">{emptyLabel}</p>;
  const sorted = [...checks].sort((a, b) => Number(a.ok) - Number(b.ok));
  return (
    <ul className="space-y-1">
      {sorted.map((check) => (
        <li key={check.changeId} className="flex items-start gap-1.5 text-[11px]">
          <StatusIcon tone={check.ok ? "good" : "bad"} label={check.ok ? "Matches" : "Mismatch"} />
          <span>
            <span className="text-adsk-black">{check.label}</span>
            <span className="block text-adsk-gray">
              expected <span className="font-mono text-adsk-black">{check.expected}</span> · actual{" "}
              <span className={`font-mono ${check.ok ? "text-adsk-black" : "text-status-fail"}`}>{check.actual}</span>
            </span>
          </span>
        </li>
      ))}
    </ul>
  );
}
