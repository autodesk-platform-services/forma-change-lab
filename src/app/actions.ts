/**
 * Convention for server actions that report back to the UI.
 *
 * Demo actions return a result instead of throwing because Next.js strips
 * thrown messages in production.
 */
export type ActionResult = { ok: boolean; message?: string };
