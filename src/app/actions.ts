"use server";

import "server-only";

import { revalidatePath } from "next/cache";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { SESSION_COOKIE, clearSessionCookie, destroySession } from "@/lib/aps/auth";
import { setWorkspaceCookie } from "@/lib/context";

/**
 * Shell-level server actions: the header's workspace switch and sign-out.
 *
 * Page actions live next to their pages. The result type below is the
 * convention for every action that reports back to the user (ConfirmAction,
 * ActionForm, EditablePermissionMatrix): return { ok, message } rather than
 * throwing, because Next strips thrown messages in production.
 */

export type ActionResult = { ok: boolean; message?: string };

/**
 * Header workspace switch. The cookie is the whole state: Next re-renders the
 * current route after a cookie change, so the page reloads in the other
 * workspace. A record id from the other workspace then simply isn't found —
 * demo and live records never mix.
 */
export async function switchWorkspace(formData: FormData): Promise<void> {
  const workspace = formData.get("workspace");
  if (workspace !== "demo" && workspace !== "live") return;
  await setWorkspaceCookie(workspace);
  revalidatePath("/", "layout");
}

/**
 * Ends the session and returns to the demo workspace. Nothing is sent to
 * Autodesk: the cookie is read directly instead of through getSession(),
 * which may refresh the token or re-check hub membership — two network calls
 * just to throw the session away.
 */
export async function signOut(): Promise<void> {
  const jar = await cookies();
  const id = jar.get(SESSION_COOKIE)?.value;
  if (id) destroySession(id);
  await clearSessionCookie();
  await setWorkspaceCookie("demo");
  revalidatePath("/", "layout");
  redirect("/");
}
