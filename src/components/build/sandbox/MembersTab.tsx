import Link from "next/link";
import { addCompanyAction, addRoleAction, removeMemberAction, upsertMemberAction } from "@/app/sandboxes/[id]/actions";
import { ActionForm } from "@/components/ConfirmAction";
import type { Member } from "@/lib/model/types";
import { Callout, Card, Checkbox, Field, Input, LinkButton, Select } from "@/components/ui";
import { MembersTable, NotCaptured, RolesCompaniesView, hasDomain } from "../ModelViews";
import { productKeys, productLabel } from "../names";
import { CheckboxGrid, ReadOnlyNote, type WorkbenchData } from "./shared";

function memberState(baseline: Member[], working: Member[]): Record<string, "added" | "changed"> {
  const before = new Map(baseline.map((member) => [member.email.toLowerCase(), member]));
  const out: Record<string, "added" | "changed"> = {};
  for (const member of working) {
    const email = member.email.toLowerCase();
    const previous = before.get(email);
    if (!previous) out[email] = "added";
    else if (
      previous.companyKey !== member.companyKey ||
      previous.projectAdmin !== member.projectAdmin ||
      [...previous.roleKeys].sort().join("|") !== [...member.roleKeys].sort().join("|") ||
      JSON.stringify([...previous.products].sort((a, b) => a.key.localeCompare(b.key))) !==
        JSON.stringify([...member.products].sort((a, b) => a.key.localeCompare(b.key)))
    ) {
      out[email] = "changed";
    }
  }
  return out;
}

export function MembersTab({ sandbox, baseline, editable, editEmail }: WorkbenchData & { editEmail?: string }) {
  const model = sandbox.working;
  if (!hasDomain(model, "members")) {
    return (
      <div className="space-y-4">
        <NotCaptured domain="members" where="this sandbox">Create a new sandbox with Members, roles and companies selected to edit members.</NotCaptured>
        <RolesCompaniesView model={model} where="this sandbox" />
      </div>
    );
  }
  const editing = editEmail ? model.members.find((member) => member.email.toLowerCase() === editEmail.toLowerCase()) : undefined;
  const products = productKeys(model);
  const removedCount = baseline.model.members.filter(
    (member) => !model.members.some((current) => current.email.toLowerCase() === member.email.toLowerCase()),
  ).length;
  const base = `/sandboxes/${sandbox.id}?tab=members`;

  return (
    <div className="space-y-4">
      <Card
        title={`Members (${model.members.length})`}
        subtitle={`Teal rows were added and gold rows changed compared with the baseline${removedCount ? `; ${removedCount} baseline member${removedCount === 1 ? " was" : "s were"} removed` : ""}. Member writes deploy through the API.`}
        flush
      >
        <MembersTable
          model={model}
          highlight={memberState(baseline.model.members, model.members)}
          rowActions={
            editable
              ? (member) => (
                  <span className="inline-flex items-start gap-2">
                    <Link href={`${base}&member=${encodeURIComponent(member.email)}#member-form`} className="pt-0.5 text-[11px] text-adsk-link hover:underline">
                      Edit
                    </Link>
                    <ActionForm
                      action={removeMemberAction}
                      hidden={{ sandboxId: sandbox.id, email: member.email }}
                      submitLabel="Remove"
                      pendingLabel="Removing…"
                      size="xs"
                      variant="danger"
                      className="max-w-[14rem] text-left"
                    />
                  </span>
                )
              : undefined
          }
        />
      </Card>

      <div className="grid gap-4 xl:grid-cols-3">
        <Card
          id="member-form"
          className="xl:col-span-2"
          title={editing ? `Update ${editing.name}` : "Add a member"}
          subtitle="Saving an existing email updates that member. Roles, company and product access are what permission simulation and tests use."
          action={editing ? <LinkButton href={`${base}#member-form`} size="sm">Add a new member instead</LinkButton> : undefined}
        >
          {!editable ? (
            <ReadOnlyNote />
          ) : (
            <ActionForm
              key={editing?.email ?? "new"}
              action={upsertMemberAction}
              hidden={{ sandboxId: sandbox.id }}
              submitLabel={editing ? "Save member" : "Add member"}
              pendingLabel="Saving…"
              variant="primary"
            >
              <div className="grid gap-3 md:grid-cols-3">
                <Field label="Email" htmlFor="member-email">
                  <Input id="member-email" name="email" type="email" required defaultValue={editing?.email} placeholder="name@company.example" />
                </Field>
                <Field label="Name" htmlFor="member-name">
                  <Input id="member-name" name="name" defaultValue={editing?.name} placeholder="Jordan Lee" />
                </Field>
                <Field label="Company" htmlFor="member-company">
                  <Select id="member-company" name="companyKey" defaultValue={editing?.companyKey ?? ""}>
                    <option value="">No company</option>
                    {model.companies.map((company) => (
                      <option key={company.key} value={company.key}>
                        {company.name}
                      </option>
                    ))}
                  </Select>
                </Field>
              </div>
              <CheckboxGrid
                legend="Roles"
                name="roleKeys"
                columns={4}
                options={model.roles.map((role) => ({ value: role.key, label: role.name }))}
                checked={editing?.roleKeys ?? []}
              />
              <Checkbox
                name="projectAdmin"
                defaultChecked={editing?.projectAdmin ?? false}
                label="Project administrator"
                hint="Project admins get Manage on every folder in simulation and in Forma."
              />
              {products.length > 0 && (
                <fieldset>
                  <legend className="block font-legend text-[10px] uppercase tracking-wide text-adsk-gray">Product access</legend>
                  <div className="mt-1 grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
                    {products.map((key) => {
                      const current = editing?.products.find((product) => product.key === key)?.access ?? "";
                      return (
                        <Field key={key} label={productLabel(model, key)} htmlFor={`product-${key}`}>
                          <input type="hidden" name="productKey" value={key} />
                          <Select id={`product-${key}`} name={`product:${key}`} defaultValue={current}>
                            <option value="">Not set</option>
                            <option value="none">No access</option>
                            <option value="member">Member</option>
                            <option value="administrator">Administrator</option>
                          </Select>
                        </Field>
                      );
                    })}
                  </div>
                </fieldset>
              )}
            </ActionForm>
          )}
        </Card>

        <div className="space-y-4">
          <Card title="Add a role" subtitle="Roles are hub-level in Forma: a new role is a manual step at deployment.">
            {editable && hasDomain(model, "roles") ? (
              <ActionForm action={addRoleAction} hidden={{ sandboxId: sandbox.id }} submitLabel="Add role" pendingLabel="Adding…" inline>
                <Field label="Role name" htmlFor="role-name" className="min-w-[12rem] flex-1">
                  <Input id="role-name" name="name" required placeholder="Commissioning Agent" />
                </Field>
              </ActionForm>
            ) : (
              <ReadOnlyNote />
            )}
          </Card>
          <Card title="Add a company" subtitle="Companies are added to the project by an administrator (manual step).">
            {editable && hasDomain(model, "companies") ? (
              <ActionForm action={addCompanyAction} hidden={{ sandboxId: sandbox.id }} submitLabel="Add company" pendingLabel="Adding…">
                <Field label="Company name" htmlFor="company-name">
                  <Input id="company-name" name="name" required />
                </Field>
                <Field label="Trade" htmlFor="company-trade">
                  <Input id="company-trade" name="trade" placeholder="Electrical" />
                </Field>
              </ActionForm>
            ) : (
              <ReadOnlyNote />
            )}
          </Card>
        </div>
      </div>

      {editEmail && !editing && (
        <Callout tone="warn">No member with the email {editEmail} in this sandbox. The form adds a new member instead.</Callout>
      )}

      <RolesCompaniesView model={model} where="this sandbox" />
    </div>
  );
}
