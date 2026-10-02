import Link from "next/link";

/**
 * Link tiles for a single choice that re-renders the page (sandbox builder:
 * start from…, sandbox type). The chosen tile carries the yellow accent bar.
 */
export type ChoiceTile = { key: string; title: string; description: string; href: string; active: boolean; note?: string };

export function ChoiceTiles({ label, tiles, columns = 4 }: { label: string; tiles: ChoiceTile[]; columns?: 2 | 4 }) {
  return (
    <ul role="list" aria-label={label} className={`grid gap-2 ${columns === 2 ? "md:grid-cols-2" : "sm:grid-cols-2 xl:grid-cols-4"}`}>
      {tiles.map((tile) => (
        <li key={tile.key}>
          <Link
            href={tile.href}
            scroll={false}
            aria-current={tile.active ? "true" : undefined}
            className={`block h-full overflow-hidden rounded-lg border bg-adsk-white ${
              tile.active ? "border-adsk-black" : "border-adsk-lightgray hover:border-adsk-gray"
            }`}
          >
            <span aria-hidden="true" className={`block h-1 ${tile.active ? "bg-adsk-yellow" : "bg-transparent"}`} />
            <span className="block px-3 pb-3 pt-2">
              <span className="flex items-center gap-2 font-legend text-xs text-adsk-black">
                <span
                  aria-hidden="true"
                  className={`inline-block h-3 w-3 shrink-0 rounded-full border ${tile.active ? "border-adsk-black bg-adsk-yellow" : "border-adsk-gray bg-adsk-white"}`}
                />
                {tile.title}
              </span>
              <span className="mt-1 block text-[11px] text-adsk-gray">{tile.description}</span>
              {tile.note && <span className="mt-1 block text-[10px] text-adsk-black">{tile.note}</span>}
            </span>
          </Link>
        </li>
      ))}
    </ul>
  );
}
