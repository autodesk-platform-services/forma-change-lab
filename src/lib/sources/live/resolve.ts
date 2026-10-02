import "server-only";

import type {
  AccountCompany,
  AdminProjectUser,
  ApsClient,
  HqProjectCompany,
  IndustryRole,
  ProjectUserProduct,
} from "../../aps/admin";
import { ApsError } from "../../aps/client";
import { isUserFacingRoot, listChildFolders, listTopFolders, type DmFolder } from "../../aps/dm";
import type { PermissionRow } from "../../aps/permissions";
import { emailKey, folderKey, normalizeKey, normalizePath, pathLineage } from "../../model/keys";
import type { ProductAccess, ProductAccessLevel } from "../../model/types";

/**
 * Id resolution between Change Lab's natural keys and one project's Autodesk
 * ids. The joins follow the research (docs/APS-ENDPOINTS.md §4.2,
 * docs/APS-ENDPOINTS.md §4, docs/APS-ENDPOINTS.md §4):
 *
 * - USER: permission subjectId = project user `id`; Reviews / Submittals use
 *   the user's `autodeskId`.
 * - ROLE: permission subjectId = industry role `id`; Reviews / Submittals use
 *   the role's member-group id (`member_group_id` == users' `roleGroupId`).
 * - COMPANY: permission subjectId = company `id`; Reviews / Submittals use the
 *   company's member-group id (hq/v1 project companies `member_group_id`).
 *
 * Member-group ids are probably project-scoped (NEEDS_VALIDATION), so apply
 * always re-resolves them in the target project, never copies them.
 */

export type DirectoryUser = {
  email: string;
  name: string;
  id: string;
  autodeskId?: string;
  companyId?: string;
  companyName?: string;
  roleIds: string[];
  status?: string;
  projectAdmin: boolean;
  products: ProjectUserProduct[];
};

export type DirectoryRole = { key: string; name: string; id?: string; groupId?: string };

export type DirectoryCompany = {
  key: string;
  name: string;
  id?: string;
  groupId?: string;
  trade?: string;
  /** Known to be on the project (a member's company, or listed by hq/v1 project companies). */
  onProject: boolean;
};

export type Directory = {
  users: Map<string, DirectoryUser>;
  usersById: Map<string, DirectoryUser>;
  usersByAutodeskId: Map<string, DirectoryUser>;
  roles: Map<string, DirectoryRole>;
  rolesById: Map<string, DirectoryRole>;
  rolesByGroupId: Map<string, DirectoryRole>;
  companies: Map<string, DirectoryCompany>;
  companiesById: Map<string, DirectoryCompany>;
  companiesByGroupId: Map<string, DirectoryCompany>;
};

export function emptyDirectory(): Directory {
  return {
    users: new Map(),
    usersById: new Map(),
    usersByAutodeskId: new Map(),
    roles: new Map(),
    rolesById: new Map(),
    rolesByGroupId: new Map(),
    companies: new Map(),
    companiesById: new Map(),
    companiesByGroupId: new Map(),
  };
}

function clean(value: string | null | undefined): string | undefined {
  const trimmed = value?.trim();
  return trimmed ? trimmed : undefined;
}

export function addRole(dir: Directory, role: { name?: string; id?: string; groupId?: string }): DirectoryRole | null {
  const name = clean(role.name);
  const byId = role.id ? dir.rolesById.get(role.id) : undefined;
  const byGroup = role.groupId ? dir.rolesByGroupId.get(role.groupId) : undefined;
  const existing = byId ?? byGroup ?? (name ? dir.roles.get(normalizeKey(name)) : undefined);
  if (existing) {
    // Same role seen from another source: fill whatever ids it was missing.
    existing.id ??= clean(role.id);
    existing.groupId ??= clean(role.groupId);
    if (existing.id) dir.rolesById.set(existing.id, existing);
    if (existing.groupId) dir.rolesByGroupId.set(existing.groupId, existing);
    return existing;
  }
  if (!name) return null;
  const entry: DirectoryRole = { key: normalizeKey(name), name, id: clean(role.id), groupId: clean(role.groupId) };
  if (!dir.roles.has(entry.key)) dir.roles.set(entry.key, entry);
  if (entry.id) dir.rolesById.set(entry.id, entry);
  if (entry.groupId) dir.rolesByGroupId.set(entry.groupId, entry);
  return entry;
}

export function addCompany(
  dir: Directory,
  company: { name?: string; id?: string; groupId?: string; trade?: string; onProject?: boolean },
): DirectoryCompany | null {
  const name = clean(company.name);
  const byId = company.id ? dir.companiesById.get(company.id) : undefined;
  const byGroup = company.groupId ? dir.companiesByGroupId.get(company.groupId) : undefined;
  const existing = byId ?? byGroup ?? (name ? dir.companies.get(normalizeKey(name)) : undefined);
  if (existing) {
    existing.id ??= clean(company.id);
    existing.groupId ??= clean(company.groupId);
    existing.trade ??= clean(company.trade);
    existing.onProject ||= company.onProject === true;
    if (existing.id) dir.companiesById.set(existing.id, existing);
    if (existing.groupId) dir.companiesByGroupId.set(existing.groupId, existing);
    return existing;
  }
  if (!name) return null;
  const entry: DirectoryCompany = {
    key: normalizeKey(name),
    name,
    id: clean(company.id),
    groupId: clean(company.groupId),
    trade: clean(company.trade),
    onProject: company.onProject === true,
  };
  if (!dir.companies.has(entry.key)) dir.companies.set(entry.key, entry);
  if (entry.id) dir.companiesById.set(entry.id, entry);
  if (entry.groupId) dir.companiesByGroupId.set(entry.groupId, entry);
  return entry;
}

export function userDisplayName(user: AdminProjectUser): string {
  const full = [user.firstName, user.lastName].filter(Boolean).join(" ").trim();
  return clean(user.name) ?? (full || undefined) ?? user.email ?? user.id;
}

/** Project users, plus the roles and companies their records name. */
export function addUsers(dir: Directory, users: AdminProjectUser[]): void {
  for (const user of users) {
    for (const role of user.roles ?? []) addRole(dir, { name: role.name, id: role.id, groupId: role.roleGroupId });
    if (user.companyId || user.companyName) {
      addCompany(dir, { name: user.companyName, id: user.companyId, groupId: user.companyGroupId, onProject: true });
    }
    const email = clean(user.email);
    if (!email) continue;
    const entry: DirectoryUser = {
      email: emailKey(email),
      name: userDisplayName(user),
      id: user.id,
      autodeskId: clean(user.autodeskId),
      companyId: clean(user.companyId),
      companyName: clean(user.companyName),
      roleIds: [...new Set(user.roleIds ?? (user.roles ?? []).map((role) => role.id))],
      status: user.status,
      projectAdmin: user.accessLevels?.projectAdmin === true,
      products: user.products ?? [],
    };
    dir.users.set(entry.email, entry);
    dir.usersById.set(entry.id, entry);
    if (entry.autodeskId) dir.usersByAutodeskId.set(entry.autodeskId, entry);
  }
}

export function removeUser(dir: Directory, userId: string): void {
  const user = dir.usersById.get(userId);
  if (!user) return;
  dir.usersById.delete(userId);
  dir.users.delete(user.email);
  if (user.autodeskId) dir.usersByAutodeskId.delete(user.autodeskId);
}

export function addIndustryRoles(dir: Directory, roles: IndustryRole[]): void {
  for (const role of roles) addRole(dir, { name: role.name, id: role.id, groupId: role.member_group_id });
}

export function addAccountCompanies(dir: Directory, companies: AccountCompany[]): void {
  for (const company of companies) {
    // A deleted company's name becomes "removed at MMDDYYYY"; members still carry the real one.
    const name = company.originalName && /^removed at /i.test(company.name ?? "") ? company.originalName : company.name;
    addCompany(dir, { name, id: company.id, trade: company.trade });
  }
}

export function addProjectCompanies(dir: Directory, companies: HqProjectCompany[]): void {
  for (const company of companies) {
    addCompany(dir, {
      name: company.name,
      id: company.id,
      groupId: company.member_group_id,
      trade: company.trade,
      onProject: true,
    });
  }
}

/**
 * Folder-permission ROLE / COMPANY rows can carry a member-group id in
 * `autodeskId`. This provides a second source for the ids Reviews and
 * Submittals use when industry_roles or project companies are unavailable.
 */
export function addPermissionSubjects(dir: Directory, rows: PermissionRow[]): void {
  for (const row of rows) {
    const type = (row.subjectType ?? "").toUpperCase();
    if (type === "ROLE") addRole(dir, { name: row.name, id: row.subjectId, groupId: row.autodeskId });
    if (type === "COMPANY") addCompany(dir, { name: row.name, id: row.subjectId, groupId: row.autodeskId });
  }
}

const ACCESS: ProductAccessLevel[] = ["none", "member", "administrator"];

/** Product access as {key, access}, sorted, with unknown access values dropped. */
export function normalizeProducts(products: Array<{ key?: string; access?: string }> | undefined): ProductAccess[] {
  const byKey = new Map<string, ProductAccessLevel>();
  for (const product of products ?? []) {
    const key = clean(product.key);
    const access = (product.access ?? "").trim().toLowerCase() as ProductAccessLevel;
    if (key && ACCESS.includes(access)) byKey.set(key, access);
  }
  return [...byKey.entries()]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([key, access]) => ({ key, access }));
}

// ---------------------------------------------------------------------------
// Folder index (apply): resolve only the paths a change set touches
// ---------------------------------------------------------------------------

export type FolderIndex = {
  /** Folder URN at `path` in the target project, or null when it does not exist. */
  resolve(path: string): Promise<string | null>;
  /** Record a folder created (or, in a dry run, planned) during this apply. */
  register(path: string, urn: string): void;
};

/** Placeholder URN for a folder a dry run would create. Never sent to Autodesk. */
export const PLANNED_PREFIX = "planned:";

/**
 * Resolves folder paths against a fresh read of the target project, one
 * listing per ancestor actually needed (not a full tree walk): writes must
 * land on the folder as it is now, not as an old snapshot remembered it.
 */
export function createFolderIndex(client: ApsClient, hubId: string, projectId: string): FolderIndex {
  const known = new Map<string, string>();
  const listings = new Map<string, Promise<DmFolder[]>>();
  let roots: Promise<void> | null = null;

  function loadRoots(): Promise<void> {
    roots ??= listTopFolders(client, hubId, projectId).then((folders) => {
      for (const folder of folders.filter(isUserFacingRoot)) {
        const key = folderKey(`/${folder.attributes?.name ?? ""}`);
        if (!known.has(key)) known.set(key, folder.id);
      }
    });
    return roots;
  }

  function children(urn: string): Promise<DmFolder[]> {
    if (urn.startsWith(PLANNED_PREFIX)) return Promise.resolve([]);
    let listing = listings.get(urn);
    if (!listing) {
      listing = listChildFolders(client, projectId, urn);
      listings.set(urn, listing);
    }
    return listing;
  }

  return {
    async resolve(path: string): Promise<string | null> {
      const lineage = pathLineage(path);
      if (lineage.length === 0) return null;
      const target = folderKey(path);
      if (known.has(target)) return known.get(target) ?? null;
      await loadRoots();
      let urn: string | undefined = known.get(folderKey(lineage[0]));
      if (!urn) return null;
      for (let index = 1; index < lineage.length; index++) {
        const key = folderKey(lineage[index]);
        const cached = known.get(key);
        if (cached) {
          urn = cached;
          continue;
        }
        const parentDisplay = lineage[index - 1];
        const listing: DmFolder[] = await children(urn);
        const match = listing.find((child) => folderKey(`${parentDisplay}/${child.attributes?.name ?? ""}`) === key);
        if (!match) return null;
        known.set(key, match.id);
        urn = match.id;
      }
      return urn;
    },
    register(path: string, urn: string) {
      known.set(folderKey(path), urn);
    },
  };
}

// ---------------------------------------------------------------------------
// Messages
// ---------------------------------------------------------------------------

/**
 * "403 Forbidden: … (the signed-in user lacks access …)". ApsError's message
 * is "<status> from <url>: <summary>"; the URL is dropped (it repeats the
 * project id and is noise in a warning list).
 */
export function describeError(error: unknown): string {
  if (error instanceof ApsError) {
    const marker = error.message.indexOf(": ");
    const summary = marker >= 0 ? error.message.slice(marker + 2) : error.message;
    const hint =
      error.status === 401
        ? " (sign in again)"
        : error.status === 403
          ? " (the signed-in user lacks access to this on the project)"
          : error.status === 429
            ? " (rate limited by Autodesk)"
            : "";
    return `${error.status} ${summary}`.trim() + hint;
  }
  return error instanceof Error ? error.message : String(error);
}

export function displayPath(path: string): string {
  return normalizePath(path);
}
