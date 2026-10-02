import type { ConfigModel, ReviewCandidates, Snapshot } from "@/lib/model/types";
import { normalizeName } from "@/components/status";

/**
 * Display names for the natural keys a ConfigModel stores (role keys, company
 * keys, member emails). Pure and client-safe; shared by the Build pages.
 */

export function roleName(model: Pick<ConfigModel, "roles">, key: string): string {
  const wanted = normalizeName(key);
  return model.roles.find((role) => role.key === wanted || normalizeName(role.name) === wanted)?.name ?? key;
}

export function companyName(model: Pick<ConfigModel, "companies">, key: string | undefined): string {
  if (!key) return "—";
  const wanted = normalizeName(key);
  return model.companies.find((company) => company.key === wanted || normalizeName(company.name) === wanted)?.name ?? key;
}

export function memberName(model: Pick<ConfigModel, "members">, email: string): string {
  const wanted = email.trim().toLowerCase();
  return model.members.find((member) => member.email.toLowerCase() === wanted)?.name ?? email;
}

/** "Architect, Design Consultant · Fabrikam Architects · jordan.lee@…", or "Any project member" when empty. */
export function candidatesText(model: Pick<ConfigModel, "roles" | "companies" | "members">, candidates: ReviewCandidates | undefined): string {
  const parts: string[] = [];
  const roles = (candidates?.roles ?? []).map((key) => roleName(model, key));
  const companies = (candidates?.companies ?? []).map((key) => companyName(model, key));
  const users = (candidates?.users ?? []).map((email) => memberName(model, email));
  if (roles.length) parts.push(roles.join(", "));
  if (companies.length) parts.push(companies.join(", "));
  if (users.length) parts.push(users.join(", "));
  return parts.length ? parts.join(" · ") : "Any project member";
}

/** "Production baseline 2026.09.17 · 2026 Standard Project Template" for pickers. */
export function snapshotOptionLabel(snapshot: Pick<Snapshot, "label" | "projectName" | "createdAt">): string {
  const project = snapshot.projectName && !snapshot.label.includes(snapshot.projectName) ? ` · ${snapshot.projectName}` : "";
  return `${snapshot.label}${project} (${snapshot.createdAt.slice(0, 10)})`;
}

/** Product keys in a stable, admin-friendly order: the project's enabled products first, then anything members hold. */
export function productKeys(model: Pick<ConfigModel, "project" | "members">): string[] {
  const keys: string[] = [];
  const add = (key: string) => {
    if (key && !keys.includes(key)) keys.push(key);
  };
  for (const product of model.project?.products ?? []) add(product.key);
  for (const member of model.members) for (const product of member.products) add(product.key);
  return keys;
}

const PRODUCT_LABELS: Record<string, string> = {
  projectAdministration: "Project Admin",
  docs: "Docs",
  build: "Build",
  designCollaboration: "Design Collaboration",
  modelCoordination: "Model Coordination",
  insight: "Insight",
  cost: "Cost",
  takeoff: "Takeoff",
  autoSpecs: "AutoSpecs",
  capitalPlanning: "Capital Planning",
};

export function productLabel(model: Pick<ConfigModel, "project"> | null, key: string): string {
  return model?.project?.products.find((product) => product.key === key)?.name ?? PRODUCT_LABELS[key] ?? key;
}

/** Splits a textarea / comma list into trimmed, non-empty, de-duplicated values. */
export function splitList(value: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of value.split(/[\n,]/)) {
    const item = raw.trim();
    if (!item || seen.has(item.toLowerCase())) continue;
    seen.add(item.toLowerCase());
    out.push(item);
  }
  return out;
}
