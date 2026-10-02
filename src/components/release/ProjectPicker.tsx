"use client";

import { useMemo, useState } from "react";
import { Pill, buttonClass, inputClass } from "@/components/ui";

/**
 * Multi-select of hub projects for a package's deployment targets: a filter,
 * quick selections ("All production projects", "Same targets as CP-0024") and
 * a scrolling checkbox list. Every checkbox stays in the DOM while filtered
 * out, so the form always submits the whole selection.
 */

export type PickerProject = {
  id: string;
  name: string;
  type?: string;
  status?: string;
  classification?: string;
  platform?: string;
};

export type PickerPreset = { label: string; ids: string[]; hint?: string };

export function ProjectPicker({
  projects,
  name = "deploymentTargets",
  defaultSelected = [],
  presets = [],
  maxHeight = "22rem",
}: {
  projects: PickerProject[];
  name?: string;
  defaultSelected?: string[];
  presets?: PickerPreset[];
  maxHeight?: string;
}) {
  const [selected, setSelected] = useState<Set<string>>(() => new Set(defaultSelected));
  const [filter, setFilter] = useState("");

  const needle = filter.trim().toLowerCase();
  const matches = useMemo(
    () =>
      new Set(
        projects
          .filter(
            (project) =>
              !needle ||
              project.name.toLowerCase().includes(needle) ||
              (project.type ?? "").toLowerCase().includes(needle) ||
              (project.status ?? "").toLowerCase().includes(needle),
          )
          .map((project) => project.id),
      ),
    [projects, needle],
  );
  const known = useMemo(() => new Set(projects.map((project) => project.id)), [projects]);
  // Targets saved on a draft that the hub no longer lists still count (and are submitted).
  const unknownSelected = [...selected].filter((id) => !known.has(id));

  function toggle(id: string, on: boolean) {
    setSelected((current) => {
      const next = new Set(current);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });
  }

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-end gap-2">
        <div className="w-64 max-w-full">
          <label className="sr-only" htmlFor={`${name}-filter`}>
            Filter projects
          </label>
          <input
            id={`${name}-filter`}
            type="search"
            value={filter}
            onChange={(event) => setFilter(event.target.value)}
            placeholder="Filter by name, type or status"
            className={inputClass}
          />
        </div>
        {presets.map((preset) => (
          <button
            key={preset.label}
            type="button"
            title={preset.hint}
            onClick={() => setSelected(new Set(preset.ids))}
            className={buttonClass("secondary", "sm")}
          >
            {preset.label} ({preset.ids.length})
          </button>
        ))}
        {needle && (
          <button
            type="button"
            onClick={() => setSelected((current) => new Set([...current, ...matches]))}
            className={buttonClass("ghost", "sm")}
          >
            Add the {matches.size} shown
          </button>
        )}
        <button type="button" onClick={() => setSelected(new Set())} className={buttonClass("ghost", "sm")}>
          Clear
        </button>
        <span className="tnum ml-auto text-[11px] text-adsk-gray" aria-live="polite">
          {selected.size} of {projects.length} selected
        </span>
      </div>

      <ul className="divide-y divide-adsk-offwhite overflow-y-auto rounded border border-adsk-lightgray bg-adsk-white" style={{ maxHeight }}>
        {projects.map((project) => {
          const id = `${name}-${project.id}`;
          const notActive = project.status && project.status !== "active";
          return (
            <li key={project.id} className={matches.has(project.id) ? "" : "hidden"}>
              <label htmlFor={id} className="flex cursor-pointer items-center gap-2 px-2.5 py-1 text-xs hover:bg-adsk-offwhite">
                <input
                  id={id}
                  type="checkbox"
                  name={name}
                  value={project.id}
                  checked={selected.has(project.id)}
                  onChange={(event) => toggle(project.id, event.target.checked)}
                  className="accent-adsk-yellow"
                />
                <span className="min-w-0 flex-1 truncate text-adsk-black" title={project.name}>
                  {project.name}
                </span>
                {project.type && <span className="hidden shrink-0 text-[10px] text-adsk-gray sm:inline">{project.type}</span>}
                {project.platform && project.platform !== "acc" && (
                  <Pill tone="warn" title="Not an Autodesk Construction Cloud project">
                    {project.platform}
                  </Pill>
                )}
                {notActive && <Pill tone="warn">{project.status}</Pill>}
              </label>
            </li>
          );
        })}
        {projects.length === 0 && <li className="px-2.5 py-3 text-xs text-adsk-gray">The hub lists no projects.</li>}
      </ul>
      {unknownSelected.map((id) => (
        <input key={id} type="hidden" name={name} value={id} />
      ))}
      {unknownSelected.length > 0 && (
        <p className="text-[11px] text-adsk-gray">
          {unknownSelected.length} selected target{unknownSelected.length === 1 ? " is" : "s are"} not in the hub&apos;s project list
          any more; {unknownSelected.length === 1 ? "it stays" : "they stay"} selected until you clear the selection.
        </p>
      )}
    </div>
  );
}
