"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import type { ActionResult } from "@/app/actions";
import { requireServiceContext } from "@/lib/context";
import type { ApprovalDecision } from "@/lib/model/types";
import {
  createPackage,
  decidePackage,
  submitPackage,
  updateDraftPackage,
} from "@/lib/services/packages";

/**
 * Change package actions: draft, edit, submit for review, decide.
 *
 * None of these write to Forma — a package is a sealed description of a
 * change. Every service refusal (failed blocker tests, self-approval, an
 * edited sandbox, an approved package being edited) comes back as a readable
 * message for the form to show.
 */

function text(formData: FormData, name: string): string {
  const value = formData.get(name);
  return typeof value === "string" ? value : "";
}

function list(formData: FormData, name: string): string[] {
  return formData
    .getAll(name)
    .map((value) => String(value).trim())
    .filter(Boolean);
}

function failure(error: unknown): ActionResult {
  return { ok: false, message: error instanceof Error ? error.message : String(error) };
}

/** Every page that shows packages, approvals or the sandbox's packaged state. */
function revalidateRelease(packageId: string, sandboxId?: string): void {
  for (const path of ["/", "/packages", "/approvals", "/pilots", "/waves", "/history", "/sandboxes"]) revalidatePath(path);
  revalidatePath(`/packages/${packageId}`);
  if (sandboxId) revalidatePath(`/sandboxes/${sandboxId}`);
}

export async function createPackageAction(formData: FormData): Promise<ActionResult> {
  let target: string;
  try {
    const ctx = await requireServiceContext();
    const sandboxId = text(formData, "sandboxId");
    const changeIds = list(formData, "changeIds");
    if (changeIds.length === 0) {
      return { ok: false, message: "Tick at least one change: a package needs something to release." };
    }
    const pkg = createPackage(ctx, {
      sandboxId,
      title: text(formData, "title"),
      description: text(formData, "description"),
      changeIds,
      validationTestIds: list(formData, "validationTestIds"),
      deploymentTargets: list(formData, "deploymentTargets"),
      affectedPersonaIds: list(formData, "affectedPersonaIds"),
    });
    revalidateRelease(pkg.id, sandboxId);
    const notice =
      `Drafted ${pkg.id} with ${pkg.changes.length} change${pkg.changes.length === 1 ? "" : "s"}. ` +
      "Submit it for review when the sandbox's latest test run is clean.";
    target = `/packages/${encodeURIComponent(pkg.id)}?notice=${encodeURIComponent(notice)}`;
  } catch (error) {
    return failure(error);
  }
  // Outside the try: redirect() works by throwing.
  redirect(target);
}

export async function updateDraftAction(formData: FormData): Promise<ActionResult> {
  try {
    const ctx = await requireServiceContext();
    const packageId = text(formData, "packageId");
    const changeIds = list(formData, "changeIds");
    if (changeIds.length === 0) {
      return { ok: false, message: "Tick at least one change. To withdraw the package, leave it as a draft instead." };
    }
    const pkg = updateDraftPackage(ctx, packageId, {
      title: text(formData, "title"),
      description: text(formData, "description"),
      changeIds,
      validationTestIds: list(formData, "validationTestIds"),
      deploymentTargets: list(formData, "deploymentTargets"),
      affectedPersonaIds: list(formData, "affectedPersonaIds"),
    });
    revalidateRelease(pkg.id, pkg.sandboxId);
    return {
      ok: true,
      message:
        `Saved ${pkg.id}: ${pkg.changes.length} change${pkg.changes.length === 1 ? "" : "s"}, ` +
        `${pkg.validationTestIds.length} validation test${pkg.validationTestIds.length === 1 ? "" : "s"}, ` +
        `${pkg.deploymentTargets.length} target${pkg.deploymentTargets.length === 1 ? "" : "s"}.`,
    };
  } catch (error) {
    return failure(error);
  }
}

export async function submitPackageAction(formData: FormData): Promise<ActionResult> {
  try {
    const ctx = await requireServiceContext();
    const pkg = submitPackage(ctx, text(formData, "packageId"));
    revalidateRelease(pkg.id, pkg.sandboxId);
    return {
      ok: true,
      message:
        `Submitted ${pkg.id} for review. Its content is sealed with hash ${pkg.contentHash?.slice(0, 12)}…; ` +
        `${pkg.requiredApprovals} approval${pkg.requiredApprovals === 1 ? " is" : "s are"} needed.`,
    };
  } catch (error) {
    return failure(error);
  }
}

const DECISIONS: ApprovalDecision[] = ["approved", "rejected", "changes_requested"];

export async function decidePackageAction(formData: FormData): Promise<ActionResult> {
  try {
    const ctx = await requireServiceContext();
    const decision = text(formData, "decision") as ApprovalDecision;
    if (!DECISIONS.includes(decision)) return { ok: false, message: "Choose Approve, Request changes or Reject." };
    const pkg = decidePackage(ctx, text(formData, "packageId"), { decision, comment: text(formData, "comment") });
    revalidateRelease(pkg.id, pkg.sandboxId);
    let message: string;
    if (decision === "approved") {
      message =
        pkg.status === "approved"
          ? `${pkg.id} is approved and now immutable. Choose pilot projects next.`
          : `Approval recorded for ${pkg.id}; it still needs more approvals.`;
    } else if (decision === "rejected") {
      message = `${pkg.id} is rejected. The sandbox is active again.`;
    } else {
      message = `Changes requested: ${pkg.id} is back in draft for its author.`;
    }
    return { ok: true, message };
  } catch (error) {
    return failure(error);
  }
}
