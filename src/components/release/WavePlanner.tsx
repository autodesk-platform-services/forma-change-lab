"use client";

import { useMemo, useState } from "react";
import type { FormAction } from "@/components/ConfirmAction";
import { Callout, Checkbox, Field, Input, Pill, StatusIcon, buttonClass, inputClass } from "@/components/ui";
import { StickyForm } from "./StickyForm";

/**
 * Release wave planner: Sandbox (automatic) → Pilot projects → Wave 1 →
 * Enterprise rollout, with live per-wave counts against the workspace's
 * projects-per-wave limit and the deployment policy. Submits the plan to
 * planDeployment through `action`; the server re-validates everything.
 */

export type WaveAssignment = "pilot" | "wave" | "enterprise" | "exclude";

export type PlannerProject = {
  id: string;
  name: string;
  type?: string;
  /** Short signals: "Dry check: 1 change would fail", "Verified in DEP-0007". */
  notes?: string[];
  /** Tints the row: the project has a known problem (would fail, not active…). */
  warn?: boolean;
};

const STAGES: Array<{ key: Exclude<WaveAssignment, "exclude">; stage: number; defaultName: string; hint: string }> = [
  { key: "pilot", stage: 2, defaultName: "Pilot projects", hint: "A couple of real projects. If something breaks, it breaks here first." },
  { key: "wave", stage: 3, defaultName: "Wave 1", hint: "A selected wave, about 20 projects." },
  { key: "enterprise", stage: 4, defaultName: "Enterprise rollout", hint: "Every remaining eligible project." },
];

const OPTION_LABELS: Record<WaveAssignment, string> = {
  pilot: "Pilot projects",
  wave: "Wave 1",
  enterprise: "Enterprise rollout",
  exclude: "Not in this deployment",
};

export function WavePlanner({
  packageId,
  action,
  projects,
  initial,
  maxProjectsPerWave,
  policy,
  sandboxStage,
  defaultWaveSize = 20,
  disabledReason,
  manualPromotionRequired = false,
}: {
  packageId: string;
  action: FormAction;
  projects: PlannerProject[];
  initial: Record<string, WaveAssignment>;
  maxProjectsPerWave: number;
  policy: { maxExceptionsPerWave: number; haltOnFailure: boolean; requireManualPromotion: boolean };
  /** What Stage 1 does for this package's sandbox. */
  sandboxStage: { title: string; detail: string };
  defaultWaveSize?: number;
  /** Set when the package can't be planned (not approved, open deployment). */
  disabledReason?: string;
  /** Live releases always need a fresh typed confirmation per wave. */
  manualPromotionRequired?: boolean;
}) {
  const [assignment, setAssignment] = useState<Record<string, WaveAssignment>>(() => ({ ...initial }));
  const [names, setNames] = useState<Record<string, string>>(() =>
    Object.fromEntries(STAGES.map((stage) => [stage.key, stage.defaultName])),
  );
  const [waveSize, setWaveSize] = useState(String(defaultWaveSize));
  const [filter, setFilter] = useState("");

  const counts = useMemo(() => {
    const out: Record<WaveAssignment, number> = { pilot: 0, wave: 0, enterprise: 0, exclude: 0 };
    for (const project of projects) out[assignment[project.id] ?? "exclude"] += 1;
    return out;
  }, [assignment, projects]);

  const overLimit = STAGES.filter((stage) => counts[stage.key] > maxProjectsPerWave);
  const emptyPlan = counts.pilot + counts.wave + counts.enterprise === 0;
  const unnamed = STAGES.filter((stage) => counts[stage.key] > 0 && !names[stage.key].trim());
  const problems = [
    ...overLimit.map(
      (stage) => `${names[stage.key] || stage.defaultName} has ${counts[stage.key]} projects; the limit is ${maxProjectsPerWave} per wave.`,
    ),
    ...unnamed.map((stage) => `Stage ${stage.stage} needs a name.`),
    ...(emptyPlan ? ["Put at least one project in a wave."] : []),
  ];

  function resplit() {
    const size = Math.max(0, Math.floor(Number(waveSize) || 0));
    setAssignment((current) => {
      const next = { ...current };
      let placed = 0;
      for (const project of projects) {
        const now = next[project.id] ?? "exclude";
        if (now === "pilot" || now === "exclude") continue;
        next[project.id] = placed < size ? "wave" : "enterprise";
        placed += 1;
      }
      return next;
    });
  }

  function setAll(from: WaveAssignment, to: WaveAssignment) {
    setAssignment((current) => {
      const next = { ...current };
      for (const project of projects) if ((next[project.id] ?? "exclude") === from) next[project.id] = to;
      return next;
    });
  }

  const needle = filter.trim().toLowerCase();

  return (
    <StickyForm
      action={action}
      hidden={{ packageId }}
      buttons={[
        {
          label: "Plan deployment",
          pendingLabel: "Planning…",
          disabled: problems.length > 0 || Boolean(disabledReason),
          title: disabledReason ?? (problems.length ? problems.join(" ") : undefined),
        },
      ]}
      footer={
        disabledReason ??
        "Planning writes nothing to Forma. Each wave is started from the deployment monitor, with a typed confirmation."
      }
    >
      {/* Hidden plan: one input per project per wave. */}
      {projects.map((project) => {
        const value = assignment[project.id] ?? "exclude";
        return value === "exclude" ? null : <input key={project.id} type="hidden" name={value} value={project.id} />;
      })}

      <ol className="grid gap-2 md:grid-cols-2 xl:grid-cols-4" aria-label="Release stages">
        <li className="rounded-lg border border-adsk-lightgray bg-adsk-offwhite p-3">
          <p className="text-[9px] font-medium uppercase tracking-wider text-adsk-gray">Stage 1 · automatic</p>
          <p className="font-legend text-xs text-adsk-black">{sandboxStage.title}</p>
          <p className="mt-1 text-[11px] text-adsk-gray">{sandboxStage.detail}</p>
        </li>
        {STAGES.map((stage) => {
          const count = counts[stage.key];
          const over = count > maxProjectsPerWave;
          return (
            <li
              key={stage.key}
              className={`rounded-lg border bg-adsk-white p-3 ${over ? "border-status-fail" : "border-adsk-lightgray"}`}
            >
              <p className="text-[9px] font-medium uppercase tracking-wider text-adsk-gray">Stage {stage.stage}</p>
              <label className="sr-only" htmlFor={`wave-name-${stage.key}`}>
                Stage {stage.stage} name
              </label>
              <input
                id={`wave-name-${stage.key}`}
                name={`${stage.key}Name`}
                value={names[stage.key]}
                onChange={(event) => setNames((current) => ({ ...current, [stage.key]: event.target.value }))}
                maxLength={60}
                className={`${inputClass} mt-0.5 font-legend`}
              />
              <p className={`tnum mt-1.5 text-lg font-semibold ${over ? "text-status-fail" : "text-adsk-black"}`}>
                {count}
                <span className="ml-1 text-[11px] font-normal text-adsk-gray">
                  project{count === 1 ? "" : "s"} · limit {maxProjectsPerWave}
                </span>
              </p>
              <p className="text-[11px] text-adsk-gray">{count === 0 ? "Empty — this stage is skipped." : stage.hint}</p>
            </li>
          );
        })}
      </ol>
      <p className="mt-2 text-[11px] text-adsk-gray">
        After each stage Change Lab re-reads every project, verifies each change against Forma and runs the package&apos;s
        validation tests again before the next stage can start.
      </p>

      {problems.length > 0 && (
        <Callout tone="danger" className="mt-3" role="alert">
          <ul className="list-disc pl-4">
            {problems.map((problem) => (
              <li key={problem}>{problem}</li>
            ))}
          </ul>
        </Callout>
      )}

      <div className="mt-5 grid gap-4 lg:grid-cols-3">
        <div className="lg:col-span-2">
          <div className="mb-2 flex flex-wrap items-end gap-2">
            <Field label="Wave 1 size" htmlFor="wave-size" className="w-28">
              <Input
                id="wave-size"
                type="number"
                min={0}
                max={maxProjectsPerWave}
                value={waveSize}
                onChange={(event) => setWaveSize(event.target.value)}
              />
            </Field>
            <button type="button" onClick={resplit} className={buttonClass("secondary", "sm")}>
              Re-split Wave 1 / Enterprise
            </button>
            <button type="button" onClick={() => setAll("exclude", "enterprise")} className={buttonClass("ghost", "sm")}>
              Include every excluded project
            </button>
            <div className="ml-auto w-56">
              <label className="sr-only" htmlFor="wave-filter">
                Filter projects
              </label>
              <input
                id="wave-filter"
                type="search"
                value={filter}
                onChange={(event) => setFilter(event.target.value)}
                placeholder="Filter projects"
                className={inputClass}
              />
            </div>
          </div>
          <div className="max-h-[32rem] overflow-y-auto rounded border border-adsk-lightgray">
            <table className="w-full border-collapse text-left text-xs">
              <caption className="sr-only">Projects and their stage</caption>
              <thead className="sticky top-0 z-10 bg-adsk-white text-[11px] uppercase tracking-wide text-adsk-gray">
                <tr className="border-b border-adsk-lightgray">
                  <th scope="col" className="py-2 pl-3 pr-3 font-medium">
                    Project
                  </th>
                  <th scope="col" className="py-2 pr-3 font-medium">
                    Signals
                  </th>
                  <th scope="col" className="w-48 py-2 pr-3 font-medium">
                    Stage
                  </th>
                </tr>
              </thead>
              <tbody className="tnum">
                {projects.map((project) => {
                  const value = assignment[project.id] ?? "exclude";
                  const hidden =
                    needle && !project.name.toLowerCase().includes(needle) && !(project.type ?? "").toLowerCase().includes(needle);
                  return (
                    <tr
                      key={project.id}
                      className={`border-b border-adsk-offwhite align-top ${hidden ? "hidden" : ""} ${project.warn ? "bg-status-warn/10" : ""}`}
                    >
                      <td className="py-1.5 pl-3 pr-3">
                        <span className={value === "exclude" ? "text-adsk-gray line-through" : "text-adsk-black"}>{project.name}</span>
                        {project.type && <span className="block text-[10px] text-adsk-gray">{project.type}</span>}
                      </td>
                      <td className="py-1.5 pr-3 text-[11px]">
                        {project.notes && project.notes.length > 0 ? (
                          <ul className="space-y-0.5">
                            {project.notes.map((note) => (
                              <li key={note} className="flex items-start gap-1">
                                {project.warn && <StatusIcon tone="warn" label="Attention" />}
                                <span>{note}</span>
                              </li>
                            ))}
                          </ul>
                        ) : (
                          <span className="text-adsk-gray">—</span>
                        )}
                      </td>
                      <td className="py-1.5 pr-3">
                        <label className="sr-only" htmlFor={`stage-${project.id}`}>
                          Stage for {project.name}
                        </label>
                        <select
                          id={`stage-${project.id}`}
                          value={value}
                          onChange={(event) =>
                            setAssignment((current) => ({ ...current, [project.id]: event.target.value as WaveAssignment }))
                          }
                          className={`${inputClass} mt-0`}
                        >
                          {(Object.keys(OPTION_LABELS) as WaveAssignment[]).map((option) => (
                            <option key={option} value={option}>
                              {option === "exclude" ? OPTION_LABELS.exclude : names[option] || OPTION_LABELS[option]}
                            </option>
                          ))}
                        </select>
                      </td>
                    </tr>
                  );
                })}
                {projects.length === 0 && (
                  <tr>
                    <td colSpan={3} className="px-3 py-4 text-adsk-gray">
                      No projects to plan.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
          <p className="mt-1 text-[11px] text-adsk-gray">
            {counts.exclude > 0 ? `${counts.exclude} project${counts.exclude === 1 ? "" : "s"} left out. ` : ""}A project
            deploys in one wave only.
          </p>
        </div>

        <fieldset className="space-y-3 rounded-lg border border-adsk-lightgray bg-adsk-white p-3">
          <legend className="px-1 font-legend text-xs text-adsk-black">Release policy</legend>
          <Field
            label="Exceptions allowed per wave"
            htmlFor="maxExceptionsPerWave"
            hint="More open exceptions than this pauses the rollout until they are accepted, retried or rolled back. 0 pauses on the first one."
          >
            <Input
              id="maxExceptionsPerWave"
              name="maxExceptionsPerWave"
              type="number"
              min={0}
              max={maxProjectsPerWave}
              defaultValue={policy.maxExceptionsPerWave}
              required
            />
          </Field>
          <Checkbox
            name="haltOnFailure"
            defaultChecked={policy.haltOnFailure}
            label="Halt a wave at the first failed project"
            hint="A project that could not be processed stops the wave instead of carrying on."
          />
          <Checkbox
            name="requireManualPromotion"
            defaultChecked={manualPromotionRequired || policy.requireManualPromotion}
            disabled={manualPromotionRequired}
            label="Require a person to promote each wave"
            hint={manualPromotionRequired
              ? "Live releases require a person and typed confirmation for every wave."
              : "Every wave after the first waits for someone to start it from the monitor."}
          />
          {manualPromotionRequired && <input type="hidden" name="requireManualPromotion" value="on" />}
          <div className="flex flex-wrap gap-1 pt-1">
            <Pill title="From Settings">Limit {maxProjectsPerWave} projects per wave</Pill>
          </div>
        </fieldset>
      </div>
    </StickyForm>
  );
}
