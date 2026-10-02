import Link from "next/link";
import type { ActionResult } from "@/app/actions";
import { ActionForm } from "@/components/ConfirmAction";
import { SUITE_LABELS, testSummaryText, testSummaryTone } from "@/components/status";
import { Callout, Checkbox, EmptyState, Field, Pill, Select, StatusIcon, Time } from "@/components/ui";
import type { TestRun, TestSuite, Workspace } from "@/lib/model/types";
import type { Option } from "./types";

/** "Run tests" form and the recent-runs list for the suite pages. Server-compatible. */

export type TargetGroup = { label: string; options: Option[] };

export function RunTestsForm({
  action,
  groups,
  defaultTarget,
  suites,
  suiteCounts,
  projectsProblem,
  workspace,
}: {
  action: (formData: FormData) => Promise<ActionResult>;
  groups: TargetGroup[];
  defaultTarget: string;
  suites: TestSuite[];
  suiteCounts: Partial<Record<TestSuite, number>>;
  projectsProblem: string | null;
  workspace: Workspace;
}) {
  const total = suites.reduce((sum, suite) => sum + (suiteCounts[suite] ?? 0), 0);
  if (groups.length === 0) {
    return (
      <EmptyState title="Nothing to run against yet.">
        Create a sandbox or capture a snapshot first; projects appear here once the hub lists them.
      </EmptyState>
    );
  }
  return (
    <ActionForm action={action} submitLabel={`Run ${total} test${total === 1 ? "" : "s"}`} pendingLabel="Running…" variant="primary" disabled={total === 0}>
      <Field
        label="Target"
        htmlFor="run-target"
        hint={
          workspace === "live"
            ? "A project is captured first — a read-only capture of the default domains. On a large hub this can take a minute; absent domains are skipped, never passed."
            : "A sandbox runs on its working copy; a project is captured first, so the run points at the exact state it judged."
        }
      >
        <Select id="run-target" name="target" defaultValue={defaultTarget} required>
          {groups.map((group) => (
            <optgroup key={group.label} label={group.label}>
              {group.options.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </optgroup>
          ))}
        </Select>
      </Field>
      {suites.length > 1 ? (
        <fieldset>
          <legend className="font-legend text-[10px] uppercase tracking-wide text-adsk-gray">Suites</legend>
          <div className="mt-1 flex flex-wrap gap-x-4 gap-y-1">
            {suites.map((suite) => (
              <Checkbox key={suite} name="suites" value={suite} defaultChecked label={`${SUITE_LABELS[suite]} (${suiteCounts[suite] ?? 0})`} />
            ))}
          </div>
        </fieldset>
      ) : (
        <input type="hidden" name="suites" value={suites[0]} />
      )}
      {projectsProblem && (
        <Callout tone="warn" className="mt-1">
          {projectsProblem} Sandboxes and snapshots still work.
        </Callout>
      )}
    </ActionForm>
  );
}

export function RecentRunsList({ runs, emptyLabel = "No runs yet." }: { runs: TestRun[]; emptyLabel?: string }) {
  if (runs.length === 0) return <p className="text-xs text-adsk-gray">{emptyLabel}</p>;
  return (
    <ul className="divide-y divide-adsk-offwhite">
      {runs.map((run) => {
        const tone = testSummaryTone(run.summary);
        return (
          <li key={run.id} className="flex items-start gap-2 py-1.5 text-xs">
            <StatusIcon tone={tone === "bad" ? "bad" : tone === "good" ? "good" : "default"} label={testSummaryText(run.summary)} />
            <div className="min-w-0 flex-1">
              <Link href={`/tests/runs/${encodeURIComponent(run.id)}`} className="font-mono text-[11px] text-adsk-link hover:underline">
                {run.id}
              </Link>{" "}
              <span className="text-adsk-black">{run.target.label}</span>
              <span className="block text-[11px] text-adsk-gray">
                {testSummaryText(run.summary)} · <Time value={run.startedAt} mode="relative" />
              </span>
            </div>
            {run.summary.failed > 0 && <Pill tone="bad">{run.summary.failed} failed</Pill>}
          </li>
        );
      })}
    </ul>
  );
}
