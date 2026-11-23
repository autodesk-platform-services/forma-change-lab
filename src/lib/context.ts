import "server-only";

import { cache } from "react";
import type { Workspace } from "./model/types";
import type { Actor, ServiceContext } from "./services/context";
import { ensureDemoSeeded } from "./services/seed";
import { createDemoSource } from "./sources/demo";

/**
 * Request context for the demo-only publication.
 *
 * This build always uses the local synthetic hub. It never reads an Autodesk
 * session, accepts a live-workspace cookie, or constructs a live APS source.
 */

export const DEMO_ACTOR: Actor = {
  id: "demo-admin",
  name: "Demo Hub Admin",
  email: "hub.admin@demo.invalid",
};

export type RequestContext = {
  workspace: Workspace;
  session: null;
  configProblems: string[];
  ctx: ServiceContext;
};

/** Memoised per request, so the layout and page share one seeded context. */
export const getRequestContext = cache(async function getRequestContext(): Promise<RequestContext> {
  const ctx: ServiceContext = {
    workspace: "demo",
    actor: DEMO_ACTOR,
    source: createDemoSource(),
  };
  await ensureDemoSeeded(ctx);
  return { workspace: "demo", session: null, configProblems: [], ctx };
});

/** Server actions and route handlers always receive the synthetic demo context. */
export async function requireServiceContext(): Promise<ServiceContext> {
  return (await getRequestContext()).ctx;
}
