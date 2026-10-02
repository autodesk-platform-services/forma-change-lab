import type { Change } from "@/lib/model/types";
import { ActionForm, type FormAction } from "@/components/ConfirmAction";
import { ChangeFieldTable, ChangeOpIcon } from "@/components/DiffList";
import { groupChanges } from "@/components/status";
import { Disclosure, EmptyState, Pill, RiskBadge, SupportBadge } from "@/components/ui";

/**
 * The sandbox's proposed change, grouped like DiffList, with a "Revert"
 * control per change. Reverting restores that one entity to its baseline state
 * (plus anything that would be left dangling — the service explains).
 *
 * DiffList has no per-row actions, so this mirrors its layout locally.
 */
export function RevertableChangeList({
  changes,
  sandboxId,
  revertAction,
  disabled = false,
}: {
  changes: Change[];
  sandboxId: string;
  revertAction: FormAction;
  disabled?: boolean;
}) {
  if (changes.length === 0) {
    return (
      <EmptyState title="No changes yet.">
        The working model matches its baseline. Make edits in the Permissions, Folders, Members, Reviews, Submittals or More tabs — every
        edit becomes a reviewable change here.
      </EmptyState>
    );
  }
  const groups = groupChanges(changes);
  return (
    <div className="overflow-hidden rounded-lg border border-adsk-lightgray bg-adsk-white">
      {groups.map((group, index) => (
        <section key={group.group} aria-labelledby={`revert-group-${index}`} className="border-b border-adsk-lightgray last:border-b-0">
          <header className="flex items-center gap-2 bg-adsk-offwhite px-3 py-1.5">
            <h3 id={`revert-group-${index}`} className="text-xs text-adsk-black">
              {group.group}
            </h3>
            <span className="tnum rounded-full bg-adsk-white px-1.5 text-[10px] text-adsk-gray ring-1 ring-adsk-lightgray">
              {group.changes.length}
            </span>
            <span className="tnum font-mono text-[10px] text-adsk-gray" aria-hidden="true">
              {[group.counts.add && `+${group.counts.add}`, group.counts.remove && `−${group.counts.remove}`, group.counts.modify && `~${group.counts.modify}`]
                .filter(Boolean)
                .join(" ")}
            </span>
          </header>
          <ul>
            {group.changes.map((change) => (
              <li key={change.id} className="flex items-start gap-2 border-t border-adsk-offwhite px-3 py-2 first:border-t-0">
                <ChangeOpIcon op={change.op} />
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                    <span className="text-xs text-adsk-black">{change.label}</span>
                    <SupportBadge support={change.support} />
                    <RiskBadge risk={change.risk} hideLow />
                    {!change.reversible && (
                      <Pill title="Change Lab cannot undo this automatically after deployment; a rollback lists it as blocked.">Not reversible</Pill>
                    )}
                  </div>
                  <p className="mt-0.5 truncate font-mono text-[10px] text-adsk-gray" title={change.key}>
                    {change.entity} · {change.key}
                  </p>
                  <Disclosure summary="Before / after" className="mt-1">
                    <ChangeFieldTable change={change} />
                  </Disclosure>
                </div>
                <ActionForm
                  action={revertAction}
                  hidden={{ sandboxId, changeId: change.id }}
                  submitLabel="Revert"
                  pendingLabel="Reverting…"
                  size="xs"
                  disabled={disabled}
                  className="max-w-[16rem] shrink-0 text-right"
                />
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}
