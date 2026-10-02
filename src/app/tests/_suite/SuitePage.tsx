import type { ReactNode } from "react";
import { ActionForm } from "@/components/ConfirmAction";
import { WorkspaceGate } from "@/components/Gate";
import { AssertionBuilder } from "@/components/test/AssertionBuilder";
import { SUITE_KINDS, assertionValues, defaultValues } from "@/components/test/assertion-form";
import { param, type SearchParams } from "@/components/test/params";
import { builderOptions, lastResultsByTest, parseTarget, recentRuns, runTargetGroups } from "@/components/test/reference";
import { RecentRunsList, RunTestsForm } from "@/components/test/RunPanels";
import { TestList, type TestRow } from "@/components/test/TestList";
import type { TestDraft } from "@/components/test/types";
import { SUITE_LABELS, testSummaryText } from "@/components/status";
import { Callout, Card, LinkButton, PageHeader, Pill, TextLink, plural } from "@/components/ui";
import { describeAssertion } from "@/lib/engine/assertions";
import { getRequestContext } from "@/lib/context";
import type { RegressionTest, TestSuite } from "@/lib/model/types";
import { listPersonas } from "@/lib/services/personas";
import { listSnapshots } from "@/lib/services/snapshots";
import { getTest, listTests } from "@/lib/services/tests";
import { deleteTestAction, runTestsAction, saveTestAction, setTestEnabledAction } from "../actions";

/**
 * Shared body of /tests/regression, /tests/workflow and /tests/integration:
 * the suite's tests with their last results, a "Run tests" form and the
 * assertion builder. Each route passes its suites and copy.
 */

export type SuitePageConfig = {
  path: "/tests/regression" | "/tests/workflow" | "/tests/integration";
  title: string;
  subtitle: string;
  suites: TestSuite[];
  /** Brief-style examples shown above the list. */
  examples: string[];
};

function draftFor(test: RegressionTest | null, suites: TestSuite[]): TestDraft {
  if (!test) {
    const kind = SUITE_KINDS[suites[0]][0];
    return { name: "", description: "", suite: suites[0], severity: "major", enabled: true, tags: [], values: defaultValues(kind) };
  }
  return {
    id: test.id,
    name: test.name,
    description: test.description,
    suite: test.suite,
    severity: test.severity,
    enabled: test.enabled,
    tags: test.tags,
    values: assertionValues(test.assertion),
  };
}

export async function SuitePage({
  config,
  searchParams,
  extra,
}: {
  config: SuitePageConfig;
  searchParams: SearchParams;
  /** Rendered between the header and the tests (the integration comparison). */
  extra?: ReactNode;
}) {
  const { ctx, configProblems } = await getRequestContext();
  if (!ctx) return <WorkspaceGate configProblems={configProblems} />;

  const notice = param(searchParams, "notice");
  const error = param(searchParams, "error");
  const editId = param(searchParams, "edit");
  const targetParam = param(searchParams, "target");

  const personas = listPersonas(ctx);
  const snapshots = listSnapshots(ctx);
  const allTests = listTests(ctx);
  const tests = allTests.filter((test) => config.suites.includes(test.suite));
  const runs = recentRuns(ctx);
  const last = lastResultsByTest(runs);
  const { groups: targetGroups, projectsProblem, defaultValue } = await runTargetGroups(ctx);
  const requestedTarget = parseTarget(targetParam);
  const defaultTarget =
    requestedTarget && targetGroups.some((group) => group.options.some((option) => option.value === targetParam))
      ? (targetParam as string)
      : defaultValue;

  const editing = editId ? getTest(ctx, editId) : null;
  const builderSuites = editing && !config.suites.includes(editing.suite) ? [...config.suites, editing.suite] : config.suites;
  const options = builderOptions(ctx, personas, snapshots);

  const groups = config.suites.map((suite) => ({
    suite,
    rows: tests
      .filter((test) => test.suite === suite)
      .map(
        (test): TestRow => ({
          test,
          statement: describeAssertion(test.assertion, personas),
          lastResults: last.get(test.id) ?? [],
        }),
      ),
  }));
  const suiteCounts = Object.fromEntries(config.suites.map((suite) => [suite, tests.filter((test) => test.suite === suite).length]));
  const enabled = tests.filter((test) => test.enabled).length;
  const suiteRuns = runs.filter((run) => run.suites.some((suite) => config.suites.includes(suite))).slice(0, 6);
  const latest = suiteRuns[0];

  const builder = (
    <Card
      id="builder"
      title={editing ? `Edit test: ${editing.name}` : "New test"}
      subtitle={
        editing
          ? `In ${SUITE_LABELS[editing.suite]}.${editing.libraryKey ? " Added from the test library; your edits are kept." : ""}`
          : `An assertion about configuration, evaluated per persona and per model. ${
              options.referenceLabel ? `Pickers read from ${options.referenceLabel}.` : "Capture a baseline to get folder and role pickers."
            }`
      }
      footer={
        editing ? (
          <div className="flex flex-wrap items-start justify-between gap-3">
            <p className="max-w-prose">
              Deleting is refused while an open change package uses this test for validation — disable it instead.
            </p>
            <ActionForm
              action={deleteTestAction}
              hidden={{ id: editing.id, returnTo: config.path }}
              submitLabel="Delete test"
              pendingLabel="Deleting…"
              variant="danger"
              size="sm"
            />
          </div>
        ) : undefined
      }
    >
      <AssertionBuilder
        key={editing?.id ?? "new"}
        draft={draftFor(editing, config.suites)}
        suites={builderSuites}
        options={options}
        saveAction={saveTestAction}
        returnTo={config.path}
        cancelHref={config.path}
      />
    </Card>
  );

  return (
    <>
      <PageHeader
        title={config.title}
        subtitle={config.subtitle}
        meta={
          <>
            <Pill>{plural(tests.length, "test")}</Pill>
            {enabled < tests.length && <Pill>{tests.length - enabled} disabled</Pill>}
            {latest && (
              <Pill tone={latest.summary.failed || latest.summary.errored ? "bad" : "good"} title={`Latest run on ${latest.target.label}`}>
                Latest: {testSummaryText(latest.summary)}
              </Pill>
            )}
          </>
        }
        actions={
          <>
            <LinkButton href="/tests/library">Test library</LinkButton>
            <LinkButton href="/tests/runs">Test runs</LinkButton>
            <LinkButton href={`${config.path}#builder`} variant="primary">
              New test
            </LinkButton>
          </>
        }
      />

      <div className="space-y-4">
        {notice && (
          <Callout tone="success" role="status">
            {notice}
          </Callout>
        )}
        {error && (
          <Callout tone="danger" role="alert">
            {error}
          </Callout>
        )}
        {editId && !editing && (
          <Callout tone="warn" title="Test not found">
            There is no test {editId} in this workspace. Demo and live records never mix.
          </Callout>
        )}

        {config.examples.length > 0 && (
          <ul className="flex flex-wrap gap-x-5 gap-y-1 text-[11px] text-adsk-gray">
            {config.examples.map((example) => (
              <li key={example}>
                <span aria-hidden="true" className="mr-1 text-status-pass">
                  ✓
                </span>
                {example}
              </li>
            ))}
          </ul>
        )}

        {extra}

        {editing && builder}

        <div className="grid gap-4 xl:grid-cols-3">
          <Card
            className="xl:col-span-2"
            title="Tests"
            subtitle="Each test states what must hold, in words. Results are kept per target, so a sandbox failure never hides a passing baseline."
            flush
          >
            <TestList
              groups={groups}
              returnTo={config.path}
              toggleAction={setTestEnabledAction}
              emptyAction={
                <>
                  <LinkButton href="/tests/library" variant="primary">
                    Browse the test library
                  </LinkButton>
                  <LinkButton href={`${config.path}#builder`}>Write a test</LinkButton>
                </>
              }
            />
          </Card>

          <div className="space-y-4">
            <Card title="Run tests" subtitle="Evaluate these suites against one model; the run is kept as evidence.">
              <RunTestsForm
                action={runTestsAction}
                groups={targetGroups}
                defaultTarget={defaultTarget}
                suites={config.suites}
                suiteCounts={suiteCounts}
                projectsProblem={projectsProblem}
                workspace={ctx.workspace}
              />
            </Card>
            <Card title="Recent runs" action={<TextLink href="/tests/runs">All runs</TextLink>}>
              <RecentRunsList runs={suiteRuns} emptyLabel="No runs of these suites yet. Run them against a sandbox above." />
            </Card>
          </div>
        </div>

        {!editing && builder}
      </div>
    </>
  );
}
