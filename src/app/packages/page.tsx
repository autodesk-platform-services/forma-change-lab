import type { Metadata } from "next";
import { WorkspaceGate } from "@/components/Gate";
import { firstParam, type SearchParams } from "@/components/release/params";
import { ApprovalProgress, IntegrityPill } from "@/components/release/PackageViews";
import { STATUS, changeCounts, testSummaryText, testSummaryTone } from "@/components/status";
import {
  Callout,
  Card,
  EmptyState,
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
  Tabs,
  TextLink,
  Time,
} from "@/components/ui";
import { getRequestContext } from "@/lib/context";
import type { PackageStatus } from "@/lib/model/types";
import { approvalState, listPackages, packageIntegrity } from "@/lib/services/packages";

export const metadata: Metadata = { title: "Change packages" };

const STATUS_ORDER: PackageStatus[] = ["draft", "in_review", "approved", "deploying", "released", "rejected", "rolled_back", "superseded"];

export default async function PackagesPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const { ctx, configProblems } = await getRequestContext();
  if (!ctx) return <WorkspaceGate configProblems={configProblems} />;
  const params = await searchParams;
  const requested = firstParam(params, "status");
  const status = requested && (STATUS_ORDER as string[]).includes(requested) ? (requested as PackageStatus) : "all";

  const all = listPackages(ctx);
  const counts = new Map<PackageStatus, number>();
  for (const pkg of all) counts.set(pkg.status, (counts.get(pkg.status) ?? 0) + 1);
  const shown = status === "all" ? all : all.filter((pkg) => pkg.status === status);

  const tabs = [
    { id: "all", label: "All", count: all.length },
    ...STATUS_ORDER.filter((value) => counts.has(value) || value === status).map((value) => ({
      id: value,
      label: STATUS.package[value].label,
      count: counts.get(value) ?? 0,
    })),
  ];

  return (
    <>
      <PageHeader
        title="Change packages"
        subtitle="A package freezes a tested sandbox change for review. Once approved it is immutable, and its content hash is re-checked before every wave."
        actions={
          <>
            <LinkButton href="/approvals">Approval queue</LinkButton>
            <LinkButton href="/packages/new" variant="primary">
              New package from a sandbox
            </LinkButton>
          </>
        }
      />

      <Tabs tabs={tabs} active={status} param="status" basePath="/packages" label="Filter by status" />

      <Card
        title={status === "all" ? "All packages" : `${STATUS.package[status].label} packages`}
        subtitle={status === "all" ? "Newest first." : STATUS.package[status].hint}
        flush
      >
        {all.length === 0 ? (
          <div className="p-4">
            <EmptyState
              title="No change packages yet."
              action={
                <LinkButton href="/packages/new" variant="primary">
                  Package a sandbox
                </LinkButton>
              }
            >
              Build and test a change in a sandbox, then package it here for approval. Packages are what approvers sign
              off on and what deployments roll out.
            </EmptyState>
          </div>
        ) : shown.length === 0 ? (
          <div className="p-4">
            <EmptyState title={`No ${STATUS.package[status as PackageStatus].label.toLowerCase()} packages.`}>
              <TextLink href="/packages">Show all packages</TextLink>
            </EmptyState>
          </div>
        ) : (
          <Table caption="Change packages" minWidth="64rem">
            <THead>
              <TH>Package</TH>
              <TH>Status</TH>
              <TH align="right">Changes</TH>
              <TH>Tests</TH>
              <TH>Approvals</TH>
              <TH>Integrity</TH>
              <TH>Created</TH>
              <TH>Author</TH>
            </THead>
            <TBody>
              {shown.map((pkg) => {
                const href = `/packages/${encodeURIComponent(pkg.id)}`;
                const mix = changeCounts(pkg.changes);
                const approvals = approvalState(ctx, pkg);
                return (
                  <TR key={pkg.id}>
                    <TD className="max-w-[24rem]">
                      <TextLink href={href} className="font-medium">
                        {pkg.id}
                      </TextLink>{" "}
                      <span className="text-adsk-black">{pkg.title}</span>
                      {pkg.description && <p className="mt-0.5 line-clamp-1 text-[11px] text-adsk-gray">{pkg.description}</p>}
                    </TD>
                    <TD>
                      <StatusPill kind="package" value={pkg.status} />
                    </TD>
                    <TD align="right">
                      <span className="tnum">{pkg.changes.length}</span>
                      <p className="text-[10px] text-adsk-gray">
                        {mix.api} API{mix.needsValidation ? ` · ${mix.needsValidation} to validate` : ""}
                        {mix.manual ? ` · ${mix.manual} manual` : ""}
                      </p>
                    </TD>
                    <TD nowrap>
                      {pkg.testSummary ? (
                        <Pill tone={testSummaryTone(pkg.testSummary)}>{testSummaryText(pkg.testSummary)}</Pill>
                      ) : (
                        <span className="text-[11px] text-adsk-gray">Not submitted</span>
                      )}
                    </TD>
                    <TD>
                      {pkg.status === "draft" && !pkg.submittedAt ? (
                        <span className="text-[11px] text-adsk-gray">—</span>
                      ) : (
                        <ApprovalProgress required={approvals.required} approvedBy={approvals.approvedBy} />
                      )}
                    </TD>
                    <TD nowrap>
                      <IntegrityPill integrity={packageIntegrity(pkg)} />
                    </TD>
                    <TD nowrap muted>
                      <Time value={pkg.createdAt} mode="relative" />
                    </TD>
                    <TD nowrap>{pkg.createdBy}</TD>
                  </TR>
                );
              })}
            </TBody>
          </Table>
        )}
      </Card>

      {counts.get("in_review") ? (
        <Callout tone="info" className="mt-4">
          {counts.get("in_review")} package{counts.get("in_review") === 1 ? " is" : "s are"} waiting for a decision.{" "}
          <TextLink href="/approvals">Open the approval queue</TextLink>.
        </Callout>
      ) : null}
    </>
  );
}
