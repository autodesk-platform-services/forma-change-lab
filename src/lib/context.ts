import "server-only";

import { cookies } from "next/headers";
import { cache } from "react";
import { getSession, getStoredSession, type Session } from "./aps/auth";
import { configProblems, env } from "./env";
import type { Workspace } from "./model/types";
import type { Actor, ServiceContext } from "./services/context";
import { ensureDemoSeeded } from "./services/seed";
import { createDemoSource } from "./sources/demo";
import { createLiveSource } from "./sources/live";

/**
 * Builds the ServiceContext for the current request.
 *
 * Change Lab has two workspaces that never share records:
 * - demo: a synthetic hub, always available, no Autodesk calls at all;
 * - live: the configured Forma hub, only with a signed-in, hub-verified session.
 *
 * The choice is a cookie. With no cookie, signed-in users land in live and
 * everyone else in demo.
 */

export const WORKSPACE_COOKIE = "change_lab_workspace";

export const DEMO_ACTOR: Actor = { id: "demo-admin", name: "Demo Hub Admin", email: "hub.admin@demo.invalid" };

export type RequestContext = {
  workspace: Workspace;
  session: Session | null;
  /** Live-mode configuration problems (empty when .env.local is complete). */
  configProblems: string[];
  /** Null when the live workspace is selected but nobody is signed in. */
  ctx: ServiceContext | null;
};

export class LiveSignInRequiredError extends Error {
  constructor() {
    super("The live workspace needs an Autodesk sign-in. Sign in, or switch to the demo workspace.");
    this.name = "LiveSignInRequiredError";
  }
}

function actorFor(session: Session | null): Actor {
  if (!session) return DEMO_ACTOR;
  return {
    id: session.userId ?? session.id,
    name: session.userName || session.userEmail || "Signed-in user",
    email: session.userEmail ?? undefined,
  };
}

/** Memoised per request, so the layout and the page share one context. */
export const getRequestContext = cache(async function getRequestContext(): Promise<RequestContext> {
  const problems = configProblems();
  const jar = await cookies();
  const chosen = jar.get(WORKSPACE_COOKIE)?.value;
  // Explicit demo browsing must be independent of Autodesk, including a
  // signed-in user's expiring token or stale membership check.
  const session = problems.length === 0
    ? chosen === "demo" ? await getStoredSession() : await getSession()
    : null;
  const workspace: Workspace = chosen === "demo" || chosen === "live" ? chosen : session ? "live" : "demo";

  if (workspace === "demo") {
    const ctx: ServiceContext = { workspace, actor: actorFor(session), source: createDemoSource() };
    // Idempotent and cheap after the first call: the demo story is seeded once.
    await ensureDemoSeeded(ctx);
    return { workspace, session, configProblems: problems, ctx };
  }

  if (!session) return { workspace, session, configProblems: problems, ctx: null };

  return {
    workspace,
    session,
    configProblems: problems,
    ctx: {
      workspace,
      actor: actorFor(session),
      source: createLiveSource({
        accessToken: session.accessToken,
        hubId: env.hubId,
        hubName: session.hubName ?? undefined,
        region: env.region,
        userId: session.userId ?? undefined,
      }),
    },
  };
});

/** For server actions and route handlers: the context, or a clear error. */
export async function requireServiceContext(): Promise<ServiceContext> {
  const { ctx } = await getRequestContext();
  if (!ctx) throw new LiveSignInRequiredError();
  return ctx;
}

export async function setWorkspaceCookie(workspace: Workspace): Promise<void> {
  const jar = await cookies();
  jar.set(WORKSPACE_COOKIE, workspace, {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    maxAge: 60 * 60 * 24 * 365,
  });
}
