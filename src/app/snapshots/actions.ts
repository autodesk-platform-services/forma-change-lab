"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import type { ActionResult } from "@/app/actions";
import { requireServiceContext } from "@/lib/context";
import { ALL_DOMAINS } from "@/lib/model/model";
import type { Domain, SnapshotKind } from "@/lib/model/types";
import { captureSnapshot, deleteSnapshot, getSnapshot, setSnapshotPinned } from "@/lib/services/snapshots";

/**
 * Snapshot actions. Capturing only reads from Forma; pin and delete touch
 * Change Lab's own records. Delete is refused for pinned snapshots and for
 * anything a sandbox, package, deployment or rollback still points at — the
 * service's sentence says which.
 */

function failure(error: unknown): ActionResult {
  return { ok: false, message: error instanceof Error ? error.message : String(error) };
}

function refresh(id?: string): void {
  revalidatePath("/snapshots");
  if (id) revalidatePath(`/snapshots/${id}`);
  revalidatePath("/");
}

export async function captureSnapshotAction(formData: FormData): Promise<ActionResult> {
  let target: string;
  try {
    const ctx = await requireServiceContext();
    const projectId = String(formData.get("projectId") ?? "").trim();
    if (!projectId) throw new Error("Choose a project or template to capture.");
    const wanted = new Set(formData.getAll("domains").map(String));
    const domains: Domain[] = ALL_DOMAINS.filter((domain) => wanted.has(domain));
    if (domains.length === 0) throw new Error("Choose at least one configuration area to capture.");
    const kind: SnapshotKind = String(formData.get("kind") ?? "capture") === "baseline" ? "baseline" : "capture";
    const snapshot = await captureSnapshot(ctx, {
      projectId,
      domains,
      label: String(formData.get("label") ?? "").trim() || undefined,
      kind,
      pinned: formData.get("pinned") === "on",
    });
    refresh(snapshot.id);
    target = `/snapshots/${encodeURIComponent(snapshot.id)}?captured=1`;
  } catch (error) {
    return failure(error);
  }
  redirect(target);
}

export async function setPinnedAction(formData: FormData): Promise<ActionResult> {
  try {
    const ctx = await requireServiceContext();
    const id = String(formData.get("snapshotId") ?? "");
    const pinned = String(formData.get("pinned") ?? "") === "true";
    const snapshot = setSnapshotPinned(ctx, id, pinned);
    refresh(id);
    return { ok: true, message: pinned ? `Pinned “${snapshot.label}”: it can't be deleted until unpinned.` : `Unpinned “${snapshot.label}”.` };
  } catch (error) {
    return failure(error);
  }
}

export async function deleteSnapshotAction(formData: FormData): Promise<ActionResult> {
  let target: string | null = null;
  try {
    const ctx = await requireServiceContext();
    const id = String(formData.get("snapshotId") ?? "");
    const label = getSnapshot(ctx, id)?.label ?? id;
    deleteSnapshot(ctx, id);
    refresh();
    if (String(formData.get("after") ?? "") === "list") target = `/snapshots?deleted=${encodeURIComponent(label)}`;
    else return { ok: true, message: `Deleted “${label}”.` };
  } catch (error) {
    return failure(error);
  }
  redirect(target);
}
