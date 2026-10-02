import type { Change, Persona, RegressionTest, Sandbox, TestRun, TestStatus } from "@/lib/model/types";
import { LEVEL_LABELS, type PermissionLevel } from "@/lib/model/permissions";
import { DiffList } from "@/components/DiffList";
import { SUITE_LABELS, SUITE_ORDER, changeCounts, statusMeta, testSummaryText } from "@/components/status";
import { Callout, Checkbox, Field, Input, Pill, StatusIcon, StatusPill, SupportLegend, TextLink, Textarea } from "@/components/ui";
import { ProjectPicker, type PickerPreset, type PickerProject } from "./ProjectPicker";

/**
 * The fields of a change package — shared by "New package" and "Edit draft".
 * Render inside a form (StickyForm). Field names match the package actions:
 * title, description, changeIds[], validationTestIds[], deploymentTargets[],
 * affectedPersonaIds[].
 */

export type AccessDelta = { path: string; before: PermissionLevel; after: PermissionLevel };

export type PersonaImpact = {
  persona: Persona;
  /** Folders whose effective access changes between the sandbox baseline and working model; null when it can't be simulated. */
  deltas: AccessDelta[] | null;
  error?: string;
};

export function levelLabel(level: PermissionLevel): string {
  return LEVEL_LABELS[level] ?? level;
}

/** "/Project Files/Commercial: View + Download → View" lines for a persona. */
export function AccessDeltaList({ deltas, limit = 6 }: { deltas: AccessDelta[]; limit?: number }) {
  if (deltas.length === 0) return <p className="text-[11px] text-adsk-gray">No folder access changes.</p>;
  const shown = deltas.slice(0, limit);
  return (
    <ul className="space-y-0.5 text-[11px]">
      {shown.map((delta) => (
        <li key={delta.path} className="flex flex-wrap items-baseline gap-x-1.5">
          <span className="block w-full truncate font-mono text-[10px] text-adsk-black" title={delta.path}>
            {delta.path}
          </span>
          <span className="text-adsk-gray">{levelLabel(delta.before)}</span>
          <span aria-hidden="true" className="text-adsk-gray">
            →
          </span>
          <span className="sr-only">to</span>
          <span className="font-medium text-adsk-black">{levelLabel(delta.after)}</span>
        </li>
      ))}
      {deltas.length > shown.length && <li className="text-adsk-gray">and {deltas.length - shown.length} more folders</li>}
    </ul>
  );
}

function lastStatus(run: TestRun | null, testId: string): TestStatus | undefined {
  return run?.results.find((result) => result.testId === testId)?.status;
}

export function PackageFields({
  sandbox,
  changes,
  selectedChangeIds,
  missingChanges = [],
  tests,
  lastRun,
  selectedTestIds,
  projects,
  selectedTargets,
  presets,
  personas,
  selectedPersonaIds,
  title,
  description,
}: {
  sandbox: Sandbox;
  /** The sandbox's current diff. */
  changes: Change[];
  /** Omitted ⇒ every change starts selected. */
  selectedChangeIds?: string[];
  /** Packaged changes that are no longer in the sandbox (edit only). */
  missingChanges?: Change[];
  tests: RegressionTest[];
  lastRun: TestRun | null;
  selectedTestIds: string[];
  projects: PickerProject[];
  selectedTargets: string[];
  presets: PickerPreset[];
  personas: PersonaImpact[];
  selectedPersonaIds: string[];
  title: string;
  description: string;
}) {
  const counts = changeCounts(changes);
  const selectedTests = new Set(selectedTestIds);
  const selectedPersonas = new Set(selectedPersonaIds);
  const bySuite = SUITE_ORDER.map((suite) => ({ suite, tests: tests.filter((test) => test.suite === suite) })).filter(
    (group) => group.tests.length > 0,
  );

  return (
    <div className="space-y-6">
      <fieldset className="grid gap-3 md:grid-cols-2">
        <legend className="mb-2 font-legend text-sm text-adsk-black">1 · What the package is</legend>
        <Field label="Title" htmlFor="pkg-title" hint="Release-note style, e.g. “2027 Standard Project Permissions”.">
          <Input id="pkg-title" name="title" defaultValue={title} required maxLength={160} />
        </Field>
        <Field
          label="Description"
          htmlFor="pkg-description"
          hint="Why the change, who it affects, and how it should roll out. Approvers read this first."
          className="md:col-span-2"
        >
          <Textarea id="pkg-description" name="description" defaultValue={description} rows={3} className="font-sans" />
        </Field>
      </fieldset>

      <fieldset className="space-y-2">
        <legend className="mb-1 font-legend text-sm text-adsk-black">2 · Changes it carries</legend>
        <p className="text-xs text-adsk-gray">
          {counts.total} change{counts.total === 1 ? "" : "s"} in sandbox{" "}
          <TextLink href={`/sandboxes/${encodeURIComponent(sandbox.id)}`}>{sandbox.name}</TextLink> against its baseline:{" "}
          {counts.api} through the API, {counts.needsValidation} needing validation, {counts.manual} manual
          {counts.highRisk > 0 ? `, ${counts.highRisk} high risk` : ""}
          {counts.irreversible > 0 ? `, ${counts.irreversible} not reversible` : ""}. Untick anything that should ship separately.
        </p>
        <SupportLegend />
        {missingChanges.length > 0 && (
          <Callout tone="warn" title="Some packaged changes are no longer in the sandbox">
            <p>
              Saving drops {missingChanges.length === 1 ? "this change" : "these changes"} from the draft, because the
              sandbox no longer makes {missingChanges.length === 1 ? "it" : "them"}:
            </p>
            <ul className="list-disc pl-4">
              {missingChanges.map((change) => (
                <li key={change.id}>{change.label}</li>
              ))}
            </ul>
          </Callout>
        )}
        <DiffList changes={changes} selectable selectedIds={selectedChangeIds} name="changeIds" emptyLabel="The sandbox has no changes." />
      </fieldset>

      <fieldset className="space-y-2">
        <legend className="mb-1 font-legend text-sm text-adsk-black">3 · Validation tests</legend>
        <p className="text-xs text-adsk-gray">
          These run again after every deployment wave, on every project. Pre-selected: enabled tests that passed in the
          sandbox&apos;s latest run
          {lastRun ? (
            <>
              {" "}
              (<TextLink href={`/tests/runs/${encodeURIComponent(lastRun.id)}`}>run {lastRun.id}</TextLink>:{" "}
              {testSummaryText(lastRun.summary)})
            </>
          ) : (
            " — this sandbox has no run since its last edit, so nothing is pre-selected"
          )}
          .
        </p>
        {tests.length === 0 ? (
          <Callout tone="warn" title="No regression tests in this workspace">
            Add tests from the <TextLink href="/tests/library">test library</TextLink>. Without validation tests a wave is
            checked by read-back verification only.
          </Callout>
        ) : (
          <div className="grid gap-3 lg:grid-cols-2">
            {bySuite.map((group) => (
              <div key={group.suite} className="rounded border border-adsk-lightgray bg-adsk-white p-3">
                <p className="mb-1.5 font-legend text-xs text-adsk-black">{SUITE_LABELS[group.suite]}</p>
                <ul className="space-y-1">
                  {group.tests.map((test) => {
                    const status = lastStatus(lastRun, test.id);
                    const meta = status ? statusMeta("test", status) : null;
                    return (
                      <li key={test.id} className="flex items-start gap-2">
                        <Checkbox
                          name="validationTestIds"
                          value={test.id}
                          defaultChecked={selectedTests.has(test.id)}
                          label={test.name}
                          hint={test.enabled ? undefined : "Disabled — reported as skipped if it runs"}
                          className="flex-1"
                        />
                        <span className="flex shrink-0 items-center gap-1">
                          <StatusPill kind="severity" value={test.severity} />
                          {meta ? (
                            <StatusIcon tone={meta.tone} label={`Last run: ${meta.label}`} />
                          ) : (
                            <span className="text-[10px] text-adsk-gray" title="Not in the latest run">
                              —
                            </span>
                          )}
                        </span>
                      </li>
                    );
                  })}
                </ul>
              </div>
            ))}
          </div>
        )}
      </fieldset>

      <fieldset className="space-y-2">
        <legend className="mb-1 font-legend text-sm text-adsk-black">4 · Deployment targets</legend>
        <p className="text-xs text-adsk-gray">
          The projects this package may be rolled out to. Pilots and waves are chosen from these after approval. Change Lab
          can&apos;t read which template a project was created from, so check the list rather than relying on a quick
          selection alone.
        </p>
        <ProjectPicker projects={projects} defaultSelected={selectedTargets} presets={presets} />
      </fieldset>

      <fieldset className="space-y-2">
        <legend className="mb-1 font-legend text-sm text-adsk-black">5 · Affected personas</legend>
        <p className="text-xs text-adsk-gray">
          Pre-selected: personas whose simulated folder access differs between the sandbox baseline and its working model.
          Approvers see these deltas. Add anyone else the change affects (workflow or tool changes don&apos;t show as folder
          access).
        </p>
        {personas.length === 0 ? (
          <Callout tone="info">
            No test personas yet. <TextLink href="/personas">Create personas</TextLink> to see who a change affects.
          </Callout>
        ) : (
          <ul className="grid gap-2 lg:grid-cols-2">
            {personas.map(({ persona, deltas, error }) => (
              <li key={persona.id} className="rounded border border-adsk-lightgray bg-adsk-white p-3">
                <div className="flex items-start justify-between gap-2">
                  <Checkbox
                    name="affectedPersonaIds"
                    value={persona.id}
                    defaultChecked={selectedPersonas.has(persona.id)}
                    label={<span className="font-medium">{persona.name}</span>}
                    hint={`${persona.companyName} · ${persona.roleNames.join(", ") || "no role"}${persona.projectAdmin ? " · project admin" : ""}`}
                  />
                  {deltas && deltas.length > 0 ? (
                    <Pill tone="info">{deltas.length} folder{deltas.length === 1 ? "" : "s"} change</Pill>
                  ) : deltas ? (
                    <Pill>No access change</Pill>
                  ) : (
                    <Pill tone="warn">Not simulated</Pill>
                  )}
                </div>
                <div className="mt-1.5 pl-6">
                  {deltas ? <AccessDeltaList deltas={deltas} /> : <p className="text-[11px] text-adsk-gray">{error}</p>}
                </div>
              </li>
            ))}
          </ul>
        )}
      </fieldset>
    </div>
  );
}
