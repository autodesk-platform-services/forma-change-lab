"use server";

import { revalidatePath } from "next/cache";
import type { ActionResult } from "@/app/actions";
import { RESET_DEMO_PHRASE } from "@/components/release/params";
import { requireServiceContext } from "@/lib/context";
import type { Domain, WorkspaceSettings } from "@/lib/model/types";
import { resetDemoWorkspace } from "@/lib/services/seed";
import { getSettings, saveSettings } from "@/lib/services/settings";

/**
 * Settings & connection actions. Workspace settings are per workspace (demo
 * and live keep their own). The demo reset only ever touches the demo
 * workspace — the service refuses anything else, and so does this action.
 */

const LABELS: Record<keyof WorkspaceSettings, string> = {
  requiredApprovals: "required approvals",
  allowSelfApproval: "self-approval",
  maxProjectsPerWave: "projects per wave",
  maxExceptionsPerWave: "exceptions per wave",
  captureMaxFolders: "capture folder limit",
  captureMaxDepth: "capture folder depth",
  defaultDomains: "default capture domains",
};

function whole(formData: FormData, name: string): number {
  const raw = formData.get(name);
  // NaN fails the service's whole-number check with a readable message.
  return raw === null || raw === "" ? Number.NaN : Number(raw);
}

export async function saveSettingsAction(formData: FormData): Promise<ActionResult> {
  try {
    const ctx = await requireServiceContext();
    const before = getSettings(ctx);
    const after = saveSettings(ctx, {
      requiredApprovals: whole(formData, "requiredApprovals"),
      allowSelfApproval: formData.get("allowSelfApproval") === "on",
      maxProjectsPerWave: whole(formData, "maxProjectsPerWave"),
      maxExceptionsPerWave: whole(formData, "maxExceptionsPerWave"),
      captureMaxFolders: whole(formData, "captureMaxFolders"),
      captureMaxDepth: whole(formData, "captureMaxDepth"),
      defaultDomains: formData.getAll("defaultDomains").map(String) as Domain[],
    });
    const changed = (Object.keys(LABELS) as Array<keyof WorkspaceSettings>).filter(
      (field) => JSON.stringify(before[field]) !== JSON.stringify(after[field]),
    );
    for (const path of ["/settings", "/", "/approvals", "/waves", "/packages", "/snapshots", "/sandboxes/new"]) revalidatePath(path);
    return changed.length === 0
      ? { ok: true, message: "Nothing changed." }
      : { ok: true, message: `Saved ${ctx.workspace} workspace settings: ${changed.map((field) => LABELS[field]).join(", ")}.` };
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : String(error) };
  }
}

export async function resetDemoAction(formData: FormData): Promise<ActionResult> {
  try {
    const ctx = await requireServiceContext();
    if (ctx.workspace !== "demo") return { ok: false, message: "Only the demo workspace can be reset. The live hub is never reset." };
    if (String(formData.get("confirm") ?? "").trim() !== RESET_DEMO_PHRASE) {
      return { ok: false, message: `Type ${RESET_DEMO_PHRASE} to confirm.` };
    }
    await resetDemoWorkspace(ctx);
    revalidatePath("/", "layout");
    return {
      ok: true,
      message: "The demo workspace was wiped and reseeded: CP-0024, DEP-0007 paused at the gate, the Q4 sandbox and its failing run are back.",
    };
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : String(error) };
  }
}
