import type { Snapshot, SnapshotKind } from "@/lib/model/types";
import { Select } from "@/components/ui";
import { snapshotOptionLabel } from "./names";

/**
 * <select> of snapshots grouped by kind (baselines first, deployment evidence
 * last), for the compare pickers, the change explorer and the sandbox builder.
 */

const GROUPS: Array<{ label: string; kinds: SnapshotKind[] }> = [
  { label: "Baselines", kinds: ["baseline"] },
  { label: "Captures", kinds: ["capture"] },
  { label: "Sandbox baselines", kinds: ["sandbox"] },
  { label: "Deployment evidence", kinds: ["pre-deploy", "post-deploy", "pre-rollback"] },
];

export function SnapshotSelect({
  snapshots,
  name,
  id,
  defaultValue,
  required,
  placeholder,
  exclude,
}: {
  snapshots: Snapshot[];
  name: string;
  id: string;
  defaultValue?: string;
  required?: boolean;
  placeholder?: string;
  exclude?: string;
}) {
  const list = exclude ? snapshots.filter((snapshot) => snapshot.id !== exclude) : snapshots;
  return (
    <Select id={id} name={name} required={required} defaultValue={defaultValue ?? (placeholder ? "" : list[0]?.id)}>
      {placeholder && (
        <option value="" disabled={required}>
          {placeholder}
        </option>
      )}
      {GROUPS.map((group) => {
        const items = list.filter((snapshot) => group.kinds.includes(snapshot.kind));
        if (items.length === 0) return null;
        return (
          <optgroup key={group.label} label={group.label}>
            {items.map((snapshot) => (
              <option key={snapshot.id} value={snapshot.id}>
                {snapshotOptionLabel(snapshot)}
                {snapshot.pinned ? " · pinned" : ""}
              </option>
            ))}
          </optgroup>
        );
      })}
    </Select>
  );
}
