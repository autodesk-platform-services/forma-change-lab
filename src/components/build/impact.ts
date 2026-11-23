import type { Persona, PermissionLevel, SimulationResult } from "@/lib/model/types";

/**
 * Persona impact: what a proposed change does to each test persona, computed
 * from two simulations (before and after). Folder access comes from
 * compareAccess / comparePersonaAccess; this module turns the review and
 * submittal parts of two SimulationResults into sentences.
 *
 * Pure and client-safe.
 */

export type FolderAccessDelta = { path: string; before: PermissionLevel; after: PermissionLevel };

export type PersonaImpact = {
  persona: Pick<Persona, "id" | "name" | "companyName" | "roleNames" | "projectAdmin">;
  folders: FolderAccessDelta[];
  /** Review and submittal participation changes, as sentences. */
  workflow: string[];
  /** Simulation could not run (e.g. the model lacks folders). */
  error?: string;
  warnings?: string[];
};

function stepId(step: { name: string; type: string }): string {
  return `${step.name.trim().toLowerCase()}|${step.type}`;
}

export function workflowImpact(before: SimulationResult, after: SimulationResult): string[] {
  const out: string[] = [];
  const was = new Map(before.reviews.map((review) => [review.workflowKey, review]));
  const now = new Map(after.reviews.map((review) => [review.workflowKey, review]));

  for (const [key, review] of now) {
    const previous = was.get(key);
    if (!previous) {
      const involved = review.canInitiate || review.steps.length > 0;
      if (involved) {
        const steps = review.steps.map((step) => `step ${step.order} "${step.name}"`).join(", ");
        out.push(
          `New workflow "${review.workflowName}": ${review.canInitiate ? "can initiate" : "cannot initiate"}` +
            (steps ? `; candidate in ${steps}` : ""),
        );
      }
      continue;
    }
    if (previous.canInitiate !== review.canInitiate) {
      out.push(`${review.canInitiate ? "Can now initiate" : "Can no longer initiate"} "${review.workflowName}"`);
    }
    const oldSteps = new Map(previous.steps.map((step) => [stepId(step), step]));
    const newSteps = new Map(review.steps.map((step) => [stepId(step), step]));
    for (const [id, step] of newSteps) {
      if (!oldSteps.has(id)) out.push(`Now a candidate in "${review.workflowName}" step ${step.order} "${step.name}"`);
    }
    for (const [id, step] of oldSteps) {
      if (!newSteps.has(id)) out.push(`No longer a candidate in "${review.workflowName}" step "${step.name}"`);
    }
  }
  for (const [key, review] of was) {
    if (now.has(key)) continue;
    if (review.canInitiate || review.steps.length > 0) out.push(`Workflow "${review.workflowName}" removed (was a participant)`);
  }

  if (before.submittals.isManager !== after.submittals.isManager) {
    out.push(after.submittals.isManager ? "Becomes a submittal manager" : "Is no longer a submittal manager");
  }
  return out;
}

/** Personas with any change first, then by name. */
export function sortImpacts(items: PersonaImpact[]): PersonaImpact[] {
  return [...items].sort((a, b) => {
    const changedA = a.folders.length + a.workflow.length > 0 ? 0 : 1;
    const changedB = b.folders.length + b.workflow.length > 0 ? 0 : 1;
    return changedA - changedB || a.persona.name.localeCompare(b.persona.name);
  });
}
