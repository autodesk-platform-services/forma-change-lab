"use server";

import "server-only";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import type { ActionResult } from "@/app/actions";
import { requireServiceContext } from "@/lib/context";
import { discardRollback, executeRollback, getRollback, planRollback } from "@/lib/services/rollbacks";

/**
 * Rollback actions. Planning reads each project (nothing is written) and
 * redirects to the plan; executing writes to Forma in the live workspace, so
 * the rollback id must be typed — executeRollback re-checks it.
 */

function failure(error: unknown): ActionResult {
  return { ok: false, message: error instanceof Error && error.message ? error.message : String(error) };
}

function refresh(rollbackId: string | null, deploymentId: string | null): void {
  revalidatePath("/rollback");
  if (rollbackId) revalidatePath(`/rollback/${rollbackId}`);
  if (deploymentId) revalidatePath(`/deployments/${deploymentId}`);
  revalidatePath("/deployments");
  revalidatePath("/history");
  revalidatePath("/");
}

export async function planRollbackAction(formData: FormData): Promise<ActionResult> {
  let target: string;
  try {
    const ctx = await requireServiceContext();
    const deploymentId = String(formData.get("deploymentId") ?? "").trim();
    if (!deploymentId) throw new Error("Choose a deployment first.");
    const projectIds = formData.getAll("projectIds").map(String).filter(Boolean);
    if (projectIds.length === 0) throw new Error("Choose at least one project to roll back.");
    const rollback = await planRollback(ctx, { deploymentId, projectIds });
    refresh(rollback.id, deploymentId);
    target = `/rollback/${encodeURIComponent(rollback.id)}`;
  } catch (error) {
    return failure(error);
  }
  redirect(target);
}

export async function executeRollbackAction(formData: FormData): Promise<ActionResult> {
  try {
    const ctx = await requireServiceContext();
    const rollbackId = String(formData.get("rollbackId") ?? "").trim();
    const rollback = await executeRollback(ctx, rollbackId, { confirm: String(formData.get("confirm") ?? "") });
    refresh(rollback.id, rollback.deploymentId);
    const count = (status: string) => rollback.items.filter((item) => item.status === status).length;
    const parts = [`${count("rolled_back")} rolled back`];
    if (count("partial")) parts.push(`${count("partial")} partial`);
    if (count("failed")) parts.push(`${count("failed")} failed`);
    if (count("skipped")) parts.push(`${count("skipped")} skipped`);
    return {
      ok: rollback.status === "completed",
      message: `${rollback.id} ${rollback.status}: ${parts.join(", ")}. Each project was read back afterwards; see the verification below.`,
    };
  } catch (error) {
    return failure(error);
  }
}

export async function discardRollbackAction(formData: FormData): Promise<ActionResult> {
  try {
    const ctx = await requireServiceContext();
    const rollbackId = String(formData.get("rollbackId") ?? "").trim();
    const rollback = discardRollback(ctx, rollbackId);
    refresh(rollback.id, rollback.deploymentId);
    return { ok: true, message: `${rollback.id} discarded. Nothing was written to any project.` };
  } catch (error) {
    return failure(error);
  }
}

/** Plan the same rollback again (after a discard, or to pick up changes made since planning). */
export async function replanRollbackAction(formData: FormData): Promise<ActionResult> {
  let target: string;
  try {
    const ctx = await requireServiceContext();
    const rollbackId = String(formData.get("rollbackId") ?? "").trim();
    const previous = getRollback(ctx, rollbackId);
    if (!previous) throw new Error(`Rollback ${rollbackId} not found.`);
    const projectIds = previous.items.filter((item) => item.status !== "rolled_back").map((item) => item.projectId);
    if (projectIds.length === 0) throw new Error(`Every project in ${previous.id} is already rolled back.`);
    const rollback = await planRollback(ctx, { deploymentId: previous.deploymentId, projectIds });
    refresh(rollback.id, rollback.deploymentId);
    target = `/rollback/${encodeURIComponent(rollback.id)}`;
  } catch (error) {
    return failure(error);
  }
  redirect(target);
}
