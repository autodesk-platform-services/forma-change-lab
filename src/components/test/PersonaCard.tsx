import { productLabel } from "@/lib/engine/tools";
import type { Persona } from "@/lib/model/types";
import { Chip, KeyValue, LinkButton, Pill, plural } from "@/components/ui";
import { PRODUCT_ACCESS_LABELS } from "./assertion-form";

/** One persona as a card: who it stands for, what it can reach on the reference model, which tests use it. */

export type PersonaAccessSummary = {
  visible: number;
  upload: number;
  manage: number;
  total: number;
  warnings: string[];
  modelLabel: string;
};

export function PersonaCard({
  persona,
  summary,
  testCount,
}: {
  persona: Persona;
  summary: PersonaAccessSummary | null;
  testCount: number;
}) {
  return (
    <article
      id={`persona-${persona.id}`}
      className="flex flex-col rounded-lg border border-adsk-lightgray bg-adsk-white target:border-adsk-black target:ring-2 target:ring-adsk-yellow"
    >
      <header className="flex items-start justify-between gap-3 border-b border-adsk-lightgray px-4 py-3">
        <div className="min-w-0">
          <h2 className="text-sm font-semibold text-adsk-black">{persona.name}</h2>
          {persona.description && <p className="mt-0.5 text-xs text-adsk-gray">{persona.description}</p>}
        </div>
        {persona.projectAdmin && (
          <Pill tone="accent" title="Simulated as Manage on every folder">
            Project admin
          </Pill>
        )}
      </header>
      <div className="flex-1 space-y-3 px-4 py-3">
        <KeyValue
          columns={2}
          items={[
            { label: "Company", value: persona.companyName },
            {
              label: "Roles",
              value: (
                <span className="flex flex-wrap gap-1">
                  {persona.roleNames.map((role) => (
                    <Chip key={role}>{role}</Chip>
                  ))}
                </span>
              ),
            },
            ...(persona.email ? [{ label: "User grants for", value: <span className="font-mono text-[11px]">{persona.email}</span> }] : []),
            {
              label: "Products",
              value:
                persona.products.length === 0 ? (
                  <span className="text-adsk-gray">None set — every tool shows No access</span>
                ) : (
                  <span className="flex flex-wrap gap-1">
                    {persona.products.map((product) => (
                      <Chip key={product.key} className={product.access === "none" ? "text-adsk-gray" : ""}>
                        {productLabel(product.key)}: {PRODUCT_ACCESS_LABELS[product.access]}
                      </Chip>
                    ))}
                  </span>
                ),
            },
          ]}
        />
        {summary ? (
          <div className="rounded border border-adsk-offwhite bg-adsk-offwhite px-2.5 py-2 text-[11px] text-adsk-black">
            <p>
              On <span className="font-medium">{summary.modelLabel}</span>: sees {summary.visible} of {plural(summary.total, "folder")}
              {" · "}uploads to {summary.upload}
              {" · "}manages {summary.manage}
            </p>
            {summary.warnings.length > 0 && (
              <ul className="mt-1 space-y-0.5 text-[11px] text-adsk-black">
                {summary.warnings.map((warning) => (
                  <li key={warning}>
                    <span aria-hidden="true" className="mr-1 text-status-warn">
                      !
                    </span>
                    {warning}
                  </li>
                ))}
              </ul>
            )}
          </div>
        ) : null}
        <p className="text-[11px] text-adsk-gray">
          {testCount === 0 ? "No test evaluates as this persona yet." : `Used by ${plural(testCount, "test")}.`}
        </p>
      </div>
      <footer className="flex flex-wrap gap-2 border-t border-adsk-lightgray px-4 py-2.5">
        <LinkButton href={`/simulate?persona=${encodeURIComponent(persona.id)}`} variant="primary" size="sm">
          View as {persona.name}
        </LinkButton>
        <LinkButton href={`/personas?edit=${encodeURIComponent(persona.id)}#editor`} size="sm">
          Edit
        </LinkButton>
      </footer>
    </article>
  );
}
