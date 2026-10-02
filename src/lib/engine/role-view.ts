import { emailKey, normalizeKey } from "../model/keys";
import type { ConfigModel, Member, Persona, ProductAccess, ProductKey, Role, SimulationResult } from "../model/types";
import { simulatePersona } from "./simulate";
import { PRODUCT_ORDER, productAccessFor, simulateTools } from "./tools";

export type RoleViewMember = {
  key: string;
  name: string;
  email: string;
  companyName: string;
  roleNames: string[];
  projectAdmin: boolean;
  products: ProductAccess[];
};

export type RoleProductDistribution = {
  key: ProductKey;
  none: number;
  member: number;
  administrator: number;
  total: number;
};

export type RoleViewResult = {
  role: Role;
  mode: "role" | "member";
  persona: Persona;
  simulation: SimulationResult;
  members: RoleViewMember[];
  products: RoleProductDistribution[];
  coverage: {
    folders: boolean;
    permissions: boolean;
    members: boolean;
    roles: boolean;
    companies: boolean;
    reviews: boolean;
    submittals: boolean;
  };
  warnings: string[];
};

function aliases(role: Role): Set<string> {
  return new Set([normalizeKey(role.key), normalizeKey(role.name)].filter(Boolean));
}

function matchesRole(role: Role, keys: Set<string>): boolean {
  return [...aliases(role)].some((key) => keys.has(key));
}

/** A removed role remains selectable when comparing a sandbox with its baseline. */
export function roleViewRoles(models: ConfigModel[]): Role[] {
  const roles = new Map<string, Role>();
  for (const model of models) {
    if (!model.domains.includes("roles")) continue;
    for (const role of model.roles) {
      const key = normalizeKey(role.name || role.key);
      if (key && !roles.has(key)) roles.set(key, { ...structuredClone(role), key });
    }
  }
  return [...roles.values()].sort((a, b) => a.name.localeCompare(b.name) || a.key.localeCompare(b.key));
}

function memberContext(model: ConfigModel, member: Member, rolesCaptured: boolean, companiesCaptured: boolean): RoleViewMember {
  const names = new Map<string, string>();
  for (const key of member.roleKeys) {
    const normalized = normalizeKey(key);
    const role = rolesCaptured ? model.roles.find((entry) => aliases(entry).has(normalized)) : undefined;
    const name = role?.name ?? key;
    names.set(normalizeKey(name), name);
  }
  const companyKey = normalizeKey(member.companyKey ?? "");
  const company = companiesCaptured
    ? model.companies.find((entry) => normalizeKey(entry.key) === companyKey || normalizeKey(entry.name) === companyKey)
    : undefined;
  return {
    key: member.key,
    name: member.name,
    email: member.email,
    companyName: company?.name ?? member.companyKey ?? "",
    roleNames: [...names.values()],
    projectAdmin: member.projectAdmin,
    products: structuredClone(member.products),
  };
}

function productDistributions(members: RoleViewMember[]): RoleProductDistribution[] {
  const known = new Set<ProductKey>(PRODUCT_ORDER);
  const extra = [...new Set(members.flatMap((member) => member.products.map((product) => product.key)))]
    .filter((key) => !known.has(key))
    .sort((a, b) => a.localeCompare(b));
  return [...PRODUCT_ORDER, ...extra].map((key) => {
    const counts: RoleProductDistribution = { key, none: 0, member: 0, administrator: 0, total: members.length };
    for (const member of members) counts[productAccessFor(member, key)] += 1;
    return counts;
  });
}

/**
 * Evaluate role grants without guessing the company, user, admin status or
 * product access of everyone with that role. A selected captured member adds
 * that member's complete captured context; it never switches Autodesk users.
 */
export function previewRole(
  model: ConfigModel,
  input: { role: Role; memberKey?: string; modelLabel?: string },
): RoleViewResult {
  if (!normalizeKey(input.role.name) || !normalizeKey(input.role.key)) throw new Error("Choose a captured role to preview.");
  const domains = new Set(model.domains);
  const coverage = {
    folders: domains.has("folders"),
    permissions: domains.has("permissions"),
    members: domains.has("members"),
    roles: domains.has("roles"),
    companies: domains.has("companies"),
    reviews: domains.has("reviews"),
    submittals: domains.has("submittals"),
  };
  const roleKeys = aliases(input.role);
  if (coverage.roles) {
    for (const role of model.roles) {
      if (matchesRole(role, roleKeys)) for (const key of aliases(role)) roleKeys.add(key);
    }
  }
  const matching = coverage.members
    ? model.members.filter((member) => member.roleKeys.some((key) => roleKeys.has(normalizeKey(key))))
    : [];
  const members = matching
    .map((member) => memberContext(model, member, coverage.roles, coverage.companies))
    .sort((a, b) => a.name.localeCompare(b.name) || a.key.localeCompare(b.key));
  let selected: RoleViewMember | undefined;
  if (input.memberKey !== undefined) {
    if (!coverage.members) throw new Error("Members were not captured; a member preview is unavailable.");
    selected = members.find((member) => emailKey(member.key) === emailKey(input.memberKey!));
    if (!selected) throw new Error(`The selected member does not have the ${input.role.name} role in this model.`);
  }
  const persona: Persona = {
    id: `role-view:${normalizeKey(input.role.name)}${selected ? `:${emailKey(selected.key)}` : ""}`,
    name: selected ? `${selected.name} (${input.role.name})` : input.role.name,
    description: selected ? "Preview of a captured member's accumulated access." : "Preview of role and Everyone grants only.",
    companyName: selected?.companyName ?? "",
    roleNames: selected ? [...selected.roleNames] : [input.role.name],
    ...(selected ? { email: selected.email } : {}),
    projectAdmin: selected?.projectAdmin ?? false,
    products: selected ? structuredClone(selected.products) : [],
    createdAt: model.capturedAt,
    updatedAt: model.capturedAt,
  };
  const simulation = simulatePersona(model, persona, { modelLabel: input.modelLabel });
  const warnings = [...model.warnings, ...simulation.warnings.filter((warning) => !warning.startsWith("Folder permissions not captured"))];
  if (!coverage.folders || !coverage.permissions) {
    simulation.files = [];
    if (!coverage.permissions) warnings.push("Folder permissions not captured — folder access is unknown and is not shown.");
    // Avoid a misleading '0 of N folders visible' in the Files tool summary.
    simulation.tools = simulateTools(persona, {
      submittalManager: simulation.submittals.isManager,
      submittalManagerBasis: simulation.submittals.basis,
    }).map((tool) => tool.tool === "files" && tool.access !== "none"
      ? { ...tool, basis: "Simulated from Docs product access; folder visibility is unknown because folder structure or permissions were not captured." }
      : tool);
  }
  if (!coverage.reviews) simulation.reviews = [];
  if (!coverage.members) warnings.push("Members not captured — membership and product-access variation for this role are unknown.");
  if (!coverage.roles) warnings.push("Roles not captured — role assignments cannot be fully resolved in this model.");
  if (!coverage.companies) warnings.push("Companies not captured — company context cannot be fully resolved in this model.");
  if (!coverage.submittals) warnings.push("Submittal settings not captured — manager access is unknown.");
  if (!selected) {
    simulation.tools = [];
    warnings.push("A role alone does not determine product or tool access. Select a captured member to include company, user, other-role and administrator access.");
  } else {
    // The admin flag is independent of captured product membership. Tool
    // overrides (including Cost-specific exceptions) are not captured, so
    // member defaults must not look like an administrator's complete powers.
    if (selected.projectAdmin) {
      simulation.tools = simulation.tools.map((tool) => tool.access === "member" ? {
        ...tool,
        summary: "Administrator context — validate tool settings",
        basis: "Captured product member access plus project administrator status. Administrator overrides and tool-specific exceptions require validation in Forma; tool permission settings and item assignments were not captured.",
      } : tool);
    }
    const unknownRoles = selected.roleNames.filter((name) => !coverage.roles || !model.roles.some((role) => aliases(role).has(normalizeKey(name))));
    if (unknownRoles.length) warnings.push(`Member role context is incomplete: ${unknownRoles.join(", ")}. Natural keys are used where display names are unavailable.`);
    if (selected.companyName && (!coverage.companies || !model.companies.some((company) => normalizeKey(company.key) === normalizeKey(selected.companyName) || normalizeKey(company.name) === normalizeKey(selected.companyName)))) {
      warnings.push("Member company context is incomplete. Its captured natural key is used where the company name is unavailable.");
    }
  }
  const uniqueWarnings = [...new Set(warnings)];
  simulation.warnings = [...uniqueWarnings];
  return {
    role: structuredClone(input.role),
    mode: selected ? "member" : "role",
    persona,
    simulation,
    members,
    products: coverage.members ? productDistributions(members) : [],
    coverage,
    warnings: uniqueWarnings,
  };
}
