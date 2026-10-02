"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import type { ActionResult } from "@/app/actions";
import { referenceSnapshot } from "@/components/test/reference";
import type { DeriveProductsResult } from "@/components/test/types";
import { LIBRARY_PERSONAS } from "@/lib/engine/library";
import { derivePersonaProducts } from "@/lib/engine/simulate";
import { requireServiceContext } from "@/lib/context";
import type { ProductAccess, ProductAccessLevel } from "@/lib/model/types";
import { normalizeKey } from "@/lib/model/keys";
import { deletePersona, listPersonas, savePersona } from "@/lib/services/personas";

/**
 * Test persona actions. Personas are Change Lab records only — saving one
 * never touches Forma and never creates an Autodesk account.
 */

const LEVELS: ProductAccessLevel[] = ["none", "member", "administrator"];

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function revalidateTestPages() {
  revalidatePath("/personas");
  revalidatePath("/simulate");
  revalidatePath("/tests/library");
}

export async function savePersonaAction(formData: FormData): Promise<ActionResult> {
  let target: string;
  try {
    const ctx = await requireServiceContext();
    const id = String(formData.get("id") ?? "").trim() || undefined;
    const explicitNone = new Set(formData.getAll("explicitNone").map(String));
    const products: ProductAccess[] = [];
    for (const [field, value] of formData.entries()) {
      if (!field.startsWith("product.")) continue;
      const key = field.slice("product.".length);
      const access = String(value) as ProductAccessLevel;
      if (!LEVELS.includes(access)) continue;
      // "No access" is only stored when it was explicit (derived or already on the persona).
      if (access === "none" && !explicitNone.has(key)) continue;
      products.push({ key, access });
    }
    const persona = savePersona(ctx, {
      id,
      name: String(formData.get("name") ?? ""),
      description: String(formData.get("description") ?? ""),
      companyName: String(formData.get("companyName") ?? ""),
      roleNames: formData.getAll("roleNames").map(String),
      email: String(formData.get("email") ?? "").trim() || undefined,
      projectAdmin: formData.get("projectAdmin") === "on",
      products,
    });
    revalidateTestPages();
    target = `/personas?notice=${encodeURIComponent(`${id ? "Saved" : "Created"} persona "${persona.name}".`)}#persona-${persona.id}`;
  } catch (error) {
    return { ok: false, message: message(error) };
  }
  redirect(target);
}

export async function deletePersonaAction(formData: FormData): Promise<ActionResult> {
  let target: string;
  try {
    const ctx = await requireServiceContext();
    const id = String(formData.get("id") ?? "");
    const persona = listPersonas(ctx).find((candidate) => candidate.id === id);
    deletePersona(ctx, id);
    revalidateTestPages();
    target = `/personas?notice=${encodeURIComponent(`Deleted persona "${persona?.name ?? id}".`)}`;
  } catch (error) {
    return { ok: false, message: message(error) };
  }
  redirect(target);
}

/** Most common product access of matching members in the reference model. Read-only. */
export async function deriveProductsAction(formData: FormData): Promise<DeriveProductsResult> {
  try {
    const ctx = await requireServiceContext();
    const companyName = String(formData.get("companyName") ?? "").trim();
    const roleNames = formData.getAll("roleNames").map(String).filter(Boolean);
    if (!companyName && roleNames.length === 0) return { ok: false, message: "Choose a company or a role first." };
    const reference = referenceSnapshot(ctx);
    if (!reference) return { ok: false, message: "There is no snapshot to derive from yet. Capture a project or template first." };
    if (!reference.domains.includes("members")) {
      return { ok: false, message: `Members were not captured in "${reference.label}", so product access can't be derived from it.` };
    }
    const products = derivePersonaProducts(reference.model, companyName, roleNames);
    if (products.length === 0) {
      return {
        ok: false,
        message: `No member of "${reference.label}" has that company or any of those roles. Product access was left as it was.`,
      };
    }
    return {
      ok: true,
      products,
      message: `Set from the most common access of matching members in "${reference.label}" (ties resolve to the lower level). Review, then save.`,
    };
  } catch (error) {
    return { ok: false, message: message(error) };
  }
}

/** Creates the personas the test library is written against, skipping names that already exist. */
export async function addLibraryPersonasAction(): Promise<ActionResult> {
  try {
    const ctx = await requireServiceContext();
    const existing = new Set(listPersonas(ctx).map((persona) => normalizeKey(persona.name)));
    const missing = LIBRARY_PERSONAS.filter((persona) => !existing.has(normalizeKey(persona.name)));
    if (missing.length === 0) return { ok: true, message: "Every library persona already exists." };
    for (const persona of missing) savePersona(ctx, persona);
    revalidateTestPages();
    return { ok: true, message: `Created ${missing.map((persona) => persona.name).join(", ")}.` };
  } catch (error) {
    return { ok: false, message: message(error) };
  }
}
