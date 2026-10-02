"use server";

import "server-only";

import { revalidatePath } from "next/cache";
import type { ActionResult } from "@/app/actions";
import { requireServiceContext } from "@/lib/context";
import {
  acceptException,
  cancelDeployment,
  pauseDeployment,
  requireDeployment,
  resumeDeployment,
  retryProject,
  startWave,
} from "@/lib/services/deployments";

/**
 * Deployment monitor actions. Each returns { ok, message } for ConfirmAction /
 * ActionForm; service errors are already written for administrators, so they
 * are passed through verbatim.
 *
 * Starting a wave and retrying a project write to Forma in the live
 * workspace: both require the deployment id typed, and both re-check it here
 * (startWave also checks it itself).
 */

function text(formData: FormData, name: string): string {
  return String(formData.get(name) ?? "").trim();
}

function failure(error: unknown): ActionResult {
  return { ok: false, message: error instanceof Error && error.message ? error.message : String(error) };
}

function refresh(deploymentId: string): void {
  revalidatePath(`/deployments/${deploymentId}`);
  revalidatePath("/deployments");
  revalidatePath("/history");
  revalidatePath("/");
}

function waveIndexOf(formData: FormData): number {
  const raw = text(formData, "waveIndex");
  const index = Number(raw);
  if (raw === "" || !Number.isInteger(index) || index < 0) throw new Error("No wave was chosen.");
  return index;
}

/** Start (or promote) a wave. Runs in the background; the monitor polls until it finishes. */
export async function startWaveAction(formData: FormData): Promise<ActionResult> {
  try {
    const ctx = await requireServiceContext();
    const deploymentId = text(formData, "deploymentId");
    const waveIndex = waveIndexOf(formData);
    const deployment = startWave(ctx, deploymentId, waveIndex, { confirm: text(formData, "confirm") });
    refresh(deploymentId);
    const wave = deployment.waves[waveIndex];
    return {
      ok: true,
      message: `${wave?.name ?? `Wave ${waveIndex + 1}`} started. Projects run one at a time; this page refreshes until the wave finishes.`,
    };
  } catch (error) {
    return failure(error);
  }
}

/** Accept a project's exception with a reason; the gate re-evaluates and may clear. */
export async function acceptExceptionAction(formData: FormData): Promise<ActionResult> {
  try {
    const ctx = await requireServiceContext();
    const deploymentId = text(formData, "deploymentId");
    const waveIndex = waveIndexOf(formData);
    const projectId = text(formData, "projectId");
    const before = requireDeployment(ctx, deploymentId);
    const deployment = acceptException(ctx, deploymentId, waveIndex, projectId, text(formData, "comment"));
    refresh(deploymentId);
    const name = deployment.waves[waveIndex]?.results.find((result) => result.projectId === projectId)?.projectName ?? projectId;
    const cleared = before.status === "paused" && deployment.status !== "paused";
    return {
      ok: true,
      message:
        `Exception on ${name} accepted. ` +
        (deployment.status === "completed"
          ? `${deploymentId} is complete.`
          : cleared
            ? "The gate cleared: the next wave can be promoted."
            : deployment.status === "paused"
              ? "The deployment is still paused."
              : ""),
    };
  } catch (error) {
    return failure(error);
  }
}

/**
 * Retry one project (exception or failure). This writes to Forma, so the typed
 * deployment id is required. A short wait reports quick outcomes (and every
 * refusal) inline; a longer retry keeps running and the monitor polls it.
 */
export async function retryProjectAction(formData: FormData): Promise<ActionResult> {
  try {
    const ctx = await requireServiceContext();
    const deploymentId = text(formData, "deploymentId");
    const waveIndex = waveIndexOf(formData);
    const projectId = text(formData, "projectId");
    const confirm = text(formData, "confirm");
    if (confirm !== deploymentId) {
      throw new Error(`Type ${deploymentId} to confirm. Retrying a project writes to it again.`);
    }
    const running = retryProject(ctx, deploymentId, waveIndex, projectId, { confirm });
    // Refusals reject immediately; keep the rejection handled if it arrives after the wait.
    running.catch(() => undefined);
    const outcome = await Promise.race([
      running.then((deployment) => ({ done: true as const, deployment })),
      new Promise<{ done: false }>((resolve) => setTimeout(() => resolve({ done: false }), 4000)),
    ]);
    refresh(deploymentId);
    if (!outcome.done) {
      return { ok: true, message: "Retry started. This page refreshes until the project has been verified." };
    }
    const result = outcome.deployment.waves[waveIndex]?.results.find((candidate) => candidate.projectId === projectId);
    if (!result) return { ok: true, message: "Retry finished." };
    return {
      ok: result.status === "verified",
      message: `${result.projectName}: ${result.status.replace(/_/g, " ")}. ${result.message}`,
    };
  } catch (error) {
    return failure(error);
  }
}

export async function pauseDeploymentAction(formData: FormData): Promise<ActionResult> {
  try {
    const ctx = await requireServiceContext();
    const deploymentId = text(formData, "deploymentId");
    pauseDeployment(ctx, deploymentId);
    refresh(deploymentId);
    return { ok: true, message: `${deploymentId} paused. A project already in progress finishes; nothing else starts.` };
  } catch (error) {
    return failure(error);
  }
}

export async function resumeDeploymentAction(formData: FormData): Promise<ActionResult> {
  try {
    const ctx = await requireServiceContext();
    const deploymentId = text(formData, "deploymentId");
    const deployment = resumeDeployment(ctx, deploymentId);
    refresh(deploymentId);
    return {
      ok: true,
      message:
        deployment.status === "completed"
          ? `${deploymentId} resumed and is complete.`
          : `${deploymentId} resumed. Nothing was written; start the next wave when ready.`,
    };
  } catch (error) {
    return failure(error);
  }
}

export async function cancelDeploymentAction(formData: FormData): Promise<ActionResult> {
  try {
    const ctx = await requireServiceContext();
    const deploymentId = text(formData, "deploymentId");
    if (text(formData, "confirm") !== deploymentId) {
      throw new Error(`Type ${deploymentId} to confirm the cancellation.`);
    }
    cancelDeployment(ctx, deploymentId);
    refresh(deploymentId);
    return {
      ok: true,
      message: `${deploymentId} cancelled. Projects already deployed keep the change; plan a rollback if they shouldn't.`,
    };
  } catch (error) {
    return failure(error);
  }
}
