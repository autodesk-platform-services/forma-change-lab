import { setSubmittalManagersAction } from "@/app/sandboxes/[id]/actions";
import { ActionForm } from "@/components/ConfirmAction";
import { Callout, Card, Field, SupportBadge, Textarea } from "@/components/ui";
import { NotCaptured, SubmittalsView, hasDomain } from "../ModelViews";
import { CheckboxGrid, ReadOnlyNote, type WorkbenchData } from "./shared";

export function SubmittalsTab({ sandbox, baseline, changes, editable }: WorkbenchData) {
  const model = sandbox.working;
  if (!hasDomain(model, "submittals")) {
    return <NotCaptured domain="submittals" where="this sandbox">Create a new sandbox with Submittal settings selected to edit them.</NotCaptured>;
  }
  const mappings = model.submittals.managerMappings;
  const mapped = (type: string) => mappings.filter((mapping) => mapping.subjectType === type).map((mapping) => mapping.subjectKey);
  const baselineManagers = baseline.model.submittals.managerMappings;
  const managerChanges = changes.filter((change) => change.entity === "submittalManager");

  return (
    <div className="space-y-4">
      <SubmittalsView model={model} />
      <Card
        title="Submittal manager mappings"
        subtitle="Who administers Submittals on the project. The list you save replaces the current mappings."
        action={<SupportBadge support={managerChanges[0]?.support ?? "needs_validation"} />}
      >
        <div className="space-y-3">
          <Callout tone="warn">
            Manager-mapping writes need validation: APS has an endpoint, but its behaviour for this change is unconfirmed. Pilot it before a wide
            rollout. Baseline managers:{" "}
            {baselineManagers.length
              ? baselineManagers.map((mapping) => `${mapping.subjectName} (${mapping.subjectType.toLowerCase()})`).join(", ")
              : "none"}
            .
          </Callout>
          {managerChanges.length > 0 && (
            <ul className="list-disc space-y-0.5 pl-4 text-xs text-adsk-black">
              {managerChanges.map((change) => (
                <li key={change.id}>{change.label}</li>
              ))}
            </ul>
          )}
          {!editable ? (
            <ReadOnlyNote />
          ) : (
            <ActionForm action={setSubmittalManagersAction} hidden={{ sandboxId: sandbox.id }} submitLabel="Save manager mappings" pendingLabel="Saving…" variant="primary">
              <CheckboxGrid
                legend="Roles"
                name="managerRoles"
                columns={4}
                options={model.roles.map((role) => ({ value: role.key, label: role.name }))}
                checked={mapped("ROLE")}
              />
              <CheckboxGrid
                legend="Companies"
                name="managerCompanies"
                columns={4}
                options={model.companies.map((company) => ({ value: company.key, label: company.name }))}
                checked={mapped("COMPANY")}
              />
              <Field label="Users (one email per line)" htmlFor="manager-users" hint="Must be members of the sandbox. Prefer roles: user mappings break when people move.">
                <Textarea id="manager-users" name="managerUsers" rows={2} defaultValue={mapped("USER").join("\n")} />
              </Field>
            </ActionForm>
          )}
        </div>
      </Card>
    </div>
  );
}
