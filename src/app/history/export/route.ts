import { getRequestContext } from "@/lib/context";
import { auditCsv, auditLog } from "../audit";

/**
 * The audit log of the current workspace as CSV (GET /history/export).
 * Optional ?entity=<type> narrows it like the page filter. Read-only.
 */

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const { ctx, workspace } = await getRequestContext();
  if (!ctx) {
    return Response.json({ error: "The live workspace needs an Autodesk sign-in." }, { status: 401, headers: { "Cache-Control": "no-store" } });
  }
  const entity = new URL(request.url).searchParams.get("entity") ?? undefined;
  const entries = auditLog(ctx, { entityType: entity, limit: 100_000 });
  const stamp = new Date().toISOString().slice(0, 10);
  const name = `change-lab-audit-${workspace}${entity ? `-${entity.replace(/[^a-z0-9_-]/gi, "")}` : ""}-${stamp}.csv`;
  return new Response(auditCsv(entries), {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${name}"`,
      "Cache-Control": "no-store",
    },
  });
}
