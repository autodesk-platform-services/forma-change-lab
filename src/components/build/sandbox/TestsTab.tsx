import Link from "next/link";
import { runSandboxTestsAction } from "@/app/sandboxes/[id]/actions";
import { ActionForm } from "@/components/ConfirmAction";
import { TestResultsTable, TestSummaryBar } from "@/components/TestResultsTable";
import type { Persona, TestRun, TestSuite } from "@/lib/model/types";
import { SUITE_HINTS, SUITE_LABELS, SUITE_ORDER, testSummaryText, testSummaryTone } from "@/components/status";
import {
  Callout,
  Card,
  EmptyState,
  LinkButton,
  Pill,
  TBody,
  TD,
  TH,
  THead,
  TR,
  Table,
  TextLink,
  Time,
} from "@/components/ui";
import { CheckboxGrid, ReadOnlyNote, type WorkbenchData } from "./shared";

export function TestsTab({
  sandbox,
  editable,
  latestRun,
  runs,
  personas,
  testCount,
  suiteCounts,
}: WorkbenchData & {
  /** The run that describes the working model as it is now (sandbox.lastTestRunId). */
  latestRun: TestRun | null;
  /** Every run on this sandbox, newest first. */
  runs: TestRun[];
  personas: Persona[];
  testCount: number;
  suiteCounts: Partial<Record<TestSuite, number>>;
}) {
  const stale = !latestRun && runs.length > 0 ? runs[0] : null;
  return (
    <div className="space-y-4">
      <div className="grid gap-4 xl:grid-cols-3">
        <Card
          className="xl:col-span-2"
          title="Run tests on this sandbox"
          subtitle="Evaluates the regression tests against the working model. Any later edit clears the result, so a package always cites a run of the model exactly as it is."
        >
          {!editable ? (
            <ReadOnlyNote />
          ) : testCount === 0 ? (
            <EmptyState title="There are no tests yet." action={<LinkButton href="/tests/library" variant="primary">Open the test library</LinkButton>}>
              Add tests from the library first — for example “Owner Viewer must never see /Project Files/Commercial”.
            </EmptyState>
          ) : (
            <ActionForm
              action={runSandboxTestsAction}
              hidden={{ sandboxId: sandbox.id }}
              submitLabel={`Run tests`}
              pendingLabel="Running tests…"
              variant="primary"
            >
              <CheckboxGrid
                legend="Suites (leave all unchecked to run every suite)"
                name="suites"
                columns={3}
                options={SUITE_ORDER.filter((suite) => suiteCounts[suite]).map((suite) => ({
                  value: suite,
                  label: `${SUITE_LABELS[suite]} (${suiteCounts[suite]})`,
                  hint: SUITE_HINTS[suite],
                }))}
              />
            </ActionForm>
          )}
        </Card>
        <Card title="View as a persona" subtitle="Simulate what each test persona can see and do in this sandbox, before and after the change.">
          {personas.length === 0 ? (
            <p className="text-xs text-adsk-gray">
              No personas yet. <TextLink href="/personas">Create one</TextLink>.
            </p>
          ) : (
            <ul className="space-y-1 text-xs">
              {personas.map((persona) => (
                <li key={persona.id}>
                  <Link href={`/simulate?persona=${encodeURIComponent(persona.id)}&sandbox=${encodeURIComponent(sandbox.id)}`} className="text-adsk-link hover:underline">
                    View as {persona.name} →
                  </Link>
                  <span className="text-[10px] text-adsk-gray"> {persona.companyName}</span>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>

      {latestRun ? (
        <Card
          title={`Latest run ${latestRun.id}`}
          subtitle={`Ran ${testSummaryText(latestRun.summary)} against the working model as it is now.`}
          action={
            <>
              <Pill tone={testSummaryTone(latestRun.summary)}>{latestRun.summary.failed ? `${latestRun.summary.failed} failing` : "Passing"}</Pill>
              <LinkButton href={`/tests/runs/${encodeURIComponent(latestRun.id)}`} size="sm">
                Open run
              </LinkButton>
            </>
          }
        >
          <div className="space-y-3">
            <TestSummaryBar summary={latestRun.summary} label={`Run ${latestRun.id}`} />
            <TestResultsTable results={latestRun.results} testHref={(id) => `/tests/regression?test=${encodeURIComponent(id)}`} />
          </div>
        </Card>
      ) : stale ? (
        <Callout tone="warn" title="The sandbox changed after its last test run">
          <p>
            Run <TextLink href={`/tests/runs/${encodeURIComponent(stale.id)}`}>{stale.id}</TextLink> ({testSummaryText(stale.summary)}) evaluated an earlier
            version of this sandbox. Run the tests again before packaging.
          </p>
        </Callout>
      ) : (
        <EmptyState title="No test run yet.">Run the tests to see what this change would break before anyone approves it.</EmptyState>
      )}

      {runs.length > 0 && (
        <Card title="Run history" subtitle="Every run on this sandbox, newest first." flush>
          <Table caption="Test runs on this sandbox">
            <THead>
              <TH>Run</TH>
              <TH>Result</TH>
              <TH>Suites</TH>
              <TH>By</TH>
              <TH>Completed</TH>
            </THead>
            <TBody>
              {runs.map((run) => (
                <TR key={run.id} tone={run.summary.failed || run.summary.errored ? "bad" : undefined}>
                  <TD nowrap>
                    <TextLink href={`/tests/runs/${encodeURIComponent(run.id)}`}>{run.id}</TextLink>
                    {latestRun?.id === run.id && <span className="ml-1 text-[10px] text-adsk-gray">(current)</span>}
                  </TD>
                  <TD>{testSummaryText(run.summary)}</TD>
                  <TD muted>{run.suites.map((suite) => SUITE_LABELS[suite]).join(", ")}</TD>
                  <TD muted>{run.triggeredBy}</TD>
                  <TD muted nowrap>
                    <Time value={run.completedAt} mode="relative" />
                  </TD>
                </TR>
              ))}
            </TBody>
          </Table>
        </Card>
      )}
    </div>
  );
}
