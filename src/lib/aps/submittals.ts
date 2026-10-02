import "server-only";

import { bareId, collectOffset, type ApsClient } from "./admin";

/**
 * Forma Submittals (construction/submittals/v2) project configuration.
 *
 * Every endpoint needs user context (3-legged or SSA); app-only credentials
 * are insufficient. Manager mappings are the only configuration Change Lab
 * writes: POST and DELETE settings/mappings are beta (2026-05-15) and need the
 * caller to hold Submittals Admin ("4"). Item types, responses, review
 * templates and default values have no write API. The custom-identifier
 * sequence type is writable but one-way (Global → Spec), so Change Lab never
 * changes it. See docs/APS-ENDPOINTS.md and docs/LIMITATIONS.md. Not available on BIM 360.
 */

export type SubmittalMapping = {
  /** mappingId, used by DELETE. Not stable across delete + recreate. */
  id: string;
  /** "1" user · "2" company · "3" role */
  userType?: string;
  /** User: Autodesk id. Company / role: member-group id. */
  autodeskId?: string;
  /** Older examples carry only this; read `autodeskId ?? oxygenId`. */
  oxygenId?: string;
  /** "1" (manager) is the only value. */
  submittalsRole?: string;
};

export type SubmittalItemTypeRaw = { id: string; value?: string; isActive?: boolean; isInUse?: boolean };

export type SubmittalResponseRaw = {
  id: string;
  value?: string;
  /** "1" Approved · "2" Revise and submit · "3" Rejected */
  categoryId?: string;
  isActive?: boolean;
};

export type SubmittalMetadata = {
  /** "1" Global sequence · "2" Spec sequence */
  customIdentifierSequenceType?: string;
  isManagerMappingDefined?: boolean;
  itemTypes?: SubmittalItemTypeRaw[];
  responses?: SubmittalResponseRaw[];
  defaultValues?: {
    manager?: string;
    reviewTime?: number;
    watchers?: Array<{ id?: string; userType?: string }>;
  };
};

export type SubmittalsMe = {
  /** The caller's Autodesk id. */
  id?: string;
  /** "1" Manager · "2" User · "4" Admin */
  roles?: string[];
  permittedActions?: Array<{ id?: string }>;
};

/** Submittals' userType for each Change Lab subject type. */
export const SUBMITTAL_USER_TYPES = { USER: "1", COMPANY: "2", ROLE: "3" } as const;

function base(projectId: string): string {
  return `/construction/submittals/v2/projects/${encodeURIComponent(bareId(projectId))}`;
}

export const submittalsPaths = {
  mappings: (projectId: string) => `${base(projectId)}/settings/mappings`,
  mapping: (projectId: string, mappingId: string) =>
    `${base(projectId)}/settings/mappings/${encodeURIComponent(mappingId)}`,
  itemTypes: (projectId: string) => `${base(projectId)}/item-types`,
  metadata: (projectId: string) => `${base(projectId)}/metadata`,
  me: (projectId: string) => `${base(projectId)}/users/me`,
  items: (projectId: string) => `${base(projectId)}/items`,
};

/** Documented page size range is 1–50; the tutorials' limit=200 contradicts it. */
const PAGE = 50;

export async function listManagerMappings(
  client: ApsClient,
  projectId: string,
  autodeskIds?: string[],
): Promise<SubmittalMapping[]> {
  return collectOffset<SubmittalMapping>(client, "submittals", submittalsPaths.mappings(projectId), {
    limit: PAGE,
    searchParams: autodeskIds?.length ? { "filter[autodeskId]": autodeskIds.join(",") } : undefined,
  });
}

/** 201 with the mapping. Duplicate behaviour is undocumented, so callers check first. */
export async function createManagerMapping(
  client: ApsClient,
  projectId: string,
  body: { userType: string; autodeskId: string; submittalsRole: "1" },
): Promise<SubmittalMapping> {
  return client.request<SubmittalMapping>("submittals", submittalsPaths.mappings(projectId), { method: "POST", body });
}

/** 204. Blocked while the mapped entity is the manager on any submittal item. */
export async function deleteManagerMapping(client: ApsClient, projectId: string, mappingId: string): Promise<void> {
  await client.request<void>("submittals", submittalsPaths.mapping(projectId, mappingId), { method: "DELETE" });
}

export async function listSubmittalItemTypes(client: ApsClient, projectId: string): Promise<SubmittalItemTypeRaw[]> {
  return collectOffset<SubmittalItemTypeRaw>(client, "submittals", submittalsPaths.itemTypes(projectId), { limit: PAGE });
}

export async function getSubmittalMetadata(client: ApsClient, projectId: string): Promise<SubmittalMetadata> {
  return (await client.request<SubmittalMetadata>("submittals", submittalsPaths.metadata(projectId))) ?? {};
}

/** The caller's own Submittals roles and permitted actions (pre-flight for writes). */
export async function getSubmittalsMe(client: ApsClient, projectId: string): Promise<SubmittalsMe> {
  return (await client.request<SubmittalsMe>("submittals", submittalsPaths.me(projectId))) ?? {};
}

/**
 * How many (visible) items name this entity as manager. Void items are hidden
 * by default and drafts are visible to managers only, so 0 here does not prove
 * the DELETE will succeed; Autodesk's own check is authoritative.
 */
export async function countItemsManagedBy(
  client: ApsClient,
  projectId: string,
  autodeskId: string,
  userType: string,
): Promise<number> {
  const body = await client.request<{ results?: unknown[]; pagination?: { totalResults?: number } }>(
    "submittals",
    submittalsPaths.items(projectId),
    { searchParams: { "filter[manager]": autodeskId, "filter[managerType]": userType, limit: 1 } },
  );
  return body?.pagination?.totalResults ?? body?.results?.length ?? 0;
}
