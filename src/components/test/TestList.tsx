import Link from "next/link";
import type { ReactNode } from "react";
import type { ActionResult } from "@/app/actions";
import { ActionForm } from "@/components/ConfirmAction";
import { SUITE_HINTS, SUITE_LABELS, statusMeta } from "@/components/status";
import { Chip, EmptyState, LinkButton, Pill, StatusIcon, StatusPill, Time } from "@/components/ui";
import type { RegressionTest, TestSuite } from "@/lib/model/types";
import { KIND_META } from "./assertion-form";
import type { LastResult } from "./reference";

/**
 * Tests of one or more suites: what each asserts in plain words, severity,
 * enabled toggle, and its latest result per target. Server-compatible; the
 * toggle is an ActionForm.
 */

export type TestRow = { test: RegressionTest; statement: string; lastResults: LastResult[] };

const TARGET_KIND_LABELS: Record<LastResult["targetKind"], string> = {
  sandbox: "Sandbox",
  snapshot: "Snapshot",
  project: "Project",
  deployment: "Deployment",
};

function LastResults({ results }: { results: LastResult[] }) {
  if (results.length === 0) return <span className="text-[11px] text-adsk-gray">Not run yet</span>;
  return (
    <ul className="space-y-1">
      {results.map((result) => {
        const meta = statusMeta("test", result.status);
        return (
          <li key={result.runId} className="flex items-start gap-1.5 text-[11px]">
            <StatusIcon tone={meta.tone} label={meta.label} />
            <Link
              href={`/tests/runs/${encodeURIComponent(result.runId)}`}
              className="min-w-0 text-adsk-link hover:underline"
              title={`${meta.label}: ${result.message}`}
            >
              <span className="text-adsk-gray">{TARGET_KIND_LABELS[result.targetKind]}</span> {result.targetLabel}
            </Link>
            <span className="shrink-0 text-adsk-gray">
              <Time value={result.at} mode="relative" />
            </span>
          </li>
        );
      })}
    </ul>
  );
}

export function TestList({
  groups,
  returnTo,
  toggleAction,
  emptyAction,
}: {
  groups: Array<{ suite: TestSuite; rows: TestRow[] }>;
  returnTo: string;
  toggleAction: (formData: FormData) => Promise<ActionResult>;
  emptyAction?: ReactNode;
}) {
  const total = groups.reduce((sum, group) => sum + group.rows.length, 0);
  if (total === 0) {
    return (
      <div className="p-4">
        <EmptyState title="No tests in this suite yet." action={emptyAction}>
          Add the ready-made ones from the test library, or write your own with the builder below. Tests are evaluated
          against a sandbox, a snapshot or a fresh capture of a project.
        </EmptyState>
      </div>
    );
  }
  return (
    <div>
      {groups.map((group) => (
        <section key={group.suite} className="border-b border-adsk-lightgray last:border-b-0">
          <header className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5 bg-adsk-offwhite px-3 py-1.5">
            <h3 className="text-xs text-adsk-black">{SUITE_LABELS[group.suite]}</h3>
            <span className="text-[10px] text-adsk-gray">
              {group.rows.length} · {SUITE_HINTS[group.suite]}
            </span>
          </header>
          {group.rows.length === 0 ? (
            <p className="px-3 py-2 text-[11px] text-adsk-gray">No {SUITE_LABELS[group.suite].toLowerCase()} tests.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-left text-xs" style={{ minWidth: "52rem" }}>
                <caption className="sr-only">{SUITE_LABELS[group.suite]} tests</caption>
                <thead className="text-[11px] uppercase tracking-wide text-adsk-gray">
                  <tr className="border-b border-adsk-lightgray">
                    <th scope="col" className="py-2 pl-3 pr-3 font-medium">
                      Test
                    </th>
                    <th scope="col" className="py-2 pr-3 font-medium">
                      Severity
                    </th>
                    <th scope="col" className="py-2 pr-3 font-medium">
                      Enabled
                    </th>
                    <th scope="col" className="py-2 pr-3 font-medium">
                      Last result per target
                    </th>
                    <th scope="col" className="py-2 pr-3 font-medium">
                      <span className="sr-only">Actions</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {group.rows.map(({ test, statement, lastResults }) => (
                    <tr
                      key={test.id}
                      id={`test-${test.id}`}
                      className={`scroll-mt-4 border-b border-adsk-offwhite align-top hover:bg-adsk-offwhite target:bg-adsk-yellow/30 ${test.enabled ? "" : "opacity-70"}`}
                    >
                      <th scope="row" className="max-w-xl py-2 pl-3 pr-3 text-left font-normal">
                        <span className="font-medium text-adsk-black">{test.name}</span>
                        <span className="mt-0.5 block text-[11px] text-adsk-black">
                          <span aria-hidden="true" className="mr-1 text-adsk-gray">
                            ✓
                          </span>
                          {statement}
                        </span>
                        {test.description && <span className="mt-0.5 block text-[11px] text-adsk-gray">{test.description}</span>}
                        <span className="mt-1 flex flex-wrap gap-1">
                          <Chip title={KIND_META[test.assertion.kind]?.hint}>{KIND_META[test.assertion.kind]?.label ?? test.assertion.kind}</Chip>
                          {test.libraryKey && <Chip title={`Library template ${test.libraryKey}`}>Library</Chip>}
                          {test.tags.map((tag) => (
                            <Chip key={tag} className="text-adsk-gray">
                              {tag}
                            </Chip>
                          ))}
                        </span>
                      </th>
                      <td className="py-2 pr-3">
                        <StatusPill kind="severity" value={test.severity} />
                      </td>
                      <td className="py-2 pr-3">
                        <div className="flex flex-col items-start gap-1">
                          {test.enabled ? <Pill tone="good">Enabled</Pill> : <Pill>Disabled</Pill>}
                          <ActionForm
                            action={toggleAction}
                            hidden={{ id: test.id, enabled: test.enabled ? "false" : "true", returnTo }}
                            submitLabel={test.enabled ? "Disable" : "Enable"}
                            pendingLabel="…"
                            size="xs"
                            variant="ghost"
                          />
                        </div>
                      </td>
                      <td className="min-w-[16rem] py-2 pr-3">
                        <LastResults results={lastResults} />
                      </td>
                      <td className="py-2 pr-3 text-right">
                        <LinkButton href={`${returnTo}?edit=${encodeURIComponent(test.id)}#builder`} size="xs">
                          Edit
                        </LinkButton>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      ))}
    </div>
  );
}
