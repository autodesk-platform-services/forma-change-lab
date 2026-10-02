import type { Metadata } from "next";
import { ActionForm, AutoSubmitSelect } from "@/components/ConfirmAction";
import { WorkspaceGate } from "@/components/Gate";
import { StepHeading } from "@/components/operate/Notices";
import { firstParam, hrefs, isSandboxWave, type SearchParams } from "@/components/operate/format";
import { plural } from "@/components/status";
import {
  Callout,
  Card,
  Checkbox,
  EmptyState,
  Field,
  LinkButton,
  PageHeader,
  Pill,
  StatusPill,
  TBody,
  TD,
  TH,
  THead,
  TR,
  Table,
  TextLink,
  Time,
} from "@/components/ui";
import { getRequestContext } from "@/lib/context";
import type { Deployment } from "@/lib/model/types";
import { listDeployments } from "@/lib/services/deployments";
import { listValidations } from "@/lib/services/validation";
import { runValidationAction } from "./actions";

export const metadata: Metadata = { title: "Post-release validation" };

/** What a validation re-reads, in the release brief's words. */
const CHECKS: Array<{ title: string; detail: string }> = [
  { title: "Expected permission exists", detail: "Every permission the package granted or changed reads back with the expected level." },
  { title: "Old permission removed", detail: "Permissions the package removed are gone, not just hidden by inheritance." },
  { title: "Review workflow created", detail: "Workflows the package added exist with their steps and candidates." },
  { title: "User assigned expected role", detail: "Members hold the roles, company and product access the package set." },
  { title: "Folder hierarchy correct", detail: "Folders the package added are where the standard says." },
  { title: "Required configuration present", detail: "Submittal managers, attributes and other settings the package touched still match." },
];

function deployedCounts(deployment: Deployment): { verified: number; exceptions: number; deployed: number } {
  let verified = 0;
  let exceptions = 0;
  let deployed = 0;
  for (const wave of deployment.waves) {
    if (isSandboxWave(wave)) continue;
    for (const result of wave.results) {
      if (!result.postSnapshotId || result.status === "rolled_back") continue;
      deployed += 1;
      if (result.status === "verified") verified += 1;
      else if (result.status === "exception") exceptions += 1;
    }
  }
  return { verified, exceptions, deployed };
}

export default async function ValidationPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const { ctx, configProblems } = await getRequestContext();
  if (!ctx) return <WorkspaceGate configProblems={configProblems} />;
  const query = await searchParams;

  const deployments = listDeployments(ctx);
  const validations = listValidations(ctx);
  const withCounts = deployments.map((deployment) => ({ deployment, counts: deployedCounts(deployment) }));
  const eligible = withCounts.filter((item) => item.counts.deployed > 0);
  const requested = firstParam(query.deployment);
  const selected = withCounts.find((item) => item.deployment.id === requested) ?? eligible[0];

  return (
    <>
      <PageHeader
        title="Post-release validation"
        subtitle="A deployment isn't successful just because the API calls returned 200. Change Lab reads the projects back and re-verifies every change, then looks for drift."
        actions={<LinkButton href="/deployments">Deployment monitor</LinkButton>}
      />

      <div className="grid gap-4 lg:grid-cols-3">
        <div className="space-y-4 lg:col-span-2">
          <Card title={<StepHeading step={1}>Choose a deployment</StepHeading>}>
            {deployments.length === 0 ? (
              <EmptyState title="Nothing has been deployed yet." action={<LinkButton href="/deployments">Deployment monitor</LinkButton>}>
                Validation re-checks projects a deployment wrote to. Deploy an approved package first.
              </EmptyState>
            ) : (
              <form method="get" className="flex flex-wrap items-end gap-3">
                <Field label="Deployment" htmlFor="deployment" className="min-w-[20rem] flex-1">
                  <AutoSubmitSelect id="deployment" name="deployment" defaultValue={selected?.deployment.id ?? ""}>
                    {withCounts.map(({ deployment, counts }) => (
                      <option key={deployment.id} value={deployment.id}>
                        {deployment.id} · {deployment.packageTitle} — {counts.verified} verified
                        {counts.exceptions ? `, ${counts.exceptions} exceptions` : ""} ({deployment.status.replace(/_/g, " ")})
                      </option>
                    ))}
                  </AutoSubmitSelect>
                </Field>
              </form>
            )}
          </Card>

          {selected && (
            <Card
              title={<StepHeading step={2}>Validate {selected.deployment.id}</StepHeading>}
              subtitle={`${selected.deployment.packageId} · ${selected.deployment.packageTitle}`}
              action={<StatusPill kind="deployment" value={selected.deployment.status} />}
            >
              {selected.counts.deployed === 0 ? (
                <EmptyState
                  title={`${selected.deployment.id} hasn't written to any project yet.`}
                  action={<LinkButton href={hrefs.deployment(selected.deployment.id)}>Open the monitor</LinkButton>}
                >
                  Promote a wave first; validation re-checks projects after they have been deployed.
                </EmptyState>
              ) : (
                <ActionForm
                  action={runValidationAction}
                  submitLabel="Validate release"
                  pendingLabel="Reading projects back…"
                  variant="primary"
                  hidden={{ deploymentId: selected.deployment.id }}
                >
                  <p className="text-xs text-adsk-black">
                    Re-captures {plural(selected.counts.verified, "verified project")} and re-checks each of the
                    package&apos;s changes against what Forma holds now. Anything the package touched that changed again
                    since the deployment verified it is reported as drift, and the validation tests run on the fresh
                    capture. Nothing is written.
                  </p>
                  {selected.counts.exceptions > 0 && (
                    <Checkbox
                      name="includeExceptions"
                      value="1"
                      label={`Also re-check the ${plural(selected.counts.exceptions, "exception")}`}
                      hint="Accepted exceptions are known not to hold the whole package; include them to see whether someone fixed them by hand."
                    />
                  )}
                  {ctx.workspace === "live" && (
                    <Callout tone="info">
                      <p>
                        Live capture reads every project again through APS. Expect a few seconds per project; keep this
                        page open until the result appears.
                      </p>
                    </Callout>
                  )}
                </ActionForm>
              )}
            </Card>
          )}
        </div>

        <Card title="What Change Lab checks" subtitle="One check per package change, read back from the project.">
          <ul className="space-y-2">
            {CHECKS.map((check) => (
              <li key={check.title} className="text-xs">
                <span className="font-legend text-adsk-black">{check.title}</span>
                <span className="block text-[11px] text-adsk-gray">{check.detail}</span>
              </li>
            ))}
            <li className="text-xs">
              <span className="font-legend text-adsk-black">No drift since deployment</span>
              <span className="block text-[11px] text-adsk-gray">
                Entities the package touched are compared with the post-deploy snapshot; a later hand edit shows up here.
              </span>
            </li>
          </ul>
        </Card>
      </div>

      <Card title="Validations" subtitle="Newest first. Each one is a fresh read of the projects at that time." className="mt-4" flush>
        {validations.length === 0 ? (
          <div className="p-4">
            <EmptyState title="No validations yet.">
              Choose a deployment above and run the first one. It doesn&apos;t write anything, so it is safe to repeat.
            </EmptyState>
          </div>
        ) : (
          <Table caption="Post-release validations" minWidth="56rem" className="relative">
            <THead>
              <TH>Validation</TH>
              <TH>Deployment</TH>
              <TH>Result</TH>
              <TH>Status</TH>
              <TH>Run by</TH>
              <TH>When</TH>
            </THead>
            <TBody>
              {validations.map((validation) => {
                const drifted = validation.projects.filter((project) => project.drift.length > 0).length;
                return (
                  <TR key={validation.id} tone={validation.summary.exceptions > 0 ? "warn" : undefined}>
                    <TD nowrap>
                      <TextLink href={hrefs.validation(validation.id)}>{validation.id}</TextLink>
                    </TD>
                    <TD nowrap>
                      <TextLink href={hrefs.deployment(validation.deploymentId)}>{validation.deploymentId}</TextLink>{" "}
                      <span className="text-adsk-gray">· {validation.packageId}</span>
                    </TD>
                    <TD>
                      <span className="flex flex-wrap items-center gap-1.5">
                        <span className="tnum font-legend">
                          {validation.summary.verified} / {validation.summary.total} verified
                        </span>
                        {validation.summary.exceptions > 0 && <Pill tone="warn">{plural(validation.summary.exceptions, "exception")}</Pill>}
                        {drifted > 0 && <Pill tone="warn">drift on {plural(drifted, "project")}</Pill>}
                      </span>
                    </TD>
                    <TD>
                      <StatusPill kind="validation" value={validation.status} />
                    </TD>
                    <TD muted>{validation.createdBy}</TD>
                    <TD muted nowrap>
                      <Time value={validation.createdAt} mode="relative" />
                    </TD>
                  </TR>
                );
              })}
            </TBody>
          </Table>
        )}
      </Card>
    </>
  );
}
