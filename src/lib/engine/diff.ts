import { ALL_DOMAINS } from "../model/model";
import type { Change, ConfigModel, Domain } from "../model/types";
import {
  ENTITY_DESCRIPTORS,
  ENTITY_ORDER,
  GROUP_ORDER,
  buildChange,
  compareText,
  domainIndex,
  entityIndex,
  nameBook,
} from "./entities";

/**
 * Structural diff between two configuration models, keyed by natural keys.
 * CONTRACT (implemented by the engine builder): deterministic order
 * (domain display order, then key), one Change per changed entity, stable ids
 * via changeId(entity, key), human labels like
 * "Subcontractor loses Download on /Project Files/Commercial".
 * Only domains present in BOTH models (and in options.domains, when given) are compared.
 *
 * Within a domain that holds several entity kinds (submittals, assets, issues,
 * takeoff) changes are kept together per kind, in registry order, then by key.
 * Inheritance-only permission rows never appear (see engine/inheritance.ts).
 */
export function diffModels(before: ConfigModel, after: ConfigModel, options?: { domains?: Domain[] }): Change[] {
  const allowed = options?.domains ? new Set(options.domains) : null;
  const domains = new Set(
    ALL_DOMAINS.filter(
      (domain) => before.domains.includes(domain) && after.domains.includes(domain) && (!allowed || allowed.has(domain)),
    ),
  );
  // Labels use the names the admin is moving to, falling back to the old ones.
  const names = nameBook(after, before);
  const changes: Change[] = [];

  for (const entity of ENTITY_ORDER) {
    const descriptor = ENTITY_DESCRIPTORS[entity];
    if (!domains.has(descriptor.domain)) continue;
    const b = new Map(descriptor.list(before).map(({ key, item }) => [key, item]));
    const a = new Map(descriptor.list(after).map(({ key, item }) => [key, item]));
    const keys = [...new Set([...b.keys(), ...a.keys()])].sort(compareText);
    for (const key of keys) {
      const was = b.get(key);
      const now = a.get(key);
      if (was !== undefined && now === undefined) changes.push(buildChange(entity, "remove", key, was, null, names));
      else if (was === undefined && now !== undefined) changes.push(buildChange(entity, "add", key, null, now, names));
      else if (descriptor.compare(was, now).length > 0) changes.push(buildChange(entity, "modify", key, was, now, names));
    }
  }

  return changes.sort(
    (x, y) =>
      domainIndex(x.domain) - domainIndex(y.domain) ||
      entityIndex(x.entity) - entityIndex(y.entity) ||
      compareText(x.key, y.key),
  );
}

/** Groups changes for display ("Permissions", "Reviews", …) in display order. */
export function groupChanges(changes: Change[]): Array<{ group: string; changes: Change[] }> {
  const byGroup = new Map<string, Change[]>();
  for (const change of changes) {
    const bucket = byGroup.get(change.group) ?? [];
    bucket.push(change);
    byGroup.set(change.group, bucket);
  }
  const known = GROUP_ORDER.filter((group) => byGroup.has(group));
  const unknown = [...byGroup.keys()].filter((group) => !GROUP_ORDER.includes(group));
  return [...known, ...unknown].map((group) => ({ group, changes: byGroup.get(group) as Change[] }));
}
