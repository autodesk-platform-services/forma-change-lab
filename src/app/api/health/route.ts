import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { configProblems } from "@/lib/env";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    getDb().prepare("SELECT 1").get();
  } catch (error) {
    return NextResponse.json(
      { ok: false, store: "unavailable", error: error instanceof Error ? error.message : String(error) },
      { status: 503 },
    );
  }
  return NextResponse.json({ ok: true, store: "ok", liveConfigured: configProblems().length === 0 });
}
