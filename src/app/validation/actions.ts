"use server";

import "server-only";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import type { ActionResult } from "@/app/actions";
import { requireServiceContext } from "@/lib/context";
import { requireDeployment } from "@/lib/services/deployments";
import { validateRelease } from "@/lib/services/validation";

/**
 * Post-release validation: re-capture the deployed projects and re-verify
 * every package change. Reads only — nothing is written to Forma — but in the
 * live workspace each project is captured again, so it can take a while.
 *
 * Success redirects to the new validation; a refusal comes back as
 * { ok: false, message } for the form to show.
 */
export async function runValidationAction(formData: FormData): Promise<ActionResult> {
  let target: string;
  try {
    const ctx = await requireServiceContext();
    const deploymentId = String(formData.get("deploymentId") ?? "").trim();
    if (!deploymentId) throw new Error("Choose a deployment to validate.");
    const previousValidationId = String(formData.get("previousValidationId") ?? "").trim() || undefined;
    let projectIds: string[] | undefined;
    if (!previousValidationId && formData.get("includeExceptions")) {
      // Every project the deployment wrote to and read back, not only the verified ones.
      const deployment = requireDeployment(ctx, deploymentId);
      projectIds = deployment.waves
        .filter((wave) => !(wave.kind === "sandbox" && wave.projectIds.length === 0))
        .flatMap((wave) => wave.results)
        .filter((result) => result.postSnapshotId && result.status !== "rolled_back")
        .map((result) => result.projectId);
      if (projectIds.length === 0) throw new Error(`${deploymentId} has no deployed projects to validate yet.`);
    }
    const validation = await validateRelease(ctx, { deploymentId, projectIds, previousValidationId });
    revalidatePath("/validation");
    revalidatePath(`/deployments/${deploymentId}`);
    revalidatePath("/history");
    revalidatePath("/");
    target = `/validation/${encodeURIComponent(validation.id)}`;
  } catch (error) {
    return { ok: false, message: error instanceof Error && error.message ? error.message : String(error) };
  }
  redirect(target);
}
