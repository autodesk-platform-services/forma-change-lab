import "server-only";

import { env } from "../env";
import { HUBS_URL } from "./endpoints";

/**
 * Authorization gate.
 *
 * Signing in with an Autodesk account only proves *who* someone is — any
 * Autodesk ID can complete the OAuth flow against this client. Change Lab
 * stores snapshots of hub configuration locally, and nothing upstream checks
 * who reads those, so a session is only created for an account that Data
 * Management confirms can reach this hub.
 */

export type HubAccess =
  | { ok: true; hubName: string | null }
  | { ok: false; reason: string };

type HubsResponse = {
  data?: Array<{ id?: string; attributes?: { name?: string } }>;
};

/** Data Management prefixes ACC/BIM 360 hub ids with "b."; Admin APIs don't. */
export function matchesHub(id: string | undefined, hubId: string): boolean {
  if (!id) return false;
  return id.replace(/^b\./i, "").toLowerCase() === hubId.replace(/^b\./i, "").toLowerCase();
}

export async function verifyHubAccess(accessToken: string): Promise<HubAccess> {
  let res: Response;
  try {
    res = await fetch(HUBS_URL, {
      headers: { Authorization: `Bearer ${accessToken}`, Accept: "application/json" },
      cache: "no-store",
    });
  } catch (error) {
    // Treat a network failure as "cannot confirm", never as "allowed".
    return {
      ok: false,
      reason: `Could not reach Autodesk to confirm hub access: ${
        error instanceof Error ? error.message : String(error)
      }`,
    };
  }

  if (res.status === 401) {
    return { ok: false, reason: "Autodesk rejected the access token." };
  }
  if (!res.ok) {
    return { ok: false, reason: `Autodesk returned ${res.status} when listing your hubs.` };
  }

  let body: HubsResponse;
  try {
    body = (await res.json()) as HubsResponse;
  } catch {
    return { ok: false, reason: "Autodesk returned an unreadable hub list." };
  }

  const match = (body.data ?? []).find((hub) => matchesHub(hub.id, env.hubId));
  if (!match) {
    return {
      ok: false,
      reason:
        "Your Autodesk account is not a member of this hub, so it cannot use Change Lab against it.",
    };
  }

  return { ok: true, hubName: match.attributes?.name ?? null };
}

/** How long a membership check is trusted before it is repeated. */
export const HUB_CHECK_TTL_MS = 30 * 60 * 1000;
