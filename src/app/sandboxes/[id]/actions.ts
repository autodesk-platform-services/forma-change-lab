"use server";

import { revalidatePath } from "next/cache";
import type { ActionResult } from "@/app/actions";
import { requireServiceContext } from "@/lib/context";
import { emailKey, normalizeKey } from "@/lib/model/keys";
import { PERMISSION_LEVELS } from "@/lib/model/permissions";
import type {
  CustomAttribute,
  Edit,
  PermissionLevel,
  ProductAccess,
  ProductAccessLevel,
  ReviewCandidates,
  ReviewStep,
  ReviewWorkflow,
  Sandbox,
  SubjectType,
  SubmittalManagerMapping,
  TestSuite,
} from "@/lib/model/types";
import type { ServiceContext } from "@/lib/services/context";
import {
  applySandboxEdits,
  archiveSandbox,
  getSandbox,
  resetSandbox,
  revertSandboxChange,
} from "@/lib/services/sandboxes";
import { runTestSuite } from "@/lib/services/tests";

/**
 * Sandbox workbench actions. Every edit goes through applySandboxEdits (all or
 * nothing, audited); the readable Error it throws is returned as the message.
 * None of these write to Forma — a sandbox is a model until a deployment wave
 * applies an approved package.
 */

// ---------------------------------------------------------------------------
// Form helpers (not exported: a "use server" file may export async functions only)
// ---------------------------------------------------------------------------

function text(formData: FormData, name: string): string {
  return String(formData.get(name) ?? "").trim();
}

function values(formData: FormData, name: string): string[] {
  return formData
    .getAll(name)
    .map((value) => String(value).trim())
    .filter(Boolean);
}

function lines(value: string): string[] {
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

function failure(error: unknown): ActionResult {
  return { ok: false, message: error instanceof Error ? error.message : String(error) };
}

function refresh(sandboxId: string): void {
  revalidatePath(`/sandboxes/${sandboxId}`);
  revalidatePath("/sandboxes");
  revalidatePath("/changes");
  revalidatePath("/");
}

/** Loads the sandbox named by the form, runs `work`, refreshes the pages that show it. */
async function withSandbox(
  formData: FormData,
  work: (ctx: ServiceContext, sandbox: Sandbox) => string | Promise<string>,
): Promise<ActionResult> {
  try {
    const ctx = await requireServiceContext();
    const id = text(formData, "sandboxId");
    const sandbox = id ? getSandbox(ctx, id) : null;
    if (!sandbox) throw new Error(`Sandbox ${id || "(none)"} was not found in this workspace.`);
    const message = await work(ctx, sandbox);
    refresh(sandbox.id);
    return { ok: true, message };
  } catch (error) {
    return failure(error);
  }
}

/** Applies edits and returns the edit-log line(s) as the confirmation. */
function applyEdits(ctx: ServiceContext, sandbox: Sandbox, edits: Edit[]): string {
  const updated = applySandboxEdits(ctx, sandbox.id, edits);
  const added = updated.edits.slice(-edits.length).map((entry) => entry.summary);
  return added.length ? `Saved. ${added.join(". ")}.` : "Saved.";
}

function wholeDays(value: string, label: string): number {
  const days = Number(value);
  // APS Reviews accepts 1–99 days ("Time allowed") on REVIEWER/APPROVER steps.
  if (!Number.isInteger(days) || days < 1 || days > 99) throw new Error(`${label} must be a whole number of days from 1 to 99.`);
  return days;
}

function findWorkflow(sandbox: Sandbox, name: string): ReviewWorkflow {
  const key = normalizeKey(name);
  const workflow = sandbox.working.reviews.workflows.find((candidate) => normalizeKey(candidate.name) === key);
  if (!workflow) throw new Error(`Review workflow "${name}" is not in this sandbox.`);
  return structuredClone(workflow);
}

function renumber(steps: ReviewStep[]): ReviewStep[] {
  return [...steps].sort((a, b) => a.order - b.order).map((step, index) => ({ ...step, order: index + 1 }));
}

function candidatesFrom(formData: FormData, prefix: string, keepUsers: string[] = []): ReviewCandidates {
  return {
    roles: values(formData, `${prefix}Roles`),
    companies: values(formData, `${prefix}Companies`),
    users: [...new Set([...keepUsers, ...lines(text(formData, `${prefix}Users`)).map(emailKey)])],
  };
}

const STEP_TYPES = new Set(["REVIEWER", "APPROVER"]);

function stepType(value: string): string {
  if (!STEP_TYPES.has(value)) throw new Error("A step is a Reviewer or an Approver step.");
  return value;
}

const ACCESS_LEVELS = new Set<ProductAccessLevel>(["none", "member", "administrator"]);

// ---------------------------------------------------------------------------
// Changes
// ---------------------------------------------------------------------------

export async function revertChangeAction(formData: FormData): Promise<ActionResult> {
  return withSandbox(formData, (ctx, sandbox) => {
    const changeId = text(formData, "changeId");
    if (!changeId) throw new Error("Choose a change to revert.");
    revertSandboxChange(ctx, sandbox.id, changeId);
    return "Reverted to the baseline.";
  });
}

export async function resetSandboxAction(formData: FormData): Promise<ActionResult> {
  return withSandbox(formData, (ctx, sandbox) => {
    // The typed phrase is re-checked here, not only in the browser.
    if (text(formData, "confirm") !== "reset") throw new Error('Type "reset" to confirm. Nothing was changed.');
    const discarded = sandbox.edits.length;
    resetSandbox(ctx, sandbox.id);
    return `Sandbox reset to its baseline. ${discarded} edit${discarded === 1 ? "" : "s"} discarded.`;
  });
}

export async function archiveSandboxAction(formData: FormData): Promise<ActionResult> {
  return withSandbox(formData, (ctx, sandbox) => {
    if (text(formData, "confirm") !== "archive") throw new Error('Type "archive" to confirm. Nothing was changed.');
    archiveSandbox(ctx, sandbox.id);
    return `Archived "${sandbox.name}". It stays readable; edits and test runs are closed.`;
  });
}

// ---------------------------------------------------------------------------
// Permissions and folders
// ---------------------------------------------------------------------------

export async function setPermissionAction(formData: FormData): Promise<ActionResult> {
  return withSandbox(formData, (ctx, sandbox) => {
    const level = text(formData, "level") as PermissionLevel;
    if (!PERMISSION_LEVELS.includes(level)) throw new Error(`Unknown permission level "${level}".`);
    const subjectType = text(formData, "subjectType") as SubjectType;
    if (!["ROLE", "COMPANY", "GROUP", "USER"].includes(subjectType)) throw new Error(`Unknown subject type "${subjectType}".`);
    return applyEdits(ctx, sandbox, [
      {
        type: "set_permission",
        folderPath: text(formData, "folderPath"),
        subjectType,
        subjectKey: text(formData, "subjectKey"),
        subjectName: text(formData, "subjectName"),
        level,
      },
    ]);
  });
}

export async function addFolderAction(formData: FormData): Promise<ActionResult> {
  return withSandbox(formData, (ctx, sandbox) =>
    applyEdits(ctx, sandbox, [{ type: "add_folder", parentPath: text(formData, "parentPath"), name: text(formData, "name") }]),
  );
}

export async function renameFolderAction(formData: FormData): Promise<ActionResult> {
  return withSandbox(formData, (ctx, sandbox) =>
    applyEdits(ctx, sandbox, [{ type: "rename_folder", path: text(formData, "path"), name: text(formData, "name") }]),
  );
}

export async function removeFolderAction(formData: FormData): Promise<ActionResult> {
  return withSandbox(formData, (ctx, sandbox) => {
    const path = text(formData, "path");
    if (!path) throw new Error("Choose the folder to remove.");
    return applyEdits(ctx, sandbox, [{ type: "remove_folder", path }]);
  });
}

// ---------------------------------------------------------------------------
// Members, roles, companies
// ---------------------------------------------------------------------------

export async function upsertMemberAction(formData: FormData): Promise<ActionResult> {
  return withSandbox(formData, (ctx, sandbox) => {
    const products: ProductAccess[] = [];
    for (const key of values(formData, "productKey")) {
      const access = text(formData, `product:${key}`) as ProductAccessLevel | "";
      if (!access) continue;
      if (!ACCESS_LEVELS.has(access)) throw new Error(`Product access for ${key} must be none, member or administrator.`);
      products.push({ key, access });
    }
    const email = text(formData, "email");
    if (!email) throw new Error("A member needs an email address.");
    return applyEdits(ctx, sandbox, [
      {
        type: "upsert_member",
        email,
        name: text(formData, "name"),
        companyKey: text(formData, "companyKey") || undefined,
        roleKeys: values(formData, "roleKeys"),
        projectAdmin: formData.get("projectAdmin") === "on",
        products,
      },
    ]);
  });
}

export async function removeMemberAction(formData: FormData): Promise<ActionResult> {
  return withSandbox(formData, (ctx, sandbox) => applyEdits(ctx, sandbox, [{ type: "remove_member", email: text(formData, "email") }]));
}

export async function addRoleAction(formData: FormData): Promise<ActionResult> {
  return withSandbox(formData, (ctx, sandbox) => applyEdits(ctx, sandbox, [{ type: "add_role", name: text(formData, "name") }]));
}

export async function addCompanyAction(formData: FormData): Promise<ActionResult> {
  return withSandbox(formData, (ctx, sandbox) =>
    applyEdits(ctx, sandbox, [{ type: "add_company", name: text(formData, "name"), trade: text(formData, "trade") || undefined }]),
  );
}

// ---------------------------------------------------------------------------
// Review workflows — each form builds one upsert_review_workflow edit
// ---------------------------------------------------------------------------

export async function setStepDurationAction(formData: FormData): Promise<ActionResult> {
  return withSandbox(formData, (ctx, sandbox) => {
    const workflow = findWorkflow(sandbox, text(formData, "workflow"));
    const order = Number(text(formData, "order"));
    const step = workflow.steps.find((candidate) => candidate.order === order);
    if (!step) throw new Error(`"${workflow.name}" has no step ${order}.`);
    step.durationDays = wholeDays(text(formData, "days"), `Step ${order} duration`);
    return applyEdits(ctx, sandbox, [{ type: "upsert_review_workflow", workflow }]);
  });
}

export async function addStepAction(formData: FormData): Promise<ActionResult> {
  return withSandbox(formData, (ctx, sandbox) => {
    const workflow = findWorkflow(sandbox, text(formData, "workflow"));
    const name = text(formData, "name");
    if (!name) throw new Error("A step needs a name.");
    const candidates = candidatesFrom(formData, "candidate");
    if (candidates.roles.length + candidates.companies.length + candidates.users.length === 0) {
      throw new Error("Choose at least one role, company or user who can act on this step.");
    }
    const position = text(formData, "position");
    const steps = renumber(workflow.steps);
    const at = position === "end" || !position ? steps.length + 1 : Number(position);
    if (!Number.isInteger(at) || at < 1 || at > steps.length + 1) throw new Error("Choose where the new step goes.");
    const days = text(formData, "days");
    const step: ReviewStep = {
      order: at,
      name,
      type: stepType(text(formData, "stepType")),
      candidates,
      ...(days ? { durationDays: wholeDays(days, "Step duration") } : {}),
    };
    workflow.steps = [...steps.map((existing) => (existing.order >= at ? { ...existing, order: existing.order + 1 } : existing)), step].sort(
      (a, b) => a.order - b.order,
    );
    return applyEdits(ctx, sandbox, [{ type: "upsert_review_workflow", workflow }]);
  });
}

export async function removeStepAction(formData: FormData): Promise<ActionResult> {
  return withSandbox(formData, (ctx, sandbox) => {
    const workflow = findWorkflow(sandbox, text(formData, "workflow"));
    const order = Number(text(formData, "order"));
    if (!workflow.steps.some((step) => step.order === order)) throw new Error(`"${workflow.name}" has no step ${order}.`);
    if (workflow.steps.length <= 1) {
      throw new Error(`"${workflow.name}" needs at least one step. Remove the workflow instead.`);
    }
    workflow.steps = renumber(workflow.steps.filter((step) => step.order !== order));
    return applyEdits(ctx, sandbox, [{ type: "upsert_review_workflow", workflow }]);
  });
}

export async function setInitiatorsAction(formData: FormData): Promise<ActionResult> {
  return withSandbox(formData, (ctx, sandbox) => {
    const workflow = findWorkflow(sandbox, text(formData, "workflow"));
    // Users aren't editable in this form; keep the ones already there.
    workflow.initiators = candidatesFrom(formData, "initiator", workflow.initiators.users);
    return applyEdits(ctx, sandbox, [{ type: "upsert_review_workflow", workflow }]);
  });
}

export async function createWorkflowAction(formData: FormData): Promise<ActionResult> {
  return withSandbox(formData, (ctx, sandbox) => {
    const name = text(formData, "name");
    if (!name) throw new Error("A review workflow needs a name.");
    if (sandbox.working.reviews.workflows.some((workflow) => normalizeKey(workflow.name) === normalizeKey(name))) {
      throw new Error(`A review workflow named "${name}" already exists. Edit it instead.`);
    }
    const candidates = candidatesFrom(formData, "candidate");
    if (candidates.roles.length + candidates.companies.length + candidates.users.length === 0) {
      throw new Error("Choose at least one role or company for the first step.");
    }
    const stepName = text(formData, "stepName");
    if (!stepName) throw new Error("The first step needs a name.");
    const days = text(formData, "days");
    const workflow: ReviewWorkflow = {
      key: normalizeKey(name),
      name,
      description: text(formData, "description") || undefined,
      status: "ACTIVE",
      initiators: candidatesFrom(formData, "initiator"),
      steps: [
        {
          order: 1,
          name: stepName,
          type: stepType(text(formData, "stepType")),
          candidates,
          ...(days ? { durationDays: wholeDays(days, "Step duration") } : {}),
        },
      ],
    };
    return applyEdits(ctx, sandbox, [{ type: "upsert_review_workflow", workflow }]);
  });
}

export async function removeWorkflowAction(formData: FormData): Promise<ActionResult> {
  return withSandbox(formData, (ctx, sandbox) =>
    applyEdits(ctx, sandbox, [{ type: "remove_review_workflow", name: text(formData, "workflow") }]),
  );
}

// ---------------------------------------------------------------------------
// Submittals
// ---------------------------------------------------------------------------

export async function setSubmittalManagersAction(formData: FormData): Promise<ActionResult> {
  return withSandbox(formData, (ctx, sandbox) => {
    const model = sandbox.working;
    const mappings: SubmittalManagerMapping[] = [];
    for (const key of values(formData, "managerRoles")) {
      const role = model.roles.find((candidate) => candidate.key === key);
      mappings.push({ key: `ROLE|${key}`, subjectType: "ROLE", subjectKey: key, subjectName: role?.name ?? key });
    }
    for (const key of values(formData, "managerCompanies")) {
      const company = model.companies.find((candidate) => candidate.key === key);
      mappings.push({ key: `COMPANY|${key}`, subjectType: "COMPANY", subjectKey: key, subjectName: company?.name ?? key });
    }
    for (const email of lines(text(formData, "managerUsers")).map(emailKey)) {
      const member = model.members.find((candidate) => candidate.email.toLowerCase() === email);
      mappings.push({ key: `USER|${email}`, subjectType: "USER", subjectKey: email, subjectName: member?.name ?? email });
    }
    return applyEdits(ctx, sandbox, [{ type: "set_submittal_managers", mappings }]);
  });
}

// ---------------------------------------------------------------------------
// Tool configuration
// ---------------------------------------------------------------------------

export async function upsertAttributeAction(formData: FormData): Promise<ActionResult> {
  return withSandbox(formData, (ctx, sandbox) => {
    const tool = text(formData, "tool");
    if (tool !== "issues" && tool !== "assets") throw new Error("Choose Issues or Assets.");
    const dataType = text(formData, "dataType") || "text";
    const listValues = lines(text(formData, "values"));
    if (dataType === "list" && listValues.length === 0) throw new Error("A list attribute needs at least one value.");
    const attribute: CustomAttribute = {
      key: normalizeKey(text(formData, "name")),
      name: text(formData, "name"),
      dataType,
      required: formData.get("required") === "on",
      ...(dataType === "list" ? { values: listValues } : {}),
    };
    return applyEdits(ctx, sandbox, [{ type: "upsert_custom_attribute", tool, attribute }]);
  });
}

export async function removeAttributeAction(formData: FormData): Promise<ActionResult> {
  return withSandbox(formData, (ctx, sandbox) => {
    const tool = text(formData, "tool");
    if (tool !== "issues" && tool !== "assets") throw new Error("Choose Issues or Assets.");
    return applyEdits(ctx, sandbox, [{ type: "remove_custom_attribute", tool, name: text(formData, "name") }]);
  });
}

export async function setDataSchemaAction(formData: FormData): Promise<ActionResult> {
  return withSandbox(formData, (ctx, sandbox) => {
    const entity = text(formData, "entity");
    const fields = lines(text(formData, "fields"));
    if (fields.length === 0) throw new Error(`List at least one field for ${entity || "the entity"}.`);
    const version = text(formData, "version");
    return applyEdits(ctx, sandbox, [
      { type: "set_data_schema", entity: { key: normalizeKey(entity), entity, fields, ...(version ? { version } : {}) } },
    ]);
  });
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

const SUITES = new Set<TestSuite>(["permissions", "workflow", "integration", "structure", "governance"]);

export async function runSandboxTestsAction(formData: FormData): Promise<ActionResult> {
  return withSandbox(formData, async (ctx, sandbox) => {
    if (sandbox.status === "archived") throw new Error(`Sandbox "${sandbox.name}" is archived; its tests can't be re-run.`);
    const suites = values(formData, "suites").filter((suite): suite is TestSuite => SUITES.has(suite as TestSuite));
    const run = await runTestSuite(ctx, { target: { kind: "sandbox", id: sandbox.id }, suites: suites.length ? suites : undefined });
    revalidatePath("/tests/regression");
    const { passed, total, failed, errored, skipped } = run.summary;
    return (
      `Run ${run.id}: ${passed} of ${total} passed` +
      (failed ? ` · ${failed} failed` : "") +
      (errored ? ` · ${errored} errored` : "") +
      (skipped ? ` · ${skipped} skipped` : "") +
      "."
    );
  });
}
