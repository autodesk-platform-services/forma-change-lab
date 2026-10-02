import "server-only";

import {
  WRITE_PRODUCT_KEYS,
  addProjectUser,
  bareId,
  createAdminProject,
  createApsClient,
  getAdminProject,
  getUserProfile,
  listAdminProjects,
  listProjectUsers,
  type AdminProject,
  type ApsClient,
  type CreateProjectBody,
} from "../../aps/admin";
import { ApsError, type ApsCredentials } from "../../aps/client";
import { emailKey } from "../../model/keys";
import type { HubSource, NewProjectInput, ProjectSummary } from "../types";
import { applyLiveChanges } from "./apply";
import { captureLiveProject } from "./capture";
import { supportFor } from "./support";

export type LiveSourceOptions = {
  accessToken: string;
  hubId: string;
  hubName?: string;
  region?: string;
  /** Signed-in user's Autodesk id (for endpoints that want x-user-id). */
  userId?: string;
  /**
   * Sandbox-project activation polling. Defaults: every 3 s for up to 60 s.
   * Tests shorten them.
   */
  timing?: { pollIntervalMs?: number; pollTimeoutMs?: number };
};

/** Projects Change Lab creates as sandboxes carry this prefix (services/sandboxes.ts). */
export const SANDBOX_PREFIX = "[Change Lab] ";

/**
 * Hub Admin requires a project type and accepts any value; a sandbox gets one
 * of the 52 recommended values unless the caller names one. "Template Project"
 * is reserved for templates (it must pair with classification "template").
 */
export const DEFAULT_SANDBOX_TYPE = "Demonstration Project";

export function toProjectSummary(project: AdminProject): ProjectSummary {
  const name = project.name ?? project.id;
  const summary: ProjectSummary = { id: project.id, name };
  if (project.type) summary.type = project.type;
  if (project.classification) summary.classification = project.classification;
  if (project.status) summary.status = project.status;
  if (project.platform) summary.platform = project.platform;
  if (project.jobNumber) summary.jobNumber = project.jobNumber;
  if (typeof project.memberCount === "number") summary.memberCount = project.memberCount;
  if (project.createdAt) summary.createdAt = project.createdAt;
  if (project.updatedAt) summary.updatedAt = project.updatedAt;
  if (name.startsWith(SANDBOX_PREFIX)) summary.isSandbox = true;
  return summary;
}

function isActive(project: AdminProject): boolean {
  if (project.status !== "active") return false;
  return (project.products ?? []).every((product) => !product.status || product.status === "active");
}

function failedProducts(project: AdminProject): string[] {
  return (project.products ?? [])
    .filter((product) => product.status === "activationFailed")
    .map((product) => product.key ?? "?");
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Adds the signed-in user to a freshly created project as project
 * administrator. A project created through Hub Admin has no members (and one
 * cloned from a template copies its members only when its first admin is
 * added, docs/APS-ENDPOINTS.md §3 P3), and Change Lab captures and deploys with the
 * user's own token, so without this the sandbox project is unreadable.
 * Administrative emails are suppressed for the person added; whether members
 * copied from the template also get no invitation is NEEDS_VALIDATION.
 */
async function addCreatorAsAdmin(client: ApsClient, project: AdminProject): Promise<void> {
  const profile = await getUserProfile(client);
  const email = profile.email?.trim();
  if (!email) return;
  const existing = await listProjectUsers(client, project.id);
  if (existing.some((user) => user.email && emailKey(user.email) === emailKey(email))) return;
  // Administrators get administrator on every product the project has; the
  // tutorial says the trigger user must be added with projectAdministration.
  const writable = new Set<string>(WRITE_PRODUCT_KEYS);
  const keys = new Set<string>(["projectAdministration", "insight"]);
  for (const product of project.products ?? []) if (product.key && writable.has(product.key)) keys.add(product.key);
  await addProjectUser(client, project.id, {
    email,
    products: [...keys].sort().map((key) => ({ key, access: "administrator" })),
    suppressAdministrativeEmails: true,
  });
}

/** Live Forma hub through APS, acting as the signed-in user. */
export function createLiveSource(options: LiveSourceOptions): HubSource {
  const hubId = bareId(options.hubId);
  const credentials: ApsCredentials = { accessToken: options.accessToken, region: options.region };
  const pollIntervalMs = options.timing?.pollIntervalMs ?? 3_000;
  const pollTimeoutMs = options.timing?.pollTimeoutMs ?? 60_000;
  const client = () => createApsClient(credentials);

  // Project endpoints are global, even though the session gate checked one
  // account. A person may administer several hubs: never let a forged form
  // project id capture or write another hub through this workspace.
  const projectInHub = async (api: ApsClient, projectId: string): Promise<AdminProject> => {
    const project = await getAdminProject(api, bareId(projectId));
    if (!project.accountId || bareId(project.accountId).toLowerCase() !== hubId.toLowerCase()) {
      throw new Error(`Project ${bareId(projectId)} does not belong to the configured hub, or its hub could not be verified.`);
    }
    return project;
  };

  return {
    workspace: "live",
    label: options.hubName ?? "Live hub",

    async listProjects(listOptions = {}) {
      const api = client();
      const projects = await listAdminProjects(api, hubId);
      if (listOptions.includeTemplates) projects.push(...(await listAdminProjects(api, hubId, { classification: "template" })));
      const seen = new Set<string>();
      return projects
        .filter((project) => (seen.has(project.id) ? false : (seen.add(project.id), true)))
        .map(toProjectSummary)
        .sort((a, b) => a.name.localeCompare(b.name, "en", { sensitivity: "base" }));
    },

    async getProject(projectId) {
      try {
        return toProjectSummary(await projectInHub(client(), projectId));
      } catch (error) {
        if (error instanceof ApsError && error.status === 404) return null;
        throw error;
      }
    },

    async capture(projectId, captureOptions) {
      const api = client();
      const project = await projectInHub(api, projectId);
      return captureLiveProject(api, hubId, bareId(projectId), captureOptions, project);
    },

    /**
     * POST projects (optionally from a template), then poll the project
     * itself: the returned job id is not pollable for Forma (docs/APS-ENDPOINTS.md §3
     * P3). Bounded: after the timeout the summary is returned with whatever
     * status Autodesk reports, because the project exists either way and a
     * retry would create a second one (projects can't be deleted via APS).
     */
    async createProject(input: NewProjectInput) {
      const name = input.name.trim();
      if (!name) throw new Error("A project needs a name.");
      const api = client();
      const body: CreateProjectBody = { name, type: input.type?.trim() || DEFAULT_SANDBOX_TYPE };
      if (input.jobNumber?.trim()) body.jobNumber = input.jobNumber.trim();
      if (input.templateProjectId) {
        const template = await projectInHub(api, input.templateProjectId);
        if (template.classification !== "template") throw new Error("Choose a template project to clone a sandbox from.");
        body.template = { projectId: bareId(input.templateProjectId) };
      }

      const created = await createAdminProject(api, hubId, body);
      if (!created?.id) throw new Error(`Hub Admin accepted "${name}" but returned no project id; check Hub Admin > Projects.`);

      let latest: AdminProject = created;
      const deadline = Date.now() + pollTimeoutMs;
      while (!isActive(latest) && failedProducts(latest).length === 0 && Date.now() < deadline) {
        await sleep(pollIntervalMs);
        try {
          latest = { ...created, ...(await getAdminProject(api, created.id)) };
        } catch (error) {
          // A just-created project can briefly 404; anything else is real.
          if (!(error instanceof ApsError && error.status === 404)) throw error;
        }
      }

      const failed = failedProducts(latest);
      if (failed.length === 0 && isActive(latest)) {
        try {
          await addCreatorAsAdmin(api, latest);
        } catch {
          // The project exists and is returned; capture will report the 403s
          // until the user adds themselves in Hub Admin > Projects > Members.
        }
      }
      const summary = toProjectSummary(latest);
      if (failed.length > 0) summary.status = "activationFailed";
      return summary;
    },

    async applyChanges(projectId, changes, applyOptions) {
      const api = client();
      // A manual-only plan lists instructions without even reading Autodesk.
      if (changes.some((change) => supportFor(change) !== "manual")) await projectInHub(api, projectId);
      return applyLiveChanges({ client: api, hubId, userId: options.userId }, bareId(projectId), changes, applyOptions);
    },

    supportFor,
  };
}
