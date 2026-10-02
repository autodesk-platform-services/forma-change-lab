import { resetSandboxAction, revertChangeAction } from "@/app/sandboxes/[id]/actions";
import { ConfirmAction } from "@/components/ConfirmAction";
import { groupChanges } from "@/components/status";
import { Card, LinkButton, Pill, SupportLegend } from "@/components/ui";
import { ChangeNarrative, SupportBreakdown, changeHeading } from "../ChangeSummary";
import { RevertableChangeList } from "../RevertableChangeList";
import type { WorkbenchData } from "./shared";

export function ChangesTab({ sandbox, baseline, changes, editable }: WorkbenchData) {
  const groups = groupChanges(changes);
  return (
    <div className="space-y-4">
      <Card
        title={changeHeading(changes.length)}
        subtitle={`“${baseline.label}” → this sandbox's working model. Revert any change to restore that one entity to its baseline state.`}
        action={
          <>
            <LinkButton href={`/changes?source=sandbox:${sandbox.id}`} size="sm">
              Persona impact
            </LinkButton>
            <LinkButton href={`/sandboxes/${sandbox.id}?tab=tests`} size="sm" variant="primary">
              Run tests
            </LinkButton>
          </>
        }
      >
        {changes.length === 0 ? (
          <p className="text-xs text-adsk-gray">Nothing differs from the baseline yet.</p>
        ) : (
          <div className="space-y-3">
            <div className="flex flex-wrap gap-1.5">
              {groups.map((group) => (
                <Pill key={group.group}>
                  {group.group} · {group.changes.length}
                </Pill>
              ))}
            </div>
            <ChangeNarrative changes={changes} />
            <SupportBreakdown changes={changes} />
            <SupportLegend className="border-t border-adsk-offwhite pt-3" />
          </div>
        )}
      </Card>

      <RevertableChangeList changes={changes} sandboxId={sandbox.id} revertAction={revertChangeAction} disabled={!editable} />

      {editable && (sandbox.edits.length > 0 || changes.length > 0) && (
        <Card title="Reset sandbox" subtitle="Back to the baseline: the working model is replaced and the edit log cleared.">
          <ConfirmAction
            action={resetSandboxAction}
            phrase="reset"
            title={`Reset "${sandbox.name}"`}
            warning={
              <>
                Discards all {changes.length} change{changes.length === 1 ? "" : "s"} ({sandbox.edits.length} edit
                {sandbox.edits.length === 1 ? "" : "s"}) and clears the latest test run. Packages already drafted from this sandbox keep their copy
                of the changes.
              </>
            }
            submitLabel="Reset to baseline"
            pendingLabel="Resetting…"
            hidden={{ sandboxId: sandbox.id }}
          />
        </Card>
      )}
    </div>
  );
}
