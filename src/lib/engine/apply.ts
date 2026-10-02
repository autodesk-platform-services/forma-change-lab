import { DOMAIN_LABELS, cloneModel } from "../model/model";
import { folderKey, normalizeKey, normalizePath, parentPath, subjectKeyFor } from "../model/keys";
import type { Change, ConfigModel, FolderNode, FolderPermission, Member, ReviewWorkflow, SubmittalManagerMapping } from "../model/types";
import { descriptorOf, nameBookFromChanges, weakerSupport } from "./entities";
import { recomputeInheritance } from "./inheritance";

/**
 * Pure: returns a new model with `changes` applied (add → insert `after`,
 * remove → delete by key, modify → replace with `after`). Never mutates input.
 * Applying diffModels(a, b) to a must yield a model whose diff against b is empty.
 *
 * Details that matter when the target is a different project than the one the
 * change was captured from (a deployment):
 * - modify writes only the change's `fields` onto the target's entity, so the
 *   target keeps its own ids and anything the change did not touch;
 * - modify of an entity the target lacks inserts `after`;
 * - removing an explicit permission leaves the row's inherited actions, as
 *   Docs does; inheritance is recomputed after any folder/permission change.
 * applyChanges never refuses a change: sources call precheckChange() first to
 * report changes that cannot apply ("Role 'Subcontractor' does not exist…").
 */
export function applyChanges(model: ConfigModel, changes: Change[]): ConfigModel {
  const out = cloneModel(model);
  let touchesPermissions = false;
  for (const change of changes) {
    const descriptor = descriptorOf(change.entity);
    if (change.op === "remove") {
      descriptor.remove(out, change.key);
    } else {
      const fields = change.op === "modify" && change.fields?.length ? change.fields.map((item) => item.field) : undefined;
      descriptor.upsert(out, change.key, change.after, fields);
    }
    if (change.entity === "folder" || change.entity === "permission") touchesPermissions = true;
  }
  return touchesPermissions ? recomputeInheritance(out) : out;
}

/**
 * Inverse changes (add↔remove, modify swaps before/after), in reverse order. Used for rollback.
 *
 * Ids stay the same (same entity, same key). `reversible` and `risk` come from
 * the registry for the inverse op; `support` is kept unless the registry rates
 * the inverse op lower — undoing a folder add is a folder removal, which
 * Change Lab never performs through the API, so it is `manual`.
 *
 * Labels are rebuilt for the inverse op. Pass the model(s) involved (e.g. the
 * pre-deploy snapshot) to resolve role/company names inside member and review
 * labels; without them names come from the changes themselves, then from the
 * title-cased key ("bim manager" → "Bim Manager").
 */
export function invertChanges(changes: Change[], namesFrom: ConfigModel | ConfigModel[] = []): Change[] {
  const names = nameBookFromChanges(changes, Array.isArray(namesFrom) ? namesFrom : [namesFrom]);
  return [...changes].reverse().map((change) => {
    const descriptor = descriptorOf(change.entity);
    const op: Change["op"] = change.op === "add" ? "remove" : change.op === "remove" ? "add" : "modify";
    const before = structuredClone(change.after ?? null);
    const after = structuredClone(change.before ?? null);
    const inverse: Change = {
      ...change,
      op,
      before,
      after,
      label: descriptor.label(op, before, after, names),
      support: weakerSupport(change.support, descriptor.support[op]),
      reversible: descriptor.reversible[op],
      risk: descriptor.risk(op, before, after),
    };
    if (op === "modify") {
      inverse.fields = change.fields
        ? change.fields.map((item) => ({ field: item.field, before: structuredClone(item.after), after: structuredClone(item.before) }))
        : descriptor.compare(before, after);
    } else {
      delete inverse.fields;
    }
    return inverse;
  });
}

/** Current value of an entity in a model, or null when absent. */
export function lookupEntity(model: ConfigModel, entity: Change["entity"], key: string): unknown | null {
  const found = descriptorOf(entity).get(model, key);
  return found === null || found === undefined ? null : structuredClone(found);
}

/**
 * Why `change` cannot be applied to `model`, or null when it can. Checks what
 * a live write would trip over: the domain must be captured, a permission's
 * folder and subject must exist, a member's roles/company must exist, review
 * candidates and submittal managers must resolve, a new folder needs its
 * parent. Only checks against domains the model actually captured. Messages
 * match the live source's wording.
 */
export function precheckChange(model: ConfigModel, change: Change): string | null {
  if (!model.domains.includes(change.domain)) return `${DOMAIN_LABELS[change.domain]} not captured in this project`;
  if (change.op === "remove") return null;
  const after = change.after;
  if (after === null || after === undefined) return `Change "${change.label}" has no target state`;

  const has = (domain: ConfigModel["domains"][number]) => model.domains.includes(domain);
  const roleMissing = (key: string) =>
    has("roles") && !model.roles.some((role) => normalizeKey(role.name) === normalizeKey(key))
      ? `Role '${key}' does not exist in this project`
      : null;
  const companyMissing = (key: string) =>
    has("companies") && !model.companies.some((company) => normalizeKey(company.name) === normalizeKey(key))
      ? `Company '${key}' does not exist in this project`
      : null;
  const userMissing = (email: string) =>
    has("members") && !model.members.some((member) => member.email.trim().toLowerCase() === email.trim().toLowerCase())
      ? `User ${email} is not a member of this project`
      : null;
  const folderMissing = (path: string) =>
    has("folders") && !model.folders.some((node) => folderKey(node.path) === folderKey(path))
      ? `Folder ${normalizePath(path)} does not exist in this project`
      : null;
  const subjectMissing = (type: string, key: string, name: string) => {
    if (type === "ROLE") return roleMissing(name || key);
    if (type === "COMPANY") return companyMissing(name || key);
    if (type === "USER") return userMissing(subjectKeyFor("USER", key));
    return null;
  };

  switch (change.entity) {
    case "permission": {
      const row = after as FolderPermission;
      return folderMissing(row.folderPath || row.folderKey) ?? subjectMissing(row.subjectType, row.subjectKey, row.subjectName);
    }
    case "folder": {
      const node = after as FolderNode;
      const parent = parentPath(node.path);
      return parent ? folderMissing(parent) : null;
    }
    case "member": {
      const item = after as Member;
      for (const key of item.roleKeys ?? []) {
        const missing = roleMissing(key);
        if (missing) return missing;
      }
      return item.companyKey ? companyMissing(item.companyKey) : null;
    }
    case "reviewWorkflow": {
      const workflow = after as ReviewWorkflow;
      const groups = [workflow.initiators, ...(workflow.steps ?? []).map((step) => step.candidates)];
      for (const group of groups) {
        for (const key of group?.roles ?? []) if (roleMissing(key)) return roleMissing(key);
        for (const key of group?.companies ?? []) if (companyMissing(key)) return companyMissing(key);
        for (const email of group?.users ?? []) if (userMissing(email)) return userMissing(email);
      }
      return null;
    }
    case "submittalManager": {
      const mapping = after as SubmittalManagerMapping;
      return subjectMissing(mapping.subjectType, mapping.subjectKey, mapping.subjectName);
    }
    default:
      return null;
  }
}
