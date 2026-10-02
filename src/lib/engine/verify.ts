import type { Change, ConfigModel, VerificationCheck } from "../model/types";
import { descriptorOf, nameBook, type NameBook } from "./entities";

/**
 * Read-back verification: for every change, does `actual` (captured AFTER the
 * write) now hold the change's `after` state (or lack the entity, for remove)?
 * One check per change, in input order. Compares semantically (action sets as
 * sets, keys normalised), ignoring ids and capture-only fields.
 *
 * - A modify is checked on the fields it changed (`change.fields`) — the same
 *   fields applyChanges writes — so unrelated drift in the target project does
 *   not turn a successful write into an exception. An add is checked on every
 *   compared field.
 * - A domain missing from `actual.domains` was not captured: the check fails
 *   with actual "not captured" rather than reading absence as success.
 * - An inheritance-only permission row counts as "no explicit permission".
 */
export function verifyChanges(changes: Change[], actual: ConfigModel): VerificationCheck[] {
  const names = nameBook(actual);
  return changes.map((change) => verifyOne(change, actual, names));
}

/** True when `model` already holds the change's target state (deployments skip these as "noop"). */
export function changeSatisfied(change: Change, model: ConfigModel): boolean {
  return verifyOne(change, model, nameBook(model)).ok;
}

function verifyOne(change: Change, actual: ConfigModel, names: NameBook): VerificationCheck {
  const descriptor = descriptorOf(change.entity);
  const base = { changeId: change.id, label: change.label };
  const checked =
    change.op === "modify" && change.fields?.length
      ? change.fields.map((item) => item.field)
      : descriptor.fieldNames(change.after, change.after);
  const expected = change.op === "remove" ? "absent" : descriptor.summarize(change.after, checked, names);

  if (!actual.domains.includes(change.domain)) return { ...base, ok: false, expected, actual: "not captured" };

  const current = descriptor.get(actual, change.key);
  if (change.op === "remove") {
    if (current === null || current === undefined) return { ...base, ok: true, expected, actual: "absent" };
    return { ...base, ok: false, expected, actual: descriptor.summarize(current, descriptor.fieldNames(current, current), names) };
  }
  if (current === null || current === undefined) return { ...base, ok: false, expected, actual: "absent" };

  const wanted = new Set(checked);
  const mismatched = descriptor
    .compare(current, change.after)
    .map((item) => item.field)
    .filter((name) => wanted.has(name));
  if (mismatched.length === 0) {
    return { ...base, ok: true, expected, actual: descriptor.summarize(current, checked, names) };
  }
  return {
    ...base,
    ok: false,
    expected: descriptor.summarize(change.after, mismatched, names),
    actual: descriptor.summarize(current, mismatched, names),
  };
}
