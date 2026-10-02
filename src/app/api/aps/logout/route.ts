import { NextResponse } from "next/server";
import { clearSessionCookie, destroySession, getSession } from "@/lib/aps/auth";
import { setWorkspaceCookie } from "@/lib/context";

export const dynamic = "force-dynamic";

/**
 * Ends the current session and returns to the demo workspace.
 * POST only, so a stray link or prefetch can't sign someone out.
 */
export async function POST() {
  const session = await getSession();
  if (session) destroySession(session.id);
  await clearSessionCookie();
  await setWorkspaceCookie("demo");
  return NextResponse.json({ ok: true });
}
