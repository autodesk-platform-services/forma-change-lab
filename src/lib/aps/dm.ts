import "server-only";

import { bareId, type ApsClient } from "./admin";

/**
 * Data Management: the Docs folder tree (read) and folder creation (write).
 *
 * DM ids carry the "b." prefix for both hub and project; the folder URN is the
 * same one the Docs permissions API uses. See docs/APS-ENDPOINTS.md. Change Lab
 * never PATCHes folders: rename,
 * move and soft-delete (`hidden: true`) are out of scope, and DM has no hard
 * delete at all.
 */

export type DmFolder = {
  type?: string;
  id: string;
  attributes?: {
    name?: string;
    displayName?: string;
    hidden?: boolean;
    objectCount?: number;
    lastModifiedTimeRollup?: string;
    extension?: {
      type?: string;
      version?: string;
      data?: { isRoot?: boolean; folderType?: string; [key: string]: unknown };
    };
  };
  relationships?: { parent?: { data?: { type?: string; id?: string } } };
};

type DmCollection = {
  data?: DmFolder[];
  links?: { next?: { href?: string } | string };
  meta?: { links?: { next?: { href?: string } | string } };
};

export function dmId(id: string): string {
  return `b.${bareId(id)}`;
}

export const dmPaths = {
  topFolders: (hubId: string, projectId: string) =>
    `/project/v1/hubs/${encodeURIComponent(dmId(hubId))}/projects/${encodeURIComponent(dmId(projectId))}/topFolders`,
  contents: (projectId: string, folderUrn: string) =>
    `/data/v1/projects/${encodeURIComponent(dmId(projectId))}/folders/${encodeURIComponent(folderUrn)}/contents`,
  folders: (projectId: string) => `/data/v1/projects/${encodeURIComponent(dmId(projectId))}/folders`,
};

/** The only roots a person works in. Everything else topFolders returns is a tool/system folder. */
export const USER_FACING_ROOTS = ["Project Files", "Plans"] as const;

/**
 * topFolders can return tool and system folders as well as the user-facing
 * Docs roots. Keep only visible folders named Project Files or Plans. The
 * extension checks only reject when the field is present and wrong, so a
 * response that omits `extension` still yields its Project Files.
 */
export function isUserFacingRoot(folder: DmFolder): boolean {
  const attributes = folder.attributes ?? {};
  if (attributes.hidden === true) return false;
  if (folder.type && folder.type !== "folders") return false;
  const extensionType = attributes.extension?.type;
  if (extensionType && extensionType !== "folders:autodesk.bim360:Folder") return false;
  const folderType = attributes.extension?.data?.folderType;
  if (folderType && folderType !== "normal" && folderType !== "plan") return false;
  const name = (attributes.name ?? "").trim();
  return (USER_FACING_ROOTS as readonly string[]).includes(name);
}

export async function listTopFolders(client: ApsClient, hubId: string, projectId: string): Promise<DmFolder[]> {
  const body = await client.request<DmCollection>("dm.read", dmPaths.topFolders(hubId, projectId));
  return body?.data ?? [];
}

function nextHref(body: DmCollection | undefined): string | undefined {
  const next = body?.links?.next ?? body?.meta?.links?.next;
  const href = typeof next === "string" ? next : next?.href;
  return href && href.length > 0 ? href : undefined;
}

/**
 * Child folders of one folder, every page. Pagination is applied before the
 * type filter, so a page can be short or empty mid-listing: only a missing
 * `links.next` ends the walk (docs/APS-ENDPOINTS.md §3.2). A relative href is
 * resolved against the APS base by apsFetch.
 */
export async function listChildFolders(
  client: ApsClient,
  projectId: string,
  folderUrn: string,
  maxPages = 100,
): Promise<DmFolder[]> {
  const folders: DmFolder[] = [];
  let body = await client.request<DmCollection>("dm.read", dmPaths.contents(projectId, folderUrn), {
    searchParams: { "filter[type]": "folders", "page[number]": 0, "page[limit]": 200 },
  });
  for (let page = 1; ; page++) {
    for (const item of body?.data ?? []) {
      if ((item.type ?? "folders") === "folders" && item.attributes?.hidden !== true) folders.push(item);
    }
    const href = nextHref(body);
    if (!href) return folders;
    if (page >= maxPages) {
      throw new Error(`Folder ${folderUrn} has more than ${maxPages} pages of contents; refusing a partial listing.`);
    }
    body = await client.request<DmCollection>("dm.read", href);
  }
}

/** Reserved characters in Docs folder names (docs/APS-ENDPOINTS.md §3.7). */
const RESERVED = /[<>:"/\\|?*`\n\r\t\0\f¢™$®]/;

/** Why a folder name would be rejected, or null when it is acceptable. */
export function folderNameProblem(name: string): string | null {
  if (name.length < 1 || name.length > 255) return "Folder names must be 1–255 characters";
  if (RESERVED.test(name)) return `Folder name "${name}" contains a character Docs does not allow`;
  if (name.trim() !== name) return `Folder name "${name}" has leading or trailing spaces`;
  return null;
}

/**
 * JSON:API create body. `folders:autodesk.bim360:Folder` is the Docs type; the
 * reference sample's `core:Folder` is for other services. The parent must be
 * an existing folder (Project Files, Plans or below), never the hidden root.
 * The new folder inherits the parent's permissions.
 */
export function folderCreateBody(parentUrn: string, name: string) {
  return {
    jsonapi: { version: "1.0" },
    data: {
      type: "folders",
      attributes: {
        name,
        extension: {
          type: "folders:autodesk.bim360:Folder",
          version: "1.0",
          data: { description: "Created by Forma Change Lab" },
        },
      },
      relationships: { parent: { data: { type: "folders", id: parentUrn } } },
    },
  };
}

/** POST folders → 201 with the new folder (409 when the name is taken). Never retried. */
export async function createFolder(
  client: ApsClient,
  projectId: string,
  parentUrn: string,
  name: string,
): Promise<DmFolder> {
  const body = await client.request<{ data?: DmFolder }>("dm.folders.write", dmPaths.folders(projectId), {
    method: "POST",
    body: folderCreateBody(parentUrn, name),
    contentType: "application/vnd.api+json",
  });
  if (!body?.data?.id) throw new Error("Data Management created the folder but returned no folder id");
  return body.data;
}
