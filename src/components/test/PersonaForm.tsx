"use client";

import { useId, useState, useTransition, type FormEvent } from "react";
import type { ActionResult } from "@/app/actions";
import { ActionMessage, runAction } from "@/components/ConfirmAction";
import { Button, Checkbox, Field, Input, LinkButton, Select, TBody, TD, TH, THead, TR, Table, inputClass } from "@/components/ui";
import type { ProductAccessLevel } from "@/lib/model/types";
import { PRODUCT_ACCESS_LABELS } from "./assertion-form";
import type { DeriveProductsResult, Option, PersonaDraft } from "./types";

/**
 * Create / edit a test persona. Controlled fields, submitted with onSubmit
 * rather than <form action>, so a validation error never resets what the
 * admin typed (React resets uncontrolled and select fields after a form action).
 *
 * "Derive from members" asks the server for the most common product access
 * among members with the chosen company and roles in the reference model.
 */

const ACCESS_LEVELS: ProductAccessLevel[] = ["none", "member", "administrator"];

export function PersonaForm({
  draft,
  companies,
  roles,
  products,
  referenceLabel,
  saveAction,
  deriveAction,
  cancelHref,
}: {
  draft: PersonaDraft;
  /** Company names from the reference model; empty when companies were not captured. */
  companies: string[];
  roles: string[];
  products: Option[];
  referenceLabel: string | null;
  saveAction: (formData: FormData) => Promise<ActionResult>;
  deriveAction: (formData: FormData) => Promise<DeriveProductsResult>;
  cancelHref: string;
}) {
  const id = useId();
  const [name, setName] = useState(draft.name);
  const [description, setDescription] = useState(draft.description);
  const [companyName, setCompanyName] = useState(draft.companyName || companies[0] || "");
  const [roleNames, setRoleNames] = useState<string[]>(draft.roleNames);
  const [email, setEmail] = useState(draft.email);
  const [projectAdmin, setProjectAdmin] = useState(draft.projectAdmin);
  const [access, setAccess] = useState<Record<string, ProductAccessLevel>>(draft.products);
  const [result, setResult] = useState<ActionResult | null>(null);
  const [deriveResult, setDeriveResult] = useState<ActionResult | null>(null);
  const [saving, startSaving] = useTransition();
  const [deriving, startDeriving] = useTransition();

  const companyKnown = companies.some((company) => company.toLowerCase() === companyName.trim().toLowerCase());
  const roleOptions = [...roles, ...draft.roleNames.filter((role) => !roles.some((known) => known.toLowerCase() === role.toLowerCase()))];
  const productRows = [...products, ...Object.keys(access).filter((key) => !products.some((p) => p.value === key)).map((key) => ({ value: key, label: key }))];

  function toggleRole(role: string, checked: boolean) {
    setRoleNames((current) => (checked ? [...current.filter((r) => r !== role), role] : current.filter((r) => r !== role)));
  }

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const formData = new FormData(event.currentTarget);
    startSaving(async () => {
      setResult(await runAction(saveAction, formData));
    });
  }

  function derive() {
    const formData = new FormData();
    formData.set("companyName", companyName);
    for (const role of roleNames) formData.append("roleNames", role);
    startDeriving(async () => {
      try {
        const outcome = await deriveAction(formData);
        if (outcome.ok && outcome.products) {
          const next: Record<string, ProductAccessLevel> = {};
          for (const product of outcome.products) next[product.key] = product.access;
          setAccess(next);
        }
        setDeriveResult({ ok: outcome.ok, message: outcome.message });
      } catch (error) {
        setDeriveResult({ ok: false, message: error instanceof Error ? error.message : "Could not derive product access." });
      }
    });
  }

  return (
    <form onSubmit={onSubmit} className="space-y-4" aria-busy={saving || undefined}>
      {draft.id && <input type="hidden" name="id" value={draft.id} />}
      <div className="grid gap-3 md:grid-cols-2">
        <Field label="Name" htmlFor={`${id}-name`} hint="What the persona stands for, e.g. Subcontractor PM.">
          <Input id={`${id}-name`} name="name" value={name} onChange={(e) => setName(e.target.value)} required maxLength={80} />
        </Field>
        <Field
          label="Company"
          htmlFor={`${id}-company`}
          hint={
            companies.length === 0
              ? `Companies were not captured in ${referenceLabel ?? "any snapshot"} — type the company name exactly as Forma shows it.`
              : companyKnown
                ? `From ${referenceLabel ?? "the reference model"}. COMPANY grants match by name.`
                : "Not a company in the reference model: company grants will not apply there."
          }
        >
          {companies.length === 0 ? (
            <Input id={`${id}-company`} name="companyName" value={companyName} onChange={(e) => setCompanyName(e.target.value)} required />
          ) : (
            <Select id={`${id}-company`} name="companyName" value={companyName} onChange={(e) => setCompanyName(e.target.value)} required>
              {!companyKnown && companyName && <option value={companyName}>{companyName} (not in reference model)</option>}
              {companies.map((company) => (
                <option key={company} value={company}>
                  {company}
                </option>
              ))}
            </Select>
          )}
        </Field>
        <Field label="Description" htmlFor={`${id}-description`} className="md:col-span-2">
          <textarea
            id={`${id}-description`}
            name="description"
            rows={2}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            className={inputClass}
            placeholder="Trade partner project manager (mechanical subcontractor)."
          />
        </Field>
      </div>

      <fieldset>
        <legend className="font-legend text-[10px] uppercase tracking-wide text-adsk-gray">
          Roles <span className="normal-case tracking-normal">({roleNames.length} selected)</span>
        </legend>
        {roleOptions.length === 0 ? (
          <p className="mt-1 text-xs text-adsk-gray">
            Roles were not captured in the reference model. Capture a snapshot with the Roles domain first.
          </p>
        ) : (
          <div className="mt-1.5 grid gap-x-4 gap-y-1.5 sm:grid-cols-2 lg:grid-cols-3">
            {roleOptions.map((role) => (
              <Checkbox
                key={role}
                name="roleNames"
                value={role}
                checked={roleNames.includes(role)}
                onChange={(e) => toggleRole(role, e.target.checked)}
                label={role}
                hint={roles.includes(role) ? undefined : "Not in the reference model"}
              />
            ))}
          </div>
        )}
        <p className="mt-1 text-[10px] text-adsk-gray">ROLE grants and review candidates match any of these roles.</p>
      </fieldset>

      <div className="grid gap-3 md:grid-cols-2">
        <Field
          label="Email (optional)"
          htmlFor={`${id}-email`}
          hint="Also applies USER-level grants and review candidates for this address — to simulate one specific member. Nothing signs in as them."
        >
          <Input id={`${id}-email`} name="email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="name@company.example" />
        </Field>
        <div className="pt-4">
          <Checkbox
            name="projectAdmin"
            checked={projectAdmin}
            onChange={(e) => setProjectAdmin(e.target.checked)}
            label="Project administrator"
            hint="Simulated as Manage on every folder, and Project Admin administrator."
          />
        </div>
      </div>

      <fieldset>
        <div className="flex flex-wrap items-end justify-between gap-2">
          <legend className="font-legend text-[10px] uppercase tracking-wide text-adsk-gray">Product access</legend>
          <Button type="button" size="sm" onClick={derive} disabled={deriving || (!companyName && roleNames.length === 0)} aria-busy={deriving || undefined}>
            {deriving ? "Deriving…" : "Derive from members"}
          </Button>
        </div>
        <p className="mt-0.5 text-[10px] text-adsk-gray">
          Tool access in View As is simulated from these levels: APS does not expose tool-level permission templates.
          “Derive from members” uses the most common access of members with this company and roles in{" "}
          {referenceLabel ?? "the reference model"}.
        </p>
        {deriveResult && <ActionMessage result={deriveResult} />}
        <div className="mt-2 rounded border border-adsk-lightgray">
          <Table caption="Product access">
            <THead>
              <TH>Product</TH>
              <TH>Access</TH>
            </THead>
            <TBody>
              {productRows.map((product) => {
                const value = access[product.value] ?? "none";
                return (
                  <TR key={product.value}>
                    <TD nowrap>{product.label}</TD>
                    <TD className="w-56">
                      <select
                        aria-label={`${product.label} access`}
                        name={`product.${product.value}`}
                        value={value}
                        onChange={(e) => setAccess((current) => ({ ...current, [product.value]: e.target.value as ProductAccessLevel }))}
                        className={`${inputClass} mt-0 py-1`}
                      >
                        {ACCESS_LEVELS.map((level) => (
                          <option key={level} value={level}>
                            {PRODUCT_ACCESS_LABELS[level]}
                          </option>
                        ))}
                      </select>
                      {product.value in access && value === "none" && <input type="hidden" name="explicitNone" value={product.value} />}
                    </TD>
                  </TR>
                );
              })}
            </TBody>
          </Table>
        </div>
      </fieldset>

      <div className="flex flex-wrap items-center gap-2 border-t border-adsk-lightgray pt-3">
        <Button type="submit" variant="primary" disabled={saving} aria-busy={saving || undefined}>
          {saving ? "Saving…" : draft.id ? "Save persona" : "Create persona"}
        </Button>
        <LinkButton href={cancelHref} variant="ghost">
          Cancel
        </LinkButton>
      </div>
      <ActionMessage result={result} />
    </form>
  );
}
