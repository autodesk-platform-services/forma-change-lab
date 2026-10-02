import type { ReactNode } from "react";
import type { Change, Sandbox, Snapshot } from "@/lib/model/types";
import { labelClass } from "@/components/ui";

/** What every workbench tab receives from the sandbox page. */
export type WorkbenchData = {
  sandbox: Sandbox;
  baseline: Snapshot;
  changes: Change[];
  /** False when archived: tabs render read-only. */
  editable: boolean;
};

/** A labelled grid of checkboxes sharing one field name (roles, companies, suites). */
export function CheckboxGrid({
  legend,
  name,
  options,
  checked = [],
  hint,
  columns = 3,
}: {
  legend: ReactNode;
  name: string;
  options: Array<{ value: string; label: string; hint?: string }>;
  checked?: string[];
  hint?: ReactNode;
  columns?: 2 | 3 | 4;
}) {
  const selected = new Set(checked);
  const grid = columns === 2 ? "sm:grid-cols-2" : columns === 4 ? "sm:grid-cols-2 lg:grid-cols-4" : "sm:grid-cols-2 lg:grid-cols-3";
  return (
    <fieldset>
      <legend className={labelClass}>{legend}</legend>
      {options.length === 0 ? (
        <p className="mt-1 text-[11px] text-adsk-gray">Nothing to choose from.</p>
      ) : (
        <div className={`mt-1 grid gap-x-4 gap-y-1 ${grid}`}>
          {options.map((option) => (
            <label key={option.value} className="flex cursor-pointer items-start gap-1.5 text-xs text-adsk-black" title={option.hint}>
              <input type="checkbox" name={name} value={option.value} defaultChecked={selected.has(option.value)} className="mt-0.5 accent-adsk-yellow" />
              <span>{option.label}</span>
            </label>
          ))}
        </div>
      )}
      {hint && <p className="mt-1 text-[10px] text-adsk-gray">{hint}</p>}
    </fieldset>
  );
}

/** Read-only note shown in place of an editor on an archived sandbox. */
export function ReadOnlyNote() {
  return <p className="text-[11px] text-adsk-gray">This sandbox is archived, so its configuration is read-only.</p>;
}
