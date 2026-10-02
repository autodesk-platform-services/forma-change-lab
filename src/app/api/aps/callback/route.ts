import { NextResponse, type NextRequest } from "next/server";
import { clearOAuthStateCookie, consumeState, exchangeCode, HubAccessError, OAUTH_STATE_COOKIE, setSessionCookie } from "@/lib/aps/auth";
import { setWorkspaceCookie } from "@/lib/context";
import { configProblems } from "@/lib/env";

export const dynamic = "force-dynamic";

/**
 * OAuth callback.
 *
 * The APS app's registered callback is the bare origin, http://localhost:8080/,
 * so Autodesk redirects to "/?code=…&state=…". src/proxy.ts forwards those
 * requests here; the token exchange still sends the registered URL as
 * redirect_uri, which is what Autodesk checks.
 */
export async function GET(request: NextRequest) {
  if (configProblems().length > 0) {
    return errorPage("This deployment's APS configuration is incomplete. Ask its operator to check the setup.");
  }
  const params = request.nextUrl.searchParams;

  const error = params.get("error");
  if (error) {
    const description = params.get("error_description") ?? "";
    return errorPage(`Autodesk returned "${error}". ${description}`);
  }

  const code = params.get("code");
  const state = params.get("state");
  if (!code || !state) {
    return errorPage("The callback was missing the authorization code or state parameter.");
  }
  if (!consumeState(state, request.cookies.get(OAUTH_STATE_COOKIE)?.value)) {
    return errorPage(
      "State parameter did not match a pending sign-in. Start again from the sign-in button.",
    );
  }
  await clearOAuthStateCookie();

  try {
    const session = await exchangeCode(code);
    await setSessionCookie(session.id);
    await setWorkspaceCookie("live");
    return NextResponse.redirect(new URL("/", request.nextUrl.origin));
  } catch (cause) {
    if (cause instanceof HubAccessError) {
      // Authenticated fine, but not entitled to this hub. Say so plainly —
      // this is the expected outcome for anyone outside the hub, not a fault.
      return errorPage(cause.message, "Access denied", 403);
    }
    return errorPage(cause instanceof Error ? cause.message : String(cause));
  }
}

function errorPage(
  message: string,
  heading = "Autodesk sign-in failed",
  status = 400,
): NextResponse {
  const hint =
    status === 403
      ? `<p style="color:#666;font-size:12px">If you believe you should have access, ask a hub
         administrator to add your Autodesk account to this Forma hub, then sign in again.</p>`
      : `<p style="color:#666;font-size:12px">Check that the APS app is a
         <strong>Traditional Web App</strong>, that <code>http://localhost:8080/</code> is
         registered as its callback URL, and that the app is provisioned under
         Hub Admin › Custom Integrations.</p>`;

  const body = `<!doctype html>
<html><head><meta charset="utf-8"><title>${escapeHtml(heading)}</title>
<style>
  body{background:#F5F5F0;color:#000;font:14px/1.6 Arial,sans-serif;padding:3rem}
  code{background:#fff;border:1px solid #D5D5CB;padding:.15rem .35rem;border-radius:3px}
  a{color:#1278AF}
  .box{max-width:46rem;border:1px solid #D5D5CB;border-radius:8px;padding:1.25rem;background:#fff}
</style></head>
<body><div class="box">
<h1 style="font-size:1rem;margin:0 0 .75rem;font-weight:700">${escapeHtml(heading)}</h1>
<p style="color:#666">${escapeHtml(message)}</p>
${hint}
<p><a href="/?workspace=demo">Back to Forma Change Lab</a></p>
</div></body></html>`;

  return new NextResponse(body, {
    status,
    headers: { "Content-Type": "text/html; charset=utf-8" },
  });
}

function escapeHtml(value: string): string {
  return value.replace(
    /[&<>"']/g,
    (char) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char] ?? char,
  );
}
