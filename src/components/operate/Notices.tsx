import Link from "next/link";
import type { ReactNode } from "react";
import { Callout } from "@/components/ui";

/**
 * Outcome of a redirecting server action, carried as ?error= / ?notice=.
 * Service errors are written for administrators, so they are shown verbatim.
 *
 * Server-compatible.
 */
export function ActionNotices({ error, notice }: { error?: string; notice?: string }) {
  if (!error && !notice) return null;
  return (
    <div className="mb-4 space-y-2">
      {error && (
        <Callout tone="danger" role="alert" title="That didn't work">
          <p>{error}</p>
        </Callout>
      )}
      {notice && (
        <Callout tone="success" role="status">
          <p>{notice}</p>
        </Callout>
      )}
    </div>
  );
}

export type FilterChip = { id: string; label: string; count?: number; href: string };

/** Link-based filter chips (e.g. history kinds). The active chip is marked aria-current. */
export function FilterChips({ chips, active, label }: { chips: FilterChip[]; active: string; label: string }) {
  return (
    <nav aria-label={label}>
      <ul className="flex flex-wrap gap-1.5">
        {chips.map((chip) => {
          const isActive = chip.id === active;
          return (
            <li key={chip.id}>
              <Link
                href={chip.href}
                scroll={false}
                aria-current={isActive ? "true" : undefined}
                className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 font-legend text-[11px] ${
                  isActive
                    ? "border-adsk-lightgray bg-adsk-yellow text-adsk-black"
                    : "border-adsk-lightgray bg-adsk-white text-adsk-black hover:border-adsk-gray"
                }`}
              >
                {chip.label}
                {chip.count !== undefined && (
                  <span className={`tnum text-[10px] ${isActive ? "text-adsk-black" : "text-adsk-gray"}`}>{chip.count}</span>
                )}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

/** A numbered step heading for two-step forms (choose deployment → choose projects). */
export function StepHeading({ step, children }: { step: number; children: ReactNode }) {
  return (
    <span className="inline-flex items-center gap-2">
      <span
        aria-hidden="true"
        className="inline-flex h-5 w-5 items-center justify-center rounded-full border border-adsk-lightgray bg-adsk-offwhite font-legend text-[10px] text-adsk-black"
      >
        {step}
      </span>
      {children}
    </span>
  );
}
