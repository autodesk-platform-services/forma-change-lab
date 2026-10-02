/**
 * Small pure helpers shared by the Release pages (packages, approvals,
 * pilots, waves) and Settings. No server-only imports: client components in
 * this folder may use them too.
 */

import type { Deployment, DeploymentStatus } from "@/lib/model/types";

export type SearchParams = Record<string, string | string[] | undefined>;

/** The first value of a search param, trimmed; undefined when absent or empty. */
export function firstParam(params: SearchParams, name: string): string | undefined {
  const raw = params[name];
  const value = Array.isArray(raw) ? raw[0] : raw;
  const trimmed = value?.trim();
  return trimmed ? trimmed : undefined;
}

/**
 * A list param that may arrive comma-joined (`?pilots=a,b`, the canonical
 * link form) or repeated (`?pilots=a&pilots=b`, what a GET form submits).
 * Deduplicated, order kept.
 */
export function listParam(params: SearchParams, name: string): string[] {
  const raw = params[name];
  const values = Array.isArray(raw) ? raw : raw === undefined ? [] : [raw];
  const out: string[] = [];
  for (const value of values) {
    for (const part of value.split(",")) {
      const id = part.trim();
      if (id && !out.includes(id)) out.push(id);
    }
  }
  return out;
}

/** Deployments that still hold their package: anything not finished. Mirrors the deployments service. */
export const FINISHED_DEPLOYMENT_STATUSES: DeploymentStatus[] = ["completed", "cancelled", "rolled_back", "failed"];

export function isOpenDeployment(deployment: Pick<Deployment, "status">): boolean {
  return !FINISHED_DEPLOYMENT_STATUSES.includes(deployment.status);
}

/** Query string from pairs, skipping empty values. */
export function query(pairs: Record<string, string | string[] | undefined | null>): string {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(pairs)) {
    if (value === undefined || value === null) continue;
    const text = Array.isArray(value) ? value.join(",") : value;
    if (text !== "") params.set(key, text);
  }
  const text = params.toString();
  return text ? `?${text}` : "";
}

/** "abc123def456…" for display; the full hash goes in a title attribute. */
export function shortHash(hash: string | undefined | null, length = 12): string {
  return hash ? `${hash.slice(0, length)}…` : "—";
}

/** Error text for an action result or a redirect query, without a trailing period duplication. */
export function errorMessage(error: unknown): string {
  return error instanceof Error && error.message ? error.message : String(error);
}

/** The typed confirmation for wiping and reseeding the demo workspace (Settings). */
export const RESET_DEMO_PHRASE = "RESET DEMO";
