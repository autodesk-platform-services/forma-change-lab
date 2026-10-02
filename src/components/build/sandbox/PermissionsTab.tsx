import { setPermissionAction } from "@/app/sandboxes/[id]/actions";
import { EditablePermissionMatrix } from "@/components/PermissionMatrix";
import { Callout, Card, Pill } from "@/components/ui";
import { NotCaptured, hasDomain } from "../ModelViews";
import type { WorkbenchData } from "./shared";

export function PermissionsTab({ sandbox, baseline, changes, editable }: WorkbenchData) {
  const model = sandbox.working;
  if (!hasDomain(model, "permissions")) {
    return <NotCaptured domain="permissions" where="this sandbox">Create a new sandbox with Folder permissions selected to edit them.</NotCaptured>;
  }
  const permissionChanges = changes.filter((change) => change.entity === "permission").length;
  return (
    <Card
      title="Folder permissions"
      subtitle="Choose a level in any cell to set it explicitly on that folder; “—” removes the explicit grant. Each cell is saved as one edit."
      action={<Pill tone={permissionChanges ? "warn" : "default"}>{permissionChanges} permission change{permissionChanges === 1 ? "" : "s"} vs baseline</Pill>}
    >
      <div className="space-y-3">
        <Callout tone="info">
          Bold is set explicitly on the folder — that is what deploys. Gray is inherited from a parent folder: Forma inherits downward, so a subfolder can
          add access but never take it away. Teal cells were added, gold changed and red removed compared with “{baseline.label}”.
        </Callout>
        <EditablePermissionMatrix
          folders={model.folders}
          permissions={model.permissions}
          before={baseline.model.permissions}
          onSetLevel={setPermissionAction}
          hidden={{ sandboxId: sandbox.id }}
          roles={model.roles}
          companies={model.companies}
          disabled={!editable}
          caption={`Folder permissions in ${sandbox.name}`}
        />
      </div>
    </Card>
  );
}
