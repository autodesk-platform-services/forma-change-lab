import type { ConfigModel, Domain, ModelSource, ModelStats } from "./types";

/** All domains, in display order. */
export const ALL_DOMAINS: Domain[] = [
  "project",
  "companies",
  "roles",
  "members",
  "folders",
  "permissions",
  "reviews",
  "submittals",
  "forms",
  "assets",
  "locations",
  "issues",
  "takeoff",
];

export const DOMAIN_LABELS: Record<Domain, string> = {
  project: "Project settings",
  companies: "Companies",
  roles: "Roles",
  members: "Members",
  folders: "Folder structure",
  permissions: "Folder permissions",
  reviews: "Review workflows",
  submittals: "Submittal settings",
  forms: "Forms",
  assets: "Asset configuration",
  locations: "Locations",
  issues: "Issue configuration",
  takeoff: "Takeoff & classifications",
};

/**
 * Domains whose APS endpoints require signed-in user context. Used by the UI
 * to explain why an app-only credential is insufficient.
 */
export const DOMAINS_NEEDING_USER: Domain[] = [
  "reviews",
  "submittals",
  "forms",
  "assets",
  "locations",
  "issues",
  "takeoff",
];

export function emptyModel(source: ModelSource, domains: Domain[] = ALL_DOMAINS, capturedAt = new Date().toISOString()): ConfigModel {
  return {
    schemaVersion: 1,
    capturedAt,
    source,
    domains: [...domains],
    project: null,
    companies: [],
    roles: [],
    members: [],
    folders: [],
    permissions: [],
    reviews: { workflows: [] },
    submittals: { managerMappings: [], itemTypes: [], settings: {} },
    forms: { templates: [] },
    assets: { categories: [], statusSets: [], customAttributes: [] },
    locations: { nodes: [] },
    issues: { types: [], customAttributes: [], rootCauses: [] },
    takeoff: { classificationSystems: [], dataSchema: [] },
    warnings: [],
  };
}

/** Deep copy. Models are plain JSON, so this is exact. */
export function cloneModel(model: ConfigModel): ConfigModel {
  return structuredClone(model);
}

export function modelStats(model: ConfigModel): ModelStats {
  return {
    companies: model.companies.length,
    roles: model.roles.length,
    members: model.members.length,
    folders: model.folders.length,
    permissions: model.permissions.length,
    reviewWorkflows: model.reviews.workflows.length,
    submittalManagers: model.submittals.managerMappings.length,
    formTemplates: model.forms.templates.length,
    assetCategories: model.assets.categories.length,
    locations: model.locations.nodes.length,
    issueTypes: model.issues.types.length,
    customAttributes: model.issues.customAttributes.length + model.assets.customAttributes.length,
  };
}

/** Restrict a model to a subset of domains (others reset to empty). */
export function pickDomains(model: ConfigModel, domains: Domain[]): ConfigModel {
  const keep = new Set(domains);
  const empty = emptyModel(model.source, domains, model.capturedAt);
  const out = cloneModel(model);
  out.domains = model.domains.filter((domain) => keep.has(domain));
  if (!keep.has("project")) out.project = null;
  if (!keep.has("companies")) out.companies = empty.companies;
  if (!keep.has("roles")) out.roles = empty.roles;
  if (!keep.has("members")) out.members = empty.members;
  if (!keep.has("folders")) out.folders = empty.folders;
  if (!keep.has("permissions")) out.permissions = empty.permissions;
  if (!keep.has("reviews")) out.reviews = empty.reviews;
  if (!keep.has("submittals")) out.submittals = empty.submittals;
  if (!keep.has("forms")) out.forms = empty.forms;
  if (!keep.has("assets")) out.assets = empty.assets;
  if (!keep.has("locations")) out.locations = empty.locations;
  if (!keep.has("issues")) out.issues = empty.issues;
  if (!keep.has("takeoff")) out.takeoff = empty.takeoff;
  return out;
}
