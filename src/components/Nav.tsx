"use client";

import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { Suspense, useId } from "react";
import { NAV_GROUPS, activeNavHref, formatCount } from "./status";

/**
 * Left sidebar: the five workflow groups from docs/ARCHITECTURE.md › UI.
 *
 * The active item is the longest matching route (see activeNavHref), so a
 * detail page such as /packages/CP-0024 keeps "Change packages" lit, and
 * /sandboxes/new?from=template lights "Create from template", not "Sandboxes".
 */

export type NavBadges = Partial<Record<string, number | string>>;

export function Nav({ badges, label = "Change Lab" }: { badges?: NavBadges; label?: string }) {
  // useSearchParams needs a Suspense boundary on statically rendered routes;
  // the fallback is the same list with path-only matching.
  return (
    <Suspense fallback={<PathOnlyNav badges={badges} label={label} />}>
      <ActiveNav badges={badges} label={label} />
    </Suspense>
  );
}

function ActiveNav({ badges, label }: { badges?: NavBadges; label: string }) {
  const pathname = usePathname();
  const search = useSearchParams();
  return <NavList active={activeNavHref(pathname, search?.toString() ?? "")} badges={badges} label={label} />;
}

function PathOnlyNav({ badges, label }: { badges?: NavBadges; label: string }) {
  const pathname = usePathname();
  return <NavList active={activeNavHref(pathname, "")} badges={badges} label={label} />;
}

function NavList({ active, badges, label }: { active: string | null; badges?: NavBadges; label: string }) {
  // The nav renders twice (sidebar and the small-screen menu), so ids must be per instance.
  const id = useId();
  return (
    <nav aria-label={label} className="space-y-4">
      {NAV_GROUPS.map((group, index) => (
        <div key={group.label}>
          <p id={`${id}-${index}`} className="px-2 font-legend text-[10px] uppercase tracking-wider text-adsk-gray">
            {group.label}
          </p>
          <ul aria-labelledby={`${id}-${index}`} className="mt-1 space-y-px">
            {group.items.map((item) => {
              const isActive = item.href === active;
              const badge = badges?.[item.href];
              return (
                <li key={item.href}>
                  <Link
                    href={item.href}
                    aria-current={isActive ? "page" : undefined}
                    className={`flex items-center justify-between gap-2 rounded border px-2 py-1 text-xs ${
                      isActive
                        ? "border-adsk-lightgray bg-adsk-yellow font-medium text-adsk-black"
                        : "border-transparent text-adsk-black hover:bg-adsk-offwhite"
                    }`}
                  >
                    <span className="truncate">{item.label}</span>
                    {badge !== undefined && badge !== 0 && badge !== "" && (
                      <span
                        className={`tnum shrink-0 rounded-full px-1.5 text-[10px] leading-4 ${
                          isActive ? "bg-adsk-white text-adsk-black" : "bg-adsk-offwhite text-adsk-gray"
                        }`}
                      >
                        {typeof badge === "number" ? formatCount(badge) : badge}
                      </span>
                    )}
                  </Link>
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </nav>
  );
}
