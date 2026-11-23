import { addFolderAction, removeFolderAction, renameFolderAction } from "@/app/sandboxes/[id]/actions";
import { ActionForm } from "@/components/ConfirmAction";
import { folderTree } from "@/components/status";
import { Callout, Card, Field, Input, Select } from "@/components/ui";
import { FolderTreeTable, NotCaptured, hasDomain } from "../ModelViews";
import { ReadOnlyNote, type WorkbenchData } from "./shared";

export function FoldersTab({ sandbox, baseline, editable }: WorkbenchData) {
  const model = sandbox.working;
  if (!hasDomain(model, "folders")) {
    return <NotCaptured domain="folders" where="this sandbox">Create a new sandbox with Folder structure selected to edit folders.</NotCaptured>;
  }
  const tree = folderTree(model.folders);
  const nonRoots = tree.filter(({ folder }) => folder.parentKey !== null);
  const option = ({ folder, depth }: { folder: { key: string; path: string; name: string }; depth: number }) => (
    <option key={folder.key} value={folder.path}>
      {`${"\u00a0\u00a0".repeat(depth)}${depth ? "└ " : ""}${folder.name}`}
    </option>
  );

  return (
    <div className="grid gap-4 xl:grid-cols-3">
      <Card
        className="xl:col-span-2"
        title="Folder structure"
        subtitle={`${model.folders.length} folders. Added folders are teal; folders removed from “${baseline.label}” are struck through.`}
        flush
      >
        <FolderTreeTable folders={model.folders} permissions={model.permissions} baselineFolders={baseline.model.folders} />
      </Card>

      <div className="space-y-4">
        {!editable ? (
          <Card title="Edit folders">
            <ReadOnlyNote />
          </Card>
        ) : (
          <>
            <Card title="Add a subfolder" subtitle="New folders deploy through the API and are verified by reading the tree back.">
              <ActionForm action={addFolderAction} hidden={{ sandboxId: sandbox.id }} submitLabel="Add folder" pendingLabel="Adding…" variant="primary">
                <Field label="Parent folder" htmlFor="folder-parent">
                  <Select id="folder-parent" name="parentPath" required defaultValue="/Project Files">
                    {tree.map(option)}
                  </Select>
                </Field>
                <Field label="Folder name" htmlFor="folder-name" hint={"No / or \\ in the name. Siblings must have different names."}>
                  <Input id="folder-name" name="name" required placeholder="05 Closeout" />
                </Field>
              </ActionForm>
            </Card>

            <Card title="Rename a folder" subtitle="A rename reads as remove + add: the old path's permissions move to the new path.">
              <ActionForm action={renameFolderAction} hidden={{ sandboxId: sandbox.id }} submitLabel="Rename folder" pendingLabel="Renaming…">
                <Field label="Folder" htmlFor="rename-path">
                  <Select id="rename-path" name="path" required>
                    {nonRoots.map(option)}
                  </Select>
                </Field>
                <Field label="New name" htmlFor="rename-name">
                  <Input id="rename-name" name="name" required />
                </Field>
              </ActionForm>
            </Card>

            <Card title="Remove a folder" subtitle="Removes the folder, everything below it and their permissions from the model.">
              <Callout tone="warn" className="mb-3">
                Change Lab never deletes folders in Forma. A removed folder deploys as a manual step for an administrator, and is then verified.
              </Callout>
              <ActionForm action={removeFolderAction} hidden={{ sandboxId: sandbox.id }} submitLabel="Remove folder" pendingLabel="Removing…" variant="danger">
                <Field label="Folder" htmlFor="remove-path">
                  <Select id="remove-path" name="path" required defaultValue="">
                    <option value="" disabled>
                      Choose a folder…
                    </option>
                    {nonRoots.map(option)}
                  </Select>
                </Field>
              </ActionForm>
            </Card>
          </>
        )}
      </div>
    </div>
  );
}
