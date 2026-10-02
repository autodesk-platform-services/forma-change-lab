"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { StatusDot } from "@/components/ui";

/**
 * Keeps the deployment monitor current while a wave runs: every `intervalMs`
 * it asks GET /api/deployments/[id] whether anything is still executing and
 * re-renders the server page (router.refresh()). It stops — after one last
 * refresh — once nothing is running, and gives up quietly after repeated
 * failures (signed out, server restarted). Reading only: it never writes.
 */

type StatusBody = { running?: boolean; waves?: Array<{ status?: string }> };

export function DeploymentPoller({ ids, intervalMs = 2000 }: { ids: string[]; intervalMs?: number }) {
  const router = useRouter();
  const [state, setState] = useState<"polling" | "stopped" | "error">("polling");
  const key = ids.join(",");

  useEffect(() => {
    const list = key.split(",").filter(Boolean);
    if (list.length === 0) return;
    let cancelled = false;
    let failures = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;

    async function tick() {
      try {
        const bodies = await Promise.all(
          list.map(async (id) => {
            const response = await fetch(`/api/deployments/${encodeURIComponent(id)}`, {
              cache: "no-store",
              headers: { accept: "application/json" },
            });
            if (response.status === 401 || response.status === 404) throw new Error(String(response.status));
            if (!response.ok) throw new Error(`HTTP ${response.status}`);
            return (await response.json()) as StatusBody;
          }),
        );
        if (cancelled) return;
        failures = 0;
        router.refresh();
        if (!bodies.some((body) => body.running)) {
          setState("stopped");
          return;
        }
      } catch {
        if (cancelled) return;
        failures += 1;
        if (failures >= 5) {
          setState("error");
          return;
        }
      }
      timer = setTimeout(tick, intervalMs);
    }

    timer = setTimeout(tick, intervalMs);
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [key, intervalMs, router]);

  return (
    <p role="status" aria-live="polite" className="inline-flex items-center gap-1.5 text-[11px] text-adsk-gray">
      {state === "polling" && (
        <>
          <span className="animate-pulse">
            <StatusDot tone="info" />
          </span>
          Live: refreshing every {Math.round(intervalMs / 1000)}s while the wave runs
        </>
      )}
      {state === "stopped" && (
        <>
          <StatusDot tone="good" />
          Run finished; showing the latest results
        </>
      )}
      {state === "error" && (
        <>
          <StatusDot tone="warn" />
          Live refresh stopped. Reload the page to see the latest results.
        </>
      )}
    </p>
  );
}
