import "server-only";

import { PRODUCT_ORDER, productLabel } from "@/lib/engine/tools";
import type { ConfigModel, Persona, Sandbox, Snapshot, TestRun, TestStatus } from "@/lib/model/types";
import type { ServiceContext } from "@/lib/services/context";
import { listSandboxes } from "@/lib/services/sandboxes";
import { listSnapshots } from "@/lib/services/snapshots";
import { listTestRuns } from "@/lib/services/tests";
import { folderTree, formatDate } from "@/components/status";
import type { BuilderOptions, Option, SchemaOption } from "./types";

/**
 * Server-side helpers shared by the Test pages (personas, simulate, tests).
 * They only read through services; nothing here writes.
 */

/**
 * The model pickers read from: the newest pinned baseline snapshot, else the
 * newest snapshot. A baseline is the production standard, so its folders,
 * roles and workflows are what tests and personas should be written against.
 */
export function referenceSnapshot(ctx: ServiceContext, snapshots: Snapshot[] = listSnapshots(ctx)): Snapshot | null {
  return snapshots.find((snapshot) => snapshot.kind === "baseline" && snapshot.pinned) ?? snapshots[0] ?? null;
}

function uniqueSorted(values: Iterable<string>): string[] {
  return [...new Set([...values].map((value) => value.trim()).filter(Boolean))].sort((a, b) =>
    a.localeCompare(b, "en", { numeric: true, sensitivity: "base" }),
  );
}

export function productOptions(): Option[] {
  return PRODUCT_ORDER.map((key) => ({ value: key, label: productLabel(key) }));
}

/**
 * Picker lists for the assertion builder. Folders, roles, workflows… come from
 * the reference model; dataset schemas are merged across recent snapshots, so
 * a new schema (e.g. the Classifications migration) can be tested before it is
 * the baseline.
 */
export function builderOptions(ctx: ServiceContext, personas: Persona[], snapshots: Snapshot[] = listSnapshots(ctx)): BuilderOptions {
  const reference = referenceSnapshot(ctx, snapshots);
  const model: ConfigModel | null = reference?.model ?? null;

  const schema = new Map<string, Set<string>>();
  const schemaSources = [reference, ...snapshots.filter((snapshot) => snapshot.domains.includes("takeoff")).slice(0, 12)];
  const classificationSystems = new Set<string>();
  for (const snapshot of schemaSources) {
    if (!snapshot || !snapshot.domains.includes("takeoff")) continue;
    for (const entity of snapshot.model.takeoff?.dataSchema ?? []) {
      const fields = schema.get(entity.entity) ?? new Set<string>();
      for (const field of entity.fields ?? []) fields.add(field);
      schema.set(entity.entity, fields);
    }
    for (const system of snapshot.model.takeoff?.classificationSystems ?? []) classificationSystems.add(system.name);
  }
  const schemaOptions: SchemaOption[] = [...schema.entries()]
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([entity, fields]) => ({ entity, fields: [...fields] }));

  return {
    referenceLabel: reference?.label ?? null,
    personas: personas.map((persona) => ({ value: persona.id, label: persona.name })),
    folders: model ? folderTree(model.folders ?? []).map(({ folder, depth }) => ({ path: folder.path, name: folder.name, depth })) : [],
    roles: uniqueSorted((model?.roles ?? []).map((role) => role.name)),
    companies: uniqueSorted((model?.companies ?? []).map((company) => company.name)),
    users: uniqueSorted((model?.members ?? []).map((member) => member.email)),
    workflows: (model?.reviews?.workflows ?? [])
      .map((workflow) => ({
        name: workflow.name,
        status: String(workflow.status ?? ""),
        steps: [...(workflow.steps ?? [])]
          .sort((a, b) => a.order - b.order)
          .map((step) => ({ order: step.order, name: step.name, type: String(step.type) })),
      }))
      .sort((a, b) => a.name.localeCompare(b.name)),
    products: productOptions(),
    schema: schemaOptions,
    classificationSystems: uniqueSorted(classificationSystems),
    issueAttributes: uniqueSorted((model?.issues?.customAttributes ?? []).map((attribute) => attribute.name)),
    assetAttributes: uniqueSorted((model?.assets?.customAttributes ?? []).map((attribute) => attribute.name)),
    formTemplates: uniqueSorted((model?.forms?.templates ?? []).map((template) => template.name)),
    issueTypes: uniqueSorted((model?.issues?.types ?? []).map((type) => type.title)),
    locations: uniqueSorted((model?.locations?.nodes ?? []).map((node) => node.path)),
  };
}

// ---------------------------------------------------------------------------
// Run targets
// ---------------------------------------------------------------------------

export type TargetGroup = { label: string; options: Option[] };

function snapshotOption(snapshot: Snapshot): Option {
  const project = snapshot.projectName && !snapshot.label.includes(snapshot.projectName) ? ` · ${snapshot.projectName}` : "";
  const pin = snapshot.pinned ? " · pinned" : "";
  return { value: `snapshot:${snapshot.id}`, label: `${snapshot.label}${project} · ${formatDate(snapshot.createdAt)}${pin}` };
}

function sandboxOption(sandbox: Sandbox): Option {
  return { value: `sandbox:${sandbox.id}`, label: `${sandbox.name}${sandbox.status === "active" ? "" : ` (${sandbox.status})`}` };
}

/** Sandboxes (active first), then baselines and captures, then deployment snapshots. */
export function modelTargetGroups(sandboxes: Sandbox[], snapshots: Snapshot[]): TargetGroup[] {
  const ordered = [
    ...sandboxes.filter((sandbox) => sandbox.status === "active"),
    ...sandboxes.filter((sandbox) => sandbox.status === "packaged"),
    ...sandboxes.filter((sandbox) => sandbox.status === "archived"),
  ];
  const kept = snapshots.filter((snapshot) => snapshot.kind === "baseline" || snapshot.kind === "capture" || snapshot.kind === "sandbox");
  // Pinned baselines, other baselines, then captures; newest first within each (sort is stable).
  const rank = (snapshot: Snapshot) => (snapshot.kind === "baseline" ? (snapshot.pinned ? 0 : 1) : 2);
  const baselines = [...kept].sort((a, b) => rank(a) - rank(b));
  const deployment = snapshots.filter((snapshot) => !kept.includes(snapshot));
  return [
    { label: "Sandboxes", options: ordered.map(sandboxOption) },
    { label: "Baselines and captures", options: baselines.map(snapshotOption) },
    { label: "Deployment snapshots", options: deployment.map(snapshotOption) },
  ].filter((group) => group.options.length > 0);
}

/**
 * Every target a test run can use: sandboxes, snapshots and — for a fresh
 * capture — the hub's projects. Listing live projects reads APS; a failure is
 * reported rather than breaking the page.
 */
export async function runTargetGroups(ctx: ServiceContext): Promise<{ groups: TargetGroup[]; projectsProblem: string | null; defaultValue: string }> {
  const sandboxes = listSandboxes(ctx);
  const snapshots = listSnapshots(ctx);
  const groups = modelTargetGroups(sandboxes, snapshots);
  let projectsProblem: string | null = null;
  try {
    const projects = await ctx.source.listProjects({ includeTemplates: true });
    const sorted = [...projects].filter((project) => !project.isSandbox).sort((a, b) => a.name.localeCompare(b.name));
    if (sorted.length > 0) {
      groups.push({
        label: ctx.workspace === "live" ? "Projects (fresh read-only capture)" : "Demo projects (fresh capture)",
        options: sorted.map((project) => ({
          value: `project:${project.id}`,
          label: `${project.name}${project.classification && project.classification !== "production" ? ` (${project.classification})` : ""}`,
        })),
      });
    }
  } catch (error) {
    projectsProblem = `Projects could not be listed: ${error instanceof Error ? error.message : String(error)}`;
  }
  const active = sandboxes.find((sandbox) => sandbox.status === "active");
  const baseline = referenceSnapshot(ctx, snapshots);
  const defaultValue = active ? `sandbox:${active.id}` : baseline ? `snapshot:${baseline.id}` : groups[0]?.options[0]?.value ?? "";
  return { groups, projectsProblem, defaultValue };
}

/** "sandbox:ID" → { kind, id }; null for anything else. */
export function parseTarget(value: string | undefined | null): { kind: "sandbox" | "snapshot" | "project"; id: string } | null {
  if (!value) return null;
  const index = value.indexOf(":");
  if (index <= 0) return null;
  const kind = value.slice(0, index);
  const id = value.slice(index + 1).trim();
  if (!id || (kind !== "sandbox" && kind !== "snapshot" && kind !== "project")) return null;
  return { kind, id };
}

// ---------------------------------------------------------------------------
// Last results
// ---------------------------------------------------------------------------

export type LastResult = {
  runId: string;
  targetKind: TestRun["target"]["kind"];
  targetLabel: string;
  status: TestStatus;
  message: string;
  at: string;
};

/**
 * Per test: its latest result on each distinct target (sandbox, snapshot,
 * project, deployment), newest first. Deployment runs count per deployment,
 * so 20 Wave 1 projects show as one entry — the newest.
 */
export function lastResultsByTest(runs: TestRun[], perTest = 3): Map<string, LastResult[]> {
  const out = new Map<string, LastResult[]>();
  const seen = new Map<string, Set<string>>();
  for (const run of runs) {
    const targetKey = `${run.target.kind}:${run.target.id}`;
    for (const result of run.results) {
      const keys = seen.get(result.testId) ?? new Set<string>();
      if (keys.has(targetKey)) continue;
      keys.add(targetKey);
      seen.set(result.testId, keys);
      const list = out.get(result.testId) ?? [];
      if (list.length >= perTest) continue;
      list.push({
        runId: run.id,
        targetKind: run.target.kind,
        targetLabel: run.target.label,
        status: result.status,
        message: result.message,
        at: run.startedAt,
      });
      out.set(result.testId, list);
    }
  }
  return out;
}

export function recentRuns(ctx: ServiceContext, limit = 300): TestRun[] {
  return listTestRuns(ctx, { limit });
}
