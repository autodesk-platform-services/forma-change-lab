import type { Change } from "@/lib/model/types";
import { changeFieldRows, groupChanges, statusMeta } from "./status";
import { Disclosure, EmptyState, Pill, RiskBadge, SupportBadge } from "./ui";

/**
 * A change list grouped the way a reviewer reads release notes: Permissions,
 * Reviews, Submittals… each with its count, then one row per change with its
 * operation, label, honest support level and risk, and an expandable
 * before/after table.
 *
 * Server-compatible and stateless. With `selectable`, every row carries a
 * checkbox named `name` whose value is the change id, so a plain
 * <form action={…}> receives formData.getAll(name) — no client state.
 */

export type DiffListProps = {
  changes: Change[];
  /** Render a checkbox per change (inside your own <form>). */
  selectable?: boolean;
  /** Initially checked ids. Omitted ⇒ every change starts checked. */
  selectedIds?: string[];
  /** Checkbox field name. Default "changeIds". */
  name?: string;
  /** One line per change: no keys, no before/after tables. */
  compact?: boolean;
  emptyLabel?: string;
  /** Ids rendered but not selectable (e.g. already packaged elsewhere). */
  disabledIds?: string[];
  /** Expand every before/after table. */
  expanded?: boolean;
};

const OP_GLYPH: Record<Change["op"], string> = { add: "+", remove: "−", modify: "~" };

const OP_CLASS: Record<Change["op"], string> = {
  add: "border-status-pass bg-status-pass/20 text-adsk-black",
  remove: "border-status-fail bg-status-fail/10 text-status-fail",
  modify: "border-status-info/60 bg-status-info/10 text-adsk-link",
};

/** The +, −, ~ square for a change operation. */
export function ChangeOpIcon({ op }: { op: Change["op"] }) {
  const label = statusMeta("op", op).label;
  return (
    <span
      role="img"
      aria-label={label}
      title={label}
      className={`inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-sm border font-mono text-[11px] font-bold leading-none ${OP_CLASS[op]}`}
    >
      {OP_GLYPH[op]}
    </span>
  );
}

/** Field | Before | After table for one change. */
export function ChangeFieldTable({ change }: { change: Change }) {
  const rows = changeFieldRows(change);
  return (
    <table className="w-full max-w-3xl border-collapse text-left text-[11px]">
      <thead className="text-[10px] uppercase tracking-wide text-adsk-gray">
        <tr className="border-b border-adsk-lightgray">
          <th scope="col" className="w-40 py-1 pr-3 font-medium">
            Field
          </th>
          <th scope="col" className="py-1 pr-3 font-medium">
            Before
          </th>
          <th scope="col" className="py-1 pr-3 font-medium">
            After
          </th>
        </tr>
      </thead>
      <tbody>
        {rows.map((row) => (
          <tr key={row.field} className="border-b border-adsk-offwhite align-top">
            <th scope="row" className="py-1 pr-3 font-normal text-adsk-gray">
              {row.label}
            </th>
            <td className="break-words py-1 pr-3 text-adsk-gray">
              {row.before !== "—" && change.op !== "add" ? <span className="line-through decoration-status-fail/60">{row.before}</span> : row.before}
            </td>
            <td className="break-words py-1 pr-3 font-medium text-adsk-black">{row.after}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function opSummary(counts: { add: number; remove: number; modify: number }): string {
  const parts: string[] = [];
  if (counts.add) parts.push(`+${counts.add}`);
  if (counts.remove) parts.push(`−${counts.remove}`);
  if (counts.modify) parts.push(`~${counts.modify}`);
  return parts.join(" ");
}

export function DiffList({
  changes,
  selectable = false,
  selectedIds,
  name = "changeIds",
  compact = false,
  emptyLabel = "No changes.",
  disabledIds,
  expanded = false,
}: DiffListProps) {
  if (changes.length === 0) {
    return <EmptyState title={emptyLabel} />;
  }
  const selected = selectedIds ? new Set(selectedIds) : null;
  const disabled = new Set(disabledIds ?? []);
  const groups = groupChanges(changes);

  return (
    <div className="overflow-hidden rounded-lg border border-adsk-lightgray bg-adsk-white">
      {groups.map((group, groupIndex) => {
        const headingId = `${name}-group-${groupIndex}`;
        return (
          <section key={group.group} aria-labelledby={headingId} className="border-b border-adsk-lightgray last:border-b-0">
            <header className="flex items-center gap-2 bg-adsk-offwhite px-3 py-1.5">
              <h3 id={headingId} className="text-xs text-adsk-black">
                {group.group}
              </h3>
              <span className="tnum rounded-full bg-adsk-white px-1.5 text-[10px] text-adsk-gray ring-1 ring-adsk-lightgray">
                {group.changes.length}
              </span>
              <span aria-hidden="true" className="tnum font-mono text-[10px] text-adsk-gray">
                {opSummary(group.counts)}
              </span>
              <span className="sr-only">
                {group.counts.add} added, {group.counts.remove} removed, {group.counts.modify} modified
              </span>
            </header>
            <ul>
              {group.changes.map((change) => {
                const inputId = `${name}-${change.id}`;
                const isDisabled = disabled.has(change.id);
                return (
                  <li
                    key={change.id}
                    className={`flex items-start gap-2 border-t border-adsk-offwhite px-3 first:border-t-0 ${compact ? "py-1" : "py-2"}`}
                  >
                    {selectable && (
                      <input
                        id={inputId}
                        type="checkbox"
                        name={name}
                        value={change.id}
                        defaultChecked={!isDisabled && (selected ? selected.has(change.id) : true)}
                        disabled={isDisabled}
                        className="mt-0.5 shrink-0 accent-adsk-yellow"
                      />
                    )}
                    <ChangeOpIcon op={change.op} />
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                        {selectable ? (
                          <label htmlFor={inputId} className="cursor-pointer text-xs text-adsk-black">
                            {change.label}
                          </label>
                        ) : (
                          <span className="text-xs text-adsk-black">{change.label}</span>
                        )}
                        <SupportBadge support={change.support} />
                        <RiskBadge risk={change.risk} hideLow />
                        {!change.reversible && (
                          <Pill title="Change Lab cannot undo this automatically; a rollback lists it as blocked.">Not reversible</Pill>
                        )}
                      </div>
                      {!compact && (
                        <>
                          <p className="mt-0.5 truncate font-mono text-[10px] text-adsk-gray" title={change.key}>
                            {change.entity} · {change.key}
                          </p>
                          <Disclosure summary="Before / after" defaultOpen={expanded} className="mt-1">
                            <ChangeFieldTable change={change} />
                          </Disclosure>
                        </>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          </section>
        );
      })}
    </div>
  );
}
