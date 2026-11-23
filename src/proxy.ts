import { NextResponse, type NextRequest } from "next/server";

/** Apply baseline security headers to every demo response. */
export function proxy(_request: NextRequest): NextResponse {
  return withHeaders(NextResponse.next());
}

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
