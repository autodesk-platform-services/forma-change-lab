import { NextResponse, type NextRequest } from "next/server";

/**
 * The APS app's registered OAuth callback is the bare origin
 * (http://localhost:8080/). Autodesk therefore returns to "/?code=…&state=…"
 * (or "/?error=…"); hand those to the callback route handler, which owns the
 * token exchange and the session cookie.
 *
 * Also applies baseline security headers to every response.
 */
export function proxy(request: NextRequest): NextResponse {
  const { pathname, searchParams } = request.nextUrl;
  if (pathname === "/" && (searchParams.has("code") || searchParams.has("error"))) {
    const target = request.nextUrl.clone();
    target.pathname = "/api/aps/callback";
    return withHeaders(NextResponse.redirect(target));
  }

  // "?workspace=demo|live" on any page switches workspace and drops the parameter.
  const workspace = searchParams.get("workspace");
  if (workspace === "demo" || workspace === "live") {
    const target = request.nextUrl.clone();
    target.searchParams.delete("workspace");
    const response = NextResponse.redirect(target);
    response.cookies.set(WORKSPACE_COOKIE, workspace, {
      httpOnly: true,
      sameSite: "lax",
      path: "/",
      maxAge: 60 * 60 * 24 * 365,
    });
    return withHeaders(response);
  }

  return withHeaders(NextResponse.next());
}

/** Must match WORKSPACE_COOKIE in src/lib/context.ts (not imported: that module is server-only). */
const WORKSPACE_COOKIE = "change_lab_workspace";

function withHeaders(response: NextResponse): NextResponse {
  response.headers.set("X-Frame-Options", "DENY");
  response.headers.set("X-Content-Type-Options", "nosniff");
  response.headers.set("Referrer-Policy", "strict-origin-when-cross-origin");
  response.headers.set("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
  return response;
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico|autodesk-logo.png).*)"],
};
