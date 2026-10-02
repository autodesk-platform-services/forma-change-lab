import type { Approval, Change, ChangePackage } from "@/lib/model/types";
import type { FormAction } from "@/components/ConfirmAction";
import { changeCounts, formatDateTime } from "@/components/status";
import { Callout, Field, Meter, Mono, Pill, StatusPill, Textarea, Time } from "@/components/ui";
import { StickyForm } from "./StickyForm";

/**
 * Server-compatible pieces of the package and approval pages: the integrity
 * seal, approval progress and history, the risk / support mix, and the
 * decision form.
 */

export type Integrity = { ok: boolean; expected?: string; actual: string };

/** Sealed + verified, hash mismatch, or not sealed yet (draft). */
export function IntegrityPill({ integrity }: { integrity: Integrity }) {
  if (!integrity.expected) {
    return (
      <Pill title="Drafts are not sealed. The content is hashed when the package is submitted.">Not sealed (draft)</Pill>
    );
  }
  return integrity.ok ? (
    <Pill tone="good" title={`Content hash ${integrity.actual} matches the seal set at submission.`}>
      <span aria-hidden="true">✓</span> Hash verified
    </Pill>
  ) : (
    <Pill tone="bad" title={`Sealed ${integrity.expected}, content now hashes to ${integrity.actual}.`}>
      <span aria-hidden="true">✕</span> Hash mismatch
    </Pill>
  );
}

/** What the seal is, when it was set, and the result of re-hashing the content now. */
export function IntegrityDetails({ pkg, integrity }: { pkg: ChangePackage; integrity: Integrity }) {
  return (
    <div className="space-y-2 text-xs">
      <div className="flex flex-wrap items-center gap-2">
        <IntegrityPill integrity={integrity} />
        {pkg.submittedAt && (
          <span className="text-adsk-gray">
            Sealed at submission <Time value={pkg.submittedAt} /> · re-verified on this page load
          </span>
        )}
      </div>
      <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1">
        <dt className="text-adsk-gray">Sealed hash</dt>
        <dd className="min-w-0 break-all">
          <Mono>{integrity.expected ?? "— (set on submit)"}</Mono>
        </dd>
        <dt className="text-adsk-gray">Content now</dt>
        <dd className="min-w-0 break-all">
          <Mono className={integrity.expected && !integrity.ok ? "text-status-fail" : ""}>{integrity.actual}</Mono>
        </dd>
      </dl>
      <p className="text-[11px] text-adsk-gray">
        The hash covers the title, description, sandbox, baseline, changes, validation tests, deployment targets and test
        run. It is re-checked when an approver decides and again before every deployment wave, so what reaches Forma is
        what was tested and approved. Approved packages are immutable; further changes need a new package.
      </p>
      {integrity.expected && !integrity.ok && (
        <Callout tone="danger" title="This package was altered after it was submitted">
          Approval and deployment are refused until it is re-sealed. Request changes to send it back to draft, then
          submit it again.
        </Callout>
      )}
    </div>
  );
}

/** "1 of 2 approvals" with a meter. */
export function ApprovalProgress({ required, approvedBy }: { required: number; approvedBy: string[] }) {
  const got = Math.min(approvedBy.length, required);
  return (
    <div className="min-w-[9rem] space-y-1">
      <Meter
        label="Approvals"
        total={required}
        segments={[{ value: got, tone: got >= required ? "good" : "info", label: "approvals" }]}
      />
      <p className="tnum text-[11px] text-adsk-gray">
        {approvedBy.length} of {required} approval{required === 1 ? "" : "s"}
        {approvedBy.length > 0 ? ` · ${approvedBy.join(", ")}` : ""}
      </p>
    </div>
  );
}

/** Every decision on the package, newest first. Decisions before the latest submission are marked as an earlier round. */
export function ApprovalTimeline({ pkg, emptyLabel = "No decisions yet." }: { pkg: ChangePackage; emptyLabel?: string }) {
  type TimelineItem = { at: string; node: Approval | "submitted" | "created" };
  const items: TimelineItem[] = [
    { at: pkg.createdAt, node: "created" } satisfies TimelineItem,
    ...(pkg.submittedAt ? [{ at: pkg.submittedAt, node: "submitted" } satisfies TimelineItem] : []),
    ...pkg.approvals.map((approval): TimelineItem => ({ at: approval.at, node: approval })),
  ].sort((a, b) => b.at.localeCompare(a.at));
  const since = pkg.submittedAt ?? "";

  return (
    <div className="space-y-2">
      {pkg.approvals.length === 0 && <p className="text-xs text-adsk-gray">{emptyLabel}</p>}
      <ol className="relative space-y-3 border-l border-adsk-lightgray pl-4">
        {items.map((item, index) => {
          if (item.node === "created" || item.node === "submitted") {
            return (
              <li key={`${item.node}-${index}`} className="relative">
                <span aria-hidden="true" className="absolute -left-[21px] top-1 h-2.5 w-2.5 rounded-full border border-adsk-gray bg-adsk-white" />
                <p className="text-xs text-adsk-black">
                  {item.node === "created" ? (
                    <>
                      Drafted by <strong className="font-medium">{pkg.createdBy}</strong>
                    </>
                  ) : (
                    <>Submitted for review — content sealed</>
                  )}
                </p>
                <p className="text-[11px] text-adsk-gray">{formatDateTime(item.at)}</p>
              </li>
            );
          }
          const approval = item.node;
          const earlier = approval.at < since;
          const dot =
            approval.decision === "approved"
              ? "bg-status-pass border-status-pass"
              : approval.decision === "rejected"
                ? "bg-status-fail border-status-fail"
                : "bg-status-warn border-status-warn";
          return (
            <li key={`${approval.at}-${index}`} className={`relative ${earlier ? "opacity-70" : ""}`}>
              <span aria-hidden="true" className={`absolute -left-[21px] top-1 h-2.5 w-2.5 rounded-full border ${dot}`} />
              <div className="flex flex-wrap items-center gap-2">
                <StatusPill kind="approval" value={approval.decision} />
                <span className="text-xs font-medium text-adsk-black">{approval.approver}</span>
                {(approval.approverId ? approval.approverId === pkg.createdById : approval.approver === pkg.createdBy) && (
                  <Pill tone="warn" title="The package author decided on their own package.">
                    Self-{approval.decision === "approved" ? "approved" : "decided"}
                  </Pill>
                )}
                {earlier && <Pill title="Given before the latest submission; it doesn't count towards this round.">Earlier round</Pill>}
              </div>
              {approval.comment && <p className="mt-0.5 max-w-prose text-xs text-adsk-black">“{approval.comment}”</p>}
              <p className="text-[11px] text-adsk-gray">{formatDateTime(approval.at)}</p>
            </li>
          );
        })}
      </ol>
    </div>
  );
}

/** Risk and support mix of a change list, for queue rows. */
export function ChangeMix({ changes }: { changes: Change[] }) {
  const counts = changeCounts(changes);
  const risk = { low: 0, medium: 0, high: 0 };
  for (const change of changes) risk[change.risk] += 1;
  return (
    <div className="min-w-[10rem] space-y-1.5">
      <div>
        <Meter
          label="Risk"
          total={changes.length}
          height="xs"
          segments={[
            { value: risk.high, tone: "bad", label: "high risk" },
            { value: risk.medium, tone: "warn", label: "medium risk" },
            { value: risk.low, tone: "good", label: "low risk" },
          ]}
        />
        <p className="tnum mt-0.5 text-[10px] text-adsk-gray">
          {risk.high} high · {risk.medium} medium · {risk.low} low
        </p>
      </div>
      <div>
        <Meter
          label="Support"
          total={changes.length}
          height="xs"
          segments={[
            { value: counts.api, tone: "good", label: "API" },
            { value: counts.needsValidation, tone: "warn", label: "needs validation" },
            { value: counts.manual, tone: "default", label: "manual" },
          ]}
        />
        <p className="tnum mt-0.5 text-[10px] text-adsk-gray">
          {counts.api} API · {counts.needsValidation} needs validation · {counts.manual} manual
          {counts.irreversible > 0 ? ` · ${counts.irreversible} not reversible` : ""}
        </p>
      </div>
    </div>
  );
}

/**
 * Approve / Request changes / Reject with a comment. Approve is disabled with
 * the reason when the approver can't approve (author with self-approval off,
 * already approved, failed integrity); the server re-checks all of it.
 */
export function DecisionForm({
  action,
  packageId,
  canApprove,
  reason,
  isAuthor,
  selfApprovalAllowed,
  actorName,
}: {
  action: FormAction;
  packageId: string;
  canApprove: boolean;
  reason?: string;
  isAuthor: boolean;
  selfApprovalAllowed: boolean;
  actorName: string;
}) {
  return (
    <StickyForm
      action={action}
      hidden={{ packageId }}
      size="sm"
      buttons={[
        {
          label: "Approve",
          pendingLabel: "Approving…",
          name: "decision",
          value: "approved",
          variant: "primary",
          disabled: !canApprove,
          title: canApprove ? `Approve ${packageId} as ${actorName}` : reason,
        },
        { label: "Request changes", pendingLabel: "Sending back…", name: "decision", value: "changes_requested", variant: "secondary" },
        { label: "Reject", pendingLabel: "Rejecting…", name: "decision", value: "rejected", variant: "danger" },
      ]}
      footer={canApprove ? `Deciding as ${actorName}.` : reason}
    >
      {isAuthor && selfApprovalAllowed && (
        <Callout tone="warn" title="You created this package" className="mb-3">
          Self-approval is allowed in Settings, so you can approve it, but the approval is recorded as self-approved in
          the release history. A second reviewer is the safer default.
        </Callout>
      )}
      <Field
        label="Comment"
        htmlFor={`comment-${packageId}`}
        hint="Required to reject or request changes: say what needs to change. Optional for an approval."
      >
        <Textarea id={`comment-${packageId}`} name="comment" rows={2} className="font-sans" />
      </Field>
    </StickyForm>
  );
}
