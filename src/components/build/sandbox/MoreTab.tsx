import Link from "next/link";
import { removeAttributeAction, setDataSchemaAction, upsertAttributeAction } from "@/app/sandboxes/[id]/actions";
import { ActionForm } from "@/components/ConfirmAction";
import type { CustomAttribute, DataSchemaEntity } from "@/lib/model/types";
import { normalizeName } from "@/components/status";
import { Callout, Card, Checkbox, Field, Input, LinkButton, Select, Textarea } from "@/components/ui";
import { AssetsView, FormsView, IssuesView, LocationsView, ProjectSettingsView, TakeoffView, hasDomain } from "../ModelViews";
import { ReadOnlyNote, type WorkbenchData } from "./shared";

const DATA_TYPES = ["text", "list", "date", "number", "boolean"];

export function MoreTab({
  sandbox,
  editable,
  editAttribute,
  editSchema,
}: WorkbenchData & { editAttribute?: string; editSchema?: string }) {
  const model = sandbox.working;
  const base = `/sandboxes/${sandbox.id}?tab=more`;
  const tools = (["issues", "assets"] as const).filter((tool) => hasDomain(model, tool));

  // ?attr=issues|Cost Impact prefills the attribute editor.
  const [attrTool, attrName] = (editAttribute ?? "").split("|");
  const attributeList = (tool: string) => (tool === "issues" ? model.issues.customAttributes : tool === "assets" ? model.assets.customAttributes : []);
  const editingAttribute: (CustomAttribute & { tool: string }) | undefined = attrTool
    ? (() => {
        const found = attributeList(attrTool).find((attribute) => normalizeName(attribute.name) === normalizeName(attrName ?? ""));
        return found ? { ...found, tool: attrTool } : undefined;
      })()
    : undefined;
  const editingEntity: DataSchemaEntity | undefined = editSchema
    ? model.takeoff.dataSchema.find((entity) => normalizeName(entity.entity) === normalizeName(editSchema))
    : undefined;

  const attributeActions = (tool: "issues" | "assets") =>
    editable
      ? (attribute: CustomAttribute) => (
          <span className="inline-flex items-start gap-2">
            <Link
              href={`${base}&attr=${encodeURIComponent(`${tool}|${attribute.name}`)}#attribute-form`}
              className="pt-0.5 text-[11px] text-adsk-link hover:underline"
            >
              Edit
            </Link>
            <ActionForm
              action={removeAttributeAction}
              hidden={{ sandboxId: sandbox.id, tool, name: attribute.name }}
              submitLabel="Remove"
              pendingLabel="Removing…"
              size="xs"
              variant="danger"
              className="max-w-[14rem] text-left"
            />
          </span>
        )
      : undefined;

  return (
    <div className="space-y-4">
      <Callout tone="info">
        Forms, assets, locations, issues and takeoff configuration are shown as represented in the sandbox. Custom attributes and the integration
        data schema can be edited here; their changes deploy as manual steps or need validation, as each change shows.
      </Callout>

      <div className="grid gap-4 xl:grid-cols-2">
        <ProjectSettingsView model={model} where="this sandbox" />
        <FormsView model={model} where="this sandbox" />
        <AssetsView model={model} where="this sandbox" attributeActions={attributeActions("assets")} />
        <IssuesView model={model} where="this sandbox" attributeActions={attributeActions("issues")} />
        <LocationsView model={model} where="this sandbox" />
        <TakeoffView
          model={model}
          where="this sandbox"
          schemaActions={
            editable
              ? (entity) => (
                  <Link href={`${base}&schema=${encodeURIComponent(entity.entity)}#schema-form`} className="text-[11px] text-adsk-link hover:underline">
                    Edit fields
                  </Link>
                )
              : undefined
          }
        />
      </div>

      <div className="grid gap-4 xl:grid-cols-2">
        <Card
          id="attribute-form"
          title={editingAttribute ? `Update “${editingAttribute.name}”` : "Add or update a custom attribute"}
          subtitle="Saving a name that already exists updates that attribute. Tests such as “Issues require Cost Impact” read these."
          action={editingAttribute ? <LinkButton href={`${base}#attribute-form`} size="sm">New attribute instead</LinkButton> : undefined}
        >
          {!editable ? (
            <ReadOnlyNote />
          ) : tools.length === 0 ? (
            <p className="text-xs text-adsk-gray">Neither Issues nor Assets configuration is represented in this sandbox.</p>
          ) : (
            <ActionForm
              key={editAttribute ?? "new"}
              action={upsertAttributeAction}
              hidden={{ sandboxId: sandbox.id }}
              submitLabel="Save attribute"
              pendingLabel="Saving…"
              variant="primary"
            >
              <div className="grid gap-3 sm:grid-cols-3">
                <Field label="Tool" htmlFor="attr-tool">
                  <Select id="attr-tool" name="tool" defaultValue={editingAttribute?.tool ?? tools[0]}>
                    {tools.map((tool) => (
                      <option key={tool} value={tool}>
                        {tool === "issues" ? "Issues" : "Assets"}
                      </option>
                    ))}
                  </Select>
                </Field>
                <Field label="Name" htmlFor="attr-name">
                  <Input id="attr-name" name="name" required defaultValue={editingAttribute?.name} placeholder="Cost Impact" />
                </Field>
                <Field label="Data type" htmlFor="attr-type">
                  <Select id="attr-type" name="dataType" defaultValue={editingAttribute?.dataType ?? "text"}>
                    {DATA_TYPES.map((type) => (
                      <option key={type} value={type}>
                        {type}
                      </option>
                    ))}
                  </Select>
                </Field>
              </div>
              <Field label="List values (one per line)" htmlFor="attr-values" hint="Only used when the data type is list.">
                <Textarea id="attr-values" name="values" rows={3} defaultValue={editingAttribute?.values?.join("\n")} />
              </Field>
              <Checkbox name="required" defaultChecked={editingAttribute?.required ?? false} label="Required" hint="Users must fill it in before saving." />
            </ActionForm>
          )}
        </Card>

        <Card
          id="schema-form"
          title={editingEntity ? `Fields of ${editingEntity.entity}` : "Integration data schema"}
          subtitle="The fields downstream reports and integrations read (e.g. ExecutiveTakeoff.pbix expects takeoff_items.classification1_id)."
          action={editingEntity ? <LinkButton href={`${base}#schema-form`} size="sm">New entity instead</LinkButton> : undefined}
        >
          {!editable ? (
            <ReadOnlyNote />
          ) : !hasDomain(model, "takeoff") ? (
            <p className="text-xs text-adsk-gray">Takeoff and classifications are not represented in this sandbox.</p>
          ) : (
            <ActionForm
              key={editSchema ?? "new"}
              action={setDataSchemaAction}
              hidden={{ sandboxId: sandbox.id }}
              submitLabel="Save schema"
              pendingLabel="Saving…"
              variant="primary"
            >
              <div className="grid gap-3 sm:grid-cols-3">
                <Field label="Entity" htmlFor="schema-entity" className="sm:col-span-2">
                  <Input
                    id="schema-entity"
                    name="entity"
                    required
                    defaultValue={editingEntity?.entity}
                    readOnly={Boolean(editingEntity)}
                    placeholder="takeoff_items"
                    className="font-mono"
                  />
                </Field>
                <Field label="Version" htmlFor="schema-version">
                  <Input id="schema-version" name="version" defaultValue={editingEntity?.version} placeholder="optional" />
                </Field>
              </div>
              <Field
                label="Fields (one per line)"
                htmlFor="schema-fields"
                hint="The saved list replaces the entity's fields. Removing a field that a report reads will fail its integration test."
              >
                <Textarea id="schema-fields" name="fields" rows={8} required defaultValue={editingEntity?.fields.join("\n")} />
              </Field>
            </ActionForm>
          )}
        </Card>
      </div>
    </div>
  );
}
