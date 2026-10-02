import type { Workspace } from "../model/types";
import type { HubSource } from "../sources/types";

/**
 * Everything a service needs to act: which workspace's records to touch, who
 * is acting (for the audit log), and the hub to read from / write to.
 *
 * Services take this explicitly instead of reading cookies, so they run the
 * same in route handlers, server actions, the seed script and tests.
 * src/lib/context.ts builds it for a request.
 */
export type Actor = { id: string; name: string; email?: string };

export type ServiceContext = {
  workspace: Workspace;
  actor: Actor;
  source: HubSource;
  /** Injectable clock for deterministic seeds and tests. */
  now?: () => Date;
};

export function nowIso(ctx: ServiceContext): string {
  return (ctx.now ? ctx.now() : new Date()).toISOString();
}
