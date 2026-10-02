import {
  addStepAction,
  createWorkflowAction,
  removeStepAction,
  removeWorkflowAction,
  setInitiatorsAction,
  setStepDurationAction,
} from "@/app/sandboxes/[id]/actions";
import { ActionForm } from "@/components/ConfirmAction";
import type { ConfigModel, ReviewWorkflow } from "@/lib/model/types";
import { humanize } from "@/components/status";
import {
  Callout,
  Card,
  Disclosure,
  Field,
  Input,
  Pill,
  Select,
  SupportBadge,
  TBody,
  TD,
  TH,
  THead,
  TR,
  Table,
} from "@/components/ui";
import { NotCaptured, hasDomain } from "../ModelViews";
import { candidatesText } from "../names";
import { CheckboxGrid, ReadOnlyNote, type WorkbenchData } from "./shared";

function roleOptions(model: ConfigModel) {
  return model.roles.map((role) => ({ value: role.key, label: role.name }));
}

function companyOptions(model: ConfigModel) {
  return model.companies.map((company) => ({ value: company.key, label: company.name }));
}

function StepTypeSelect({ id, defaultValue = "REVIEWER" }: { id: string; defaultValue?: string }) {
  return (
    <Select id={id} name="stepType" defaultValue={defaultValue}>
      <option value="REVIEWER">Reviewer</option>
      <option value="APPROVER">Approver</option>
    </Select>
  );
}

function WorkflowCard({
  sandboxId,
  model,
  workflow,
  before,
  state,
  support,
  editable,
}: {
  sandboxId: string;
  model: ConfigModel;
  workflow: ReviewWorkflow;
  before?: ReviewWorkflow;
  state: "added" | "modified" | null;
  support?: "api" | "needs_validation" | "manual";
  editable: boolean;
}) {
  const steps = [...workflow.steps].sort((a, b) => a.order - b.order);
  const beforeSteps = new Map((before?.steps ?? []).map((step) => [step.name.trim().toLowerCase(), step]));
  const hidden = { sandboxId, workflow: workflow.name };
  const idBase = `wf-${workflow.key.replace(/[^a-z0-9]+/g, "-")}`;

  return (
    <Card
      title={workflow.name}
      subtitle={workflow.description || undefined}
      action={
        <>
          <Pill tone={workflow.status === "ACTIVE" ? "good" : "default"}>{humanize(String(workflow.status))}</Pill>
          {state === "added" && <Pill tone="good">New in this sandbox</Pill>}
          {state === "modified" && <Pill tone="warn">Changed in this sandbox</Pill>}
          {support && <SupportBadge support={support} />}
        </>
      }
      flush
    >
      <div className="space-y-2 border-b border-adsk-offwhite px-4 py-2">
        <p className="text-[11px] text-adsk-gray">
          <span className="font-legend text-[10px] uppercase tracking-wide">Initiators</span> · {candidatesText(model, workflow.initiators)}
          {before && candidatesText(model, before.initiators) !== candidatesText(model, workflow.initiators) && (
            <span className="text-adsk-gray"> (was {candidatesText(model, before.initiators)})</span>
          )}
        </p>
        {editable && (
          <Disclosure summary="Edit initiators">
            <ActionForm action={setInitiatorsAction} hidden={hidden} submitLabel="Save initiators" pendingLabel="Saving…" size="sm">
              <CheckboxGrid legend="Roles who can start a review" name="initiatorRoles" options={roleOptions(model)} checked={workflow.initiators.roles} columns={4} />
              <CheckboxGrid
                legend="Companies who can start a review"
                name="initiatorCompanies"
                options={companyOptions(model)}
                checked={workflow.initiators.companies}
                columns={4}
                hint="Leave everything unchecked to let any project member start a review. Individual users already listed are kept."
              />
            </ActionForm>
          </Disclosure>
        )}
      </div>

      <Table caption={`${workflow.name} steps`} minWidth="44rem">
        <THead>
          <TH>Step</TH>
          <TH>Type</TH>
          <TH>Candidates</TH>
          <TH>Days</TH>
          {editable && <TH align="right">Remove</TH>}
        </THead>
        <TBody>
          {steps.map((step) => {
            const previous = beforeSteps.get(step.name.trim().toLowerCase());
            const isNew = Boolean(before) && !previous;
            const durationChanged = previous && previous.durationDays !== step.durationDays;
            return (
              <TR key={step.order} tone={isNew ? "good" : durationChanged ? "warn" : undefined}>
                <TD nowrap>
                  {step.order}. {step.name}
                  {isNew && <span className="ml-1 text-[10px] text-adsk-gray">(new)</span>}
                </TD>
                <TD muted>{humanize(String(step.type))}</TD>
                <TD>{candidatesText(model, step.candidates)}</TD>
                <TD nowrap>
                  {editable ? (
                    <ActionForm
                      action={setStepDurationAction}
                      hidden={{ ...hidden, order: step.order }}
                      submitLabel="Save"
                      pendingLabel="…"
                      size="xs"
                      inline
                      className="max-w-[16rem]"
                    >
                      <label className="sr-only" htmlFor={`${idBase}-days-${step.order}`}>
                        Days for step {step.order}
                      </label>
                      <input
                        id={`${idBase}-days-${step.order}`}
                        name="days"
                        type="number"
                        min={1}
                        max={99}
                        required
                        defaultValue={step.durationDays ?? ""}
                        className="w-16 rounded border border-adsk-lightgray bg-adsk-white px-1.5 py-0.5 text-xs"
                      />
                    </ActionForm>
                  ) : (
                    (step.durationDays ?? "—")
                  )}
                  {durationChanged && <span className="block text-[10px] text-adsk-gray">was {previous?.durationDays ?? "—"} days</span>}
                </TD>
                {editable && (
                  <TD align="right">
                    <ActionForm
                      action={removeStepAction}
                      hidden={{ ...hidden, order: step.order }}
                      submitLabel="Remove"
                      pendingLabel="Removing…"
                      size="xs"
                      variant="danger"
                      className="max-w-[14rem] text-left"
                    />
                  </TD>
                )}
              </TR>
            );
          })}
          {before &&
            [...beforeSteps.values()]
              .filter((step) => !steps.some((current) => current.name.trim().toLowerCase() === step.name.trim().toLowerCase()))
              .map((step) => (
                <TR key={`removed-${step.order}-${step.name}`} tone="bad">
                  <TD nowrap>
                    <span className="text-adsk-gray line-through">
                      {step.order}. {step.name}
                    </span>
                    <span className="ml-1 text-[10px] text-status-fail">(removed)</span>
                  </TD>
                  <TD muted>{humanize(String(step.type))}</TD>
                  <TD muted>{candidatesText(model, step.candidates)}</TD>
                  <TD muted>{step.durationDays ?? "—"}</TD>
                  {editable && <TD />}
                </TR>
              ))}
        </TBody>
      </Table>

      {editable && (
        <div className="space-y-2 border-t border-adsk-offwhite px-4 py-3">
          <Disclosure summary="Add a step">
            <ActionForm action={addStepAction} hidden={hidden} submitLabel="Add step" pendingLabel="Adding…" size="sm" variant="primary">
              <div className="grid gap-3 sm:grid-cols-4">
                <Field label="Step name" htmlFor={`${idBase}-step-name`} className="sm:col-span-2">
                  <Input id={`${idBase}-step-name`} name="name" required placeholder="Owner sign-off" />
                </Field>
                <Field label="Type" htmlFor={`${idBase}-step-type`}>
                  <StepTypeSelect id={`${idBase}-step-type`} defaultValue="APPROVER" />
                </Field>
                <Field label="Days allowed" htmlFor={`${idBase}-step-days`} hint="1–99">
                  <Input id={`${idBase}-step-days`} name="days" type="number" min={1} max={99} placeholder="3" />
                </Field>
                <Field label="Position" htmlFor={`${idBase}-step-position`} className="sm:col-span-2">
                  <Select id={`${idBase}-step-position`} name="position" defaultValue="end">
                    <option value="end">After the last step (step {steps.length + 1})</option>
                    {steps.map((step) => (
                      <option key={step.order} value={step.order}>
                        Before step {step.order} “{step.name}”
                      </option>
                    ))}
                  </Select>
                </Field>
              </div>
              <CheckboxGrid legend="Role candidates" name="candidateRoles" options={roleOptions(model)} columns={4} />
              <CheckboxGrid
                legend="Company candidates"
                name="candidateCompanies"
                options={companyOptions(model)}
                columns={4}
                hint="APS runs reviewer steps before the approver; keep the approver step last."
              />
            </ActionForm>
          </Disclosure>
          {state !== "added" && (
            <Disclosure summary="Remove this workflow">
              <ActionForm action={removeWorkflowAction} hidden={hidden} submitLabel={`Remove “${workflow.name}”`} pendingLabel="Removing…" size="sm" variant="danger">
                <p className="text-[11px] text-adsk-gray">
                  A workflow can only be deactivated in Forma, never deleted through APS. Removing it here deploys as a manual step.
                </p>
              </ActionForm>
            </Disclosure>
          )}
        </div>
      )}
    </Card>
  );
}

export function ReviewsTab({ sandbox, baseline, changes, editable }: WorkbenchData) {
  const model = sandbox.working;
  if (!hasDomain(model, "reviews")) {
    return <NotCaptured domain="reviews" where="this sandbox">Create a new sandbox with Review workflows selected to edit them.</NotCaptured>;
  }
  const baselineWorkflows = new Map(baseline.model.reviews.workflows.map((workflow) => [workflow.key, workflow]));
  const byKey = new Map(changes.filter((change) => change.entity === "reviewWorkflow").map((change) => [change.key, change]));
  const removed = changes.filter((change) => change.entity === "reviewWorkflow" && change.op === "remove");

  return (
    <div className="space-y-4">
      <Callout tone="warn" title="Reviews is create-only in APS">
        <p>
          Change Lab can create a new review workflow through the API. Edits to an existing workflow — steps, durations, candidates, initiators — and
          removals have no write endpoint, so they deploy as <strong>manual steps</strong> for an administrator in Forma. Change Lab still reads every
          project back and verifies them.
        </p>
      </Callout>

      {model.reviews.workflows.length === 0 && <p className="text-xs text-adsk-gray">No review workflows in this sandbox yet.</p>}
      <div className="grid gap-4 2xl:grid-cols-2">
        {model.reviews.workflows.map((workflow) => {
          const change = byKey.get(workflow.key);
          return (
            <WorkflowCard
              key={workflow.key}
              sandboxId={sandbox.id}
              model={model}
              workflow={workflow}
              before={baselineWorkflows.get(workflow.key)}
              state={change ? (change.op === "add" ? "added" : "modified") : null}
              support={change?.support}
              editable={editable}
            />
          );
        })}
      </div>

      {removed.length > 0 && (
        <Callout tone="danger" title={`Removed in this sandbox (${removed.length})`}>
          <ul className="list-disc pl-4">
            {removed.map((change) => (
              <li key={change.id}>
                {change.label} — revert it from the Changes tab to bring it back.
              </li>
            ))}
          </ul>
        </Callout>
      )}

      <Card title="Create a review workflow" subtitle="New workflows deploy through the APS Reviews API (POST workflows), then are read back and verified.">
        {!editable ? (
          <ReadOnlyNote />
        ) : (
          <ActionForm action={createWorkflowAction} hidden={{ sandboxId: sandbox.id }} submitLabel="Create workflow" pendingLabel="Creating…" variant="primary">
            <div className="grid gap-3 md:grid-cols-2">
              <Field label="Workflow name" htmlFor="new-wf-name">
                <Input id="new-wf-name" name="name" required placeholder="Closeout Document Review" />
              </Field>
              <Field label="Description" htmlFor="new-wf-description">
                <Input id="new-wf-description" name="description" placeholder="What the workflow is for" />
              </Field>
            </div>
            <CheckboxGrid
              legend="Initiator roles"
              name="initiatorRoles"
              options={roleOptions(model)}
              columns={4}
              hint="Leave unchecked to let any project member start a review."
            />
            <div className="grid gap-3 sm:grid-cols-4">
              <Field label="First step name" htmlFor="new-wf-step" className="sm:col-span-2">
                <Input id="new-wf-step" name="stepName" required placeholder="Document controller review" />
              </Field>
              <Field label="Type" htmlFor="new-wf-type">
                <StepTypeSelect id="new-wf-type" />
              </Field>
              <Field label="Days allowed" htmlFor="new-wf-days" hint="1–99">
                <Input id="new-wf-days" name="days" type="number" min={1} max={99} placeholder="5" />
              </Field>
            </div>
            <CheckboxGrid legend="First step role candidates" name="candidateRoles" options={roleOptions(model)} columns={4} />
            <CheckboxGrid legend="First step company candidates" name="candidateCompanies" options={companyOptions(model)} columns={4} />
          </ActionForm>
        )}
      </Card>
    </div>
  );
}
