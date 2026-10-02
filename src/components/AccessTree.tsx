import { ACTION_LABELS, LEVEL_LABELS } from "@/lib/model/permissions";
import type { FileAccess, PermissionAction, PermissionLevel } from "@/lib/model/types";
import { SUBJECT_TYPE_LABELS, compareAccessRows, describeActions, type AccessChange, type AccessRow } from "./status";
import { Chip, EmptyState, Pill, TBody, TD, TH, THead, TR, Table, type Tone } from "./ui";

/**
 * "View As" tree: what a persona can do on every folder, simulated from the
 * configuration (no Autodesk account is impersonated). Each row shows the
 * effective level and the grants behind it; with `compareTo`, the before →
 * after change per folder.
 *
 * Server-compatible.
 */

export type AccessTreeProps = {
  /** Current access (the "after", e.g. the sandbox), in tree order as simulate() returns it. */
  files: FileAccess[];
  /** Access to compare against (the "before", e.g. the baseline). */
  compareTo?: FileAccess[];
  beforeLabel?: string;
  afterLabel?: string;
  /** Show the "via" grant chips. Default true. */
  showGrants?: boolean;
  /** With compareTo: only folders whose access changed. */
  onlyChanged?: boolean;
  emptyLabel?: string;
};

/** Effective access level as a pill. No access is muted; Manage stands out. */
export function LevelPill({ level, actions }: { level: PermissionLevel; actions?: PermissionAction[] }) {
  const label = actions ? describeActions(actions) : LEVEL_LABELS[level];
  if (level === "NONE") {
    return (
      <span className="inline-flex whitespace-nowrap rounded-full border border-dashed border-adsk-lightgray px-2 py-0.5 text-[11px] leading-4 text-adsk-gray">
        {label}
      </span>
    );
  }
  return (
    <span
      className={`inline-flex whitespace-nowrap rounded-full border px-2 py-0.5 text-[11px] leading-4 text-adsk-black ${
        level === "MANAGE" ? "border-adsk-black bg-adsk-white font-semibold" : "border-adsk-lightgray bg-adsk-white"
      }`}
    >
      {label}
    </span>
  );
}

const CHANGE_TONE: Record<AccessChange, Tone> = {
  same: "default",
  gained: "good",
  lost: "bad",
  changed: "warn",
  added: "info",
  removed: "bad",
};

function verbs(actions: PermissionAction[]): string {
  return actions.map((action) => ACTION_LABELS[action]).join(" + ");
}

function ChangeCell({ row }: { row: AccessRow }) {
  if (row.change === "same") return <span className="text-adsk-gray">No change</span>;
  if (row.change === "added") return <Pill tone="info">New folder</Pill>;
  if (row.change === "removed") return <Pill tone="bad">Folder removed</Pill>;
  const text =
    row.change === "gained" ? `gains ${verbs(row.gained)}` : row.change === "lost" ? `loses ${verbs(row.lost)}` : "changes";
  return (
    <span className="flex flex-wrap items-center gap-1.5">
      <span className="whitespace-nowrap text-adsk-gray">
        {describeActions(row.previous?.actions)} → <span className="text-adsk-black">{describeActions(row.current?.actions)}</span>
      </span>
      <Pill tone={CHANGE_TONE[row.change]}>{text}</Pill>
    </span>
  );
}

function Grants({ entry }: { entry: FileAccess }) {
  if (entry.grants.length === 0) return <span className="text-[11px] text-adsk-gray">No grant</span>;
  return (
    <span className="flex flex-wrap gap-1">
      {entry.grants.map((grant, index) => (
        <Chip
          key={`${grant.subjectType}-${grant.subjectName}-${grant.fromPath}-${index}`}
          title={`${describeActions(grant.actions)}${grant.inherited ? ` · inherited from ${grant.fromPath}` : " · set on this folder"}`}
          className={grant.inherited ? "border-dashed text-adsk-gray" : ""}
        >
          <span className="text-[9px] uppercase tracking-wide text-adsk-gray">{SUBJECT_TYPE_LABELS[grant.subjectType]}</span>
          {grant.subjectName}
          {grant.inherited && <span className="text-adsk-gray">↑</span>}
        </Chip>
      ))}
    </span>
  );
}

export function AccessTree({
  files,
  compareTo,
  beforeLabel = "Before",
  afterLabel = "After",
  showGrants = true,
  onlyChanged = false,
  emptyLabel = "No folders to show.",
}: AccessTreeProps) {
  const all = compareAccessRows(files, compareTo);
  const rows = compareTo && onlyChanged ? all.filter((row) => row.change !== "same") : all;
  if (rows.length === 0) {
    return <EmptyState title={compareTo && onlyChanged && all.length > 0 ? "No access changes." : emptyLabel} />;
  }
  const comparing = Boolean(compareTo);
  const changed = all.filter((row) => row.change !== "same").length;

  return (
    <div className="space-y-2">
      {comparing && (
        <p className="text-[11px] text-adsk-gray">
          {changed === 0 ? "Access is identical in both." : `${changed} of ${all.length} folders change`} · {beforeLabel} →{" "}
          {afterLabel}
        </p>
      )}
      <Table caption="Folder access" minWidth="40rem">
        <THead>
          <TH>Folder</TH>
          <TH>{comparing ? afterLabel : "Access"}</TH>
          {comparing && <TH>Change</TH>}
          {showGrants && <TH>Via</TH>}
        </THead>
        <TBody>
          {rows.map((row) => {
            const entry = row.current ?? row.previous;
            const name = row.path.split("/").filter(Boolean).pop() ?? row.path;
            return (
              <TR key={row.key} tone={row.change === "same" || !comparing ? undefined : CHANGE_TONE[row.change]}>
                <TD nowrap>
                  <span style={{ paddingLeft: `${row.depth * 0.9}rem` }} className="inline-block" title={row.path}>
                    {row.depth > 0 && (
                      <span aria-hidden="true" className="mr-1 text-adsk-lightgray">
                        └
                      </span>
                    )}
                    <span className={row.change === "removed" ? "text-adsk-gray line-through" : ""}>{name}</span>
                  </span>
                </TD>
                <TD>{row.current ? <LevelPill level={row.current.level} actions={row.current.actions} /> : <span className="text-adsk-gray">—</span>}</TD>
                {comparing && (
                  <TD>
                    <ChangeCell row={row} />
                  </TD>
                )}
                {showGrants && <TD>{entry ? <Grants entry={entry} /> : null}</TD>}
              </TR>
            );
          })}
        </TBody>
      </Table>
    </div>
  );
}
