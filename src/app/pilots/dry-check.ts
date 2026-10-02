import "server-only";

import { applyChanges, lookupEntity, precheckChange } from "@/lib/engine/apply";
import { compareEntity } from "@/lib/engine/entities";
import { DOMAIN_LABELS } from "@/lib/model/model";
import type { Change, Domain } from "@/lib/model/types";
import type { ServiceContext } from "@/lib/services/context";
import { getSettings } from "@/lib/services/settings";

/**
 * A read-only rehearsal of a package against one project: capture the
 * domains the package touches, then ask the engine's precheck what a live
 * write would trip over (a missing folder, role or company) and which changes
 * are already in place. Nothing is written and no snapshot is stored.
 *
 * In the live workspace a capture costs real APS reads, so the pilots page
 * only runs this when an admin asks for it, one project at a time.
 */

export type DryCheckFailure = { changeId: string; label: string; reason: string };

export type DryCheck = {
  projectId: string;
  wouldApply: number;
  alreadyInPlace: number;
  failures: DryCheckFailure[];
  /** Capture warnings (truncated folder walk, unreadable domain). */
  warnings: string[];
  /** Set when the project could not be captured at all. */
  error?: string;
  durationMs: number;
};

/** Domains the precheck reads besides the changes' own: subjects and folders must resolve. */
const RESOLUTION_DOMAINS: Domain[] = ["companies", "roles", "members", "folders"];

export function dryCheckDomains(changes: Change[]): Domain[] {
  return [...new Set<Domain>([...changes.map((change) => change.domain), ...RESOLUTION_DOMAINS])];
}

function alreadyInPlace(model: Parameters<typeof precheckChange>[0], change: Change): boolean {
  const current = lookupEntity(model, change.entity, change.key);
  if (change.op === "remove") return current === null;
  if (current === null) return false;
  const diffs = compareEntity(change.entity, current, change.after);
  if (change.op === "modify" && change.fields?.length) {
    const fields = new Set(change.fields.map((item) => item.field));
    return diffs.every((diff) => !fields.has(diff.field));
  }
  return diffs.length === 0;
}

export async function dryCheckProject(ctx: ServiceContext, projectId: string, changes: Change[]): Promise<DryCheck> {
  const started = Date.now();
  const settings = getSettings(ctx);
  try {
    const result = await ctx.source.capture(projectId, {
      domains: dryCheckDomains(changes),
      maxFolders: settings.captureMaxFolders,
      maxDepth: settings.captureMaxDepth,
    });
    const model = result.model;
    let wouldApply = 0;
    let inPlace = 0;
    const failures: DryCheckFailure[] = [];
    // In package order, against the model as it would be after the earlier
    // changes: a new folder exists by the time its permissions are written.
    let working = model;
    for (const change of changes) {
      const reason = precheckChange(working, change);
      if (reason) failures.push({ changeId: change.id, label: change.label, reason });
      else if (alreadyInPlace(working, change)) inPlace += 1;
      else {
        wouldApply += 1;
        working = applyChanges(working, [change]);
      }
    }
    const missingDomains = dryCheckDomains(changes).filter((domain) => !model.domains.includes(domain));
    const warnings = [
      ...result.warnings,
      ...missingDomains.map((domain) => `${DOMAIN_LABELS[domain]} not captured`),
    ];
    return { projectId, wouldApply, alreadyInPlace: inPlace, failures, warnings, durationMs: Date.now() - started };
  } catch (error) {
    return {
      projectId,
      wouldApply: 0,
      alreadyInPlace: 0,
      failures: [],
      warnings: [],
      error: error instanceof Error ? error.message : String(error),
      durationMs: Date.now() - started,
    };
  }
}
