import Link from "next/link";
import { formatCount } from "@/components/status";

/**
 * A row of link chips that set one query parameter (change explorer filters,
 * sandbox builder steps). The active chip carries the yellow accent. Links
 * only — the page re-renders on the server from searchParams.
 */

export type FilterChip = { key: string; label: string; href: string; active: boolean; count?: number; title?: string };

export function FilterChips({ label, chips }: { label: string; chips: FilterChip[] }) {
  return (
    <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label={label}>
      <span className="mr-1 w-16 shrink-0 font-legend text-[10px] uppercase tracking-wide text-adsk-gray">{label}</span>
      {chips.map((chip) => (
        <Link
          key={chip.key}
          href={chip.href}
          scroll={false}
          title={chip.title}
          aria-current={chip.active ? "true" : undefined}
          className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] leading-4 ${
            chip.active
              ? "border-adsk-lightgray bg-adsk-yellow text-adsk-black"
              : "border-adsk-lightgray bg-adsk-white text-adsk-black hover:border-adsk-gray"
          }`}
        >
          {chip.label}
          {chip.count !== undefined && <span className="tnum text-[10px] text-adsk-gray">{formatCount(chip.count)}</span>}
        </Link>
      ))}
    </div>
  );
}

/** "/changes?source=…&group=Permissions" with one parameter replaced (undefined removes it). */
export function hrefWith(path: string, query: Record<string, string | undefined>, patch: Record<string, string | undefined>): string {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries({ ...query, ...patch })) if (value !== undefined && value !== "") params.set(key, value);
  const search = params.toString();
  return search ? `${path}?${search}` : path;
}
