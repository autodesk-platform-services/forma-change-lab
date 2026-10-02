import "server-only";

import { canonicalJson, sha256 } from "../model/keys";
import type {
  Approval,
  ApprovalDecision,
  Change,
  ChangePackage,
  PackageStatus,
  Sandbox,
  TestResult,
} from "../model/types";
import { getDoc, listDocs, nextSequence, putDoc } from "../store";
import { recordAudit } from "./audit";
import { nowIso, type Actor, type ServiceContext } from "./context";
import { compareAccess, listPersonas } from "./personas";
import { requireSandbox, sandboxChanges } from "./sandboxes";
import { getSettings } from "./settings";
import { getTest, getTestRun } from "./tests";

/**
 * Change packages and approvals.
 *
 * A package freezes a sandbox's proposed change (all of it, or a chosen
 * subset) together with the test run that validated it and the regression
 * tests every deployment wave re-runs. On submit the immutable content is
 * hashed; the hash is re-checked when an approver decides and again before
 * every wave, so what reaches Forma is provably what was tested and approved.
 *
 * Statuses: draft → in_review → approved → deploying → released (→ rolled_back).
 * "Changes requested" sends a package back to draft; "rejected" is final.
 */

export type CreatePackageInput = {
  sandboxId: string;
  title: string;
  description: string;
  /** A subset of the sandbox's change ids; absent means every change. */
  changeIds?: string[];
  validationTestIds: string[];
  deploymentTargets: string[];
  /** Absent: every persona whose simulated access differs between the sandbox's baseline and working model. */
  affectedPersonaIds?: string[];
};

export type PackageDraftPatch = Partial<{
  title: string;
  description: string;
  /** Re-selects changes from the sandbox's CURRENT diff (also how a draft picks up later sandbox edits). */
  changeIds: string[];
  validationTestIds: string[];
  deploymentTargets: string[];
  affectedPersonaIds: string[];
}>;

const MAX_TITLE_LENGTH = 160;

const STATUS_LABELS: Record<PackageStatus, string> = {
  draft: "a draft",
  in_review: "in review",
  approved: "approved",
  rejected: "rejected",
  deploying: "deploying",
  released: "released",
  rolled_back: "rolled back",
  superseded: "superseded",
};

export function packageStatusLabel(status: PackageStatus): string {
  return STATUS_LABELS[status] ?? status;
}

// ---------------------------------------------------------------------------
// Reads
// ---------------------------------------------------------------------------

function byNewest(a: ChangePackage, b: ChangePackage): number {
  return b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id);
}

export function listPackages(ctx: ServiceContext): ChangePackage[] {
  return listDocs<ChangePackage>(ctx.workspace, "package").sort(byNewest);
}

export function getPackage(ctx: ServiceContext, id: string): ChangePackage | null {
  return getDoc<ChangePackage>(ctx.workspace, "package", id);
}

export function requirePackage(ctx: ServiceContext, id: string): ChangePackage {
  const pkg = getPackage(ctx, id);
  if (!pkg) throw new Error(`Change package ${id} not found.`);
  return pkg;
}

// ---------------------------------------------------------------------------
// Integrity
// ---------------------------------------------------------------------------

/**
 * sha256 over the canonical JSON of the content an approver signs off on.
 * Status, approvals and timestamps are deliberately outside it: they change
 * as the package moves through review and release, the content must not.
 */
export function computePackageHash(pkg: ChangePackage): string {
  return sha256(
    canonicalJson({
      title: pkg.title,
      description: pkg.description,
      sandboxId: pkg.sandboxId,
      baselineSnapshotId: pkg.baselineSnapshotId,
      changes: pkg.changes,
      validationTestIds: pkg.validationTestIds,
      deploymentTargets: pkg.deploymentTargets,
      testRunId: pkg.testRunId,
    }),
  );
}

/**
 * `ok` only when the package has been sealed (submitted) and its content still
 * hashes to the sealed value. A draft has no `expected` and is never ok.
 */
export function packageIntegrity(pkg: ChangePackage): { ok: boolean; expected?: string; actual: string } {
  const actual = computePackageHash(pkg);
  const expected = pkg.contentHash;
  return { ok: Boolean(expected) && expected === actual, expected, actual };
}

function shortHash(hash: string | undefined): string {
  return hash ? hash.slice(0, 12) : "none";
}

/** Throws (and audits) when a sealed package no longer matches its hash. */
export function assertPackageIntegrity(ctx: ServiceContext, pkg: ChangePackage, purpose: string): void {
  const integrity = packageIntegrity(pkg);
  if (integrity.ok) return;
  recordAudit(ctx, {
    action: "package.integrity_fail",
    entityType: "package",
    entityId: pkg.id,
    summary: `${pkg.id} failed its integrity check before ${purpose}`,
    detail: { expected: integrity.expected, actual: integrity.actual, tone: "bad" },
  });
  throw new Error(
    integrity.expected
      ? `${pkg.id} failed its integrity check: its content hashes to ${shortHash(integrity.actual)}…, ` +
          `not the ${shortHash(integrity.expected)}… sealed at submission. The package was altered after it was ` +
          `submitted, so it can't be used for ${purpose}.`
      : `${pkg.id} has not been submitted, so there is no sealed content to check before ${purpose}.`,
  );
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function uniqueStrings(values: readonly string[] | undefined): string[] {
  return [...new Set((values ?? []).map((value) => String(value).trim()).filter(Boolean))];
}

function cleanTitle(value: string | undefined): string {
  const title = (value ?? "").trim().replace(/\s+/g, " ");
  if (!title) throw new Error("A change package needs a title.");
  if (title.length > MAX_TITLE_LENGTH) throw new Error(`Package titles are limited to ${MAX_TITLE_LENGTH} characters.`);
  return title;
}

/** The sandbox's current changes, optionally narrowed to `changeIds`, in diff order. Refuses an empty result. */
function selectChanges(ctx: ServiceContext, sandbox: Sandbox, changeIds: string[] | undefined): Change[] {
  const all = sandboxChanges(ctx, sandbox.id);
  if (all.length === 0) {
    throw new Error(`Sandbox "${sandbox.name}" has no changes against its baseline, so there is nothing to package.`);
  }
  if (changeIds === undefined) return all;
  const wanted = uniqueStrings(changeIds);
  const known = new Set(all.map((change) => change.id));
  const missing = wanted.filter((id) => !known.has(id));
  if (missing.length > 0) {
    throw new Error(
      `${missing.length === 1 ? "A selected change is" : `${missing.length} selected changes are`} no longer in sandbox ` +
        `"${sandbox.name}" (it was edited since). Refresh the change list and choose again.`,
    );
  }
  const selected = all.filter((change) => wanted.includes(change.id));
  if (selected.length === 0) throw new Error("Choose at least one change to package.");
  return selected;
}

function checkTests(ctx: ServiceContext, ids: string[]): string[] {
  const wanted = uniqueStrings(ids);
  const missing = wanted.filter((id) => !getTest(ctx, id));
  if (missing.length > 0) throw new Error(`Validation test${missing.length > 1 ? "s" : ""} not found: ${missing.join(", ")}.`);
  return wanted;
}

/** Personas whose simulated folder access the sandbox changes. Best effort: a failing simulation adds nobody. */
function affectedPersonas(ctx: ServiceContext, sandboxId: string): string[] {
  const ids: string[] = [];
  for (const persona of listPersonas(ctx)) {
    try {
      if (compareAccess(ctx, { personaId: persona.id, sandboxId }).length > 0) ids.push(persona.id);
    } catch {
      // A persona that can't be simulated against this sandbox simply isn't listed.
    }
  }
  return ids;
}

/** Same entity, same operation, same before/after: the package still says what the sandbox says. */
function sameChange(a: Change, b: Change): boolean {
  return (
    canonicalJson({ entity: a.entity, key: a.key, op: a.op, before: a.before, after: a.after }) ===
    canonicalJson({ entity: b.entity, key: b.key, op: b.op, before: b.before, after: b.after })
  );
}

export function isPackageAuthor(pkg: ChangePackage, actor: Actor): boolean {
  return pkg.createdById ? pkg.createdById === actor.id : pkg.createdBy === actor.name;
}

function sameApprover(approval: Approval, actor: Actor): boolean {
  return approval.approverId ? approval.approverId === actor.id : approval.approver === actor.name;
}

/** Display names can collide; a quorum counts stable Autodesk identities. */
function distinctApprovers(approvals: Approval[]): string[] {
  const identities = new Map<string, string>();
  for (const approval of approvals) {
    if (approval.decision === "approved") identities.set(approval.approverId ?? approval.approver, approval.approver);
  }
  return [...identities.values()];
}

/** Approvals given since the package was last submitted; earlier rounds are history, not votes. */
export function currentApprovals(pkg: ChangePackage): Approval[] {
  const since = pkg.submittedAt ?? "";
  return pkg.approvals.filter((approval) => approval.at >= since);
}

/** What the approvals page needs to explain the state of a package's review. */
export function approvalState(
  ctx: ServiceContext,
  pkg: ChangePackage,
): {
  required: number;
  approvedBy: string[];
  remaining: number;
  isAuthor: boolean;
  selfApprovalAllowed: boolean;
  canApprove: boolean;
  reason?: string;
} {
  const settings = getSettings(ctx);
  const round = currentApprovals(pkg).filter((approval) => approval.decision === "approved");
  const approvedBy = distinctApprovers(round);
  const required = Math.max(1, pkg.requiredApprovals);
  const isAuthor = isPackageAuthor(pkg, ctx.actor);
  let reason: string | undefined;
  if (pkg.status !== "in_review") reason = `${pkg.id} is ${packageStatusLabel(pkg.status)}.`;
  else if (!packageIntegrity(pkg).ok) reason = `${pkg.id} failed its integrity check.`;
  else if (isAuthor && !settings.allowSelfApproval) reason = "You created this package and self-approval is disabled.";
  else if (round.some((approval) => sameApprover(approval, ctx.actor))) reason = "You have already approved this package.";
  return {
    required,
    approvedBy,
    remaining: Math.max(0, required - approvedBy.length),
    isAuthor,
    selfApprovalAllowed: settings.allowSelfApproval,
    canApprove: reason === undefined,
    reason,
  };
}

/**
 * Packaged ↔ active on the sandbox. Sandboxes stay editable while packaged (a
 * package copies its change list); the status tells the sandbox list which
 * ones are spoken for.
 */
function setSandboxStatus(ctx: ServiceContext, sandboxId: string, status: "active" | "packaged"): void {
  const sandbox = getDoc<Sandbox>(ctx.workspace, "sandbox", sandboxId);
  if (!sandbox || sandbox.status === "archived" || sandbox.status === status) return;
  putDoc<Sandbox>(ctx.workspace, "sandbox", { ...sandbox, status, updatedAt: nowIso(ctx) });
}

// ---------------------------------------------------------------------------
// Draft
// ---------------------------------------------------------------------------

export function createPackage(ctx: ServiceContext, input: CreatePackageInput): ChangePackage {
  const sandbox = requireSandbox(ctx, input.sandboxId);
  if (sandbox.status === "archived") throw new Error(`Sandbox "${sandbox.name}" is archived and can't be packaged.`);
  const title = cleanTitle(input.title);
  const changes = selectChanges(ctx, sandbox, input.changeIds);
  const validationTestIds = checkTests(ctx, input.validationTestIds ?? []);
  const deploymentTargets = uniqueStrings(input.deploymentTargets);
  const affectedPersonaIds =
    input.affectedPersonaIds !== undefined ? uniqueStrings(input.affectedPersonaIds) : affectedPersonas(ctx, sandbox.id);

  const id = `CP-${String(nextSequence(ctx.workspace, "package")).padStart(4, "0")}`;
  const pkg: ChangePackage = {
    id,
    title,
    description: (input.description ?? "").trim(),
    status: "draft",
    sandboxId: sandbox.id,
    baselineSnapshotId: sandbox.baselineSnapshotId,
    changes,
    affectedPersonaIds,
    validationTestIds,
    deploymentTargets,
    requiredApprovals: Math.max(1, getSettings(ctx).requiredApprovals),
    approvals: [],
    createdAt: nowIso(ctx),
    createdBy: ctx.actor.name,
    createdById: ctx.actor.id,
  };
  putDoc(ctx.workspace, "package", pkg);
  recordAudit(ctx, {
    action: "package.create",
    entityType: "package",
    entityId: id,
    summary: `Drafted ${id} "${title}" from sandbox "${sandbox.name}" (${changes.length} change${changes.length === 1 ? "" : "s"})`,
    detail: {
      sandboxId: sandbox.id,
      changeIds: changes.map((change) => change.id),
      validationTestIds,
      deploymentTargets: deploymentTargets.length,
    },
  });
  return pkg;
}

export function updateDraftPackage(ctx: ServiceContext, id: string, patch: PackageDraftPatch): ChangePackage {
  const pkg = requirePackage(ctx, id);
  if (pkg.status !== "draft") {
    throw new Error(
      `${id} is ${packageStatusLabel(pkg.status)}; only drafts can be edited.` +
        (pkg.status === "approved" || pkg.status === "deploying" || pkg.status === "released"
          ? " Approved packages are immutable — create a new package for further changes."
          : ""),
    );
  }
  const next: ChangePackage = { ...pkg };
  const changed: string[] = [];
  if (patch.title !== undefined) {
    next.title = cleanTitle(patch.title);
    if (next.title !== pkg.title) changed.push("title");
  }
  if (patch.description !== undefined) {
    next.description = patch.description.trim();
    if (next.description !== pkg.description) changed.push("description");
  }
  if (patch.changeIds !== undefined) {
    next.changes = selectChanges(ctx, requireSandbox(ctx, pkg.sandboxId), patch.changeIds);
    changed.push("changes");
  }
  if (patch.validationTestIds !== undefined) {
    next.validationTestIds = checkTests(ctx, patch.validationTestIds);
    changed.push("validation tests");
  }
  if (patch.deploymentTargets !== undefined) {
    next.deploymentTargets = uniqueStrings(patch.deploymentTargets);
    changed.push("deployment targets");
  }
  if (patch.affectedPersonaIds !== undefined) {
    next.affectedPersonaIds = uniqueStrings(patch.affectedPersonaIds);
    changed.push("affected personas");
  }
  if (changed.length === 0) return pkg;

  putDoc(ctx.workspace, "package", next);
  recordAudit(ctx, {
    action: "package.update",
    entityType: "package",
    entityId: id,
    summary: `Edited draft ${id}: ${changed.join(", ")}`,
    detail: { fields: changed, changes: next.changes.length },
  });
  return next;
}

// ---------------------------------------------------------------------------
// Review
// ---------------------------------------------------------------------------

function failedBlockers(results: TestResult[]): TestResult[] {
  return results.filter((result) => result.severity === "blocker" && (result.status === "fail" || result.status === "error"));
}

/**
 * Seals the package and sends it for approval. Requires the sandbox's latest
 * test run (any sandbox edit clears it, so it always describes the model the
 * sandbox holds now) and refuses when a blocker test failed or errored there.
 */
export function submitPackage(ctx: ServiceContext, id: string): ChangePackage {
  const pkg = requirePackage(ctx, id);
  if (pkg.status !== "draft") throw new Error(`${id} is ${packageStatusLabel(pkg.status)}; only drafts can be submitted.`);
  const sandbox = requireSandbox(ctx, pkg.sandboxId);

  if (!sandbox.lastTestRunId) {
    throw new Error(
      `Run the tests on sandbox "${sandbox.name}" before submitting ${id}: a package is reviewed against the ` +
        `sandbox's latest test run, and it has none since its last edit.`,
    );
  }
  const run = getTestRun(ctx, sandbox.lastTestRunId);
  if (!run) throw new Error(`The latest test run of sandbox "${sandbox.name}" (${sandbox.lastTestRunId}) no longer exists. Run the tests again.`);
  if (run.target.kind !== "sandbox" || run.target.id !== sandbox.id) {
    throw new Error(`Test run ${run.id} did not evaluate sandbox "${sandbox.name}". Run the tests on the sandbox again.`);
  }

  const blockers = failedBlockers(run.results);
  if (blockers.length > 0) {
    const names = blockers.map((result) => `"${result.testName}"`).join(", ");
    throw new Error(
      `${id} can't be submitted: ${blockers.length} blocker test${blockers.length === 1 ? "" : "s"} failed in run ` +
        `${run.id} on "${sandbox.name}": ${names}. Fix the sandbox and re-run the tests, or lower the test's severity ` +
        `if the failure is intended.`,
    );
  }

  // The package must still say what the tested sandbox says.
  const current = new Map(sandboxChanges(ctx, sandbox.id).map((change) => [change.id, change]));
  const stale = pkg.changes.filter((change) => {
    const now = current.get(change.id);
    return !now || !sameChange(now, change);
  });
  if (stale.length > 0) {
    throw new Error(
      `Sandbox "${sandbox.name}" changed after ${id} was drafted: ${stale.length} packaged change` +
        `${stale.length === 1 ? " no longer matches" : "s no longer match"} it (${stale[0].label}). ` +
        `Update the draft's changes, then submit.`,
    );
  }

  const settings = getSettings(ctx);
  const submittedAt = nowIso(ctx);
  const sealed: ChangePackage = {
    ...pkg,
    status: "in_review",
    testRunId: run.id,
    testSummary: run.summary,
    requiredApprovals: Math.max(1, settings.requiredApprovals),
    submittedAt,
  };
  sealed.contentHash = computePackageHash(sealed);
  putDoc(ctx.workspace, "package", sealed);
  setSandboxStatus(ctx, sandbox.id, "packaged");
  recordAudit(ctx, {
    action: "package.submit",
    entityType: "package",
    entityId: id,
    summary:
      `Submitted ${id} "${pkg.title}" for approval — run ${run.id}: ${run.summary.passed}/${run.summary.total} passed` +
      (run.summary.failed ? `, ${run.summary.failed} non-blocker failure${run.summary.failed === 1 ? "" : "s"}` : ""),
    detail: {
      testRunId: run.id,
      testSummary: run.summary,
      contentHash: sealed.contentHash,
      requiredApprovals: sealed.requiredApprovals,
      partial: pkg.changes.length < current.size,
    },
  });
  return sealed;
}

/**
 * Records an approver's decision. Integrity is re-checked first: an approver
 * must never sign off on content that differs from what was submitted.
 * Approved packages are immutable (updateDraftPackage refuses them).
 */
export function decidePackage(
  ctx: ServiceContext,
  id: string,
  input: { decision: ApprovalDecision; comment: string },
): ChangePackage {
  const pkg = requirePackage(ctx, id);
  const decision = input.decision;
  if (decision !== "approved" && decision !== "rejected" && decision !== "changes_requested") {
    throw new Error(`Unknown decision "${String(decision)}".`);
  }
  if (pkg.status !== "in_review") {
    throw new Error(`${id} is ${packageStatusLabel(pkg.status)}; only packages in review can be decided.`);
  }
  assertPackageIntegrity(ctx, pkg, "approval");

  const comment = (input.comment ?? "").trim();
  if (decision !== "approved" && !comment) {
    throw new Error(decision === "rejected" ? "Say why the package is rejected." : "Say what needs to change.");
  }

  const settings = getSettings(ctx);
  const author = isPackageAuthor(pkg, ctx.actor);
  if (decision === "approved" && author && !settings.allowSelfApproval) {
    throw new Error(`You created ${id}, and self-approval is disabled in Settings. Another approver has to review it.`);
  }
  const round = currentApprovals(pkg);
  if (decision === "approved" && round.some((approval) => approval.decision === "approved" && sameApprover(approval, ctx.actor))) {
    throw new Error(`${ctx.actor.name} has already approved ${id}.`);
  }

  const at = nowIso(ctx);
  const approval: Approval = { approver: ctx.actor.name, approverId: ctx.actor.id, decision, comment, at };
  const next: ChangePackage = { ...pkg, approvals: [...pkg.approvals, approval] };
  let summary: string;
  let action: string;
  let tone: "good" | "warn" | "bad" | "default" = "default";

  if (decision === "approved") {
    const approvers = distinctApprovers([...round, approval]);
    const required = Math.max(1, pkg.requiredApprovals);
    if (approvers.length >= required) {
      next.status = "approved";
      next.approvedAt = at;
      next.approvedBy = approvers.join(", ");
      action = "package.approve";
      tone = "good";
      summary = `Approved ${id} "${pkg.title}"${approvers.length > 1 ? ` (${approvers.join(", ")})` : ""} — content is now immutable`;
    } else {
      action = "package.approval";
      summary = `${ctx.actor.name} approved ${id} (${approvers.length} of ${required} approvals)`;
    }
    if (author) summary += " · self-approved";
  } else if (decision === "rejected") {
    next.status = "rejected";
    action = "package.reject";
    tone = "bad";
    summary = `Rejected ${id} "${pkg.title}": ${comment}`;
  } else {
    // Back to draft so the author can fix it; the old seal no longer applies.
    next.status = "draft";
    next.contentHash = undefined;
    action = "package.request_changes";
    tone = "warn";
    summary = `Changes requested on ${id} "${pkg.title}": ${comment}`;
  }

  putDoc(ctx.workspace, "package", next);
  if (next.status === "rejected" || next.status === "draft") setSandboxStatus(ctx, pkg.sandboxId, "active");
  recordAudit(ctx, {
    action,
    entityType: "package",
    entityId: id,
    summary,
    detail: { decision, comment, selfApproval: author && decision === "approved", contentHash: pkg.contentHash, tone },
  });
  return next;
}

// ---------------------------------------------------------------------------
// Release lifecycle (used by deployments and rollbacks)
// ---------------------------------------------------------------------------

const ALLOWED_TRANSITIONS: Partial<Record<PackageStatus, PackageStatus[]>> = {
  approved: ["deploying", "superseded"],
  deploying: ["released", "approved", "rolled_back"],
  released: ["rolled_back", "superseded"],
};

/** Moves an approved package through deploying → released / rolled_back. Content is never touched. */
export function setPackageStatus(ctx: ServiceContext, id: string, status: PackageStatus, reason: string): ChangePackage {
  const pkg = requirePackage(ctx, id);
  if (pkg.status === status) return pkg;
  const allowed = ALLOWED_TRANSITIONS[pkg.status] ?? [];
  if (!allowed.includes(status)) {
    throw new Error(`${id} can't go from ${packageStatusLabel(pkg.status)} to ${packageStatusLabel(status)}.`);
  }
  const next = putDoc<ChangePackage>(ctx.workspace, "package", { ...pkg, status });
  recordAudit(ctx, {
    action: "package.status",
    entityType: "package",
    entityId: id,
    summary: `${id} is now ${packageStatusLabel(status)} — ${reason}`,
    detail: {
      from: pkg.status,
      to: status,
      tone: status === "released" ? "good" : status === "rolled_back" ? "warn" : "default",
    },
  });
  return next;
}
