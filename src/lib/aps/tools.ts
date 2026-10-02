import "server-only";

import { bareId, collectCursor, collectOffset, type ApsClient } from "./admin";

/**
 * Project tool configuration: Forms, Assets, Locations, Issues, Takeoff (and
 * the Classifications tree names Takeoff points at).
 *
 * Every endpoint here is "User context required" (3-legged or SSA); app-only
 * credentials are insufficient. Reads are filtered by the user's own
 * permissions, so capture should run as a project administrator.
 *
 * Writes are limited to the creates documented in docs/APS-ENDPOINTS.md and Change Lab
 * uses: Assets categories, status sets and custom attributes, and Locations
 * Area nodes. Forms templates and Issues configuration have no write API at
 * all. Locations DELETE exists but cascades and unlinks every referencing
 * object, so Change Lab never calls it. See docs/LIMITATIONS.md.
 */

function project(projectId: string): string {
  return encodeURIComponent(bareId(projectId));
}

// ---------------------------------------------------------------------------
// Forms
// ---------------------------------------------------------------------------

export type FormTemplateRaw = {
  id: string;
  name?: string;
  /** active | inactive (archived) | deleted */
  status?: string;
  templateType?: string;
};

export const formsPaths = {
  templates: (projectId: string) => `/construction/forms/v1/projects/${project(projectId)}/form-templates`,
};

/** Results are under `data`, not `results` (docs/APS-ENDPOINTS.md §5.4.2). */
export async function listFormTemplates(client: ApsClient, projectId: string): Promise<FormTemplateRaw[]> {
  return collectOffset<FormTemplateRaw>(client, "forms", formsPaths.templates(projectId), { limit: 200, key: "data" });
}

// ---------------------------------------------------------------------------
// Assets (settings are v1; only asset records are v2)
// ---------------------------------------------------------------------------

export type AssetCategoryRaw = {
  /** Numeric string, unique within the project only. */
  id: string;
  name?: string;
  parentId?: string | null;
  isRoot?: boolean;
  isActive?: boolean;
};

export type StatusStepSetRaw = {
  id: string;
  name?: string;
  isActive?: boolean;
  isDefault?: boolean;
  values?: Array<{ id?: string; label?: string; sortOrder?: number; isActive?: boolean }>;
};

export type AssetCustomAttributeRaw = {
  id: string;
  name?: string;
  displayName?: string;
  dataType?: string;
  enumValues?: string[];
  requiredOnIngress?: boolean;
  isActive?: boolean;
};

const ASSETS = (projectId: string) => `/construction/assets/v1/projects/${project(projectId)}`;

export const assetsPaths = {
  categories: (projectId: string) => `${ASSETS(projectId)}/categories`,
  statusStepSets: (projectId: string) => `${ASSETS(projectId)}/status-step-sets`,
  customAttributes: (projectId: string) => `${ASSETS(projectId)}/custom-attributes`,
};

/**
 * The whole category tree in one response (no paging; the pagination fields
 * are "for API consistency"). No isActive filter: with one, a full tree "is not
 * guaranteed".
 */
export async function listAssetCategories(client: ApsClient, projectId: string): Promise<AssetCategoryRaw[]> {
  const body = await client.request<{ results?: AssetCategoryRaw[] }>("assets.read", assetsPaths.categories(projectId));
  return body?.results ?? [];
}

export async function listStatusStepSets(client: ApsClient, projectId: string): Promise<StatusStepSetRaw[]> {
  return collectCursor<StatusStepSetRaw>(client, "assets.read", assetsPaths.statusStepSets(projectId), { limit: 200 });
}

export async function listAssetCustomAttributes(client: ApsClient, projectId: string): Promise<AssetCustomAttributeRaw[]> {
  return collectCursor<AssetCustomAttributeRaw>(client, "assets.read", assetsPaths.customAttributes(projectId), {
    limit: 200,
  });
}

/** Create-only: there is no PATCH or DELETE for categories. Names are unique among siblings. */
export async function createAssetCategory(
  client: ApsClient,
  projectId: string,
  body: { name: string; parentId: string; description?: string },
): Promise<AssetCategoryRaw> {
  return client.request<AssetCategoryRaw>("assets.write", assetsPaths.categories(projectId), { method: "POST", body });
}

/** Create-only. `name` ≤100 and unique; status labels unique (case-insensitive) within the set. */
export async function createStatusStepSet(
  client: ApsClient,
  projectId: string,
  body: { name: string; description?: string; values: Array<{ label: string; description?: string; color?: string }> },
): Promise<StatusStepSetRaw> {
  return client.request<StatusStepSetRaw>("assets.write", assetsPaths.statusStepSets(projectId), { method: "POST", body });
}

/** The data types Assets accepts; `dataType` cannot change after creation. */
export const ASSET_ATTRIBUTE_TYPES = ["boolean", "text", "numeric", "date", "select", "multi_select"] as const;

export async function createAssetCustomAttribute(
  client: ApsClient,
  projectId: string,
  body: { displayName: string; dataType: string; enumValues?: string[]; requiredOnIngress?: boolean; description?: string },
): Promise<AssetCustomAttributeRaw> {
  return client.request<AssetCustomAttributeRaw>("assets.write", assetsPaths.customAttributes(projectId), {
    method: "POST",
    body,
  });
}

// ---------------------------------------------------------------------------
// Locations (one tree per project, id "default")
// ---------------------------------------------------------------------------

export type LocationNodeRaw = {
  id: string;
  parentId?: string | null;
  /** Root | Level | Area. Only Area can be created. */
  type?: string;
  name?: string;
  barcode?: string | null;
  order?: number;
};

export const locationsPaths = {
  nodes: (projectId: string) => `/construction/locations/v2/projects/${project(projectId)}/trees/default/nodes`,
};

/** Flat node list (limit up to 10000). The documented nextUrl is relative and wrong, so offsets are ours. */
export async function listLocationNodes(client: ApsClient, projectId: string): Promise<LocationNodeRaw[]> {
  return collectOffset<LocationNodeRaw>(client, "locations", locationsPaths.nodes(projectId), {
    limit: 10000,
    regional: true,
  });
}

/**
 * POST an Area node. Position comes from the query: insert after the last
 * existing sibling so capture order is kept; omit both for a first child.
 * Order cannot be changed after creation.
 */
export async function createLocationNode(
  client: ApsClient,
  projectId: string,
  body: { parentId: string; name: string; type: "Area" },
  after?: string,
): Promise<LocationNodeRaw> {
  return client.request<LocationNodeRaw>("locations", locationsPaths.nodes(projectId), {
    method: "POST",
    regional: true,
    body,
    searchParams: after ? { targetNodeId: after, insertOption: "After" } : undefined,
  });
}

// ---------------------------------------------------------------------------
// Issues configuration (read-only: "We do not support endpoints that configure
// issue types or custom attributes")
// ---------------------------------------------------------------------------

export type IssueTypeRaw = {
  id: string;
  title?: string;
  isActive?: boolean;
  subtypes?: Array<{ id?: string; title?: string; isActive?: boolean }>;
};

export type IssueAttributeDefinitionRaw = {
  id: string;
  title?: string;
  dataType?: string;
  deletedAt?: string | null;
  metadata?: { list?: { options?: Array<{ id?: string; value?: string }> }; [key: string]: unknown };
  [key: string]: unknown;
};

export type RootCauseCategoryRaw = {
  id: string;
  title?: string;
  isActive?: boolean;
  rootCauses?: Array<{ id?: string; title?: string; isActive?: boolean }>;
};

const ISSUES = (projectId: string) => `/construction/issues/v1/projects/${project(projectId)}`;

export const issuesPaths = {
  types: (projectId: string) => `${ISSUES(projectId)}/issue-types`,
  attributeDefinitions: (projectId: string) => `${ISSUES(projectId)}/issue-attribute-definitions`,
  rootCauseCategories: (projectId: string) => `${ISSUES(projectId)}/issue-root-cause-categories`,
};

/** Issues documents `x-ads-region`, not `Region`. */
function issuesHeaders(client: ApsClient): Record<string, string> | undefined {
  return client.credentials.region ? { "x-ads-region": client.credentials.region } : undefined;
}

/** UI "Categories" are API types; UI "Types" are API subtypes (only with include=subtypes). */
export async function listIssueTypes(client: ApsClient, projectId: string): Promise<IssueTypeRaw[]> {
  return collectOffset<IssueTypeRaw>(client, "issues", issuesPaths.types(projectId), {
    limit: 100,
    headers: issuesHeaders(client),
    searchParams: { include: "subtypes" },
  });
}

export async function listIssueAttributeDefinitions(
  client: ApsClient,
  projectId: string,
): Promise<IssueAttributeDefinitionRaw[]> {
  return collectOffset<IssueAttributeDefinitionRaw>(client, "issues", issuesPaths.attributeDefinitions(projectId), {
    limit: 200,
    headers: issuesHeaders(client),
  });
}

export async function listRootCauseCategories(client: ApsClient, projectId: string): Promise<RootCauseCategoryRaw[]> {
  return collectOffset<RootCauseCategoryRaw>(client, "issues", issuesPaths.rootCauseCategories(projectId), {
    limit: 100,
    headers: issuesHeaders(client),
    searchParams: { include: "rootcauses" },
  });
}

// ---------------------------------------------------------------------------
// Takeoff + Classifications (read-only here)
// ---------------------------------------------------------------------------

export type LegacyClassificationSystemRaw = { id: string; name?: string; type?: string };
export type AssignedStructureRaw = { structureId: string; createdAt?: string };
export type ClassificationTreeRaw = { id: string; name?: string; description?: string };

const TAKEOFF = (projectId: string) => `/construction/takeoff/v1/projects/${project(projectId)}`;

export const takeoffPaths = {
  classificationSystems: (projectId: string) => `${TAKEOFF(projectId)}/classification-systems`,
  assignedStructures: (projectId: string) => `${TAKEOFF(projectId)}/assigned-structures`,
  classificationTree: (projectId: string, treeId: string) =>
    `/construction/classifications/v1/projects/${project(projectId)}/trees/${encodeURIComponent(treeId)}`,
};

/**
 * Legacy (deprecated) classification systems. Returns 409 once the project has
 * migrated to Forma Classifications (rollout from 2026-09-01); callers treat
 * that 409 as "use assigned structures instead".
 */
export async function listLegacyClassificationSystems(
  client: ApsClient,
  projectId: string,
): Promise<LegacyClassificationSystemRaw[]> {
  return collectOffset<LegacyClassificationSystemRaw>(client, "takeoff.read", takeoffPaths.classificationSystems(projectId), {
    limit: 200,
    regional: true,
  });
}

/** Classification trees assigned to Takeoff on migrated projects (max 5). */
export async function listAssignedStructures(client: ApsClient, projectId: string): Promise<AssignedStructureRaw[]> {
  return collectOffset<AssignedStructureRaw>(client, "takeoff.read", takeoffPaths.assignedStructures(projectId), {
    limit: 5,
    regional: true,
  });
}

export async function getClassificationTree(
  client: ApsClient,
  projectId: string,
  treeId: string,
): Promise<ClassificationTreeRaw> {
  return client.request<ClassificationTreeRaw>("classifications.read", takeoffPaths.classificationTree(projectId, treeId), {
    regional: true,
  });
}
