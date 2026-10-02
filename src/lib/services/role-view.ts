import "server-only";

import { previewRole, roleViewRoles, type RoleViewResult } from "../engine/role-view";
import { normalizeKey } from "../model/keys";
import type { ConfigModel, Role } from "../model/types";
import type { ServiceContext } from "./context";
import { requireSandbox, sandboxBaseline } from "./sandboxes";
import { requireSnapshot } from "./snapshots";

export type LoadedRoleView = {
  label: string;
  baselineLabel?: string;
  model: ConfigModel;
  baseline?: ConfigModel;
  roles: Role[];
  selectedRole: Role | null;
  after: RoleViewResult | null;
  before: RoleViewResult | null;
  warnings: string[];
};

/** Read only stored, workspace-scoped configuration; never requests a live capture. */
export function loadRoleView(ctx: ServiceContext, input: {
  target: { kind: "sandbox" | "snapshot"; id: string };
  view?: "baseline" | "working";
  roleKey?: string;
  memberKey?: string;
}): LoadedRoleView {
  let model: ConfigModel;
  let baseline: ConfigModel | undefined;
  let label: string;
  let baselineLabel: string | undefined;
  let warnings: string[];
  if (input.target.kind === "sandbox") {
    const sandbox = requireSandbox(ctx, input.target.id);
    const snapshot = sandboxBaseline(ctx, sandbox);
    if (input.view === "baseline") {
      model = snapshot.model;
      label = snapshot.label;
      warnings = [...snapshot.warnings];
    } else {
      model = sandbox.working;
      baseline = snapshot.model;
      label = `${sandbox.name} (working copy)`;
      baselineLabel = snapshot.label;
      warnings = [...snapshot.warnings.map((warning) => `Baseline capture: ${warning}`)];
    }
  } else {
    const snapshot = requireSnapshot(ctx, input.target.id);
    model = snapshot.model;
    label = snapshot.label;
    warnings = [...snapshot.warnings];
  }
  const roles = roleViewRoles(baseline ? [model, baseline] : [model]);
  const key = normalizeKey(input.roleKey ?? "");
  const selectedRole = key ? roles.find((role) => role.key === key || normalizeKey(role.name) === key) ?? null : roles[0] ?? null;
  if (key && !selectedRole) throw new Error("The selected role is not in this configuration's captured role catalogue.");
  if (!selectedRole && input.memberKey) throw new Error("Choose a captured role before selecting member context.");
  const memberKey = input.memberKey?.trim() || undefined;
  const after = selectedRole ? previewRole(model, { role: selectedRole, memberKey, modelLabel: label }) : null;
  let before: RoleViewResult | null = null;
  if (selectedRole && baseline) {
    try {
      before = previewRole(baseline, { role: selectedRole, memberKey, modelLabel: baselineLabel });
    } catch (error) {
      // A newly added role member may not exist in the baseline. Preserve the
      // current preview without comparing it to somebody else's access.
      warnings.push(`Baseline comparison unavailable: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  return { label, baselineLabel, model, baseline, roles, selectedRole, after, before, warnings: [...new Set(warnings)] };
}
