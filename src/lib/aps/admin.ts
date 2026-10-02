import "server-only";

import { apsFetch, type ApsCredentials, type ApsFetchOptions } from "./client";
import { USERINFO_URL } from "./endpoints";

/**
 * Forma Hub Admin (construction/admin) and the legacy HQ endpoints Change Lab
 * needs for capture joins, plus the request plumbing every Change Lab APS
 * module shares.
 *
 * Endpoint behavior is summarized in docs/APS-ENDPOINTS.md. Every call is
 * made with the signed-in user's 3-legged token, so Autodesk enforces that
 * person's rights; nothing here holds or asks for an app-only token.
 */

// ---------------------------------------------------------------------------
// Request plumbing: counting and pacing
// ---------------------------------------------------------------------------

/**
 * Rate-limit groups, per the research. APS meters limits per client id and
 * per endpoint (or endpoint family), so pacing is process-wide: two captures
 * running at once share one budget, exactly as Autodesk sees them.
 */
export type RateGroup =
  | "admin.read"
  | "admin.write"
  | "hq"
  | "userinfo"
  | "dm.read"
  | "dm.folders.write"
  | "permissions.read"
  | "permissions.create"
  | "permissions.update"
  | "permissions.delete"
  | "reviews.read"
  | "reviews.write"
  | "submittals"
  | "forms"
  | "assets.read"
  | "assets.write"
  | "locations"
  | "issues"
  | "takeoff.read"
  | "classifications.read";

/** Requests per minute, with where the number comes from. */
export const RATE_LIMITS: Record<RateGroup, { rpm: number; source: string }> = {
  "admin.read": { rpm: 600, source: "docs/APS-ENDPOINTS.md §5: all construction/admin GETs" },
  "admin.write": { rpm: 100, source: "docs/APS-ENDPOINTS.md §5: all construction/admin writes" },
  hq: { rpm: 100, source: "docs/APS-ENDPOINTS.md §5: all hq endpoints" },
  userinfo: { rpm: 60, source: "undocumented; kept low (one call per sandbox creation)" },
  "dm.read": { rpm: 300, source: "docs/APS-ENDPOINTS.md §5.14: topFolders/contents" },
  "dm.folders.write": { rpm: 50, source: "docs/APS-ENDPOINTS.md §5.14: POST folders" },
  "permissions.read": { rpm: 100, source: "docs/APS-ENDPOINTS.md §5.14: GET permissions" },
  "permissions.create": { rpm: 50, source: "docs/APS-ENDPOINTS.md §5.14: batch-create" },
  "permissions.update": { rpm: 50, source: "docs/APS-ENDPOINTS.md §5.14: batch-update" },
  "permissions.delete": { rpm: 50, source: "docs/APS-ENDPOINTS.md §5.14: batch-delete" },
  "reviews.read": { rpm: 200, source: "docs/APS-ENDPOINTS.md §5: all Reviews GETs combined" },
  "reviews.write": { rpm: 100, source: "docs/APS-ENDPOINTS.md §5: all Reviews POSTs combined" },
  submittals: { rpm: 600, source: "docs/APS-ENDPOINTS.md §2: all Submittals endpoints" },
  forms: { rpm: 100, source: "docs/APS-ENDPOINTS.md §5.1: all Forms endpoints" },
  "assets.read": { rpm: 1000, source: "docs/APS-ENDPOINTS.md §5.1" },
  "assets.write": { rpm: 100, source: "docs/APS-ENDPOINTS.md §5.1" },
  locations: { rpm: 200, source: "docs/APS-ENDPOINTS.md §5.1: 200/min per user" },
  issues: { rpm: 500, source: "docs/APS-ENDPOINTS.md §5.1" },
  "takeoff.read": { rpm: 300, source: "docs/APS-ENDPOINTS.md §5.1" },
  "classifications.read": { rpm: 150, source: "docs/APS-ENDPOINTS.md §5.1: GET tree" },
};

const WINDOW_MS = 60_000;
/** Stay under the published limit: other tools may share the client id. */
const BUDGET_SHARE = 0.9;

const windows = new Map<RateGroup, { starts: number[]; last: number }>();
let pacingEnabled = true;

/**
 * Turns pacing on or off and forgets the request history. Tests switch it off
 * so a long suite never waits on a sliding window it filled itself.
 */
export function setApsPacing(enabled: boolean): void {
  pacingEnabled = enabled;
  windows.clear();
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Waits until a request in `group` may start: at most 90% of the published
 * per-minute limit in any 60-second window, and never faster than twice the
 * average rate, so a capture doesn't land a spike that trips a gateway's spike
 * arrest. apsFetch still retries reads on 429; writes are never retried, which
 * is why pacing them matters most.
 */
async function pace(group: RateGroup): Promise<void> {
  if (!pacingEnabled) return;
  const rpm = RATE_LIMITS[group].rpm;
  const budget = Math.max(1, Math.floor(rpm * BUDGET_SHARE));
  const spacing = WINDOW_MS / rpm / 2;
  for (;;) {
    const now = Date.now();
    const state = windows.get(group) ?? { starts: [], last: 0 };
    state.starts = state.starts.filter((at) => now - at < WINDOW_MS);
    windows.set(group, state);
    const untilSpacing = state.last + spacing - now;
    if (state.starts.length < budget && untilSpacing <= 0) {
      state.starts.push(now);
      state.last = now;
      return;
    }
    const untilWindow = state.starts.length >= budget ? WINDOW_MS - (now - state.starts[0]) + 5 : 0;
    await sleep(Math.max(untilSpacing, untilWindow, 1));
  }
}

/**
 * One signed-in user's view of APS for one capture or apply run. Counts every
 * request it starts (the capture result reports it) and paces each one by its
 * rate-limit group.
 */
export type ApsClient = {
  readonly credentials: ApsCredentials;
  /** Requests started through this client so far. */
  readonly requests: number;
  request<T>(group: RateGroup, path: string, options?: ApsFetchOptions): Promise<T>;
};

export function createApsClient(credentials: ApsCredentials): ApsClient {
  let count = 0;
  return {
    credentials,
    get requests() {
      return count;
    },
    async request<T>(group: RateGroup, path: string, options: ApsFetchOptions = {}): Promise<T> {
      await pace(group);
      count++;
      return apsFetch<T>(credentials, path, options);
    },
  };
}

type OffsetOptions = ApsFetchOptions & {
  limit: number;
  /** Envelope key holding the items: "results" (most APIs) or "data" (Forms). */
  key?: "results" | "data";
  maxPages?: number;
};

/**
 * Walks an offset/limit collection to the end. Offsets are computed here rather
 * than following `nextUrl`: the Reviews docs show nextUrl values with the wrong
 * project id, and Hub Admin's nextUrl carries undocumented default filters.
 * Refuses to return a silently truncated list.
 */
export async function collectOffset<T>(
  client: ApsClient,
  group: RateGroup,
  path: string,
  options: OffsetOptions,
): Promise<T[]> {
  const { limit, key = "results", maxPages = 200, ...fetchOptions } = options;
  const items: T[] = [];
  for (let page = 0; page < maxPages; page++) {
    const body = await client.request<Record<string, unknown> | undefined>(group, path, {
      ...fetchOptions,
      searchParams: { ...fetchOptions.searchParams, limit, offset: page * limit },
    });
    const pageItems = Array.isArray(body?.[key]) ? (body[key] as T[]) : [];
    items.push(...pageItems);
    const total = (body?.pagination as { totalResults?: unknown } | undefined)?.totalResults;
    if (pageItems.length < limit) return items;
    if (typeof total === "number" && items.length >= total) return items;
  }
  throw new Error(`${path} returned more than ${maxPages} pages; refusing to use a partial list.`);
}

/**
 * HQ endpoints return bare arrays with no total; a short page is the end.
 * Some deployments wrap them in `{results}`, so both are accepted.
 */
export async function collectBareArray<T>(
  client: ApsClient,
  group: RateGroup,
  path: string,
  options: ApsFetchOptions & { limit: number; maxPages?: number },
): Promise<T[]> {
  const { limit, maxPages = 100, ...fetchOptions } = options;
  const items: T[] = [];
  for (let page = 0; page < maxPages; page++) {
    const body = await client.request<unknown>(group, path, {
      ...fetchOptions,
      searchParams: { ...fetchOptions.searchParams, limit, offset: page * limit },
    });
    const pageItems = asArray<T>(body);
    items.push(...pageItems);
    if (pageItems.length < limit) return items;
  }
  throw new Error(`${path} returned more than ${maxPages} pages; refusing to use a partial list.`);
}

/** Assets-style cursor pagination (`pagination.cursorState`). */
export async function collectCursor<T>(
  client: ApsClient,
  group: RateGroup,
  path: string,
  options: ApsFetchOptions & { limit: number; maxPages?: number },
): Promise<T[]> {
  const { limit, maxPages = 200, ...fetchOptions } = options;
  const items: T[] = [];
  let cursor: string | undefined;
  const seen = new Set<string>();
  for (let page = 0; page < maxPages; page++) {
    const body = await client.request<
      { results?: T[]; pagination?: { cursorState?: string | null; nextUrl?: string | null } } | undefined
    >(group, path, { ...fetchOptions, searchParams: { ...fetchOptions.searchParams, limit, cursorState: cursor } });
    const pageItems = body?.results ?? [];
    items.push(...pageItems);
    const next = body?.pagination?.cursorState ?? undefined;
    if (!next || !body?.pagination?.nextUrl || pageItems.length === 0 || seen.has(next)) return items;
    seen.add(next);
    cursor = next;
  }
  throw new Error(`${path} returned more than ${maxPages} pages; refusing to use a partial list.`);
}

export function asArray<T>(body: unknown): T[] {
  if (Array.isArray(body)) return body as T[];
  const results = (body as { results?: unknown } | undefined)?.results;
  return Array.isArray(results) ? (results as T[]) : [];
}

/** Admin, HQ, Docs-permission and most Forma paths want the bare GUID. */
export function bareId(id: string): string {
  return id.trim().replace(/^b\./i, "");
}

function seg(value: string): string {
  return encodeURIComponent(bareId(value));
}

// ---------------------------------------------------------------------------
// Hub Admin + HQ endpoints
// ---------------------------------------------------------------------------

const ADMIN_V1 = "/construction/admin/v1";

/** Paths, exported so apply can record "METHOD /path" for the audit trail. */
export const adminPaths = {
  projects: (hubId: string) => `${ADMIN_V1}/accounts/${seg(hubId)}/projects`,
  project: (projectId: string) => `${ADMIN_V1}/projects/${seg(projectId)}`,
  projectUsers: (projectId: string) => `${ADMIN_V1}/projects/${seg(projectId)}/users`,
  projectUser: (projectId: string, userId: string) =>
    `${ADMIN_V1}/projects/${seg(projectId)}/users/${encodeURIComponent(userId)}`,
  accountCompanies: (hubId: string) => `${ADMIN_V1}/accounts/${seg(hubId)}/companies`,
  projectCompaniesHq: (hubId: string, projectId: string) =>
    `/hq/v1/accounts/${seg(hubId)}/projects/${seg(projectId)}/companies`,
  industryRoles: (hubId: string, projectId: string) =>
    `/hq/v2/accounts/${seg(hubId)}/projects/${seg(projectId)}/industry_roles`,
};

export type AdminProduct = { key?: string; name?: string; status?: string };

export type AdminProject = {
  id: string;
  accountId?: string;
  name?: string;
  type?: string;
  /** production | template | component | sample */
  classification?: string;
  /** acc | bim360 */
  platform?: string;
  /** active | pending | archived | suspended */
  status?: string;
  jobNumber?: string;
  timezone?: string;
  templateId?: string | null;
  /** The project's "Everyone" member group (folder permission GROUP autodeskId). */
  memberGroupId?: string;
  adminGroupId?: string;
  memberCount?: number;
  companyCount?: number;
  createdAt?: string;
  updatedAt?: string;
  products?: AdminProduct[];
};

/** GET accounts/:hub/projects. Templates are excluded unless explicitly requested. */
export async function listAdminProjects(
  client: ApsClient,
  hubId: string,
  options: { classification?: "template" | "production" } = {},
): Promise<AdminProject[]> {
  // No `fields=`: the documented whitelist omits classification and templateId,
  // which the responses carry and Change Lab needs.
  return collectOffset<AdminProject>(client, "admin.read", adminPaths.projects(hubId), {
    regional: true,
    limit: 200,
    searchParams: options.classification ? { "filter[classification]": options.classification } : undefined,
  });
}

export async function getAdminProject(client: ApsClient, projectId: string): Promise<AdminProject> {
  return client.request<AdminProject>("admin.read", adminPaths.project(projectId), { regional: true });
}

export type CreateProjectBody = {
  name: string;
  type: string;
  classification?: string;
  jobNumber?: string;
  timezone?: string;
  /**
   * Clone from a template. `template.options.field.*` is documented as "classic
   * field" (BIM 360 Field) only, so it is never sent (docs/APS-ENDPOINTS.md §3 P3).
   */
  template?: { projectId: string };
};

/** POST accounts/:hub/projects → 202. The job id is not pollable; poll the project. */
export async function createAdminProject(
  client: ApsClient,
  hubId: string,
  body: CreateProjectBody,
): Promise<AdminProject> {
  return client.request<AdminProject>("admin.write", adminPaths.projects(hubId), {
    method: "POST",
    regional: true,
    body,
  });
}

export type ProjectUserProduct = { key: string; access: string };

export type AdminProjectUser = {
  /** Forma project user id (UUID). Folder-permission USER subjectId. */
  id: string;
  /** Autodesk (Oxygen) id. Reviews / Submittals user candidates. */
  autodeskId?: string;
  email?: string;
  name?: string;
  firstName?: string;
  lastName?: string;
  status?: string;
  companyId?: string;
  companyName?: string;
  /** Optional company member-group id returned by some project-user responses. */
  companyGroupId?: string;
  accessLevels?: {
    accountAdmin?: boolean;
    projectAdmin?: boolean;
    executive?: boolean;
    accountStandardsAdministrator?: boolean;
  };
  roleIds?: string[];
  /** Optional group id; when present it corresponds to the industry-role member group. */
  roles?: Array<{ id: string; name?: string; roleGroupId?: string }>;
  products?: ProjectUserProduct[];
};

/** GET projects/:id/users with the default status filter made explicit. */
export async function listProjectUsers(client: ApsClient, projectId: string): Promise<AdminProjectUser[]> {
  return collectOffset<AdminProjectUser>(client, "admin.read", adminPaths.projectUsers(projectId), {
    regional: true,
    limit: 200,
    searchParams: { "filter[status]": "active,pending" },
  });
}

export async function getProjectUser(
  client: ApsClient,
  projectId: string,
  userId: string,
): Promise<AdminProjectUser> {
  return client.request<AdminProjectUser>("admin.read", adminPaths.projectUser(projectId, userId), {
    regional: true,
  });
}

/**
 * The only product keys the Hub Admin write bodies accept (docs/APS-ENDPOINTS.md §3 U3,
 * corrected in verification #14). Keys outside this list appear in GET filters
 * only and are never sent.
 */
export const WRITE_PRODUCT_KEYS = [
  "autoSpecs",
  "build",
  "cost",
  "designCollaboration",
  "docs",
  "insight",
  "modelCoordination",
  "projectAdministration",
  "takeoff",
] as const;

export type AddProjectUserBody = {
  email: string;
  companyId?: string;
  roleIds?: string[];
  products?: ProjectUserProduct[];
  /** Always true from Change Lab: the default (false) emails real people. */
  suppressAdministrativeEmails: true;
};

export async function addProjectUser(
  client: ApsClient,
  projectId: string,
  body: AddProjectUserBody,
): Promise<AdminProjectUser> {
  return client.request<AdminProjectUser>("admin.write", adminPaths.projectUsers(projectId), {
    method: "POST",
    regional: true,
    body,
  });
}

export type UpdateProjectUserBody = {
  companyId?: string;
  roleIds?: string[];
  products?: ProjectUserProduct[];
};

/** PATCH returns only the updated fields plus id; read back with getProjectUser. */
export async function updateProjectUser(
  client: ApsClient,
  projectId: string,
  userId: string,
  body: UpdateProjectUserBody,
): Promise<Partial<AdminProjectUser>> {
  return client.request<Partial<AdminProjectUser>>("admin.write", adminPaths.projectUser(projectId, userId), {
    method: "PATCH",
    regional: true,
    body,
  });
}

export async function removeProjectUser(client: ApsClient, projectId: string, userId: string): Promise<void> {
  await client.request<void>("admin.write", adminPaths.projectUser(projectId, userId), {
    method: "DELETE",
    regional: true,
  });
}

export type AccountCompany = {
  id: string;
  name?: string;
  trade?: string;
  status?: string;
  /** Set on deleted companies, whose `name` becomes "removed at MMDDYYYY". */
  originalName?: string;
};

/** Hub companies, all statuses (the default hides inactive ones). */
export async function listAccountCompanies(client: ApsClient, hubId: string): Promise<AccountCompany[]> {
  return collectOffset<AccountCompany>(client, "admin.read", adminPaths.accountCompanies(hubId), {
    regional: true,
    limit: 200,
    searchParams: { "filter[status]": "all" },
  });
}

export type HqProjectCompany = {
  id: string;
  name?: string;
  trade?: string;
  project_id?: string;
  /** "The Autodesk ID of the company": Reviews / Submittals company candidates. */
  member_group_id?: string;
};

/**
 * Companies on a project, with their member-group ids. The only source of a
 * company's member-group id; documented "app only", so a 3-legged token may be
 * refused (docs/APS-ENDPOINTS.md §2 C5). Callers treat a failure as "unavailable".
 */
export async function listProjectCompaniesHq(
  client: ApsClient,
  hubId: string,
  projectId: string,
): Promise<HqProjectCompany[]> {
  return collectBareArray<HqProjectCompany>(client, "hq", adminPaths.projectCompaniesHq(hubId, projectId), {
    regional: true,
    limit: 100,
  });
}

export type IndustryRole = {
  /** Role id used by project users and folder-permission ROLE subjects. */
  id: string;
  name?: string;
  project_id?: string;
  /** "The Autodesk ID of the industry role": Reviews / Submittals role candidates. */
  member_group_id?: string;
  services?: Record<string, unknown>;
};

/**
 * Roles usable on the project. Some APS documentation describes this endpoint
 * as BIM 360-only, so callers must treat availability on Forma projects as a
 * runtime capability and handle a failed request without assuming an empty list.
 */
export async function listIndustryRoles(client: ApsClient, hubId: string, projectId: string): Promise<IndustryRole[]> {
  const body = await client.request<unknown>("hq", adminPaths.industryRoles(hubId, projectId), { regional: true });
  return asArray<IndustryRole>(body);
}

export type UserProfile = { sub?: string; userId?: string; email?: string; name?: string };

/** The signed-in user's own profile (email is needed to add them to a new project). */
export async function getUserProfile(client: ApsClient): Promise<UserProfile> {
  return client.request<UserProfile>("userinfo", USERINFO_URL);
}
