"use client";

import { useId, useState, useTransition, type FormEvent, type ReactNode } from "react";
import type { ActionResult } from "@/app/actions";
import { ActionMessage, runAction } from "@/components/ConfirmAction";
import { Button, Checkbox, Field, Input, LinkButton, Select, inputClass } from "@/components/ui";
import type { AssertionKind, TestSuite } from "@/lib/model/types";
import {
  ACCESS_OP_LABELS,
  FIELD_PREFIX,
  KIND_META,
  LEVEL_OP_LABELS,
  PRODUCT_ACCESS_LABELS,
  REVIEW_STEP_TYPES,
  SEVERITIES,
  SUITE_KINDS,
  TARGET_LEVELS,
  defaultValues,
} from "./assertion-form";
import type { BuilderOptions, Option, TestDraft } from "./types";

/**
 * "New test" / "Edit test": an assertion builder for every assertion kind a
 * suite page offers. Pickers read from the reference model (folders, roles,
 * workflows…) but every picker also accepts a typed value, so a test can be
 * written for something the baseline doesn't have yet.
 *
 * Controlled fields submitted with onSubmit (not <form action>), so a
 * validation error never resets the form.
 */

const SUITE_LABELS: Record<TestSuite, string> = {
  permissions: "Permissions",
  structure: "Structure",
  governance: "Governance",
  workflow: "Workflow",
  integration: "Integration",
};

const OTHER = "__other__";

type Values = Record<string, string>;

/** A select of known values with an "Other…" escape hatch to a text input. */
function PickOrType({
  id,
  name,
  value,
  onChange,
  options,
  placeholder,
  otherLabel = "Type another…",
  emptyLabel = "Choose…",
}: {
  id: string;
  name: string;
  value: string;
  onChange: (value: string) => void;
  options: Option[];
  placeholder?: string;
  otherLabel?: string;
  emptyLabel?: string;
}) {
  const known = options.some((option) => option.value === value);
  const [typing, setTyping] = useState(!known && value !== "");
  if (options.length === 0) {
    return <Input id={id} name={FIELD_PREFIX + name} value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} />;
  }
  return (
    <>
      <select
        id={id}
        name={typing ? undefined : FIELD_PREFIX + name}
        value={typing ? OTHER : value}
        onChange={(e) => {
          if (e.target.value === OTHER) {
            setTyping(true);
            onChange("");
          } else {
            setTyping(false);
            onChange(e.target.value);
          }
        }}
        className={inputClass}
      >
        <option value="">{emptyLabel}</option>
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
        <option value={OTHER}>{otherLabel}</option>
      </select>
      {typing && (
        <Input
          aria-label={`${placeholder ?? "Value"} (typed)`}
          name={FIELD_PREFIX + name}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder={placeholder}
          autoFocus
        />
      )}
    </>
  );
}

/** Text input with suggestions from the reference model. */
function Suggest({
  id,
  name,
  value,
  onChange,
  suggestions,
  placeholder,
}: {
  id: string;
  name: string;
  value: string;
  onChange: (value: string) => void;
  suggestions: string[];
  placeholder?: string;
}) {
  return (
    <>
      <Input id={id} name={FIELD_PREFIX + name} value={value} onChange={(e) => onChange(e.target.value)} list={`${id}-list`} placeholder={placeholder} autoComplete="off" />
      <datalist id={`${id}-list`}>
        {suggestions.map((suggestion) => (
          <option key={suggestion} value={suggestion} />
        ))}
      </datalist>
    </>
  );
}

/** Newline-separated folder paths with an "add folder" picker. */
function PathList({
  id,
  name,
  value,
  onChange,
  folders,
  hint,
}: {
  id: string;
  name: string;
  value: string;
  onChange: (value: string) => void;
  folders: Option[];
  hint: ReactNode;
}) {
  const lines = value.split("\n").map((line) => line.trim()).filter(Boolean);
  return (
    <div className="space-y-1.5">
      <textarea
        id={id}
        name={FIELD_PREFIX + name}
        rows={Math.max(3, lines.length + 1)}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className={`${inputClass} font-mono`}
        placeholder={"/Project Files/01 Shared\n/Project Files/02 WIP"}
      />
      {folders.length > 0 && (
        <select
          aria-label="Add a folder from the reference model"
          value=""
          onChange={(e) => {
            const path = e.target.value;
            if (path && !lines.includes(path)) onChange([...lines, path].join("\n"));
          }}
          className={`${inputClass} mt-0`}
        >
          <option value="">Add a folder from the reference model…</option>
          {folders.map((folder) => (
            <option key={folder.value} value={folder.value} disabled={lines.includes(folder.value)}>
              {folder.label}
            </option>
          ))}
        </select>
      )}
      <p className="text-[10px] text-adsk-gray">{hint}</p>
    </div>
  );
}

export function AssertionBuilder({
  draft,
  suites,
  options,
  saveAction,
  returnTo,
  cancelHref,
}: {
  draft: TestDraft;
  /** Suites this page manages; the kind list follows them. */
  suites: TestSuite[];
  options: BuilderOptions;
  saveAction: (formData: FormData) => Promise<ActionResult>;
  returnTo: string;
  cancelHref: string;
}) {
  const id = useId();
  const kinds = suites.flatMap((suite) => SUITE_KINDS[suite]);
  const initialKind = (draft.values.kind as AssertionKind) || kinds[0];
  const [name, setName] = useState(draft.name);
  const [description, setDescription] = useState(draft.description);
  const [suite, setSuite] = useState<TestSuite>(draft.suite);
  const [severity, setSeverity] = useState(draft.severity);
  const [enabled, setEnabled] = useState(draft.enabled);
  const [tags, setTags] = useState(draft.tags.join(", "));
  const [values, setValues] = useState<Values>({ ...defaultValues(initialKind), ...draft.values, kind: initialKind });
  const [result, setResult] = useState<ActionResult | null>(null);
  const [saving, startSaving] = useTransition();

  const kind = values.kind as AssertionKind;
  const meta = KIND_META[kind];
  const v = (key: string) => values[key] ?? "";
  const set = (key: string) => (value: string) => setValues((current) => ({ ...current, [key]: value }));

  function changeKind(next: AssertionKind) {
    // Keep the fields kinds share (persona, folder, workflow) so switching doesn't lose work.
    setValues((current) => ({
      ...defaultValues(next),
      ...(current.personaId ? { personaId: current.personaId } : {}),
      ...(current.folderPath ? { folderPath: current.folderPath } : {}),
      ...(current.workflowName ? { workflowName: current.workflowName } : {}),
      kind: next,
    }));
    const preferred = KIND_META[next].suite;
    if (suites.includes(preferred)) setSuite(preferred);
  }

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const formData = new FormData(event.currentTarget);
    startSaving(async () => {
      setResult(await runAction(saveAction, formData));
    });
  }

  const folderOptions: Option[] = options.folders.map((folder) => ({
    value: folder.path,
    label: `${"  ".repeat(folder.depth)}${folder.depth > 0 ? "└ " : ""}${folder.name}`,
  }));
  const workflowOptions: Option[] = options.workflows.map((workflow) => ({
    value: workflow.name,
    label: `${workflow.name}${workflow.status && workflow.status.toUpperCase() !== "ACTIVE" ? ` (${workflow.status.toLowerCase()})` : ""}`,
  }));
  const roleOptions: Option[] = options.roles.map((role) => ({ value: role, label: role }));
  const personaField = (
    <Field
      label="Persona"
      htmlFor={`${id}-persona`}
      hint={
        options.personas.length === 0 ? (
          <>
            No personas yet. <a className="text-adsk-link hover:underline" href="/personas?edit=new#editor">Create one</a> first.
          </>
        ) : (
          "The test evaluates as this persona: its company, roles, email and product access."
        )
      }
    >
      <Select id={`${id}-persona`} name={`${FIELD_PREFIX}personaId`} value={v("personaId")} onChange={(e) => set("personaId")(e.target.value)}>
        <option value="">Choose a persona…</option>
        {options.personas.map((persona) => (
          <option key={persona.value} value={persona.value}>
            {persona.label}
          </option>
        ))}
      </Select>
    </Field>
  );
  const folderField = (hint?: string) => (
    <Field label="Folder" htmlFor={`${id}-folder`} hint={hint ?? (options.referenceLabel ? `Folders from ${options.referenceLabel}.` : undefined)}>
      <PickOrType
        id={`${id}-folder`}
        name="folderPath"
        value={v("folderPath")}
        onChange={set("folderPath")}
        options={folderOptions}
        placeholder="/Project Files/Commercial"
        otherLabel="Type a folder path…"
        emptyLabel="Choose a folder…"
      />
    </Field>
  );
  const workflowField = (
    <Field label="Review workflow" htmlFor={`${id}-workflow`} hint="Matched by name, so the test applies to every project that has a workflow with this name.">
      <PickOrType
        id={`${id}-workflow`}
        name="workflowName"
        value={v("workflowName")}
        onChange={set("workflowName")}
        options={workflowOptions}
        placeholder="Drawing Approval"
        otherLabel="Type a workflow name…"
        emptyLabel="Choose a workflow…"
      />
    </Field>
  );

  function kindFields(): ReactNode {
    switch (kind) {
      case "folder_access":
        return (
          <>
            {personaField}
            {folderField()}
            <Field label="Must have" htmlFor={`${id}-op`}>
              <Select id={`${id}-op`} name={`${FIELD_PREFIX}op`} value={v("op")} onChange={(e) => set("op")(e.target.value)}>
                {Object.entries(LEVEL_OP_LABELS).map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </Select>
            </Field>
            {v("op") !== "none" && (
              <Field label="Level" htmlFor={`${id}-level`} hint="Compared as action sets: Upload only is neither above nor below View.">
                <Select id={`${id}-level`} name={`${FIELD_PREFIX}level`} value={v("level")} onChange={(e) => set("level")(e.target.value)}>
                  {TARGET_LEVELS.map((level) => (
                    <option key={level.value} value={level.value}>
                      {level.label}
                    </option>
                  ))}
                </Select>
              </Field>
            )}
          </>
        );
      case "folder_exists":
      case "folder_absent":
        return (
          <Field label={kind === "folder_exists" ? "Folders that must exist" : "Folders that must not exist"} htmlFor={`${id}-paths`} className="md:col-span-2">
            <PathList
              id={`${id}-paths`}
              name="paths"
              value={v("paths")}
              onChange={set("paths")}
              folders={folderOptions}
              hint="One path per line, from the root: /Project Files/01 Shared."
            />
          </Field>
        );
      case "no_direct_user_permissions":
        return (
          <Field label="Allowed under (optional)" htmlFor={`${id}-except`} className="md:col-span-2">
            <PathList
              id={`${id}-except`}
              name="exceptPaths"
              value={v("exceptPaths")}
              onChange={set("exceptPaths")}
              folders={folderOptions}
              hint="User-level grants are allowed on these folders and below. Leave empty to forbid them everywhere."
            />
          </Field>
        );
      case "max_managers":
        return (
          <>
            {folderField()}
            <Field label="At most this many managers" htmlFor={`${id}-max`} hint="Subjects with explicit Manage (CONTROL) on the folder itself.">
              <Input id={`${id}-max`} type="number" min={0} name={`${FIELD_PREFIX}max`} value={v("max")} onChange={(e) => set("max")(e.target.value)} />
            </Field>
          </>
        );
      case "member_role_count":
        return (
          <>
            <Field label="Role" htmlFor={`${id}-role`}>
              <PickOrType id={`${id}-role`} name="roleName" value={v("roleName")} onChange={set("roleName")} options={roleOptions} placeholder="Document Controller" otherLabel="Type a role…" emptyLabel="Choose a role…" />
            </Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label="At least" htmlFor={`${id}-min`}>
                <Input id={`${id}-min`} type="number" min={0} name={`${FIELD_PREFIX}roleMin`} value={v("roleMin")} onChange={(e) => set("roleMin")(e.target.value)} />
              </Field>
              <Field label="At most" htmlFor={`${id}-rmax`} hint="Either may be empty.">
                <Input id={`${id}-rmax`} type="number" min={0} name={`${FIELD_PREFIX}roleMax`} value={v("roleMax")} onChange={(e) => set("roleMax")(e.target.value)} />
              </Field>
            </div>
          </>
        );
      case "custom_attribute_required":
        return (
          <>
            <Field label="Tool" htmlFor={`${id}-tool`}>
              <Select id={`${id}-tool`} name={`${FIELD_PREFIX}attrTool`} value={v("attrTool")} onChange={(e) => set("attrTool")(e.target.value)}>
                <option value="issues">Issues</option>
                <option value="assets">Assets</option>
              </Select>
            </Field>
            <Field label="Attribute" htmlFor={`${id}-attr`}>
              <Suggest id={`${id}-attr`} name="name" value={v("name")} onChange={set("name")} suggestions={v("attrTool") === "assets" ? options.assetAttributes : options.issueAttributes} placeholder="Cost Impact" />
            </Field>
          </>
        );
      case "form_template_exists":
        return (
          <Field label="Form template" htmlFor={`${id}-form`}>
            <Suggest id={`${id}-form`} name="name" value={v("name")} onChange={set("name")} suggestions={options.formTemplates} placeholder="Daily Report" />
          </Field>
        );
      case "issue_type_exists":
        return (
          <Field label="Issue type" htmlFor={`${id}-issue`}>
            <Suggest id={`${id}-issue`} name="name" value={v("name")} onChange={set("name")} suggestions={options.issueTypes} placeholder="Safety" />
          </Field>
        );
      case "location_exists":
        return (
          <Field label="Location path" htmlFor={`${id}-loc`}>
            <Suggest id={`${id}-loc`} name="name" value={v("name")} onChange={set("name")} suggestions={options.locations} placeholder="Building A > Level 1" />
          </Field>
        );
      case "review_workflow_exists":
        return (
          <>
            {workflowField}
            <div className="pt-4">
              <Checkbox name={`${FIELD_PREFIX}expectActive`} value="true" checked={v("expectActive") === "true"} onChange={(e) => set("expectActive")(e.target.checked ? "true" : "false")} label="Must also be active" />
            </div>
          </>
        );
      case "review_step_candidate": {
        const workflow = options.workflows.find((candidate) => candidate.name.toLowerCase() === v("workflowName").toLowerCase());
        const candidateOptions: Option[] = (
          v("candidateType") === "company" ? options.companies : v("candidateType") === "user" ? options.users : options.roles
        ).map((value) => ({ value, label: value }));
        return (
          <>
            {workflowField}
            <Field label="Must" htmlFor={`${id}-present`}>
              <Select id={`${id}-present`} name={`${FIELD_PREFIX}present`} value={v("present")} onChange={(e) => set("present")(e.target.value)}>
                <option value="true">include the candidate</option>
                <option value="false">not include the candidate</option>
              </Select>
            </Field>
            <Field label="Candidate type" htmlFor={`${id}-ctype`}>
              <Select
                id={`${id}-ctype`}
                name={`${FIELD_PREFIX}candidateType`}
                value={v("candidateType")}
                onChange={(e) => setValues((current) => ({ ...current, candidateType: e.target.value, candidate: "" }))}
              >
                <option value="role">Role</option>
                <option value="company">Company</option>
                <option value="user">User (email)</option>
              </Select>
            </Field>
            <Field label="Candidate" htmlFor={`${id}-cand`}>
              <PickOrType
                key={v("candidateType")}
                id={`${id}-cand`}
                name="candidate"
                value={v("candidate")}
                onChange={set("candidate")}
                options={candidateOptions}
                placeholder={v("candidateType") === "user" ? "name@company.example" : "Owner Representative"}
                otherLabel="Type a candidate…"
                emptyLabel="Choose a candidate…"
              />
            </Field>
            <Field label="Step (optional)" htmlFor={`${id}-step`} hint="Only steps with this name count — lets a test catch a removed step, not just a removed candidate.">
              <PickOrType
                key={`step-${workflow?.name ?? ""}`}
                id={`${id}-step`}
                name="stepName"
                value={v("stepName")}
                onChange={set("stepName")}
                options={(workflow?.steps ?? []).map((step) => ({ value: step.name, label: `${step.order}. ${step.name} (${step.type})` }))}
                placeholder="Owner Approval"
                otherLabel="Type a step name…"
                emptyLabel="Any step"
              />
            </Field>
            <Field label="Step type (optional)" htmlFor={`${id}-stype`}>
              <Select id={`${id}-stype`} name={`${FIELD_PREFIX}stepType`} value={v("stepType")} onChange={(e) => set("stepType")(e.target.value)}>
                <option value="">Any type</option>
                {REVIEW_STEP_TYPES.map((type) => (
                  <option key={type} value={type}>
                    {type}
                  </option>
                ))}
              </Select>
            </Field>
          </>
        );
      }
      case "review_can_initiate":
        return (
          <>
            {personaField}
            {workflowField}
            <Field label="Must" htmlFor={`${id}-expected`}>
              <Select id={`${id}-expected`} name={`${FIELD_PREFIX}expected`} value={v("expected")} onChange={(e) => set("expected")(e.target.value)}>
                <option value="true">be able to initiate it</option>
                <option value="false">not be able to initiate it</option>
              </Select>
            </Field>
          </>
        );
      case "review_max_step_days":
        return (
          <>
            {workflowField}
            <Field label="No step longer than (days)" htmlFor={`${id}-days`}>
              <Input id={`${id}-days`} type="number" min={1} name={`${FIELD_PREFIX}maxDays`} value={v("maxDays")} onChange={(e) => set("maxDays")(e.target.value)} />
            </Field>
          </>
        );
      case "submittal_managers_only": {
        const chosen = v("roleNames").split("\n").filter(Boolean);
        const extra = chosen.filter((role) => !options.roles.includes(role));
        const toggle = (role: string, checked: boolean) =>
          set("roleNames")((checked ? [...chosen.filter((r) => r !== role), role] : chosen.filter((r) => r !== role)).join("\n"));
        return (
          <fieldset className="md:col-span-2">
            <legend className="font-legend text-[10px] uppercase tracking-wide text-adsk-gray">Roles that may manage Submittals</legend>
            <div className="mt-1.5 grid gap-x-4 gap-y-1.5 sm:grid-cols-2 lg:grid-cols-3">
              {[...options.roles, ...extra].map((role) => (
                <Checkbox key={role} name={`${FIELD_PREFIX}roleNames`} value={role} checked={chosen.includes(role)} onChange={(e) => toggle(role, e.target.checked)} label={role} />
              ))}
            </div>
            <Field label="Other roles (comma-separated)" htmlFor={`${id}-xroles`} className="mt-2 max-w-md">
              <Input id={`${id}-xroles`} name={`${FIELD_PREFIX}extraRoles`} value={v("extraRoles")} onChange={(e) => set("extraRoles")(e.target.value)} />
            </Field>
            <p className="mt-1 text-[10px] text-adsk-gray">Any company or user mapping fails the test, whatever the roles.</p>
          </fieldset>
        );
      }
      case "tool_access":
        return (
          <>
            {personaField}
            <Field label="Product" htmlFor={`${id}-product`} hint="Product access governs the tools: Build → Issues, RFIs, Submittals, Forms…">
              <Select id={`${id}-product`} name={`${FIELD_PREFIX}tool`} value={v("tool")} onChange={(e) => set("tool")(e.target.value)}>
                {options.products.map((product) => (
                  <option key={product.value} value={product.value}>
                    {product.label}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Must have" htmlFor={`${id}-aop`}>
              <Select id={`${id}-aop`} name={`${FIELD_PREFIX}toolOp`} value={v("toolOp")} onChange={(e) => set("toolOp")(e.target.value)}>
                {Object.entries(ACCESS_OP_LABELS).map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Access" htmlFor={`${id}-access`}>
              <Select id={`${id}-access`} name={`${FIELD_PREFIX}access`} value={v("access")} onChange={(e) => set("access")(e.target.value)}>
                {Object.entries(PRODUCT_ACCESS_LABELS).map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </Select>
            </Field>
          </>
        );
      case "schema_fields_present":
      case "schema_fields_absent": {
        const entity = options.schema.find((candidate) => candidate.entity === v("entity"));
        const fields = v("fields").split(/[\n,]/).map((field) => field.trim()).filter(Boolean);
        return (
          <>
            <Field label="Consumer" htmlFor={`${id}-consumer`} hint="The report or integration that reads the data — named in every failure message.">
              <Input id={`${id}-consumer`} name={`${FIELD_PREFIX}consumer`} value={v("consumer")} onChange={(e) => set("consumer")(e.target.value)} placeholder="ExecutiveTakeoff.pbix" />
            </Field>
            <Field label="Dataset" htmlFor={`${id}-entity`} hint="From the captured takeoff data schema.">
              <Suggest id={`${id}-entity`} name="entity" value={v("entity")} onChange={set("entity")} suggestions={options.schema.map((candidate) => candidate.entity)} placeholder="takeoff_items" />
            </Field>
            <Field
              label={kind === "schema_fields_present" ? "Fields it expects" : "Fields that must be gone"}
              htmlFor={`${id}-fields`}
              className="md:col-span-2"
              hint="Comma-separated."
            >
              <Input id={`${id}-fields`} name={`${FIELD_PREFIX}fields`} value={v("fields")} onChange={(e) => set("fields")(e.target.value)} placeholder="classification1_id, quantity" />
              {entity && entity.fields.length > 0 && (
                <div className="mt-1.5 flex flex-wrap items-center gap-1">
                  <span className="text-[10px] text-adsk-gray">Known fields:</span>
                  {entity.fields.map((field) => (
                    <button
                      key={field}
                      type="button"
                      disabled={fields.includes(field)}
                      onClick={() => set("fields")([...fields, field].join(", "))}
                      className="rounded border border-adsk-lightgray bg-adsk-white px-1.5 py-0.5 font-mono text-[10px] text-adsk-black hover:border-adsk-gray disabled:opacity-40"
                    >
                      + {field}
                    </button>
                  ))}
                </div>
              )}
            </Field>
          </>
        );
      }
      case "classification_system_exists":
        return (
          <Field label="Classification system" htmlFor={`${id}-cls`}>
            <Suggest id={`${id}-cls`} name="name" value={v("name")} onChange={set("name")} suggestions={options.classificationSystems} placeholder="UniFormat 2010" />
          </Field>
        );
      default:
        return null;
    }
  }

  return (
    <form onSubmit={onSubmit} className="space-y-4" aria-busy={saving || undefined}>
      {draft.id && <input type="hidden" name="id" value={draft.id} />}
      <input type="hidden" name="returnTo" value={returnTo} />
      <input type="hidden" name={`${FIELD_PREFIX}kind`} value={kind} />

      <div className="grid gap-3 md:grid-cols-2">
        <Field label="Checks" htmlFor={`${id}-kind`} hint={meta?.hint}>
          <Select id={`${id}-kind`} value={kind} onChange={(e) => changeKind(e.target.value as AssertionKind)}>
            {suites.map((group) => (
              <optgroup key={group} label={SUITE_LABELS[group]}>
                {SUITE_KINDS[group].map((candidate) => (
                  <option key={candidate} value={candidate}>
                    {KIND_META[candidate].label}
                  </option>
                ))}
              </optgroup>
            ))}
          </Select>
        </Field>
        <Field label="Test name" htmlFor={`${id}-name`} hint="Say what must hold: “Owner Viewer must never see /Project Files/Commercial”.">
          <Input id={`${id}-name`} name="name" value={name} onChange={(e) => setName(e.target.value)} required maxLength={160} />
        </Field>
      </div>

      <div className="rounded border border-adsk-lightgray bg-adsk-offwhite p-3">
        <div className="grid gap-3 md:grid-cols-2">{kindFields()}</div>
        {options.referenceLabel && (
          <p className="mt-2 text-[10px] text-adsk-gray">Pickers read from {options.referenceLabel}; every one also accepts a typed value.</p>
        )}
      </div>

      <div className="grid gap-3 md:grid-cols-4">
        <Field label="Suite" htmlFor={`${id}-suite`}>
          <Select id={`${id}-suite`} name="suite" value={suite} onChange={(e) => setSuite(e.target.value as TestSuite)}>
            {suites.map((candidate) => (
              <option key={candidate} value={candidate}>
                {SUITE_LABELS[candidate]}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Severity" htmlFor={`${id}-severity`} hint={severity === "blocker" ? "A failure turns a deployment project into an exception." : undefined}>
          <Select id={`${id}-severity`} name="severity" value={severity} onChange={(e) => setSeverity(e.target.value as TestDraft["severity"])}>
            {SEVERITIES.map((candidate) => (
              <option key={candidate} value={candidate}>
                {candidate.charAt(0).toUpperCase() + candidate.slice(1)}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Tags" htmlFor={`${id}-tags`} hint="Comma-separated.">
          <Input id={`${id}-tags`} name="tags" value={tags} onChange={(e) => setTags(e.target.value)} placeholder="owner, commercial" />
        </Field>
        <div className="pt-4">
          <Checkbox name="enabled" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} label="Enabled" hint="Disabled tests are reported as skipped." />
        </div>
        <Field label="Why it matters" htmlFor={`${id}-description`} className="md:col-span-4">
          <textarea
            id={`${id}-description`}
            name="description"
            rows={2}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            className={inputClass}
            placeholder="Contracts and change orders are GC-commercial; the owner must not see the folder at all."
          />
        </Field>
      </div>

      <div className="flex flex-wrap items-center gap-2 border-t border-adsk-lightgray pt-3">
        <Button type="submit" variant="primary" disabled={saving} aria-busy={saving || undefined}>
          {saving ? "Saving…" : draft.id ? "Save test" : "Add test"}
        </Button>
        <LinkButton href={cancelHref} variant="ghost">
          Cancel
        </LinkButton>
      </div>
      <ActionMessage result={result} />
    </form>
  );
}
