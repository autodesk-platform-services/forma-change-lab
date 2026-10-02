import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { WorkspaceGate } from "@/components/Gate";
import { ChangesTab } from "@/components/build/sandbox/ChangesTab";
import { FoldersTab } from "@/components/build/sandbox/FoldersTab";
import { MembersTab } from "@/components/build/sandbox/MembersTab";
import { MoreTab } from "@/components/build/sandbox/MoreTab";
import { OverviewTab } from "@/components/build/sandbox/OverviewTab";
import { PackageTab } from "@/components/build/sandbox/PackageTab";
import { PermissionsTab } from "@/components/build/sandbox/PermissionsTab";
import { ReviewsTab } from "@/components/build/sandbox/ReviewsTab";
import { SubmittalsTab } from "@/components/build/sandbox/SubmittalsTab";
import { TestsTab } from "@/components/build/sandbox/TestsTab";
import type { WorkbenchData } from "@/components/build/sandbox/shared";
import { testSummaryText, testSummaryTone } from "@/components/status";
import { Callout, LinkButton, Pill, PageHeader, StatusPill, Tabs, TextLink } from "@/components/ui";
import { getRequestContext } from "@/lib/context";
import { ALL_DOMAINS } from "@/lib/model/model";
import type { Change, TestSuite } from "@/lib/model/types";
import { listPackages } from "@/lib/services/packages";
import { listPersonas } from "@/lib/services/personas";
import { getSandbox, sandboxBaseline, sandboxChanges } from "@/lib/services/sandboxes";
import { getTestRun, listTestRuns, listTests } from "@/lib/services/tests";

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }): Promise<Metadata> {
  const { id } = await params;
  try {
    const { ctx } = await getRequestContext();
    const sandbox = ctx ? getSandbox(ctx, decodeURIComponent(id)) : null;
    return { title: sandbox ? `${sandbox.name} · Sandbox` : "Sandbox" };
  } catch {
    return { title: "Sandbox" };
  }
}

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

function one(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

const TAB_IDS = ["overview", "changes", "permissions", "folders", "members", "reviews", "submittals", "more", "tests", "package"] as const;
type TabId = (typeof TAB_IDS)[number];

export default async function SandboxPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: SearchParams }) {
  const { ctx, configProblems } = await getRequestContext();
  if (!ctx) return <WorkspaceGate configProblems={configProblems} />;
  const { id } = await params;
  const query = await searchParams;

  const sandbox = getSandbox(ctx, decodeURIComponent(id));
  if (!sandbox) notFound();

  // The baseline is required to say anything about the change; if it is gone, say so rather than crash.
  let baselineError: string | null = null;
  let baseline = null;
  let changes: Change[] = [];
  try {
    baseline = sandboxBaseline(ctx, sandbox);
    changes = sandboxChanges(ctx, sandbox.id);
  } catch (error) {
    baselineError = error instanceof Error ? error.message : String(error);
  }

  const requested = one(query.tab) ?? "overview";
  const tab: TabId = (TAB_IDS as readonly string[]).includes(requested) ? (requested as TabId) : "overview";
  const editable = sandbox.status !== "archived";

  const runs = listTestRuns(ctx, { targetId: sandbox.id });
  const latestRun = sandbox.lastTestRunId ? getTestRun(ctx, sandbox.lastTestRunId) : null;
  const packages = listPackages(ctx).filter((pkg) => pkg.sandboxId === sandbox.id);
  const openPackage = packages.find((pkg) => pkg.status !== "rejected" && pkg.status !== "superseded");
  const domains = new Set(sandbox.domains);
  const count = (predicate: (change: Change) => boolean) => changes.filter(predicate).length;

  const header = (
    <PageHeader
      title={sandbox.name}
      breadcrumbs={[{ label: "Sandboxes", href: "/sandboxes" }, { label: sandbox.name }]}
      subtitle="The sandbox workbench: change the working model, test it, and package what passes. Nothing here writes to Forma."
      meta={
        <>
          <StatusPill kind="sandbox" value={sandbox.status} />
          <StatusPill kind="sandboxKind" value={sandbox.kind} />
          <Pill tone={changes.length ? "info" : "default"}>
            {changes.length} change{changes.length === 1 ? "" : "s"}
          </Pill>
          {latestRun ? (
            <Pill tone={testSummaryTone(latestRun.summary)} title={`Run ${latestRun.id}`}>
              {testSummaryText(latestRun.summary)}
            </Pill>
          ) : (
            <Pill tone={changes.length ? "warn" : "default"}>Not tested since last edit</Pill>
          )}
        </>
      }
      actions={
        <>
          <LinkButton href={`/changes?source=sandbox:${sandbox.id}`}>Change explorer</LinkButton>
          <LinkButton href={`/sandboxes/${sandbox.id}?tab=tests`}>Run tests</LinkButton>
          {latestRun && changes.length > 0 && editable ? (
            <LinkButton href={`/packages/new?sandbox=${encodeURIComponent(sandbox.id)}`} variant="primary">
              Create package
            </LinkButton>
          ) : (
            <LinkButton href={`/sandboxes/${sandbox.id}?tab=package`} variant="secondary">
              Package
            </LinkButton>
          )}
        </>
      }
    />
  );

  if (!baseline) {
    return (
      <>
        {header}
        <Callout tone="danger" title="The baseline of this sandbox can't be read">
          {baselineError}
        </Callout>
      </>
    );
  }

  const data: WorkbenchData = { sandbox, baseline, changes, editable };
  const tests = listTests(ctx);
  const suiteCounts: Partial<Record<TestSuite, number>> = {};
  for (const test of tests) suiteCounts[test.suite] = (suiteCounts[test.suite] ?? 0) + 1;

  return (
    <>
      {header}

      <div className="mb-4 space-y-2">
        {one(query.created) && (
          <Callout tone="success" role="status" title="Sandbox created">
            <p>
              Cut from “{baseline.label}”. Make changes in the tabs below, run the tests, then package what passes.
              {sandbox.domains.length < ALL_DOMAINS.length && " Domains that weren't represented show as not captured."}
            </p>
          </Callout>
        )}
        {!editable && (
          <Callout tone="info" title="Archived">
            This sandbox is read-only. Create a new sandbox from its baseline to continue the work.
          </Callout>
        )}
        {sandbox.status === "packaged" && openPackage && (
          <Callout tone="info">
            Its changes are in <TextLink href={`/packages/${encodeURIComponent(openPackage.id)}`}>{openPackage.id}</TextLink> (
            {openPackage.status.replace(/_/g, " ")}). The sandbox stays editable, but later edits don&apos;t change that package.
          </Callout>
        )}
        {sandbox.working.warnings.length > 0 && tab !== "overview" && (
          <Callout tone="warn" title={`${sandbox.working.warnings.length} capture warning${sandbox.working.warnings.length === 1 ? "" : "s"}`}>
            <ul className="list-disc pl-4">
              {sandbox.working.warnings.map((warning, index) => (
                <li key={index}>{warning}</li>
              ))}
            </ul>
          </Callout>
        )}
      </div>

      <Tabs
        active={tab}
        basePath={`/sandboxes/${sandbox.id}`}
        label="Sandbox sections"
        tabs={[
          { id: "overview", label: "Overview" },
          { id: "changes", label: "Changes", count: changes.length },
          { id: "permissions", label: "Permissions", count: domains.has("permissions") ? count((c) => c.entity === "permission") : undefined },
          { id: "folders", label: "Folders", count: domains.has("folders") ? count((c) => c.entity === "folder") : undefined },
          {
            id: "members",
            label: "Members",
            count: domains.has("members") ? count((c) => c.entity === "member" || c.entity === "role" || c.entity === "company") : undefined,
          },
          { id: "reviews", label: "Reviews", count: domains.has("reviews") ? count((c) => c.entity === "reviewWorkflow") : undefined },
          { id: "submittals", label: "Submittals", count: domains.has("submittals") ? count((c) => c.domain === "submittals") : undefined },
          {
            id: "more",
            label: "More",
            count: count((c) => ["project", "forms", "assets", "locations", "issues", "takeoff"].includes(c.domain)),
          },
          { id: "tests", label: "Tests", count: runs.length },
          { id: "package", label: "Package", count: packages.length || undefined },
        ]}
      />

      {tab === "overview" && <OverviewTab {...data} />}
      {tab === "changes" && <ChangesTab {...data} />}
      {tab === "permissions" && <PermissionsTab {...data} />}
      {tab === "folders" && <FoldersTab {...data} />}
      {tab === "members" && <MembersTab {...data} editEmail={one(query.member)} />}
      {tab === "reviews" && <ReviewsTab {...data} />}
      {tab === "submittals" && <SubmittalsTab {...data} />}
      {tab === "more" && <MoreTab {...data} editAttribute={one(query.attr)} editSchema={one(query.schema)} />}
      {tab === "tests" && (
        <TestsTab
          {...data}
          latestRun={latestRun}
          runs={runs}
          personas={listPersonas(ctx)}
          testCount={tests.length}
          suiteCounts={suiteCounts}
        />
      )}
      {tab === "package" && <PackageTab {...data} latestRun={latestRun} packages={packages} />}
    </>
  );
}
