"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import type { ActionResult } from "@/app/actions";
import { requireServiceContext } from "@/lib/context";
import { planDeployment, type PlanWaveInput } from "@/lib/services/deployments";

/**
 * Plans a deployment from the wave planner. Planning writes nothing to Forma:
 * it records the waves and the policy. Waves are started one by one from the
 * deployment monitor, each behind a typed confirmation.
 */

function ids(formData: FormData, name: string): string[] {
  return [...new Set(formData.getAll(name).map((value) => String(value).trim()).filter(Boolean))];
}

function text(formData: FormData, name: string, fallback: string): string {
  const value = formData.get(name);
  const trimmed = typeof value === "string" ? value.trim() : "";
  return trimmed || fallback;
}

export async function planDeploymentAction(formData: FormData): Promise<ActionResult> {
  let target: string;
  try {
    const ctx = await requireServiceContext();
    const packageId = text(formData, "packageId", "");
    const waves: PlanWaveInput[] = [
      { name: text(formData, "pilotName", "Pilot projects"), kind: "pilot" as const, projectIds: ids(formData, "pilot") },
      { name: text(formData, "waveName", "Wave 1"), kind: "wave" as const, projectIds: ids(formData, "wave") },
      { name: text(formData, "enterpriseName", "Enterprise rollout"), kind: "enterprise" as const, projectIds: ids(formData, "enterprise") },
    ].filter((wave) => wave.projectIds.length > 0);
    if (waves.length === 0) return { ok: false, message: "Put at least one project in a wave." };

    const rawExceptions = formData.get("maxExceptionsPerWave");
    const maxExceptionsPerWave = Number(rawExceptions);
    if (rawExceptions === null || rawExceptions === "" || !Number.isInteger(maxExceptionsPerWave) || maxExceptionsPerWave < 0) {
      return { ok: false, message: "Exceptions allowed per wave must be a whole number, 0 or more." };
    }

    // Names make the plan readable straight away; the service fills any it is missing later.
    let projectNames: Record<string, string> | undefined;
    try {
      const projects = await ctx.source.listProjects({ includeTemplates: true });
      projectNames = Object.fromEntries(projects.map((project) => [project.id, project.name]));
    } catch {
      projectNames = undefined;
    }

    const deployment = planDeployment(ctx, {
      packageId,
      waves,
      policy: {
        maxExceptionsPerWave,
        haltOnFailure: formData.get("haltOnFailure") === "on",
        requireManualPromotion: formData.get("requireManualPromotion") === "on",
      },
      projectNames,
    });
    for (const path of ["/", "/waves", "/pilots", "/deployments", "/packages", "/history"]) revalidatePath(path);
    revalidatePath(`/packages/${packageId}`);
    target = `/deployments/${encodeURIComponent(deployment.id)}`;
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : String(error) };
  }
  redirect(target);
}
