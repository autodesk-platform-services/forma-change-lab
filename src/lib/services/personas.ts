import "server-only";

import { comparePersonaAccess, simulatePersona } from "../engine/simulate";
import { emailKey, normalizeKey } from "../model/keys";
import type {
  Assertion,
  Persona,
  PermissionLevel,
  ProductAccess,
  ProductAccessLevel,
  RegressionTest,
  SimulationResult,
} from "../model/types";
import { deleteDoc, getDoc, listDocs, newId, putDoc } from "../store";
import { recordAudit } from "./audit";
import { nowIso, type ServiceContext } from "./context";
import { requireSandbox, sandboxBaseline } from "./sandboxes";
import { requireSnapshot } from "./snapshots";

/**
 * Test personas: a company, roles and product access that stand for a kind of
 * project member ("Subcontractor PM", "Owner Viewer").
 *
 * A persona is never an Autodesk account. Simulation computes what someone with
 * that company and those roles would get from the configuration alone, which
 * is why the same persona can be checked against a sandbox that only exists in
 * Change Lab.
 */

const ACCESS_LEVELS: ProductAccessLevel[] = ["none", "member", "administrator"];
const MAX_NAME_LENGTH = 80;

function byName(a: Persona, b: Persona): number {
  return a.name.localeCompare(b.name) || a.id.localeCompare(b.id);
}

export function listPersonas(ctx: ServiceContext): Persona[] {
  return listDocs<Persona>(ctx.workspace, "persona").sort(byName);
}

export function getPersona(ctx: ServiceContext, id: string): Persona | null {
  return getDoc<Persona>(ctx.workspace, "persona", id);
}

export function requirePersona(ctx: ServiceContext, id: string): Persona {
  const persona = getPersona(ctx, id);
  if (!persona) throw new Error(`Persona ${id} not found.`);
  return persona;
}

/** The persona an assertion evaluates as, for assertion kinds that have one. */
export function assertionPersonaId(assertion: Assertion): string | null {
  switch (assertion.kind) {
    case "folder_access":
    case "tool_access":
    case "review_can_initiate":
      return assertion.personaId;
    default:
      return null;
  }
}

export function savePersona(
  ctx: ServiceContext,
  input: Omit<Persona, "id" | "createdAt" | "updatedAt"> & { id?: string },
): Persona {
  const problems: string[] = [];
  const existing = input.id ? getPersona(ctx, input.id) : null;

  const name = (input.name ?? "").trim().replace(/\s+/g, " ");
  if (!name) problems.push("A persona needs a name.");
  else if (name.length > MAX_NAME_LENGTH) problems.push(`Persona names are limited to ${MAX_NAME_LENGTH} characters.`);
  else {
    const clash = listPersonas(ctx).find(
      (persona) => persona.id !== input.id && normalizeKey(persona.name) === normalizeKey(name),
    );
    if (clash) problems.push(`A persona named "${clash.name}" already exists.`);
  }

  const companyName = (input.companyName ?? "").trim().replace(/\s+/g, " ");
  if (!companyName) problems.push("Choose the company this persona works for.");

  const roleNames: string[] = [];
  const seenRoles = new Set<string>();
  for (const raw of input.roleNames ?? []) {
    const role = String(raw).trim().replace(/\s+/g, " ");
    if (!role || seenRoles.has(normalizeKey(role))) continue;
    seenRoles.add(normalizeKey(role));
    roleNames.push(role);
  }
  if (roleNames.length === 0) problems.push("Give the persona at least one role.");

  let email: string | undefined;
  if (input.email && input.email.trim()) {
    email = emailKey(input.email);
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) problems.push(`"${input.email.trim()}" is not an email address.`);
  }

  // One entry per product; the last one given wins.
  const productsByKey = new Map<string, ProductAccess>();
  for (const product of input.products ?? []) {
    const key = String(product?.key ?? "").trim();
    if (!key) continue;
    if (!ACCESS_LEVELS.includes(product.access)) {
      problems.push(`Product access for ${key} must be none, member or administrator.`);
      continue;
    }
    productsByKey.set(key, { key, access: product.access });
  }

  if (problems.length > 0) throw new Error(problems.join(" "));

  const now = nowIso(ctx);
  const persona: Persona = {
    id: existing?.id ?? input.id ?? newId("persona"),
    name,
    description: (input.description ?? "").trim(),
    companyName,
    roleNames,
    email,
    projectAdmin: input.projectAdmin === true,
    products: [...productsByKey.values()],
    createdAt: existing?.createdAt ?? now,
    updatedAt: now,
  };
  putDoc(ctx.workspace, "persona", persona);
  recordAudit(ctx, {
    action: existing ? "persona.update" : "persona.create",
    entityType: "persona",
    entityId: persona.id,
    summary: `${existing ? "Updated" : "Created"} persona "${persona.name}" (${persona.companyName} · ${persona.roleNames.join(", ")})`,
  });
  return persona;
}

/** Refused while a test still evaluates as this persona: the test would start erroring silently. */
export function deletePersona(ctx: ServiceContext, id: string): void {
  const persona = requirePersona(ctx, id);
  const users = listDocs<RegressionTest>(ctx.workspace, "test").filter(
    (test) => assertionPersonaId(test.assertion) === id,
  );
  if (users.length > 0) {
    const names = users.slice(0, 3).map((test) => `"${test.name}"`).join(", ");
    const more = users.length > 3 ? ` and ${users.length - 3} more` : "";
    throw new Error(`Persona "${persona.name}" is used by ${users.length} test(s): ${names}${more}. Delete or change those tests first.`);
  }
  deleteDoc(ctx.workspace, "persona", id);
  recordAudit(ctx, {
    action: "persona.delete",
    entityType: "persona",
    entityId: id,
    summary: `Deleted persona "${persona.name}"`,
  });
}

/**
 * "View As" against a sandbox (its working model, or its baseline with
 * `baseline: true`) or a stored snapshot. Read-only, so not audited.
 */
export function simulate(
  ctx: ServiceContext,
  input: { personaId: string; target: { kind: "sandbox" | "snapshot"; id: string }; baseline?: boolean },
): SimulationResult {
  const persona = requirePersona(ctx, input.personaId);
  if (input.target.kind === "sandbox") {
    const sandbox = requireSandbox(ctx, input.target.id);
    if (input.baseline) {
      const baseline = sandboxBaseline(ctx, sandbox);
      return simulatePersona(baseline.model, persona, { modelLabel: `${sandbox.name} (baseline)` });
    }
    return simulatePersona(sandbox.working, persona, { modelLabel: `${sandbox.name} (working)` });
  }
  if (input.target.kind === "snapshot") {
    const snapshot = requireSnapshot(ctx, input.target.id);
    return simulatePersona(snapshot.model, persona, { modelLabel: snapshot.label });
  }
  throw new Error(`Can't simulate against a ${String((input.target as { kind: unknown }).kind)}.`);
}

/** Folders where the persona's effective level differs between the sandbox's baseline and working model. */
export function compareAccess(
  ctx: ServiceContext,
  input: { personaId: string; sandboxId: string },
): Array<{ path: string; before: PermissionLevel; after: PermissionLevel }> {
  const persona = requirePersona(ctx, input.personaId);
  const sandbox = requireSandbox(ctx, input.sandboxId);
  const baseline = sandboxBaseline(ctx, sandbox);
  return comparePersonaAccess(baseline.model, sandbox.working, persona);
}
