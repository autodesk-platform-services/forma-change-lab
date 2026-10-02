import Link from "next/link";
import { LevelPill } from "@/components/AccessTree";
import { EmptyState, Pill } from "@/components/ui";
import type { PersonaImpact } from "./impact";

/**
 * One card per test persona: the folders whose effective access changes
 * (before → after) and the review/submittal participation that changes.
 * Simulated from configuration — no Autodesk account is impersonated.
 */
export function PersonaImpactList({
  impacts,
  simulateHref,
  beforeLabel = "Before",
  afterLabel = "After",
}: {
  impacts: PersonaImpact[];
  simulateHref?: (personaId: string) => string | undefined;
  beforeLabel?: string;
  afterLabel?: string;
}) {
  if (impacts.length === 0) {
    return (
      <EmptyState title="No test personas yet." action={<Link href="/personas" className="text-xs text-adsk-link hover:underline">Create personas</Link>}>
        Personas stand for kinds of project members (Subcontractor PM, Owner Viewer). Create a few to see who gains or loses access
        before anyone approves the change.
      </EmptyState>
    );
  }
  return (
    <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">
      {impacts.map((impact) => {
        const changed = impact.folders.length + impact.workflow.length;
        const href = simulateHref?.(impact.persona.id);
        return (
          <section key={impact.persona.id} className="rounded-lg border border-adsk-lightgray bg-adsk-white">
            <header className="flex items-start justify-between gap-2 border-b border-adsk-lightgray px-3 py-2">
              <div className="min-w-0">
                <h3 className="truncate text-xs text-adsk-black">{impact.persona.name}</h3>
                <p className="truncate text-[10px] text-adsk-gray" title={`${impact.persona.companyName} · ${impact.persona.roleNames.join(", ")}`}>
                  {impact.persona.companyName} · {impact.persona.roleNames.join(", ")}
                  {impact.persona.projectAdmin ? " · project admin" : ""}
                </p>
              </div>
              {impact.error ? (
                <Pill tone="warn">Not simulated</Pill>
              ) : changed > 0 ? (
                <Pill tone="warn">{changed} change{changed === 1 ? "" : "s"}</Pill>
              ) : (
                <Pill tone="good">No change</Pill>
              )}
            </header>
            <div className="space-y-2 px-3 py-2">
              {impact.error && <p className="text-[11px] text-adsk-gray">{impact.error}</p>}
              {!impact.error && changed === 0 && <p className="text-[11px] text-adsk-gray">Same folder access and workflow participation in both.</p>}
              {impact.folders.length > 0 && (
                <ul className="space-y-1.5" aria-label={`Folder access changes for ${impact.persona.name}`}>
                  {impact.folders.map((folder) => (
                    <li key={folder.path} className="text-[11px]">
                      <p className="truncate font-mono text-[10px] text-adsk-black" title={folder.path}>
                        {folder.path}
                      </p>
                      <p className="mt-0.5 flex flex-wrap items-center gap-1">
                        <span className="sr-only">{beforeLabel}:</span>
                        <LevelPill level={folder.before} />
                        <span aria-hidden="true" className="text-adsk-gray">
                          →
                        </span>
                        <span className="sr-only">{afterLabel}:</span>
                        <LevelPill level={folder.after} />
                      </p>
                    </li>
                  ))}
                </ul>
              )}
              {impact.workflow.length > 0 && (
                <ul className="list-disc space-y-0.5 pl-4 text-[11px] text-adsk-black">
                  {impact.workflow.map((line) => (
                    <li key={line}>{line}</li>
                  ))}
                </ul>
              )}
              {impact.warnings && impact.warnings.length > 0 && (
                <p className="text-[10px] text-adsk-gray">{impact.warnings.join(" ")}</p>
              )}
              {href && (
                <p>
                  <Link href={href} className="text-[11px] text-adsk-link hover:underline">
                    View as {impact.persona.name} →
                  </Link>
                </p>
              )}
            </div>
          </section>
        );
      })}
    </div>
  );
}
