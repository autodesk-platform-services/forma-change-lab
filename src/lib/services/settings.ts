import "server-only";

import { ALL_DOMAINS, DOMAIN_LABELS } from "../model/model";
import type { Domain, Workspace, WorkspaceSettings } from "../model/types";
import { getDoc, putDoc } from "../store";
import { recordAudit } from "./audit";
import { nowIso, type ServiceContext } from "./context";

/**
 * Workspace settings: approval policy, wave limits and capture limits.
 *
 * Stored as one 'settings' document ("workspace") per workspace. Reads merge
 * the stored values over the defaults, so a setting added later gets its
 * default instead of `undefined`, and a stored value that is somehow out of
 * range falls back to the default rather than letting a wave run uncapped.
 */

const SETTINGS_ID = "workspace";

/**
 * Domains a live capture reads by default. Forms, assets, locations, issues and
 * takeoff each cost several extra requests per project and most standards
 * work is about access and workflows, so a live capture starts without them
 * (they can still be chosen per capture). The demo hub is free to read, so it
 * captures everything.
 */
const LIVE_DEFAULT_DOMAINS: Domain[] = [
  "project",
  "companies",
  "roles",
  "members",
  "folders",
  "permissions",
  "reviews",
  "submittals",
];

/** Inclusive integer ranges the settings page enforces. */
export const SETTINGS_LIMITS = {
  requiredApprovals: { min: 1, max: 10 },
  maxProjectsPerWave: { min: 1, max: 200 },
  /** Upper bound is also capped by maxProjectsPerWave. */
  maxExceptionsPerWave: { min: 0, max: 200 },
  captureMaxFolders: { min: 10, max: 5000 },
  captureMaxDepth: { min: 1, max: 12 },
} as const;

type NumericSetting = keyof typeof SETTINGS_LIMITS;

const NUMERIC_LABELS: Record<NumericSetting, string> = {
  requiredApprovals: "Required approvals",
  maxProjectsPerWave: "Projects per wave",
  maxExceptionsPerWave: "Exceptions per wave",
  captureMaxFolders: "Capture folder limit",
  captureMaxDepth: "Capture folder depth",
};

type StoredSettings = {
  id: typeof SETTINGS_ID;
  settings: Partial<WorkspaceSettings>;
  updatedAt: string;
  updatedBy: string;
};

export function defaultSettings(workspace: Workspace): WorkspaceSettings {
  return {
    requiredApprovals: 1,
    allowSelfApproval: true,
    maxProjectsPerWave: 50,
    maxExceptionsPerWave: 0,
    captureMaxFolders: 400,
    captureMaxDepth: 6,
    defaultDomains: workspace === "demo" ? [...ALL_DOMAINS] : [...LIVE_DEFAULT_DOMAINS],
  };
}

/** Known domains only, deduplicated, in display order. */
function orderDomains(domains: readonly string[]): Domain[] {
  const wanted = new Set(domains);
  return ALL_DOMAINS.filter((domain) => wanted.has(domain));
}

/** Every problem with a full settings value, as sentences for the settings form. */
export function validateSettings(settings: WorkspaceSettings): string[] {
  const problems: string[] = [];
  for (const field of Object.keys(SETTINGS_LIMITS) as NumericSetting[]) {
    const value = settings[field];
    const { min } = SETTINGS_LIMITS[field];
    const max =
      field === "maxExceptionsPerWave"
        ? Math.min(SETTINGS_LIMITS.maxExceptionsPerWave.max, settings.maxProjectsPerWave)
        : SETTINGS_LIMITS[field].max;
    if (typeof value !== "number" || !Number.isInteger(value)) {
      problems.push(`${NUMERIC_LABELS[field]} must be a whole number.`);
    } else if (value < min || value > max) {
      problems.push(`${NUMERIC_LABELS[field]} must be between ${min} and ${max} (got ${value}).`);
    }
  }
  if (typeof settings.allowSelfApproval !== "boolean") {
    problems.push("Allow self-approval must be on or off.");
  }
  if (!Array.isArray(settings.defaultDomains) || settings.defaultDomains.length === 0) {
    problems.push("Choose at least one default capture domain.");
  } else {
    const unknown = settings.defaultDomains.filter((domain) => !(domain in DOMAIN_LABELS));
    if (unknown.length > 0) problems.push(`Unknown capture domain: ${unknown.join(", ")}.`);
  }
  return problems;
}

export function getSettings(ctx: ServiceContext): WorkspaceSettings {
  const defaults = defaultSettings(ctx.workspace);
  const stored = getDoc<StoredSettings>(ctx.workspace, "settings", SETTINGS_ID);
  if (!stored) return defaults;

  // Field by field, so one bad stored value doesn't discard the rest.
  const merged: WorkspaceSettings = { ...defaults };
  for (const field of Object.keys(defaults) as Array<keyof WorkspaceSettings>) {
    const value = stored.settings[field];
    if (value === undefined) continue;
    const candidate = { ...merged, [field]: value } as WorkspaceSettings;
    if (field === "defaultDomains") candidate.defaultDomains = orderDomains(value as string[]);
    if (validateSettings(candidate).length === 0) Object.assign(merged, { [field]: candidate[field] });
  }
  return merged;
}

/** Validates the whole result, not just the patch, so cross-field limits hold. Throws with every problem. */
export function saveSettings(ctx: ServiceContext, patch: Partial<WorkspaceSettings>): WorkspaceSettings {
  const current = getSettings(ctx);
  const next: WorkspaceSettings = { ...current };
  for (const field of Object.keys(current) as Array<keyof WorkspaceSettings>) {
    if (patch[field] !== undefined) Object.assign(next, { [field]: patch[field] });
  }
  if (Array.isArray(next.defaultDomains)) {
    const unknown = next.defaultDomains.filter((domain) => !(domain in DOMAIN_LABELS));
    next.defaultDomains = [...orderDomains(next.defaultDomains), ...unknown];
  }

  const problems = validateSettings(next);
  if (problems.length > 0) throw new Error(problems.join(" "));

  const changed: Record<string, { before: unknown; after: unknown }> = {};
  for (const field of Object.keys(next) as Array<keyof WorkspaceSettings>) {
    if (JSON.stringify(current[field]) !== JSON.stringify(next[field])) {
      changed[field] = { before: current[field], after: next[field] };
    }
  }
  if (Object.keys(changed).length === 0) return current;

  putDoc<StoredSettings>(ctx.workspace, "settings", {
    id: SETTINGS_ID,
    settings: next,
    updatedAt: nowIso(ctx),
    updatedBy: ctx.actor.name,
  });
  recordAudit(ctx, {
    action: "settings.update",
    entityType: "settings",
    entityId: SETTINGS_ID,
    summary: `Updated workspace settings: ${Object.keys(changed).join(", ")}`,
    detail: changed,
  });
  return next;
}
