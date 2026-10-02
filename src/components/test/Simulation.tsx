import Link from "next/link";
import { LEVEL_LABELS, LEVEL_SHORT, actionDelta, actionsEqual, canSee, canUpload, includesAll, LEVEL_ACTIONS } from "@/lib/model/permissions";
import type { FileAccess, ProductAccessLevel, SimulationResult, ToolAccess } from "@/lib/model/types";
import { compareAccessRows, describeActions } from "@/components/status";
import { Chip, EmptyState, Pill, Stat, StatusIcon, TBody, TD, TH, THead, TR, Table, type Tone } from "@/components/ui";
import { PRODUCT_ACCESS_LABELS } from "./assertion-form";

/**
 * View As building blocks (server-compatible). Everything here renders a
 * SimulationResult — permission simulation computed from configuration; no
 * Autodesk account is impersonated.
 */

const ACCESS_TONE: Record<ProductAccessLevel, Tone> = { none: "default", member: "info", administrator: "accent" };

export function AccessLevelPill({ access }: { access: ProductAccessLevel }) {
  if (access === "none") {
    return (
      <span className="inline-flex whitespace-nowrap rounded-full border border-dashed border-adsk-lightgray px-2 py-0.5 text-[11px] leading-4 text-adsk-gray">
        No access
      </span>
    );
  }
  return <Pill tone={ACCESS_TONE[access]}>{PRODUCT_ACCESS_LABELS[access]}</Pill>;
}

function fileCounts(files: FileAccess[]) {
  return {
    total: files.length,
    visible: files.filter((file) => canSee(file.actions)).length,
    upload: files.filter((file) => canUpload(file.actions)).length,
    manage: files.filter((file) => includesAll(file.actions, LEVEL_ACTIONS.MANAGE)).length,
    none: files.filter((file) => file.actions.length === 0).length,
  };
}

/** Four headline numbers for one persona, with the baseline's in the hint when comparing. */
export function AccessStats({ files, compareTo, compareLabel }: { files: FileAccess[]; compareTo?: FileAccess[]; compareLabel?: string }) {
  const now = fileCounts(files);
  const was = compareTo ? fileCounts(compareTo) : null;
  const hint = (key: keyof ReturnType<typeof fileCounts>) =>
    was ? (was[key] === now[key] ? `Same as ${compareLabel ?? "before"}` : `${compareLabel ?? "Before"}: ${was[key]}`) : undefined;
  const tone = (key: keyof ReturnType<typeof fileCounts>, worseWhenLower: boolean) =>
    !was || was[key] === now[key] ? "default" : (now[key] < was[key]) === worseWhenLower ? "bad" : "warn";
  return (
    <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
      <Stat label="Folders visible" value={`${now.visible} / ${now.total}`} hint={hint("visible")} tone={tone("visible", true)} />
      <Stat label="Can upload to" value={now.upload} hint={hint("upload")} tone={tone("upload", true)} />
      <Stat label="Can manage" value={now.manage} hint={hint("manage")} tone={tone("manage", false)} />
      <Stat label="No access" value={now.none} hint={hint("none")} tone={tone("none", false)} />
    </div>
  );
}

/** Tool access: tool, access, what it means, and why (always "simulated from product access"). */
export function ToolsTable({ tools, compareTo, compareLabel }: { tools: ToolAccess[]; compareTo?: ToolAccess[]; compareLabel?: string }) {
  if (tools.length === 0) return <EmptyState title="No tools to show." />;
  const before = new Map((compareTo ?? []).map((tool) => [tool.tool, tool]));
  const anyChange = compareTo ? tools.some((tool) => before.get(tool.tool)?.summary !== tool.summary) : false;
  return (
    <Table caption="Tool access" minWidth="44rem">
      <THead>
        <TH>Tool</TH>
        <TH>Access</TH>
        <TH>Can</TH>
        {anyChange && <TH>{compareLabel ?? "Before"}</TH>}
        <TH>Basis</TH>
      </THead>
      <TBody>
        {tools.map((tool) => {
          const previous = before.get(tool.tool);
          const changed = Boolean(compareTo) && previous?.summary !== tool.summary;
          return (
            <TR key={tool.tool} tone={changed ? "warn" : undefined}>
              <TD nowrap className="font-medium">
                {tool.label}
              </TD>
              <TD>
                <AccessLevelPill access={tool.access} />
              </TD>
              <TD className={tool.access === "none" ? "text-adsk-gray" : ""}>{tool.summary}</TD>
              {anyChange && <TD muted>{changed ? previous?.summary ?? "—" : "Same"}</TD>}
              <TD muted className="text-[11px]">
                {tool.basis}
              </TD>
            </TR>
          );
        })}
      </TBody>
    </Table>
  );
}

type ReviewEntry = SimulationResult["reviews"][number];

function stepsText(entry: ReviewEntry | undefined): string {
  if (!entry || entry.steps.length === 0) return "—";
  return entry.steps.map((step) => `${step.order}. ${step.name}`).join(", ");
}

/** Review workflows: can the persona start one, and on which steps is it a candidate. */
export function ReviewsTable({
  reviews,
  compareTo,
  compareLabel,
}: {
  reviews: ReviewEntry[];
  compareTo?: ReviewEntry[];
  compareLabel?: string;
}) {
  const before = new Map((compareTo ?? []).map((entry) => [entry.workflowKey, entry]));
  const removed = (compareTo ?? []).filter((entry) => !reviews.some((current) => current.workflowKey === entry.workflowKey));
  if (reviews.length === 0 && removed.length === 0) {
    return <EmptyState title="No review workflows in this model." />;
  }
  const comparing = Boolean(compareTo);
  return (
    <Table caption="Review participation" minWidth="44rem">
      <THead>
        <TH>Workflow</TH>
        <TH>Can initiate</TH>
        <TH>Candidate on steps</TH>
        {comparing && <TH>{compareLabel ?? "Before"}</TH>}
      </THead>
      <TBody>
        {reviews.map((entry) => {
          const previous = before.get(entry.workflowKey);
          const isNew = comparing && !previous;
          const changed =
            comparing && previous !== undefined && (previous.canInitiate !== entry.canInitiate || stepsText(previous) !== stepsText(entry));
          return (
            <TR key={entry.workflowKey} tone={isNew ? "info" : changed ? "warn" : undefined}>
              <TD nowrap className="font-medium">
                {entry.workflowName}
              </TD>
              <TD>
                <span className="inline-flex items-center gap-1.5">
                  <StatusIcon tone={entry.canInitiate ? "good" : "default"} label={entry.canInitiate ? "Can initiate" : "Cannot initiate"} />
                  {entry.canInitiate ? "Yes" : "No"}
                </span>
              </TD>
              <TD>
                {entry.steps.length === 0 ? (
                  <span className="text-adsk-gray">Not a candidate</span>
                ) : (
                  <span className="flex flex-wrap gap-1">
                    {entry.steps.map((step) => (
                      <Chip key={`${step.order}-${step.name}`}>
                        {step.order}. {step.name}
                        <span className="text-[9px] uppercase tracking-wide text-adsk-gray">{step.type}</span>
                      </Chip>
                    ))}
                  </span>
                )}
              </TD>
              {comparing && (
                <TD muted className="text-[11px]">
                  {isNew
                    ? "New workflow"
                    : changed
                      ? `${previous?.canInitiate ? "Can initiate" : "Cannot initiate"} · steps: ${stepsText(previous)}`
                      : "Same"}
                </TD>
              )}
            </TR>
          );
        })}
        {removed.map((entry) => (
          <TR key={entry.workflowKey} tone="bad">
            <TD nowrap className="font-medium text-adsk-gray line-through">
              {entry.workflowName}
            </TD>
            <TD muted>—</TD>
            <TD muted>—</TD>
            <TD muted className="text-[11px]">
              Workflow removed (was: {entry.canInitiate ? "can initiate" : "cannot initiate"} · steps: {stepsText(entry)})
            </TD>
          </TR>
        ))}
      </TBody>
    </Table>
  );
}

// ---------------------------------------------------------------------------
// Matrix: every persona side by side
// ---------------------------------------------------------------------------

export type MatrixPersona = { id: string; name: string; href: string };

export type PersonaSimulation = { persona: MatrixPersona; after: SimulationResult; before: SimulationResult | null };

type CellChange = "same" | "gained" | "lost" | "changed" | "added" | "removed";

const CELL_TINT: Record<CellChange, string> = {
  same: "",
  gained: "bg-status-pass/15",
  lost: "bg-status-fail/10",
  changed: "bg-status-warn/15",
  added: "bg-status-info/10",
  removed: "bg-status-fail/10",
};

function cellChange(current: FileAccess | undefined, previous: FileAccess | undefined, comparing: boolean): CellChange {
  if (!comparing) return "same";
  if (current && !previous) return "added";
  if (!current && previous) return "removed";
  if (!current || !previous) return "same";
  if (actionsEqual(current.actions, previous.actions)) return "same";
  const { gained, lost } = actionDelta(previous.actions, current.actions);
  return lost.length === 0 ? "gained" : gained.length === 0 ? "lost" : "changed";
}

function shortLevel(entry: FileAccess | undefined): string {
  if (!entry) return "—";
  return entry.level === "NONE" ? "No access" : LEVEL_SHORT[entry.level];
}

/** Folders × personas, effective level per cell; with a baseline, "was → now" on cells that change. */
export function AccessMatrix({ simulations, onlyChanged = false }: { simulations: PersonaSimulation[]; onlyChanged?: boolean }) {
  if (simulations.length === 0) return <EmptyState title="No personas to compare." />;
  const comparing = simulations.some((simulation) => simulation.before !== null);
  const first = simulations[0];
  const order = compareAccessRows(first.after.files, first.before?.files);
  const maps = simulations.map((simulation) => ({
    after: new Map(simulation.after.files.map((file) => [file.folderKey, file])),
    before: new Map((simulation.before?.files ?? []).map((file) => [file.folderKey, file])),
  }));
  const rows = order
    .map((row) => ({
      row,
      cells: maps.map((map) => {
        const current = map.after.get(row.key);
        const previous = map.before.get(row.key);
        return { current, previous, change: cellChange(current, previous, comparing) };
      }),
    }))
    .filter((entry) => !onlyChanged || entry.cells.some((cell) => cell.change !== "same"));

  if (order.length === 0) return <EmptyState title="Folder structure not captured in this model — file access cannot be simulated." />;
  if (rows.length === 0) return <EmptyState title="No persona's folder access changes." />;

  return (
    <div className="space-y-2">
      <div className="overflow-auto rounded border border-adsk-lightgray" style={{ maxHeight: "70vh" }}>
        <table className="w-full border-collapse text-left text-xs" style={{ minWidth: `${16 + simulations.length * 9}rem` }}>
          <caption className="sr-only">Folder access by persona</caption>
          <thead className="sticky top-0 z-10 bg-adsk-white text-[11px] text-adsk-gray">
            <tr className="border-b border-adsk-lightgray">
              <th scope="col" className="py-2 pl-3 pr-3 font-medium uppercase tracking-wide">
                Folder
              </th>
              {simulations.map((simulation) => (
                <th key={simulation.persona.id} scope="col" className="px-2 py-2 text-center font-medium">
                  <Link href={simulation.persona.href} className="text-adsk-link hover:underline">
                    {simulation.persona.name}
                  </Link>
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="tnum">
            {rows.map(({ row, cells }) => {
              const name = row.path.split("/").filter(Boolean).pop() ?? row.path;
              return (
                <tr key={row.key} className="border-b border-adsk-offwhite hover:bg-adsk-offwhite">
                  <th scope="row" className="whitespace-nowrap py-1.5 pl-3 pr-3 text-left font-normal" title={row.path}>
                    <span style={{ paddingLeft: `${row.depth * 0.9}rem` }} className="inline-block">
                      {row.depth > 0 && (
                        <span aria-hidden="true" className="mr-1 text-adsk-lightgray">
                          └
                        </span>
                      )}
                      <span className={row.change === "removed" ? "text-adsk-gray line-through" : "text-adsk-black"}>{name}</span>
                    </span>
                  </th>
                  {cells.map((cell, index) => {
                    const title = `${simulations[index].persona.name} on ${row.path}: ${cell.current ? describeActions(cell.current.actions) : "folder not in this model"}${
                      cell.change !== "same" && cell.previous ? ` (was ${describeActions(cell.previous.actions)})` : ""
                    }`;
                    return (
                      <td key={simulations[index].persona.id} title={title} className={`px-2 py-1.5 text-center ${CELL_TINT[cell.change]}`}>
                        {cell.change === "same" || !comparing ? (
                          <span className={cell.current?.level === "NONE" ? "text-adsk-gray" : cell.current?.level === "MANAGE" ? "font-semibold text-adsk-black" : "text-adsk-black"}>
                            {shortLevel(cell.current)}
                          </span>
                        ) : (
                          <span className="whitespace-nowrap">
                            <span className="text-adsk-gray line-through">{shortLevel(cell.previous)}</span>{" "}
                            <span aria-hidden="true">→</span> <span className="font-medium text-adsk-black">{shortLevel(cell.current)}</span>
                          </span>
                        )}
                      </td>
                    );
                  })}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className="text-[10px] text-adsk-gray">
        Cells show the effective level ({Object.values(LEVEL_LABELS).slice(1).join(" · ")}), inherited down the tree.
        {comparing && " Teal gains, red loses, gold changes; struck-through is the baseline."}
      </p>
    </div>
  );
}

/** Tools × personas: the simulated summary per tool. */
export function ToolsMatrix({ simulations }: { simulations: PersonaSimulation[] }) {
  const tools = simulations[0]?.after.tools ?? [];
  if (tools.length === 0) return <EmptyState title="No tools to show." />;
  return (
    <Table caption="Tool access by persona" minWidth={`${12 + simulations.length * 10}rem`}>
      <THead>
        <TH>Tool</TH>
        {simulations.map((simulation) => (
          <TH key={simulation.persona.id}>{simulation.persona.name}</TH>
        ))}
      </THead>
      <TBody>
        {tools.map((tool) => (
          <TR key={tool.tool}>
            <TD nowrap className="font-medium">
              {tool.label}
            </TD>
            {simulations.map((simulation) => {
              const entry = simulation.after.tools.find((candidate) => candidate.tool === tool.tool);
              const previous = simulation.before?.tools.find((candidate) => candidate.tool === tool.tool);
              const changed = Boolean(simulation.before) && previous?.summary !== entry?.summary;
              return (
                <TD key={simulation.persona.id} title={entry?.basis} className={changed ? "bg-status-warn/15" : ""}>
                  <span className={!entry || entry.access === "none" ? "text-adsk-gray" : ""}>{entry?.summary ?? "—"}</span>
                  {changed && <span className="block text-[10px] text-adsk-gray">was {previous?.summary ?? "—"}</span>}
                </TD>
              );
            })}
          </TR>
        ))}
      </TBody>
    </Table>
  );
}

/** Workflows × personas: can initiate, and candidate steps. */
export function ReviewsMatrix({ simulations }: { simulations: PersonaSimulation[] }) {
  const workflows = new Map<string, string>();
  for (const simulation of simulations) {
    for (const entry of [...simulation.after.reviews, ...(simulation.before?.reviews ?? [])]) workflows.set(entry.workflowKey, entry.workflowName);
  }
  if (workflows.size === 0) return <EmptyState title="No review workflows in this model (or reviews were not captured)." />;
  return (
    <Table caption="Review participation by persona" minWidth={`${12 + simulations.length * 10}rem`}>
      <THead>
        <TH>Workflow</TH>
        {simulations.map((simulation) => (
          <TH key={simulation.persona.id}>{simulation.persona.name}</TH>
        ))}
      </THead>
      <TBody>
        {[...workflows.entries()].map(([key, name]) => (
          <TR key={key}>
            <TD nowrap className="font-medium">
              {name}
            </TD>
            {simulations.map((simulation) => {
              const entry = simulation.after.reviews.find((candidate) => candidate.workflowKey === key);
              const previous = simulation.before?.reviews.find((candidate) => candidate.workflowKey === key);
              const changed =
                Boolean(simulation.before) &&
                (entry?.canInitiate !== previous?.canInitiate || stepsText(entry) !== stepsText(previous));
              return (
                <TD key={simulation.persona.id} className={changed ? "bg-status-warn/15" : ""}>
                  {entry ? (
                    <span className="inline-flex items-center gap-1">
                      <StatusIcon tone={entry.canInitiate ? "good" : "default"} label={entry.canInitiate ? "Can initiate" : "Cannot initiate"} />
                      <span className="text-[11px]">{entry.steps.length ? `Steps ${entry.steps.map((step) => step.order).join(", ")}` : "—"}</span>
                    </span>
                  ) : (
                    <span className="text-adsk-gray">Removed</span>
                  )}
                  {changed && previous && (
                    <span className="block text-[10px] text-adsk-gray">
                      was {previous.canInitiate ? "initiator" : "not initiator"}
                      {previous.steps.length ? ` · steps ${previous.steps.map((step) => step.order).join(", ")}` : ""}
                    </span>
                  )}
                </TD>
              );
            })}
          </TR>
        ))}
      </TBody>
    </Table>
  );
}
