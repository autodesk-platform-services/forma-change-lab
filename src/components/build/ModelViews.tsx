import type { ReactNode } from "react";
import { DOMAIN_LABELS } from "@/lib/model/model";
import type { ConfigModel, CustomAttribute, DataSchemaEntity, Domain, FolderNode, FolderPermission, Member } from "@/lib/model/types";
import { folderTree, formatValue, humanize, plural } from "@/components/status";
import {
  Card,
  Chip,
  EmptyState,
  KeyValue,
  Pill,
  TBody,
  TD,
  TH,
  THead,
  TR,
  Table,
} from "@/components/ui";
import { candidatesText, companyName, productLabel, roleName } from "./names";

/**
 * Read-only views of each configuration domain, shared by the snapshot detail
 * page and the sandbox workbench. Every view renders "not captured" honestly
 * when its domain is absent — absent is not the same as empty.
 *
 * Server-compatible. Editors pass per-row controls through the render props.
 */

export function NotCaptured({ domain, where = "this snapshot", children }: { domain: Domain; where?: string; children?: ReactNode }) {
  return (
    <EmptyState title={`${DOMAIN_LABELS[domain]} not captured in ${where}.`}>
      {children ?? (
        <>
          Absent is not the same as empty: Change Lab will not diff, test or deploy {DOMAIN_LABELS[domain].toLowerCase()} from
          this model. Capture again with the domain selected to include it.
        </>
      )}
    </EmptyState>
  );
}

export function hasDomain(model: Pick<ConfigModel, "domains">, domain: Domain): boolean {
  return model.domains.includes(domain);
}

// ---------------------------------------------------------------------------
// Folders
// ---------------------------------------------------------------------------

type FolderState = "same" | "added" | "removed";

/**
 * The folder tree with explicit-grant counts. With `baselineFolders`, folders
 * added in the working model are tinted teal and folders it removed are shown
 * struck through in place.
 */
export function FolderTreeTable({
  folders,
  permissions,
  baselineFolders,
  caption = "Folder structure",
}: {
  folders: FolderNode[];
  permissions: FolderPermission[];
  baselineFolders?: FolderNode[];
  caption?: string;
}) {
  const current = new Set(folders.map((folder) => folder.key));
  const before = baselineFolders ? new Set(baselineFolders.map((folder) => folder.key)) : null;
  const union = [...folders, ...(baselineFolders ?? []).filter((folder) => !current.has(folder.key))];
  const rows = folderTree(union);
  if (rows.length === 0) return <EmptyState title="No folders." />;

  const grants = new Map<string, FolderPermission[]>();
  for (const row of permissions) {
    if (row.actions.length === 0) continue;
    const list = grants.get(row.folderKey) ?? [];
    list.push(row);
    grants.set(row.folderKey, list);
  }

  return (
    <Table caption={caption} minWidth="36rem">
      <THead>
        <TH>Folder</TH>
        <TH>Explicit grants</TH>
        {before && <TH>Compared with baseline</TH>}
      </THead>
      <TBody>
        {rows.map(({ folder, depth }) => {
          const state: FolderState = !before
            ? "same"
            : !current.has(folder.key)
              ? "removed"
              : before.has(folder.key)
                ? "same"
                : "added";
          const list = grants.get(folder.key) ?? [];
          return (
            <TR key={folder.key} tone={state === "added" ? "good" : state === "removed" ? "bad" : undefined}>
              <TD nowrap>
                <span className="inline-block" style={{ paddingLeft: `${depth * 0.9}rem` }} title={folder.path}>
                  {depth > 0 && (
                    <span aria-hidden="true" className="mr-1 text-adsk-lightgray">
                      └
                    </span>
                  )}
                  <span className={state === "removed" ? "text-adsk-gray line-through" : ""}>{folder.name}</span>
                </span>
              </TD>
              <TD>
                {list.length === 0 ? (
                  <span className="text-adsk-gray">Inherits only</span>
                ) : (
                  <span className="flex flex-wrap gap-1">
                    {list.map((row) => (
                      <Chip key={row.key} title={`${row.subjectType.toLowerCase()}: ${row.subjectName}`}>
                        {row.subjectName}
                      </Chip>
                    ))}
                  </span>
                )}
              </TD>
              {before && (
                <TD>
                  {state === "added" ? (
                    <Pill tone="good">Added</Pill>
                  ) : state === "removed" ? (
                    <Pill tone="bad" title="Change Lab never deletes folders in Forma: removing one is a manual step at deployment.">
                      Removed · manual step
                    </Pill>
                  ) : (
                    <span className="text-adsk-gray">—</span>
                  )}
                </TD>
              )}
            </TR>
          );
        })}
      </TBody>
    </Table>
  );
}

// ---------------------------------------------------------------------------
// Members, roles, companies
// ---------------------------------------------------------------------------

function productsText(model: ConfigModel, member: Member): string {
  const held = member.products.filter((product) => product.access !== "none");
  if (held.length === 0) return "No product access";
  return held
    .map((product) => `${productLabel(model, product.key)}${product.access === "administrator" ? " (admin)" : ""}`)
    .join(", ");
}

export function MembersTable({
  model,
  rowActions,
  highlight,
}: {
  model: ConfigModel;
  rowActions?: (member: Member) => ReactNode;
  /** email → state vs baseline. */
  highlight?: Record<string, "added" | "changed">;
}) {
  if (model.members.length === 0) return <EmptyState title="No members." />;
  const members = [...model.members].sort((a, b) => a.name.localeCompare(b.name));
  return (
    <Table caption="Project members" minWidth="56rem">
      <THead sticky>
        <TH>Member</TH>
        <TH>Company</TH>
        <TH>Roles</TH>
        <TH>Project admin</TH>
        <TH>Products</TH>
        {rowActions && <TH align="right">Actions</TH>}
      </THead>
      <TBody>
        {members.map((member) => {
          const state = highlight?.[member.email.toLowerCase()];
          return (
            <TR key={member.key} tone={state === "added" ? "good" : state === "changed" ? "warn" : undefined}>
              <TD>
                <div className="text-adsk-black">{member.name}</div>
                <div className="font-mono text-[10px] text-adsk-gray">{member.email}</div>
              </TD>
              <TD>{companyName(model, member.companyKey)}</TD>
              <TD>{member.roleKeys.length ? member.roleKeys.map((key) => roleName(model, key)).join(", ") : <span className="text-adsk-gray">No role</span>}</TD>
              <TD>{member.projectAdmin ? <Pill tone="accent">Project admin</Pill> : <span className="text-adsk-gray">—</span>}</TD>
              <TD muted className="max-w-[18rem]">
                {productsText(model, member)}
              </TD>
              {rowActions && (
                <TD align="right" nowrap>
                  {rowActions(member)}
                </TD>
              )}
            </TR>
          );
        })}
      </TBody>
    </Table>
  );
}

export function RolesCompaniesView({ model, where }: { model: ConfigModel; where?: string }) {
  const memberCount = (predicate: (member: Member) => boolean) => model.members.filter(predicate).length;
  const showCounts = hasDomain(model, "members");
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <Card title="Roles" subtitle="Project industry roles. Folder permissions, reviews and submittals reference roles by name." flush>
        {!hasDomain(model, "roles") ? (
          <div className="p-4">
            <NotCaptured domain="roles" where={where} />
          </div>
        ) : model.roles.length === 0 ? (
          <div className="p-4">
            <EmptyState title="No roles." />
          </div>
        ) : (
          <Table caption="Roles">
            <THead>
              <TH>Role</TH>
              {showCounts && <TH align="right">Members</TH>}
            </THead>
            <TBody>
              {[...model.roles]
                .sort((a, b) => a.name.localeCompare(b.name))
                .map((role) => (
                  <TR key={role.key}>
                    <TD>{role.name}</TD>
                    {showCounts && <TD align="right">{memberCount((member) => member.roleKeys.includes(role.key))}</TD>}
                  </TR>
                ))}
            </TBody>
          </Table>
        )}
      </Card>
      <Card title="Companies" subtitle="Companies on the project and their trades." flush>
        {!hasDomain(model, "companies") ? (
          <div className="p-4">
            <NotCaptured domain="companies" where={where} />
          </div>
        ) : model.companies.length === 0 ? (
          <div className="p-4">
            <EmptyState title="No companies." />
          </div>
        ) : (
          <Table caption="Companies">
            <THead>
              <TH>Company</TH>
              <TH>Trade</TH>
              {showCounts && <TH align="right">Members</TH>}
            </THead>
            <TBody>
              {[...model.companies]
                .sort((a, b) => a.name.localeCompare(b.name))
                .map((company) => (
                  <TR key={company.key}>
                    <TD>{company.name}</TD>
                    <TD muted>{company.trade ?? "—"}</TD>
                    {showCounts && <TD align="right">{memberCount((member) => member.companyKey === company.key)}</TD>}
                  </TR>
                ))}
            </TBody>
          </Table>
        )}
      </Card>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Reviews and submittals
// ---------------------------------------------------------------------------

export function ReviewWorkflowsView({ model }: { model: ConfigModel }) {
  const workflows = model.reviews.workflows;
  if (workflows.length === 0) return <EmptyState title="No review workflows." />;
  return (
    <div className="grid gap-4 xl:grid-cols-2">
      {workflows.map((workflow) => (
        <Card
          key={workflow.key}
          title={workflow.name}
          subtitle={workflow.description || undefined}
          action={<Pill tone={workflow.status === "ACTIVE" ? "good" : "default"}>{humanize(String(workflow.status))}</Pill>}
          flush
        >
          <p className="border-b border-adsk-offwhite px-4 py-2 text-[11px] text-adsk-gray">
            <span className="font-legend uppercase tracking-wide text-[10px]">Initiators</span> · {candidatesText(model, workflow.initiators)}
          </p>
          <Table caption={`${workflow.name} steps`}>
            <THead>
              <TH>Step</TH>
              <TH>Type</TH>
              <TH>Candidates</TH>
              <TH align="right">Days</TH>
            </THead>
            <TBody>
              {[...workflow.steps]
                .sort((a, b) => a.order - b.order)
                .map((step) => (
                  <TR key={step.order}>
                    <TD nowrap>
                      {step.order}. {step.name}
                    </TD>
                    <TD muted>{humanize(String(step.type))}</TD>
                    <TD>{candidatesText(model, step.candidates)}</TD>
                    <TD align="right">{step.durationDays ?? "—"}</TD>
                  </TR>
                ))}
            </TBody>
          </Table>
        </Card>
      ))}
    </div>
  );
}

export function SubmittalsView({ model, managersAction }: { model: ConfigModel; managersAction?: ReactNode }) {
  const { managerMappings, itemTypes, settings } = model.submittals;
  const settingEntries = Object.entries(settings ?? {});
  return (
    <div className="grid gap-4 lg:grid-cols-3">
      <Card title="Submittal managers" subtitle="Who manages submittals (role, company or user mappings)." action={managersAction}>
        {managerMappings.length === 0 ? (
          <p className="text-xs text-adsk-gray">No manager mappings.</p>
        ) : (
          <ul className="space-y-1 text-xs">
            {managerMappings.map((mapping) => (
              <li key={mapping.key} className="flex items-center gap-2">
                <Chip>{humanize(mapping.subjectType)}</Chip>
                {mapping.subjectName}
              </li>
            ))}
          </ul>
        )}
      </Card>
      <Card title="Item types" subtitle={plural(itemTypes.length, "item type")}>
        {itemTypes.length === 0 ? (
          <p className="text-xs text-adsk-gray">No item types.</p>
        ) : (
          <ul className="flex flex-wrap gap-1">
            {itemTypes.map((type) => (
              <li key={type.key}>
                <Chip className={type.active ? "" : "text-adsk-gray line-through"} title={type.active ? "Active" : "Inactive"}>
                  {type.title}
                </Chip>
              </li>
            ))}
          </ul>
        )}
      </Card>
      <Card title="Settings" subtitle="Numbering and review defaults, as captured.">
        {settingEntries.length === 0 ? (
          <p className="text-xs text-adsk-gray">No settings captured.</p>
        ) : (
          <KeyValue columns={1} items={settingEntries.map(([key, value]) => ({ label: humanize(key), value: formatValue(value) }))} />
        )}
      </Card>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Tool configuration
// ---------------------------------------------------------------------------

export function CustomAttributesTable({
  attributes,
  caption,
  rowActions,
}: {
  attributes: CustomAttribute[];
  caption: string;
  rowActions?: (attribute: CustomAttribute) => ReactNode;
}) {
  if (attributes.length === 0) return <p className="px-4 py-3 text-xs text-adsk-gray">No custom attributes.</p>;
  return (
    <Table caption={caption}>
      <THead>
        <TH>Attribute</TH>
        <TH>Type</TH>
        <TH>Required</TH>
        <TH>Values</TH>
        {rowActions && <TH align="right">Actions</TH>}
      </THead>
      <TBody>
        {attributes.map((attribute) => (
          <TR key={attribute.key}>
            <TD>{attribute.name}</TD>
            <TD muted>{attribute.dataType}</TD>
            <TD>{attribute.required ? <Pill tone="accent">Required</Pill> : <span className="text-adsk-gray">Optional</span>}</TD>
            <TD muted>{attribute.values?.length ? attribute.values.join(", ") : "—"}</TD>
            {rowActions && (
              <TD align="right" nowrap>
                {rowActions(attribute)}
              </TD>
            )}
          </TR>
        ))}
      </TBody>
    </Table>
  );
}

function depthOf(key: string, parentOf: Map<string, string | null>): number {
  let depth = 0;
  let current = parentOf.get(key) ?? null;
  const seen = new Set<string>([key]);
  while (current && !seen.has(current)) {
    seen.add(current);
    depth += 1;
    current = parentOf.get(current) ?? null;
  }
  return depth;
}

/** Items with parentKey, parents before children, siblings by name. */
function treeOrder<T extends { key: string; name: string; parentKey: string | null }>(items: T[]): Array<{ item: T; depth: number }> {
  const parentOf = new Map(items.map((item) => [item.key, item.parentKey]));
  const children = new Map<string | null, T[]>();
  const keys = new Set(items.map((item) => item.key));
  for (const item of items) {
    const parent = item.parentKey && keys.has(item.parentKey) ? item.parentKey : null;
    const list = children.get(parent) ?? [];
    list.push(item);
    children.set(parent, list);
  }
  for (const list of children.values()) list.sort((a, b) => a.name.localeCompare(b.name, "en", { numeric: true }));
  const out: Array<{ item: T; depth: number }> = [];
  const seen = new Set<string>();
  const visit = (parent: string | null) => {
    for (const item of children.get(parent) ?? []) {
      if (seen.has(item.key)) continue;
      seen.add(item.key);
      out.push({ item, depth: depthOf(item.key, parentOf) });
      visit(item.key);
    }
  };
  visit(null);
  return out;
}

function TreeList<T extends { key: string; name: string; parentKey: string | null }>({ items, empty }: { items: T[]; empty: string }) {
  if (items.length === 0) return <p className="text-xs text-adsk-gray">{empty}</p>;
  return (
    <ul className="space-y-0.5 text-xs">
      {treeOrder(items).map(({ item, depth }) => (
        <li key={item.key} style={{ paddingLeft: `${depth * 0.9}rem` }}>
          {depth > 0 && (
            <span aria-hidden="true" className="mr-1 text-adsk-lightgray">
              └
            </span>
          )}
          {item.name}
        </li>
      ))}
    </ul>
  );
}

function DomainCard({
  model,
  domain,
  title,
  subtitle,
  where,
  children,
  flush,
}: {
  model: ConfigModel;
  domain: Domain;
  title: string;
  subtitle?: string;
  where?: string;
  children: ReactNode;
  flush?: boolean;
}) {
  const captured = hasDomain(model, domain);
  return (
    <Card title={title} subtitle={subtitle} flush={captured ? flush : false}>
      {captured ? children : <p className="text-xs text-adsk-gray">Not captured in {where ?? "this snapshot"}.</p>}
    </Card>
  );
}

export function FormsView({ model, where }: { model: ConfigModel; where?: string }) {
  const templates = model.forms.templates;
  return (
    <DomainCard model={model} domain="forms" title="Form templates" subtitle="Daily reports, inspections, checklists." where={where} flush>
      {templates.length === 0 ? (
        <p className="px-4 py-3 text-xs text-adsk-gray">No form templates.</p>
      ) : (
        <Table caption="Form templates">
          <THead>
            <TH>Template</TH>
            <TH>Type</TH>
            <TH>Status</TH>
          </THead>
          <TBody>
            {templates.map((template) => (
              <TR key={template.key}>
                <TD>{template.name}</TD>
                <TD muted>{template.type ?? "—"}</TD>
                <TD muted>{template.status ? humanize(template.status) : "—"}</TD>
              </TR>
            ))}
          </TBody>
        </Table>
      )}
    </DomainCard>
  );
}

export function AssetsView({
  model,
  where,
  attributeActions,
  footer,
}: {
  model: ConfigModel;
  where?: string;
  attributeActions?: (attribute: CustomAttribute) => ReactNode;
  footer?: ReactNode;
}) {
  const { categories, statusSets, customAttributes } = model.assets;
  return (
    <DomainCard model={model} domain="assets" title="Asset configuration" subtitle="Categories, status sets and custom attributes." where={where} flush>
      <div className="grid gap-4 border-b border-adsk-offwhite p-4 sm:grid-cols-2">
        <div>
          <p className="mb-1 font-legend text-[10px] uppercase tracking-wide text-adsk-gray">Categories</p>
          <TreeList items={categories} empty="No categories." />
        </div>
        <div>
          <p className="mb-1 font-legend text-[10px] uppercase tracking-wide text-adsk-gray">Status sets</p>
          {statusSets.length === 0 ? (
            <p className="text-xs text-adsk-gray">No status sets.</p>
          ) : (
            <ul className="space-y-1 text-xs">
              {statusSets.map((set) => (
                <li key={set.key}>
                  <span className="text-adsk-black">{set.name}:</span> <span className="text-adsk-gray">{set.statuses.join(" → ")}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
      <CustomAttributesTable attributes={customAttributes} caption="Asset custom attributes" rowActions={attributeActions} />
      {footer && <div className="border-t border-adsk-offwhite p-4">{footer}</div>}
    </DomainCard>
  );
}

export function LocationsView({ model, where }: { model: ConfigModel; where?: string }) {
  return (
    <DomainCard model={model} domain="locations" title="Locations" subtitle="The location breakdown structure." where={where}>
      <TreeList items={model.locations.nodes} empty="No locations." />
    </DomainCard>
  );
}

export function IssuesView({
  model,
  where,
  attributeActions,
  footer,
}: {
  model: ConfigModel;
  where?: string;
  attributeActions?: (attribute: CustomAttribute) => ReactNode;
  footer?: ReactNode;
}) {
  const { types, customAttributes, rootCauses } = model.issues;
  return (
    <DomainCard model={model} domain="issues" title="Issue configuration" subtitle="Types, custom attributes and root causes." where={where} flush>
      <div className="grid gap-4 border-b border-adsk-offwhite p-4 sm:grid-cols-2">
        <div>
          <p className="mb-1 font-legend text-[10px] uppercase tracking-wide text-adsk-gray">Types</p>
          {types.length === 0 ? (
            <p className="text-xs text-adsk-gray">No issue types.</p>
          ) : (
            <ul className="space-y-1 text-xs">
              {types.map((type) => (
                <li key={type.key} className={type.active ? "" : "text-adsk-gray line-through"}>
                  {type.title}
                  {type.subtypes.length > 0 && <span className="text-adsk-gray"> · {type.subtypes.join(", ")}</span>}
                </li>
              ))}
            </ul>
          )}
        </div>
        <div>
          <p className="mb-1 font-legend text-[10px] uppercase tracking-wide text-adsk-gray">Root causes</p>
          {rootCauses.length === 0 ? (
            <p className="text-xs text-adsk-gray">No root causes.</p>
          ) : (
            <ul className="flex flex-wrap gap-1">
              {rootCauses.map((cause) => (
                <li key={cause}>
                  <Chip>{cause}</Chip>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
      <CustomAttributesTable attributes={customAttributes} caption="Issue custom attributes" rowActions={attributeActions} />
      {footer && <div className="border-t border-adsk-offwhite p-4">{footer}</div>}
    </DomainCard>
  );
}

export function TakeoffView({
  model,
  where,
  schemaActions,
  footer,
}: {
  model: ConfigModel;
  where?: string;
  schemaActions?: (entity: DataSchemaEntity) => ReactNode;
  footer?: ReactNode;
}) {
  const { classificationSystems, dataSchema } = model.takeoff;
  return (
    <DomainCard
      model={model}
      domain="takeoff"
      title="Takeoff, classifications and integration schema"
      subtitle="Fields downstream reports read. Integration tests assert against this schema."
      where={where}
      flush
    >
      <div className="border-b border-adsk-offwhite p-4">
        <p className="mb-1 font-legend text-[10px] uppercase tracking-wide text-adsk-gray">Classification systems</p>
        {classificationSystems.length === 0 ? (
          <p className="text-xs text-adsk-gray">No classification systems.</p>
        ) : (
          <ul className="space-y-1 text-xs">
            {classificationSystems.map((system) => (
              <li key={system.key}>
                <span className="text-adsk-black">{system.name}</span>{" "}
                <span className="font-mono text-[10px] text-adsk-gray">{system.fields.join(", ")}</span>
              </li>
            ))}
          </ul>
        )}
      </div>
      {dataSchema.length === 0 ? (
        <p className="px-4 py-3 text-xs text-adsk-gray">No data schema entities.</p>
      ) : (
        <Table caption="Data schema">
          <THead>
            <TH>Entity</TH>
            <TH>Fields</TH>
            <TH>Version</TH>
            {schemaActions && <TH align="right">Actions</TH>}
          </THead>
          <TBody>
            {dataSchema.map((entity) => (
              <TR key={entity.key}>
                <TD mono nowrap>
                  {entity.entity}
                </TD>
                <TD>
                  <span className="flex flex-wrap gap-1">
                    {entity.fields.map((field) => (
                      <Chip key={field} className="font-mono">
                        {field}
                      </Chip>
                    ))}
                  </span>
                </TD>
                <TD muted>{entity.version ?? "—"}</TD>
                {schemaActions && (
                  <TD align="right" nowrap>
                    {schemaActions(entity)}
                  </TD>
                )}
              </TR>
            ))}
          </TBody>
        </Table>
      )}
      {footer && <div className="border-t border-adsk-offwhite p-4">{footer}</div>}
    </DomainCard>
  );
}

/** Project settings (type, timezone, enabled products) — compared by diffs; names and job numbers never are. */
export function ProjectSettingsView({ model, where }: { model: ConfigModel; where?: string }) {
  const project = model.project;
  return (
    <DomainCard model={model} domain="project" title="Project settings" subtitle="Type, timezone and enabled products." where={where}>
      {!project ? (
        <p className="text-xs text-adsk-gray">No project settings.</p>
      ) : (
        <div className="space-y-3">
          <KeyValue
            columns={3}
            items={[
              { label: "Name", value: project.name },
              { label: "Type", value: project.type ?? "—" },
              { label: "Classification", value: project.classification ?? "—" },
              { label: "Timezone", value: project.timezone ?? "—" },
              { label: "Platform", value: project.platform ?? "—" },
              { label: "Job number", value: project.jobNumber ?? "—" },
            ]}
          />
          <div className="flex flex-wrap gap-1">
            {project.products.map((product) => (
              <StatusPillLike key={product.key} label={product.name ?? product.key} active={!product.status || product.status === "active"} />
            ))}
          </div>
        </div>
      )}
    </DomainCard>
  );
}

function StatusPillLike({ label, active }: { label: string; active: boolean }) {
  return (
    <Pill tone={active ? "good" : "default"} title={active ? "Enabled" : "Not active"}>
      {label}
    </Pill>
  );
}
