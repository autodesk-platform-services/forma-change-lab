import "server-only";

import type { Change, ChangeEntity, ChangeSupport, FolderPermission, Member } from "../../model/types";

/**
 * How the live hub can apply each kind of change, and why.
 *
 * The levels follow docs/APS-ENDPOINTS.md and docs/LIMITATIONS.md:
 * - api: a documented write endpoint Change Lab uses, verified by read-back.
 * - needs_validation: an endpoint exists, but its behaviour for this case has
 *   not been proven on a sandbox project yet (beta endpoints, merge-vs-replace
 *   semantics, undocumented errors). Change Lab still attempts the write.
 * - manual: no write API (or one Change Lab refuses to use, like folder and
 *   location deletes). Listed as a manual step and still verified.
 */

export type SupportNote = {
  entity: ChangeEntity;
  /** "any" applies to every op of the entity not listed separately. */
  op: Change["op"] | "any";
  /** Narrower case, shown as a qualifier ("Everyone group", "removes a role"). */
  when?: string;
  support: ChangeSupport;
  /** What Change Lab does, or why it can't. */
  summary: string;
  /** Where an administrator makes the change by hand. */
  manualStep?: string;
  /** Public documentation or implementation reference. */
  source: string;
};

export const SUPPORT_NOTES: SupportNote[] = [
  {
    entity: "permission",
    op: "add",
    support: "api",
    summary:
      "Docs permissions batch-create on the folder (batch-update when the subject already has an explicit row; " +
      "for a subject that only inherits there: batch-update, falling back to batch-create). Writes are grouped per folder, parents first.",
    source: "docs/APS-ENDPOINTS.md · docs/LIMITATIONS.md",
  },
  {
    entity: "permission",
    op: "modify",
    support: "api",
    summary: "Docs permissions batch-update with the complete new action set (batch-update replaces, it does not merge).",
    source: "docs/APS-ENDPOINTS.md · docs/LIMITATIONS.md",
  },
  {
    entity: "permission",
    op: "remove",
    support: "api",
    summary:
      "Docs permissions batch-delete for the subject on that folder. Inherited, role, company and Everyone grants still apply. " +
      "Project administrators are never written.",
    source: "docs/APS-ENDPOINTS.md · docs/LIMITATIONS.md",
  },
  {
    entity: "permission",
    op: "any",
    when: "Everyone (GROUP)",
    support: "manual",
    summary:
      "GROUP subjects appear on read but are not a documented write subject type; the research says to treat Everyone as read-only until validated.",
    manualStep: "Files > select the folder > Permissions > Everyone",
    source: "docs/APS-ENDPOINTS.md · docs/LIMITATIONS.md",
  },
  {
    entity: "folder",
    op: "add",
    support: "api",
    summary:
      "Data Management POST folders (JSON:API, folders:autodesk.bim360:Folder) under the resolved parent. The new folder inherits the parent's permissions.",
    source: "docs/APS-ENDPOINTS.md · docs/LIMITATIONS.md",
  },
  {
    entity: "folder",
    op: "remove",
    support: "manual",
    summary:
      "Change Lab never deletes or hides folders. Data Management can only soft-delete (hidden: true), and a deleted folder keeps its name reserved.",
    manualStep: "Files > select the folder > More > Delete",
    source: "docs/APS-ENDPOINTS.md · docs/LIMITATIONS.md",
  },
  {
    entity: "folder",
    op: "modify",
    support: "manual",
    summary: "Folders have no compared fields; a rename is diffed as remove + add. Change Lab does not PATCH folders.",
    manualStep: "Files > select the folder > More > Rename",
    source: "ARCHITECTURE.md entity table",
  },
  {
    entity: "member",
    op: "add",
    support: "api",
    summary:
      "Hub Admin POST projects/:id/users by email, with company, roles and products (Insight always included; administrative emails suppressed).",
    source: "docs/APS-ENDPOINTS.md · docs/LIMITATIONS.md",
  },
  {
    entity: "member",
    op: "modify",
    support: "api",
    summary: "Hub Admin PATCH projects/:id/users/:userId with the fields that differ, then read back.",
    source: "docs/APS-ENDPOINTS.md · docs/LIMITATIONS.md",
  },
  {
    entity: "member",
    op: "modify",
    when: "removes a role",
    support: "needs_validation",
    summary:
      "The documented tutorial suggests PATCH MERGES roleIds instead of replacing them. Change Lab sends the full desired role list and reads the user back; " +
      "if Autodesk kept a role, the change is reported as a manual step.",
    manualStep: "Project Admin > Members > select the member > Role",
    source: "docs/APS-ENDPOINTS.md · docs/LIMITATIONS.md",
  },
  {
    entity: "member",
    op: "remove",
    support: "api",
    summary: "Hub Admin DELETE projects/:id/users/:userId. Change Lab never removes the signed-in user.",
    source: "docs/APS-ENDPOINTS.md · docs/LIMITATIONS.md",
  },
  {
    entity: "reviewWorkflow",
    op: "add",
    support: "api",
    summary:
      "Reviews POST workflows with candidates resolved to the target project's ids. Irreversible through APS: undoing it means deactivating it in the UI.",
    source: "docs/APS-ENDPOINTS.md · docs/LIMITATIONS.md",
  },
  {
    entity: "reviewWorkflow",
    op: "modify",
    support: "manual",
    summary: "The Reviews API is create-only: there is no PATCH, PUT or DELETE for workflows.",
    manualStep: "Reviews > Settings > Approval workflows > select the workflow > Edit",
    source: "docs/APS-ENDPOINTS.md · docs/LIMITATIONS.md",
  },
  {
    entity: "reviewWorkflow",
    op: "remove",
    support: "manual",
    summary: "Workflows can't be deleted or deactivated through APS; a finalized workflow can only be deactivated in the UI.",
    manualStep: "Reviews > Settings > Approval workflows > select the workflow > Deactivate",
    source: "docs/APS-ENDPOINTS.md · docs/LIMITATIONS.md",
  },
  {
    entity: "submittalManager",
    op: "add",
    support: "needs_validation",
    summary:
      "Submittals POST settings/mappings (beta, May 2026). Needs Submittals Admin on the project; duplicate handling is undocumented, so Change Lab checks first.",
    source: "docs/APS-ENDPOINTS.md · docs/LIMITATIONS.md",
  },
  {
    entity: "submittalManager",
    op: "remove",
    support: "needs_validation",
    summary:
      "Submittals DELETE settings/mappings/:id (beta). Blocked while the role, company or user is the manager on any submittal item.",
    source: "docs/APS-ENDPOINTS.md · docs/LIMITATIONS.md",
  },
  {
    entity: "submittalManager",
    op: "modify",
    support: "manual",
    summary: "Mappings have no PATCH; a change is a remove plus an add.",
    manualStep: "Submittals > Settings > Permissions",
    source: "docs/APS-ENDPOINTS.md · docs/LIMITATIONS.md",
  },
  {
    entity: "submittalItemType",
    op: "any",
    support: "manual",
    summary: "Item types can't be created or edited through APS.",
    manualStep: "Submittals > Settings > Item types",
    source: "docs/APS-ENDPOINTS.md · docs/LIMITATIONS.md",
  },
  {
    entity: "submittalSettings",
    op: "any",
    support: "manual",
    summary:
      "Numbering, defaults and responses are UI-only, apart from the custom-identifier sequence type, which is a one-way change (Global → Spec) Change Lab never makes.",
    manualStep: "Submittals > Settings",
    source: "docs/APS-ENDPOINTS.md · docs/LIMITATIONS.md",
  },
  {
    entity: "formTemplate",
    op: "any",
    support: "manual",
    summary: "The Forms API does not support creating or updating templates.",
    manualStep: "Forms > Templates",
    source: "docs/APS-ENDPOINTS.md · docs/LIMITATIONS.md",
  },
  {
    entity: "assetCategory",
    op: "add",
    support: "needs_validation",
    summary: "Assets POST categories under the resolved parent category (create only).",
    source: "docs/APS-ENDPOINTS.md · docs/LIMITATIONS.md",
  },
  {
    entity: "assetCategory",
    op: "any",
    support: "manual",
    summary: "Assets has no PATCH or DELETE for categories.",
    manualStep: "Assets > Settings > Categories",
    source: "docs/APS-ENDPOINTS.md · docs/LIMITATIONS.md",
  },
  {
    entity: "assetStatusSet",
    op: "add",
    support: "needs_validation",
    summary: "Assets POST status-step-sets with its statuses, in order (create only).",
    source: "docs/APS-ENDPOINTS.md · docs/LIMITATIONS.md",
  },
  {
    entity: "assetStatusSet",
    op: "any",
    support: "manual",
    summary: "Status sets and statuses have no PATCH or DELETE.",
    manualStep: "Assets > Settings > Status sets",
    source: "docs/APS-ENDPOINTS.md · docs/LIMITATIONS.md",
  },
  {
    entity: "assetCustomAttribute",
    op: "add",
    support: "needs_validation",
    summary: "Assets POST custom-attributes (data type is fixed at creation).",
    source: "docs/APS-ENDPOINTS.md · docs/LIMITATIONS.md",
  },
  {
    entity: "assetCustomAttribute",
    op: "any",
    support: "manual",
    summary: "Change Lab only creates asset attributes; there is no delete, and the data type can't change.",
    manualStep: "Assets > Settings > Custom attributes",
    source: "docs/APS-ENDPOINTS.md · docs/LIMITATIONS.md",
  },
  {
    entity: "location",
    op: "add",
    support: "needs_validation",
    summary: "Locations POST an Area node under the resolved parent, after its last sibling.",
    source: "docs/APS-ENDPOINTS.md · docs/LIMITATIONS.md",
  },
  {
    entity: "location",
    op: "any",
    support: "manual",
    summary:
      "Nodes can't be moved or reordered, and DELETE cascades and unlinks issues, assets and forms, so Change Lab never deletes locations.",
    manualStep: "Project Admin > Locations",
    source: "docs/APS-ENDPOINTS.md · docs/LIMITATIONS.md",
  },
  {
    entity: "issueType",
    op: "any",
    support: "manual",
    summary: "There are no Issues configuration write endpoints.",
    manualStep: "Issues > Settings > Categories and types",
    source: "docs/APS-ENDPOINTS.md · docs/LIMITATIONS.md",
  },
  {
    entity: "issueCustomAttribute",
    op: "any",
    support: "manual",
    summary: "There are no Issues configuration write endpoints.",
    manualStep: "Issues > Settings > Custom fields",
    source: "docs/APS-ENDPOINTS.md · docs/LIMITATIONS.md",
  },
  {
    entity: "issueRootCauses",
    op: "any",
    support: "manual",
    summary: "There are no Issues configuration write endpoints.",
    manualStep: "Issues > Settings > Root causes",
    source: "docs/APS-ENDPOINTS.md · docs/LIMITATIONS.md",
  },
  {
    entity: "classificationSystem",
    op: "any",
    support: "manual",
    summary: "Change Lab captures classification systems but does not write them (legacy systems are deprecated; new trees are whole-tree imports).",
    manualStep: "Takeoff > Settings > Classifications",
    source: "docs/APS-ENDPOINTS.md · docs/LIMITATIONS.md",
  },
  {
    entity: "dataSchema",
    op: "any",
    support: "manual",
    summary: "Downstream data schemas are not a Forma setting.",
    manualStep: "Update the consuming report, semantic model or Data Connector extract",
    source: "docs/APS-ENDPOINTS.md · docs/LIMITATIONS.md",
  },
  {
    entity: "project",
    op: "any",
    support: "manual",
    summary: "Forma has no project PATCH (only the project image).",
    manualStep: "Hub Admin > Projects > select the project",
    source: "docs/APS-ENDPOINTS.md · docs/LIMITATIONS.md",
  },
  {
    entity: "company",
    op: "any",
    support: "manual",
    summary: "Companies join a project with their first member; hub company writes are app-only and out of scope.",
    manualStep: "Project Admin > Companies",
    source: "docs/APS-ENDPOINTS.md · docs/LIMITATIONS.md",
  },
  {
    entity: "role",
    op: "any",
    support: "manual",
    summary: "Roles are hub-level and there is no role catalog API.",
    manualStep: "Hub Admin > Roles",
    source: "docs/APS-ENDPOINTS.md · docs/LIMITATIONS.md",
  },
];

function entityOf<T>(change: Change): T | null {
  const value = (change.after ?? change.before) as T | null;
  return value && typeof value === "object" ? value : null;
}

function isGroupPermission(change: Change): boolean {
  return entityOf<FolderPermission>(change)?.subjectType === "GROUP" || change.key.split("|")[1] === "GROUP";
}

/** True when a member modify takes away at least one role. */
export function removesRoles(change: Change): boolean {
  if (change.entity !== "member" || change.op !== "modify") return false;
  const before = new Set((change.before as Member | null)?.roleKeys ?? []);
  const after = new Set((change.after as Member | null)?.roleKeys ?? []);
  return [...before].some((role) => !after.has(role));
}

/** The note that explains how `change` is applied on the live hub. */
export function supportNoteFor(change: Change): SupportNote {
  const notes = SUPPORT_NOTES.filter((note) => note.entity === change.entity);
  if (change.entity === "permission" && isGroupPermission(change)) {
    return notes.find((note) => note.when === "Everyone (GROUP)") as SupportNote;
  }
  if (removesRoles(change)) return notes.find((note) => note.when === "removes a role") as SupportNote;
  const exact = notes.find((note) => note.op === change.op && !note.when);
  if (exact) return exact;
  const fallback = notes.find((note) => note.op === "any" && !note.when);
  return (
    fallback ?? {
      entity: change.entity,
      op: "any",
      support: "manual",
      summary: "Change Lab has no live write for this change.",
      source: "—",
    }
  );
}

/** Live support level for a change (HubSource.supportFor). */
export function supportFor(change: Change): ChangeSupport {
  return supportNoteFor(change).support;
}

/** "Apply in Forma: …" text for a change Change Lab reports as manual. */
export function manualInstruction(change: Change): string {
  const note = supportNoteFor(change);
  const where = note.manualStep ? `Apply in Forma: ${note.manualStep}.` : "Apply in Forma by hand.";
  return `${where} ${note.summary}`;
}
