import type { ProductAccess, ProductAccessLevel, ProductKey, ToolAccess } from "../model/types";

/**
 * Tool-level access for "View As".
 *
 * APS reports a project member's access per Forma product (none / member /
 * administrator) but not the tool-level permission templates behind it —
 * Issues, RFIs, Submittals and Forms each keep their own role-based settings
 * are not part of this capture. So tool access here is SIMULATED: each
 * product's access level maps to the capabilities Forma gives that level by
 * default, and every row says so in its `basis`. A hub that has tightened a
 * tool's permission template will grant less than this table shows.
 */

/** Product access levels, lowest first. Compared by rank, unlike folder actions. */
export const ACCESS_LEVELS: ProductAccessLevel[] = ["none", "member", "administrator"];

export function accessRank(level: ProductAccessLevel): number {
  const index = ACCESS_LEVELS.indexOf(level);
  return index < 0 ? 0 : index;
}

export const ACCESS_LABELS: Record<ProductAccessLevel, string> = {
  none: "No access",
  member: "Member",
  administrator: "Administrator",
};

/** Forma Admin product names as the Members page shows them. */
export const PRODUCT_LABELS: Record<string, string> = {
  projectAdministration: "Project Admin",
  docs: "Docs",
  build: "Build",
  designCollaboration: "Design Collaboration",
  modelCoordination: "Model Coordination",
  insight: "Insight",
  cost: "Cost Management",
  takeoff: "Takeoff",
  autoSpecs: "AutoSpecs",
  capitalPlanning: "Capital Planning",
};

/** Display order for products (persona editors, derived defaults). */
export const PRODUCT_ORDER: ProductKey[] = [
  "projectAdministration",
  "docs",
  "build",
  "designCollaboration",
  "modelCoordination",
  "cost",
  "takeoff",
  "insight",
  "autoSpecs",
  "capitalPlanning",
];

export function productLabel(key: ProductKey): string {
  return PRODUCT_LABELS[key] ?? key;
}

export type ToolDefinition = {
  /** Stable tool id, e.g. "issues". */
  tool: string;
  label: string;
  /** The Forma product whose access level governs the tool. */
  product: ProductKey;
  /** What a product member can do by default. */
  member: string;
  /** What a product administrator can do. Defaults to "Administer". */
  administrator?: string;
};

/**
 * Tools per product, in the order the View As panel lists them. The member
 * summaries are Forma's defaults for a product member; they are deliberately
 * short ("Create / edit assigned") because the panel is a matrix.
 */
export const TOOL_CATALOG: ToolDefinition[] = [
  { tool: "files", label: "Files", product: "docs", member: "Per folder permissions" },
  { tool: "issues", label: "Issues", product: "build", member: "Create / edit assigned" },
  { tool: "rfis", label: "RFIs", product: "build", member: "Create" },
  { tool: "submittals", label: "Submittals", product: "build", member: "Respond" },
  { tool: "forms", label: "Forms", product: "build", member: "Fill assigned" },
  { tool: "assets", label: "Assets", product: "build", member: "View / update" },
  { tool: "meetings", label: "Meetings", product: "build", member: "View / add items" },
  { tool: "dailyLogs", label: "Daily logs", product: "build", member: "View / add entries" },
  { tool: "cost", label: "Cost", product: "cost", member: "Per Cost permission settings" },
  { tool: "designCollaboration", label: "Design Collaboration", product: "designCollaboration", member: "View / consume packages" },
  { tool: "modelCoordination", label: "Model Coordination", product: "modelCoordination", member: "View models / clashes" },
  { tool: "takeoff", label: "Takeoff", product: "takeoff", member: "View / measure" },
  { tool: "insight", label: "Insight", product: "insight", member: "View dashboards" },
  { tool: "projectAdministration", label: "Project Admin", product: "projectAdministration", member: "View project settings" },
];

/** The minimum a persona needs for tool simulation (Persona satisfies it). */
export type ProductHolder = { products: ProductAccess[]; projectAdmin: boolean };

/**
 * A persona's access to one product. Duplicate entries resolve to the highest;
 * a project administrator is a Project Admin administrator whether or not the
 * product list says so (Forma grants it with the flag).
 */
export function productAccessFor(holder: ProductHolder, key: ProductKey): ProductAccessLevel {
  let best: ProductAccessLevel = "none";
  for (const entry of holder.products ?? []) {
    if (entry.key === key && accessRank(entry.access) > accessRank(best)) best = entry.access;
  }
  if (key === "projectAdministration" && holder.projectAdmin) best = "administrator";
  return best;
}

export type ToolSimulationContext = {
  /** A submittal manager mapping matches the persona. */
  submittalManager: boolean;
  /** Which mapping, for the basis text ("ROLE Project Manager"). */
  submittalManagerBasis?: string;
  /** Folder visibility from the file simulation, when folders were captured. */
  files?: { visible: number; total: number };
};

const NOT_EXPOSED = "tool permission settings and item assignments were not captured";

/**
 * Tool access derived from product access. Every catalogue tool is listed
 * (absent product ⇒ "No access"), followed by any extra product the persona
 * holds that the catalogue does not know, so nothing is silently dropped.
 */
export function simulateTools(holder: ProductHolder, context: ToolSimulationContext): ToolAccess[] {
  const out: ToolAccess[] = TOOL_CATALOG.map((definition) => toolAccess(holder, definition, context));

  const known = new Set(TOOL_CATALOG.map((definition) => definition.product));
  const extras = [...new Set((holder.products ?? []).map((entry) => entry.key))]
    .filter((key) => !known.has(key))
    .sort((a, b) => a.localeCompare(b));
  for (const key of extras) {
    out.push(toolAccess(holder, { tool: key, label: productLabel(key), product: key, member: "Member" }, context));
  }
  return out;
}

function toolAccess(holder: ProductHolder, definition: ToolDefinition, context: ToolSimulationContext): ToolAccess {
  const access = productAccessFor(holder, definition.product);
  const product = productLabel(definition.product);
  const base = { tool: definition.tool, label: definition.label, access };

  if (access === "none") {
    // A submittal manager mapping without Build access still cannot open
    // Submittals; say so rather than implying the mapping is enough.
    const extra =
      definition.tool === "submittals" && context.submittalManager
        ? ` A submittal manager mapping matches (${context.submittalManagerBasis ?? "manager"}), but it needs Build access to take effect.`
        : "";
    return { ...base, summary: "No access", basis: `No ${product} access on this persona.${extra}` };
  }

  if (access === "administrator") {
    const summary = definition.administrator ?? "Administer";
    return {
      ...base,
      summary,
      basis: `Simulated from ${product} administrator access — ${NOT_EXPOSED}, so this assumes full tool administration.`,
    };
  }

  if (definition.tool === "files") {
    const counts = context.files;
    const summary = counts ? `Per folder permissions (${counts.visible} of ${counts.total} folders visible)` : definition.member;
    return {
      ...base,
      summary,
      basis: `Simulated from ${product} member access; folder access comes from the captured explicit folder permissions.`,
    };
  }

  if (definition.tool === "submittals" && context.submittalManager) {
    const mapping = context.submittalManagerBasis ? `Submittal manager mapping ${context.submittalManagerBasis}` : "A submittal manager mapping";
    return {
      ...base,
      summary: "Manage",
      basis: `${mapping} matches this persona, with ${product} member access. Simulated — ${NOT_EXPOSED}.`,
    };
  }

  return {
    ...base,
    summary: definition.member,
    basis: `Simulated from ${product} member access — ${NOT_EXPOSED}, so this is Forma's default for a member.`,
  };
}

/** Tools governed by one product, for evidence lines ("Submittals: Respond"). */
export function toolsForProduct(tools: ToolAccess[], product: ProductKey): ToolAccess[] {
  const ids = new Set(TOOL_CATALOG.filter((definition) => definition.product === product).map((d) => d.tool));
  if (ids.size === 0) ids.add(product);
  return tools.filter((tool) => ids.has(tool.tool));
}
