"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import type { ActionResult } from "@/app/actions";
import { requireServiceContext } from "@/lib/context";
import { ALL_DOMAINS } from "@/lib/model/model";
import type { Domain } from "@/lib/model/types";
import { createSandbox } from "@/lib/services/sandboxes";

/**
 * The sandbox builder. A model sandbox only stores a configuration model; a
 * project sandbox also creates a real Forma project, so that path requires the
 * typed phrase below — re-checked here, not only in the browser — and the
 * service refuses it without confirmProjectCreation.
 */

/** The phrase the builder asks for before creating a project in Forma. */
const PROJECT_PHRASE = "create project";

const SOURCES = new Set(["project", "template", "baseline", "blank"]);

export async function createSandboxAction(formData: FormData): Promise<ActionResult> {
  let target: string;
  try {
    const ctx = await requireServiceContext();
    const from = String(formData.get("from") ?? "");
    if (!SOURCES.has(from)) throw new Error("Choose what to start from: a project, a template, a baseline or a blank project.");
    const kind = String(formData.get("kind") ?? "model") === "project" ? "project" : "model";
    if (kind === "project" && String(formData.get("confirm") ?? "").trim() !== PROJECT_PHRASE) {
      throw new Error(`Type "${PROJECT_PHRASE}" to confirm creating a project in Forma. Nothing was created.`);
    }
    const wanted = new Set(formData.getAll("domains").map(String));
    const domains: Domain[] = ALL_DOMAINS.filter((domain) => wanted.has(domain));
    if (domains.length === 0) throw new Error("Choose at least one configuration area to represent in the sandbox.");

    const sandbox = await createSandbox(ctx, {
      name: String(formData.get("name") ?? ""),
      description: String(formData.get("description") ?? ""),
      kind,
      domains,
      source: {
        kind: from as "project" | "template" | "baseline" | "blank",
        projectId: from === "project" || from === "template" ? String(formData.get("projectId") ?? "") || undefined : undefined,
        snapshotId: from === "baseline" ? String(formData.get("snapshotId") ?? "") || undefined : undefined,
      },
      confirmProjectCreation: kind === "project",
    });
    revalidatePath("/sandboxes");
    revalidatePath("/snapshots");
    revalidatePath("/");
    target = `/sandboxes/${encodeURIComponent(sandbox.id)}?created=1`;
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : String(error) };
  }
  // Outside the try: redirect() throws by design.
  redirect(target);
}
