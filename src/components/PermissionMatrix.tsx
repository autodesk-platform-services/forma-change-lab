"use client";

import { useId, useMemo, useState, type ReactNode } from "react";
import { useFormStatus } from "react-dom";
import type { ActionResult } from "@/app/actions";
import { LEVEL_LABELS, LEVEL_SHORT, PERMISSION_LEVELS } from "@/lib/model/permissions";
import type { FolderNode, FolderPermission } from "@/lib/model/types";
import { ActionMessage, runAction } from "./ConfirmAction";
import {
  SUBJECT_TYPE_LABELS,
  buildPermissionMatrix,
  describeActions,
  normalizeName,
  subjectId,
  type MatrixCell,
  type MatrixHighlight,
  type MatrixRow,
  type MatrixSubject,
  type SubjectRef,
} from "./status";
import { EmptyState, buttonClass, inputClass, labelClass } from "./ui";

/**
 * Folder permission matrix: folders (tree rows) × subjects (role, company,
 * group and user columns). Bold is the level set explicitly on the folder —
 * what diffs, deploys and verifies; gray is what the subject inherits from a
 * parent folder (Forma inherits downward; a subfolder can add, never remove).
 *
 * This is a client module because the editable variant needs state. All the
 * computation is in ./status (buildPermissionMatrix, permissionHighlights), so
 * server code can prepare highlights without importing this file's functions.
 */

export type PermissionMatrixProps = {
  folders: FolderNode[];
  permissions: FolderPermission[];
  /**
   * Explicit permissions before the change (e.g. the sandbox baseline). Cells
   * then show "before → after", and highlights are derived when `highlight`
   * is not given.
   */
  before?: FolderPermission[];
  /** permissionKey → "added" | "removed" | "changed" (see permissionHighlights in ./status). */
  highlight?: Record<string, MatrixHighlight>;
  /** Extra columns shown even without a permission row. */
  subjects?: SubjectRef[];
  /** Show inherited levels in gray. Default true. */
  showInherited?: boolean;
  caption?: string;
  emptyLabel?: string;
  /** Scroll container height. Default "70vh". */
  maxHeight?: string;
};

export type EditablePermissionMatrixProps = PermissionMatrixProps & {
  /**
   * Server action. Receives folderPath, subjectType, subjectKey, subjectName
   * and level (a PermissionLevel; "NONE" removes the explicit row), plus
   * `hidden`. Return { ok, message } — a failure resets the cell.
   */
  onSetLevel: (formData: FormData) => Promise<ActionResult | void>;
  /** Hidden fields sent with every cell, e.g. { sandboxId }. */
  hidden?: Record<string, string>;
  /** Choices for "Add column". Role/Company records fit (key defaults to the normalised name). */
  roles?: Array<{ key?: string; name: string }>;
  companies?: Array<{ key?: string; name: string }>;
  /** Default: Everyone. */
  groups?: Array<{ key?: string; name: string }>;
  /** Render read-only (e.g. an archived sandbox). */
  disabled?: boolean;
};

const HIGHLIGHT_CLASS: Record<MatrixHighlight, string> = {
  added: "bg-status-pass/15",
  changed: "bg-status-warn/15",
  removed: "bg-status-fail/10",
};

const HIGHLIGHT_LABEL: Record<MatrixHighlight, string> = {
  added: "added",
  changed: "changed",
  removed: "removed",
};

function cellTitle(row: MatrixRow, cell: MatrixCell): string {
  const parts = [`${cell.subject.name} on ${row.folder.path}`];
  parts.push(cell.explicit ? `explicit: ${describeActions(cell.explicit)}` : "no explicit permission");
  if (cell.inherited.length > 0) {
    parts.push(`inherited: ${describeActions(cell.inherited)}${cell.inheritedFrom ? ` from ${cell.inheritedFrom}` : ""}`);
  }
  if (cell.highlight) {
    parts.push(
      cell.before ? `${HIGHLIGHT_LABEL[cell.highlight]} (was ${describeActions(cell.before)})` : HIGHLIGHT_LABEL[cell.highlight],
    );
  }
  return parts.join(" · ");
}

function ReadCell({ cell, showInherited }: { cell: MatrixCell; showInherited: boolean }) {
  if (cell.highlight === "removed" && !cell.explicit) {
    return (
      <span className="text-status-fail line-through">
        {cell.beforeLevel ? LEVEL_SHORT[cell.beforeLevel] : "removed"}
        <span className="sr-only"> (removed)</span>
      </span>
    );
  }
  if (cell.explicit && cell.explicitLevel) {
    return (
      <span className="whitespace-nowrap">
        {cell.highlight === "changed" && cell.beforeLevel && (
          <>
            <span className="text-adsk-gray line-through">{LEVEL_SHORT[cell.beforeLevel]}</span>
            <span aria-hidden="true" className="px-0.5 text-adsk-gray">
              →
            </span>
          </>
        )}
        <span className="font-semibold text-adsk-black">
          {LEVEL_SHORT[cell.explicitLevel]}
          {cell.custom && <span title="Custom action set">*</span>}
        </span>
      </span>
    );
  }
  if (showInherited && cell.inheritedLevel) {
    return (
      <span className="text-adsk-gray">
        {LEVEL_SHORT[cell.inheritedLevel]}
        <span className="sr-only"> (inherited)</span>
      </span>
    );
  }
  return (
    <span className="text-adsk-lightgray">
      ·<span className="sr-only">No access</span>
    </span>
  );
}

function SubjectHeader({ subject }: { subject: MatrixSubject }) {
  return (
    <th
      scope="col"
      className="sticky top-0 z-10 min-w-[5.5rem] max-w-[8.5rem] border-b border-adsk-lightgray bg-adsk-white px-2 py-1.5 text-left align-bottom"
    >
      <span className="block text-[9px] font-medium uppercase tracking-wide text-adsk-gray">{SUBJECT_TYPE_LABELS[subject.type]}</span>
      <span className="block break-words font-legend text-[11px] leading-tight text-adsk-black" title={subject.name}>
        {subject.name}
      </span>
    </th>
  );
}

function FolderHeader({ row }: { row: MatrixRow }) {
  return (
    <th
      scope="row"
      className="sticky left-0 z-[5] whitespace-nowrap border-r border-adsk-lightgray bg-adsk-white py-1 pr-3 text-left font-normal text-adsk-black"
      style={{ paddingLeft: `${0.75 + row.depth * 0.9}rem` }}
    >
      <span title={row.folder.path}>
        {row.depth > 0 && (
          <span aria-hidden="true" className="mr-1 text-adsk-lightgray">
            └
          </span>
        )}
        {row.folder.name}
      </span>
    </th>
  );
}

function Legend({ highlights }: { highlights: boolean }) {
  return (
    <p className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[10px] text-adsk-gray">
      <span>
        <strong className="text-adsk-black">Bold</strong> set on the folder
      </span>
      <span>Gray: inherited from a parent folder</span>
      <span>* custom action set</span>
      {highlights && (
        <>
          <span className="inline-flex items-center gap-1">
            <span aria-hidden="true" className={`inline-block h-2.5 w-3 rounded-sm ${HIGHLIGHT_CLASS.added}`} /> added
          </span>
          <span className="inline-flex items-center gap-1">
            <span aria-hidden="true" className={`inline-block h-2.5 w-3 rounded-sm ${HIGHLIGHT_CLASS.changed}`} /> changed
          </span>
          <span className="inline-flex items-center gap-1">
            <span aria-hidden="true" className={`inline-block h-2.5 w-3 rounded-sm ${HIGHLIGHT_CLASS.removed}`} /> removed
          </span>
        </>
      )}
    </p>
  );
}

function MatrixFrame({
  caption,
  maxHeight,
  subjects,
  children,
}: {
  caption?: string;
  maxHeight: string;
  subjects: MatrixSubject[];
  children: ReactNode;
}) {
  return (
    <div className="overflow-auto rounded-lg border border-adsk-lightgray bg-adsk-white" style={{ maxHeight }}>
      <table className="border-collapse text-[11px]">
        <caption className="sr-only">{caption ?? "Folder permissions by subject"}</caption>
        <thead>
          <tr>
            <th
              scope="col"
              className="sticky left-0 top-0 z-20 min-w-[15rem] border-b border-r border-adsk-lightgray bg-adsk-white px-3 py-1.5 text-left align-bottom text-[10px] font-medium uppercase tracking-wide text-adsk-gray"
            >
              Folder
            </th>
            {subjects.map((subject) => (
              <SubjectHeader key={subject.id} subject={subject} />
            ))}
          </tr>
        </thead>
        <tbody className="tnum">{children}</tbody>
      </table>
    </div>
  );
}

/** Read-only matrix. Props are plain data, so server pages render it directly. */
export function PermissionMatrix({
  folders,
  permissions,
  before,
  highlight,
  subjects,
  showInherited = true,
  caption,
  emptyLabel = "No folders captured.",
  maxHeight = "70vh",
}: PermissionMatrixProps) {
  const model = useMemo(
    () => buildPermissionMatrix({ folders, permissions, before, highlight, subjects }),
    [folders, permissions, before, highlight, subjects],
  );
  if (model.rows.length === 0) return <EmptyState title={emptyLabel} />;
  const hasHighlights = model.rows.some((row) => row.cells.some((cell) => cell.highlight));

  return (
    <div className="space-y-2">
      <MatrixFrame caption={caption} maxHeight={maxHeight} subjects={model.subjects}>
        {model.rows.map((row) => (
          <tr key={row.folder.key} className="border-b border-adsk-offwhite">
            <FolderHeader row={row} />
            {row.cells.map((cell) => (
              <td
                key={cell.subject.id}
                title={cellTitle(row, cell)}
                className={`px-2 py-1 ${cell.highlight ? HIGHLIGHT_CLASS[cell.highlight] : ""}`}
              >
                <ReadCell cell={cell} showInherited={showInherited} />
              </td>
            ))}
          </tr>
        ))}
      </MatrixFrame>
      <Legend highlights={hasHighlights} />
    </div>
  );
}

function CellSelect({ cell, label, disabled }: { cell: MatrixCell; label: string; disabled: boolean }) {
  const { pending } = useFormStatus();
  const value = cell.custom ? "" : (cell.explicitLevel ?? "NONE");
  return (
    <select
      name="level"
      defaultValue={value}
      aria-label={label}
      title={cell.explicit ? describeActions(cell.explicit) : "No explicit permission"}
      disabled={disabled || pending}
      aria-busy={pending || undefined}
      onChange={(event) => event.currentTarget.form?.requestSubmit()}
      className={`w-full min-w-[5rem] rounded border bg-transparent px-1 py-0.5 text-[11px] disabled:opacity-60 ${
        cell.explicit ? "border-adsk-lightgray font-semibold text-adsk-black" : "border-transparent text-adsk-gray hover:border-adsk-lightgray"
      }`}
    >
      {cell.custom && (
        <option value="" disabled>
          Custom*
        </option>
      )}
      {PERMISSION_LEVELS.map((level) => (
        <option key={level} value={level} title={LEVEL_LABELS[level]}>
          {level === "NONE" ? "—" : LEVEL_SHORT[level]}
        </option>
      ))}
    </select>
  );
}

/**
 * Editable matrix for a sandbox: each cell is a level select that submits
 * { folderPath, subjectType, subjectKey, subjectName, level } to `onSetLevel`
 * as soon as it changes. "Add column" adds a role, company or group as a
 * column locally; it is saved once a level is set in one of its cells.
 */
export function EditablePermissionMatrix({
  folders,
  permissions,
  before,
  highlight,
  subjects,
  showInherited = true,
  caption,
  emptyLabel = "No folders captured.",
  maxHeight = "70vh",
  onSetLevel,
  hidden,
  roles = [],
  companies = [],
  groups = [{ name: "Everyone" }],
  disabled = false,
}: EditablePermissionMatrixProps) {
  const addId = useId();
  const [extra, setExtra] = useState<SubjectRef[]>([]);
  const [choice, setChoice] = useState("");
  const [result, setResult] = useState<ActionResult | null>(null);
  // Bumped when a write fails, so every select remounts on its stored value.
  const [resetToken, setResetToken] = useState(0);

  const allSubjects = useMemo(() => [...(subjects ?? []), ...extra], [subjects, extra]);
  const model = useMemo(
    () => buildPermissionMatrix({ folders, permissions, before, highlight, subjects: allSubjects }),
    [folders, permissions, before, highlight, allSubjects],
  );

  const present = new Set(model.subjects.map((subject) => subject.id));
  const candidates: Array<{ group: string; subjects: SubjectRef[] }> = [
    { group: "Roles", subjects: roles.map((role) => ({ type: "ROLE", key: role.key ?? normalizeName(role.name), name: role.name })) },
    {
      group: "Companies",
      subjects: companies.map((company) => ({ type: "COMPANY", key: company.key ?? normalizeName(company.name), name: company.name })),
    },
    { group: "Groups", subjects: groups.map((group) => ({ type: "GROUP", key: group.key ?? normalizeName(group.name), name: group.name })) },
  ].map((entry) => ({
    group: entry.group,
    subjects: (entry.subjects as SubjectRef[]).filter((subject) => !present.has(subjectId(subject.type, subject.key))),
  }));
  const addable = candidates.flatMap((entry) => entry.subjects);

  const submit = async (formData: FormData) => {
    const outcome = await runAction(onSetLevel, formData);
    setResult(outcome);
    if (outcome && !outcome.ok) setResetToken((value) => value + 1);
  };

  const addColumn = () => {
    const subject = addable.find((candidate) => subjectId(candidate.type, candidate.key) === choice);
    if (!subject) return;
    setExtra((list) => [...list, subject]);
    setChoice("");
  };

  if (model.rows.length === 0) return <EmptyState title={emptyLabel} />;
  const hasHighlights = model.rows.some((row) => row.cells.some((cell) => cell.highlight));

  return (
    <div className="space-y-2">
      {!disabled && addable.length > 0 && (
        <div className="flex flex-wrap items-end gap-2">
          <div className="w-72 max-w-full">
            <label htmlFor={addId} className={labelClass}>
              Add a subject column
            </label>
            <select
              id={addId}
              value={choice}
              onChange={(event) => setChoice(event.target.value)}
              className={inputClass}
            >
              <option value="">Choose a role, company or group…</option>
              {candidates
                .filter((entry) => entry.subjects.length > 0)
                .map((entry) => (
                  <optgroup key={entry.group} label={entry.group}>
                    {entry.subjects.map((subject) => (
                      <option key={subjectId(subject.type, subject.key)} value={subjectId(subject.type, subject.key)}>
                        {subject.name}
                      </option>
                    ))}
                  </optgroup>
                ))}
            </select>
          </div>
          <button type="button" onClick={addColumn} disabled={!choice} className={buttonClass("secondary", "md")}>
            Add column
          </button>
          <p className="pb-1.5 text-[10px] text-adsk-gray">The column is saved once you set a level in one of its cells.</p>
        </div>
      )}

      <MatrixFrame caption={caption} maxHeight={maxHeight} subjects={model.subjects}>
        {model.rows.map((row) => (
          <tr key={row.folder.key} className="border-b border-adsk-offwhite">
            <FolderHeader row={row} />
            {row.cells.map((cell) => (
              <td
                key={cell.subject.id}
                title={cellTitle(row, cell)}
                className={`px-1 py-0.5 align-top ${cell.highlight ? HIGHLIGHT_CLASS[cell.highlight] : ""}`}
              >
                <form action={submit} key={`${cell.permissionKey}:${cell.explicitLevel ?? "none"}:${cell.custom}:${resetToken}`}>
                  <input type="hidden" name="folderPath" value={row.folder.path} />
                  <input type="hidden" name="subjectType" value={cell.subject.type} />
                  <input type="hidden" name="subjectKey" value={cell.subject.key} />
                  <input type="hidden" name="subjectName" value={cell.subject.name} />
                  {Object.entries(hidden ?? {}).map(([name, value]) => (
                    <input key={name} type="hidden" name={name} value={value} />
                  ))}
                  <CellSelect cell={cell} label={`${cell.subject.name} on ${row.folder.path}`} disabled={disabled} />
                  {!cell.explicit && showInherited && cell.inheritedLevel && (
                    <span className="block px-1 text-[9px] text-adsk-gray">inherits {LEVEL_SHORT[cell.inheritedLevel]}</span>
                  )}
                  {cell.highlight === "changed" && cell.beforeLevel && (
                    <span className="block px-1 text-[9px] text-adsk-gray">was {LEVEL_SHORT[cell.beforeLevel]}</span>
                  )}
                  {cell.highlight === "removed" && cell.beforeLevel && (
                    <span className="block px-1 text-[9px] text-status-fail">was {LEVEL_SHORT[cell.beforeLevel]}</span>
                  )}
                </form>
              </td>
            ))}
          </tr>
        ))}
      </MatrixFrame>
      <Legend highlights={hasHighlights} />
      <ActionMessage result={result} />
    </div>
  );
}
