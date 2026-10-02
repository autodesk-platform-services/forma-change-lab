import "server-only";
import type { ServiceContext } from "./context";

type ProjectWrite = { token: symbol; operation: string };
declare global {
  // eslint-disable-next-line no-var
  var __changeLabProjectWrites: Map<string, ProjectWrite> | undefined;
}

/**
 * One writer per project in this Node process, from baseline capture through
 * final read-back. Refuse contention; never queue or automatically replay an
 * already confirmed write. Workspace keys keep demo and live independent.
 * This is a single-process guard, not a distributed deployment lock.
 */
export function claimProjectWrite(ctx: ServiceContext, projectId: string, operation: string): () => void {
  const writes = globalThis.__changeLabProjectWrites ??= new Map();
  const canonicalId = projectId.trim().replace(/^b\./i, "").toLowerCase();
  const key = `${ctx.workspace}:${canonicalId}`;
  const active = writes.get(key);
  if (active) throw new Error(`Project ${projectId} is already being written by ${active.operation}. Wait for it to finish, then retry deliberately.`);
  const token = Symbol(operation);
  writes.set(key, { token, operation });
  return () => {
    if (writes.get(key)?.token === token) writes.delete(key);
  };
}
