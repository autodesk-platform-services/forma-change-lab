import "server-only";

import type { PermissionAction } from "../model/permissions";
import { asArray, bareId, type ApsClient } from "./admin";

/**
 * Docs folder permissions (GA July 2026): one GET and three batch writes per
 * folder. Paths take the BARE project GUID and the URL-encoded folder URN;
 * bodies are bare JSON arrays with `Content-Type: application/json` (not the
 * JSON:API type DM uses). See docs/APS-ENDPOINTS.md.
 *
 * - batch-create: subjects with no explicit permission on the folder yet.
 * - batch-update: REPLACES a subject's explicit actions (send the full set).
 * - batch-delete: removes ALL of a subject's explicit actions on the folder;
 *   inherited, role, company and Everyone grants still apply. Project
 *   administrators can never be deleted.
 */

export type PermissionRow = {
  /** USER: project user id · ROLE: industry role id · COMPANY: company id · GROUP: project id. */
  subjectId?: string;
  /** USER: Autodesk id · ROLE / COMPANY / GROUP: member-group id. */
  autodeskId?: string;
  name?: string;
  /** USER rows only. */
  email?: string;
  /** USER rows only: PROJECT_ADMIN | PROJECT_MEMBER. */
  userType?: string;
  /** USER | ROLE | COMPANY, and the undocumented GROUP ("Everyone"). */
  subjectType?: string;
  subjectStatus?: string;
  /** Set explicitly on this folder. Order is not stable. */
  actions?: string[];
  /** Inherited from an ancestor. May be absent: default to []. */
  inheritActions?: string[];
};

export type WritableSubjectType = "USER" | "ROLE" | "COMPANY";

export type PermissionWrite = {
  subjectId: string;
  /** Optional per the docs; echoed when known, as the research recommends. */
  autodeskId?: string;
  subjectType: WritableSubjectType;
  actions: PermissionAction[];
};

export type PermissionDelete = { subjectId: string; autodeskId?: string; subjectType: WritableSubjectType };

export type BatchKind = "create" | "update" | "delete";

export const permissionPaths = {
  permissions: (projectId: string, folderUrn: string) =>
    `/bim360/docs/v1/projects/${encodeURIComponent(bareId(projectId))}/folders/${encodeURIComponent(folderUrn)}/permissions`,
  batch: (projectId: string, folderUrn: string, kind: BatchKind) =>
    `${permissionPaths.permissions(projectId, folderUrn)}:batch-${kind}`,
};

/** GET returns a bare array, no envelope, no pagination. */
export async function getFolderPermissions(
  client: ApsClient,
  projectId: string,
  folderUrn: string,
): Promise<PermissionRow[]> {
  const body = await client.request<unknown>("permissions.read", permissionPaths.permissions(projectId, folderUrn));
  return asArray<PermissionRow>(body);
}

type BatchResponse = { results?: Array<{ subjectId?: string; subjectType?: string; actions?: string[] }> };

export async function batchCreatePermissions(
  client: ApsClient,
  projectId: string,
  folderUrn: string,
  items: PermissionWrite[],
): Promise<BatchResponse> {
  return (
    (await client.request<BatchResponse>("permissions.create", permissionPaths.batch(projectId, folderUrn, "create"), {
      method: "POST",
      body: items,
    })) ?? {}
  );
}

export async function batchUpdatePermissions(
  client: ApsClient,
  projectId: string,
  folderUrn: string,
  items: PermissionWrite[],
): Promise<BatchResponse> {
  return (
    (await client.request<BatchResponse>("permissions.update", permissionPaths.batch(projectId, folderUrn, "update"), {
      method: "POST",
      body: items,
    })) ?? {}
  );
}

/** 200 with no body (204 accepted too). */
export async function batchDeletePermissions(
  client: ApsClient,
  projectId: string,
  folderUrn: string,
  items: PermissionDelete[],
): Promise<void> {
  await client.request<void>("permissions.delete", permissionPaths.batch(projectId, folderUrn, "delete"), {
    method: "POST",
    body: items,
  });
}
