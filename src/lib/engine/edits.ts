import { DOMAIN_LABELS, cloneModel } from "../model/model";
import { emailKey, folderKey, joinPath, normalizeKey, normalizePath, parentPath, permissionKey, subjectKeyFor } from "../model/keys";
import { LEVEL_ACTIONS, LEVEL_LABELS } from "../model/permissions";
import type {
  AssetsConfig,
  ConfigModel,
  CustomAttribute,
  Domain,
  Edit,
  FolderNode,
  FolderPermission,
  IssuesConfig,
  Member,
  ReviewCandidates,
  ReviewWorkflow,
  SubmittalManagerMapping,
  SubmittalSettings,
  SubjectType,
  TakeoffConfig,
} from "../model/types";
import { isInheritanceOnly, permissionRowKey, recomputeInheritance } from "./inheritance";

/**
 * Sandbox edits.
 *
 * Each edit is what an administrator does in the Change Lab editors, applied
 * to the sandbox's working model. Edits validate against the model the way
 * Forma would refuse the same action in the UI (unknown folder, role that
 * isn't in the project, duplicate name) and throw an Error whose message can
 * be shown as-is. An edit to a domain the sandbox did not capture is refused
 * too: diffModels only compares captured domains, so the edit would silently
 * vanish from the proposed change.
 *
 * Folder and permission edits finish with recomputeInheritance so the working
 * model reports inherited access like a fresh capture would.
 */

type EditOf<T extends Edit["type"]> = Extract<Edit, { type: T }>;

/** Pure: applies one administrator edit to a sandbox working model. Throws a readable Error on invalid edits. */
export function applyEdit(model: ConfigModel, edit: Edit): ConfigModel {
  const out = cloneModel(model);
  switch (edit.type) {
    case "set_permission":
      setPermission(out, edit);
      return recomputeInheritance(out);
    case "add_folder":
      addFolder(out, edit);
      return recomputeInheritance(out);
    case "remove_folder":
      removeFolder(out, edit);
      return recomputeInheritance(out);
    case "rename_folder":
      renameFolder(out, edit);
      return recomputeInheritance(out);
    case "upsert_member":
      upsertMember(out, edit);
      return out;
    case "remove_member": {
      const touched = removeMember(out, edit);
      return touched ? recomputeInheritance(out) : out;
    }
    case "add_role":
      addRole(out, edit);
      return out;
    case "add_company":
      addCompany(out, edit);
      return out;
    case "upsert_review_workflow":
      upsertReviewWorkflow(out, edit);
      return out;
    case "remove_review_workflow":
      removeReviewWorkflow(out, edit);
      return out;
    case "set_submittal_managers":
      setSubmittalManagers(out, edit);
      return out;
    case "upsert_custom_attribute":
      upsertCustomAttribute(out, edit);
      return out;
    case "remove_custom_attribute":
      removeCustomAttribute(out, edit);
      return out;
    case "upsert_form_template":
      upsertFormTemplate(out, edit);
      return out;
    case "upsert_issue_type":
      upsertIssueType(out, edit);
      return out;
    case "set_data_schema":
      setDataSchema(out, edit);
      return out;
    case "replace_domain":
      replaceDomain(out, edit);
      return edit.domain === "folders" || edit.domain === "permissions" ? recomputeInheritance(out) : out;
    default: {
      const unknown: never = edit;
      throw new Error(`Unknown edit type "${(unknown as { type?: string }).type}"`);
    }
  }
}

/** Applies edits in order. Stops at (and rethrows) the first invalid edit. */
export function applyEdits(model: ConfigModel, edits: Edit[]): ConfigModel {
  return edits.reduce((current, edit) => applyEdit(current, edit), model);
}

/** One-line description for the sandbox edit log, e.g. "Set Architect on /Project Files/Design Coordination to Edit". */
export function describeEdit(edit: Edit): string {
  switch (edit.type) {
    case "set_permission": {
      const who = edit.subjectName || edit.subjectKey;
      const where = normalizePath(edit.folderPath);
      return edit.level === "NONE"
        ? `Remove explicit permission for ${who} on ${where}`
        : `Set ${who} on ${where} to ${LEVEL_LABELS[edit.level] ?? edit.level}`;
    }
    case "add_folder":
      return `Add folder ${joinPath(edit.parentPath, edit.name)}`;
    case "remove_folder":
      return `Remove folder ${normalizePath(edit.path)} and everything below it`;
    case "rename_folder":
      return `Rename folder ${normalizePath(edit.path)} to "${edit.name.trim()}"`;
    case "upsert_member":
      return `Save member ${edit.name.trim() || edit.email} (${emailKey(edit.email)})`;
    case "remove_member":
      return `Remove member ${emailKey(edit.email)}`;
    case "add_role":
      return `Add role "${edit.name.trim()}"`;
    case "add_company":
      return `Add company "${edit.name.trim()}"${edit.trade?.trim() ? ` (${edit.trade.trim()})` : ""}`;
    case "upsert_review_workflow": {
      const steps = edit.workflow.steps?.length ?? 0;
      return `Save review workflow "${edit.workflow.name.trim()}" (${steps} ${steps === 1 ? "step" : "steps"})`;
    }
    case "remove_review_workflow":
      return `Remove review workflow "${edit.name.trim()}"`;
    case "set_submittal_managers":
      return edit.mappings.length
        ? `Set submittal managers to ${edit.mappings
            .map((mapping) => `${mapping.subjectName || mapping.subjectKey} (${mapping.subjectType.toLowerCase()})`)
            .join(", ")}`
        : "Clear submittal managers";
    case "upsert_custom_attribute":
      return `Save ${toolLabel(edit.tool)} custom attribute "${edit.attribute.name.trim()}" (${edit.attribute.dataType}${
        edit.attribute.required ? ", required" : ""
      })`;
    case "remove_custom_attribute":
      return `Remove ${toolLabel(edit.tool)} custom attribute "${edit.name.trim()}"`;
    case "upsert_form_template":
      return `Save form template "${edit.template.name.trim()}"`;
    case "upsert_issue_type":
      return `Save issue type "${edit.issueType.title.trim()}"`;
    case "set_data_schema": {
      const count = edit.entity.fields?.length ?? 0;
      return `Set data schema ${edit.entity.entity} (${count} ${count === 1 ? "field" : "fields"})`;
    }
    case "replace_domain":
      return `Replace ${DOMAIN_LABELS[edit.domain] ?? edit.domain}`;
    default: {
      const unknown: never = edit;
      return `Unknown edit ${(unknown as { type?: string }).type}`;
    }
  }
}

// ---------------------------------------------------------------------------
// Validation helpers
// ---------------------------------------------------------------------------

function toolLabel(tool: "issues" | "assets"): string {
  return tool === "issues" ? "Issues" : "Assets";
}

function requireDomain(model: ConfigModel, domain: Domain): void {
  if (!model.domains.includes(domain)) throw new Error(`${DOMAIN_LABELS[domain]} not captured in this sandbox`);
}

function captured(model: ConfigModel, domain: Domain): boolean {
  return model.domains.includes(domain);
}

function requireName(value: string | undefined, what: string): string {
  const name = (value ?? "").trim().replace(/\s+/g, " ");
  if (!name) throw new Error(`${what} needs a name`);
  return name;
}

function findRole(model: ConfigModel, keyOrName: string) {
  return model.roles.find((role) => normalizeKey(role.name) === normalizeKey(keyOrName));
}

function findCompany(model: ConfigModel, keyOrName: string) {
  return model.companies.find((company) => normalizeKey(company.name) === normalizeKey(keyOrName));
}

function findMember(model: ConfigModel, email: string) {
  return model.members.find((member) => emailKey(member.email) === emailKey(email));
}

/** `shown` is what the admin typed, for the message; lookups always go by normalised key. */
function assertRole(model: ConfigModel, keyOrName: string, shown = keyOrName): void {
  if (captured(model, "roles") && !findRole(model, keyOrName)) throw new Error(`Role "${shown.trim()}" not found`);
}

function assertCompany(model: ConfigModel, keyOrName: string, shown = keyOrName): void {
  if (captured(model, "companies") && !findCompany(model, keyOrName)) throw new Error(`Company "${shown.trim()}" not found`);
}

function assertUser(model: ConfigModel, email: string): void {
  if (captured(model, "members") && !findMember(model, email)) throw new Error(`Member ${emailKey(email)} not found`);
}

function assertCandidates(model: ConfigModel, candidates: ReviewCandidates | undefined): void {
  for (const key of candidates?.roles ?? []) assertRole(model, key);
  for (const key of candidates?.companies ?? []) assertCompany(model, key);
  for (const email of candidates?.users ?? []) assertUser(model, email);
}

/** The folder node at `path`. When folders were not captured, a folder known from its permissions will do. */
function requireFolder(model: ConfigModel, path: string): { key: string; path: string; node?: FolderNode } {
  const key = folderKey(path);
  const node = model.folders.find((item) => folderKey(item.path) === key);
  if (node) return { key, path: normalizePath(node.path), node };
  if (!captured(model, "folders")) {
    const row = model.permissions.find((item) => folderKey(item.folderKey || item.folderPath) === key);
    if (row) return { key, path: normalizePath(row.folderPath || path) };
  }
  throw new Error(`Folder ${normalizePath(path)} not found`);
}

function validFolderName(name: string): string {
  const cleaned = name.trim().replace(/\s+/g, " ");
  if (!cleaned) throw new Error("A folder needs a name");
  if (/[\\/]/.test(cleaned)) throw new Error(`Folder name "${cleaned}" cannot contain / or \\`);
  return cleaned;
}

function inSubtree(key: string, rootKey: string): boolean {
  return key === rootKey || key.startsWith(rootKey + "/");
}

function dedupe(values: string[] | undefined, norm: (value: string) => string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const value of values ?? []) {
    const normalized = norm(String(value));
    if (!normalized || seen.has(normalized)) continue;
    seen.add(normalized);
    out.push(normalized);
  }
  return out;
}

function dedupeDisplay(values: string[] | undefined): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const value of values ?? []) {
    const display = String(value).trim();
    if (!display || seen.has(normalizeKey(display))) continue;
    seen.add(normalizeKey(display));
    out.push(display);
  }
  return out;
}

function normalizeCandidates(candidates: ReviewCandidates | undefined): ReviewCandidates {
  return {
    roles: dedupe(candidates?.roles, normalizeKey),
    users: dedupe(candidates?.users, emailKey),
    companies: dedupe(candidates?.companies, normalizeKey),
  };
}

/** Replace the item with `key` (keeping its id when the new one has none) or append it. */
function upsertByKey<T extends { key: string; id?: string }>(items: T[], next: T): void {
  const index = items.findIndex((item) => item.key === next.key);
  if (index < 0) {
    items.push(next);
    return;
  }
  const previous = items[index];
  items[index] = next.id === undefined && previous.id !== undefined ? { ...next, id: previous.id } : next;
}

// ---------------------------------------------------------------------------
// Folders and permissions
// ---------------------------------------------------------------------------

function setPermission(model: ConfigModel, edit: EditOf<"set_permission">): void {
  requireDomain(model, "permissions");
  if (!(edit.level in LEVEL_ACTIONS)) throw new Error(`Unknown permission level "${edit.level}"`);
  const target = requireFolder(model, edit.folderPath);
  const type: SubjectType = edit.subjectType;
  const subjectKey = subjectKeyFor(type, edit.subjectKey || edit.subjectName || "");
  if (!subjectKey) throw new Error("A permission needs a subject");

  let subjectName = edit.subjectName?.trim() || "";
  let subjectId: string | undefined;
  const shown = subjectName || edit.subjectKey;
  if (type === "ROLE") {
    assertRole(model, subjectKey, shown);
    const found = findRole(model, subjectKey);
    subjectName = found?.name ?? subjectName;
    subjectId = found?.id;
  } else if (type === "COMPANY") {
    assertCompany(model, subjectKey, shown);
    const found = findCompany(model, subjectKey);
    subjectName = found?.name ?? subjectName;
    subjectId = found?.id;
  } else if (type === "USER") {
    assertUser(model, subjectKey);
    const found = findMember(model, subjectKey);
    subjectName = found?.name || subjectName;
    subjectId = found?.id;
  } else if (!subjectName && subjectKey === "everyone") {
    subjectName = "Everyone";
  }
  if (!subjectName) subjectName = subjectKey;

  const key = permissionKey(target.key, type, subjectKey);
  const index = model.permissions.findIndex((row) => permissionRowKey(row) === key);

  if (edit.level === "NONE") {
    // Clearing the explicit actions is enough: recomputeInheritance drops the
    // row, or keeps it as inheritance-only when an ancestor still grants the
    // subject something — exactly what Docs shows after a batch-delete.
    if (index >= 0) model.permissions[index] = { ...model.permissions[index], actions: [] };
    return;
  }

  const actions = [...LEVEL_ACTIONS[edit.level]];
  if (index >= 0) {
    model.permissions[index] = { ...model.permissions[index], actions, subjectName };
    return;
  }
  const row: FolderPermission = {
    key,
    folderKey: target.key,
    folderPath: target.path,
    subjectType: type,
    subjectKey,
    subjectName,
    actions,
    inheritedActions: [],
  };
  if (subjectId !== undefined) row.subjectId = subjectId;
  model.permissions.push(row);
}

function addFolder(model: ConfigModel, edit: EditOf<"add_folder">): void {
  requireDomain(model, "folders");
  const parent = normalizePath(edit.parentPath ?? "");
  // Docs only creates folders inside an existing folder (Project Files, Plans
  // or below), never directly in the project root.
  if (parent === "/") throw new Error("New folders must be created inside an existing folder such as /Project Files");
  const parentFolder = requireFolder(model, parent);
  const name = validFolderName(edit.name);
  const path = joinPath(parentFolder.path, name);
  const key = folderKey(path);
  if (model.folders.some((node) => folderKey(node.path) === key)) throw new Error(`Folder ${path} already exists`);
  model.folders.push({ key, path, name, parentKey: parentFolder.key });
}

function removeFolder(model: ConfigModel, edit: EditOf<"remove_folder">): void {
  requireDomain(model, "folders");
  const target = requireFolder(model, edit.path);
  if (parentPath(target.path) === null) throw new Error(`${target.path} is a root folder and cannot be removed`);
  model.folders = model.folders.filter((node) => !inSubtree(folderKey(node.path), target.key));
  model.permissions = model.permissions.filter((row) => !inSubtree(folderKey(row.folderKey || row.folderPath), target.key));
}

function renameFolder(model: ConfigModel, edit: EditOf<"rename_folder">): void {
  requireDomain(model, "folders");
  const target = requireFolder(model, edit.path);
  const parent = parentPath(target.path);
  if (parent === null) throw new Error(`${target.path} is a root folder and cannot be renamed`);
  const name = validFolderName(edit.name);
  const newPath = joinPath(parent, name);
  const newKey = folderKey(newPath);
  if (newPath === target.path) return;
  if (newKey !== target.key && model.folders.some((node) => folderKey(node.path) === newKey)) {
    throw new Error(`Folder ${newPath} already exists`);
  }

  // Rewrite every path below the renamed folder. Paths are compared by key;
  // a key and its display path have the same length, so the suffix carries.
  const moved = (path: string) => newPath + normalizePath(path).slice(target.path.length);
  model.folders = model.folders.map((node) => {
    if (!inSubtree(folderKey(node.path), target.key)) return node;
    const path = moved(node.path);
    const up = parentPath(path);
    return {
      ...node,
      key: folderKey(path),
      path,
      name: folderKey(node.path) === target.key ? name : node.name,
      parentKey: up === null ? null : folderKey(up),
    };
  });
  model.permissions = model.permissions.map((row) => {
    const rowKey = folderKey(row.folderKey || row.folderPath);
    if (!inSubtree(rowKey, target.key)) return row;
    const path = moved(row.folderPath || row.folderKey);
    const fk = folderKey(path);
    return { ...row, folderPath: path, folderKey: fk, key: permissionKey(fk, row.subjectType, subjectKeyFor(row.subjectType, row.subjectKey)) };
  });
}

// ---------------------------------------------------------------------------
// Members, roles, companies
// ---------------------------------------------------------------------------

function upsertMember(model: ConfigModel, edit: EditOf<"upsert_member">): void {
  requireDomain(model, "members");
  const email = emailKey(edit.email ?? "");
  if (!/^[^\s@]+@[^\s@]+$/.test(email)) throw new Error(`"${edit.email}" is not a valid email address`);
  const companyKey = edit.companyKey?.trim() ? normalizeKey(edit.companyKey) : undefined;
  if (companyKey) assertCompany(model, edit.companyKey as string);
  for (const value of edit.roleKeys ?? []) assertRole(model, value);
  const roleKeys = dedupe(edit.roleKeys, normalizeKey);

  const index = model.members.findIndex((member) => emailKey(member.email) === email);
  const previous = index >= 0 ? model.members[index] : undefined;
  const next: Member = {
    ...(previous ?? {}),
    key: email,
    email,
    name: edit.name?.trim() || previous?.name || email,
    roleKeys,
    projectAdmin: edit.projectAdmin ?? previous?.projectAdmin ?? false,
    products: structuredClone(edit.products ?? previous?.products ?? []),
  };
  if (companyKey) next.companyKey = companyKey;
  else delete next.companyKey;
  if (index >= 0) model.members[index] = next;
  else model.members.push(next);
}

/** Returns true when the member's own folder permissions went with them. */
function removeMember(model: ConfigModel, edit: EditOf<"remove_member">): boolean {
  requireDomain(model, "members");
  const email = emailKey(edit.email ?? "");
  if (!findMember(model, email)) throw new Error(`Member ${email} not found`);
  model.members = model.members.filter((member) => emailKey(member.email) !== email);
  // Someone who leaves the project keeps no folder grants of their own.
  const before = model.permissions.length;
  model.permissions = model.permissions.filter(
    (row) => !(row.subjectType === "USER" && emailKey(row.subjectKey) === email && !isInheritanceOnly(row)),
  );
  return model.permissions.length !== before;
}

function addRole(model: ConfigModel, edit: EditOf<"add_role">): void {
  requireDomain(model, "roles");
  const name = requireName(edit.name, "A role");
  if (findRole(model, name)) throw new Error(`Role "${name}" already exists`);
  model.roles.push({ key: normalizeKey(name), name });
}

function addCompany(model: ConfigModel, edit: EditOf<"add_company">): void {
  requireDomain(model, "companies");
  const name = requireName(edit.name, "A company");
  if (findCompany(model, name)) throw new Error(`Company "${name}" already exists`);
  const trade = edit.trade?.trim();
  model.companies.push({ key: normalizeKey(name), name, ...(trade ? { trade } : {}) });
}

// ---------------------------------------------------------------------------
// Reviews and submittals
// ---------------------------------------------------------------------------

function upsertReviewWorkflow(model: ConfigModel, edit: EditOf<"upsert_review_workflow">): void {
  requireDomain(model, "reviews");
  const source = edit.workflow;
  const name = requireName(source?.name, "A review workflow");
  const steps = [...(source.steps ?? [])]
    .map((step) => ({ ...structuredClone(step), order: Number(step.order), candidates: normalizeCandidates(step.candidates) }))
    .sort((a, b) => a.order - b.order);
  const orders = new Set<number>();
  for (const step of steps) {
    if (!Number.isFinite(step.order)) throw new Error(`Review workflow "${name}" has a step without a number`);
    if (orders.has(step.order)) throw new Error(`Review workflow "${name}" has two steps numbered ${step.order}`);
    orders.add(step.order);
    if (!step.name?.trim()) throw new Error(`Review workflow "${name}": step ${step.order} needs a name`);
    if (step.durationDays !== undefined && !(Number(step.durationDays) >= 0)) {
      throw new Error(`Review workflow "${name}": step ${step.order} duration must be zero or more days`);
    }
  }
  assertCandidates(model, source.initiators);
  for (const step of source.steps ?? []) assertCandidates(model, step.candidates);
  const initiators = normalizeCandidates(source.initiators);

  const workflow: ReviewWorkflow = {
    ...structuredClone(source),
    key: normalizeKey(name),
    name,
    status: source.status || "ACTIVE",
    initiators,
    steps,
  };
  upsertByKey(model.reviews.workflows, workflow);
}

function removeReviewWorkflow(model: ConfigModel, edit: EditOf<"remove_review_workflow">): void {
  requireDomain(model, "reviews");
  const key = normalizeKey(edit.name ?? "");
  if (!model.reviews.workflows.some((workflow) => normalizeKey(workflow.name) === key)) {
    throw new Error(`Review workflow "${(edit.name ?? "").trim()}" not found`);
  }
  model.reviews.workflows = model.reviews.workflows.filter((workflow) => normalizeKey(workflow.name) !== key);
}

function setSubmittalManagers(model: ConfigModel, edit: EditOf<"set_submittal_managers">): void {
  requireDomain(model, "submittals");
  const seen = new Set<string>();
  const mappings: SubmittalManagerMapping[] = [];
  for (const mapping of edit.mappings ?? []) {
    const type = mapping.subjectType;
    if (type !== "ROLE" && type !== "COMPANY" && type !== "USER") {
      throw new Error(`Submittal managers can be roles, companies or users, not ${String(type).toLowerCase()}`);
    }
    const subjectKey = subjectKeyFor(type, mapping.subjectKey || mapping.subjectName || "");
    if (!subjectKey) throw new Error("A submittal manager mapping needs a subject");
    let subjectName = mapping.subjectName?.trim() || "";
    const shown = subjectName || mapping.subjectKey;
    if (type === "ROLE") {
      assertRole(model, subjectKey, shown);
      subjectName = findRole(model, subjectKey)?.name ?? subjectName;
    } else if (type === "COMPANY") {
      assertCompany(model, subjectKey, shown);
      subjectName = findCompany(model, subjectKey)?.name ?? subjectName;
    } else {
      assertUser(model, subjectKey);
      subjectName = findMember(model, subjectKey)?.name || subjectName;
    }
    const key = `${type}|${subjectKey}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const next: SubmittalManagerMapping = { key, subjectType: type, subjectKey, subjectName: subjectName || subjectKey };
    const previous = model.submittals.managerMappings.find((item) => item.key === key);
    const id = mapping.id ?? previous?.id;
    if (id !== undefined) next.id = id;
    mappings.push(next);
  }
  model.submittals.managerMappings = mappings;
}

// ---------------------------------------------------------------------------
// Tool configuration
// ---------------------------------------------------------------------------

function attributesOf(model: ConfigModel, tool: "issues" | "assets"): CustomAttribute[] {
  return tool === "issues" ? model.issues.customAttributes : model.assets.customAttributes;
}

function upsertCustomAttribute(model: ConfigModel, edit: EditOf<"upsert_custom_attribute">): void {
  requireDomain(model, edit.tool);
  const name = requireName(edit.attribute?.name, "A custom attribute");
  const attribute: CustomAttribute = {
    ...structuredClone(edit.attribute),
    key: normalizeKey(name),
    name,
    dataType: (edit.attribute.dataType ?? "").trim() || "text",
    required: Boolean(edit.attribute.required),
  };
  if (edit.attribute.values) attribute.values = dedupeDisplay(edit.attribute.values);
  else delete attribute.values;
  upsertByKey(attributesOf(model, edit.tool), attribute);
}

function removeCustomAttribute(model: ConfigModel, edit: EditOf<"remove_custom_attribute">): void {
  requireDomain(model, edit.tool);
  const key = normalizeKey(edit.name ?? "");
  const items = attributesOf(model, edit.tool);
  const index = items.findIndex((item) => normalizeKey(item.name) === key);
  if (index < 0) throw new Error(`${toolLabel(edit.tool)} custom attribute "${(edit.name ?? "").trim()}" not found`);
  items.splice(index, 1);
}

function upsertFormTemplate(model: ConfigModel, edit: EditOf<"upsert_form_template">): void {
  requireDomain(model, "forms");
  const name = requireName(edit.template?.name, "A form template");
  upsertByKey(model.forms.templates, { ...structuredClone(edit.template), key: normalizeKey(name), name });
}

function upsertIssueType(model: ConfigModel, edit: EditOf<"upsert_issue_type">): void {
  requireDomain(model, "issues");
  const title = requireName(edit.issueType?.title, "An issue type");
  upsertByKey(model.issues.types, {
    ...structuredClone(edit.issueType),
    key: normalizeKey(title),
    title,
    active: edit.issueType.active ?? true,
    subtypes: dedupeDisplay(edit.issueType.subtypes),
  });
}

function setDataSchema(model: ConfigModel, edit: EditOf<"set_data_schema">): void {
  requireDomain(model, "takeoff");
  const entity = requireName(edit.entity?.entity, "A data schema entity");
  const fields = dedupe(edit.entity.fields, (value) => value.trim());
  upsertByKey(model.takeoff.dataSchema, { ...structuredClone(edit.entity), key: normalizeKey(entity), entity, fields });
}

// ---------------------------------------------------------------------------
// replace_domain
// ---------------------------------------------------------------------------

const ARRAY_DOMAINS = ["companies", "roles", "members", "folders", "permissions"] as const;

/** Array properties each object-valued domain must carry. */
const OBJECT_SHAPES: Record<string, string[]> = {
  reviews: ["workflows"],
  submittals: ["managerMappings", "itemTypes"],
  forms: ["templates"],
  assets: ["categories", "statusSets", "customAttributes"],
  locations: ["nodes"],
  issues: ["types", "customAttributes", "rootCauses"],
  takeoff: ["classificationSystems", "dataSchema"],
};

function replaceDomain(model: ConfigModel, edit: EditOf<"replace_domain">): void {
  const domain = edit.domain;
  requireDomain(model, domain);
  const label = DOMAIN_LABELS[domain] ?? domain;
  const value = structuredClone(edit.value);

  if ((ARRAY_DOMAINS as readonly string[]).includes(domain)) {
    if (!Array.isArray(value)) throw new Error(`${label} must be a list`);
    switch (domain) {
      case "companies":
        model.companies = value as ConfigModel["companies"];
        return;
      case "roles":
        model.roles = value as ConfigModel["roles"];
        return;
      case "members":
        model.members = value as ConfigModel["members"];
        return;
      case "folders":
        model.folders = value as ConfigModel["folders"];
        return;
      case "permissions":
        model.permissions = value as ConfigModel["permissions"];
        return;
    }
  }

  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error(`${label} must be an object`);
  const record = value as Record<string, unknown>;
  for (const property of OBJECT_SHAPES[domain] ?? []) {
    if (!Array.isArray(record[property])) throw new Error(`${label} must include a "${property}" list`);
  }
  switch (domain) {
    case "reviews":
      model.reviews = record as ConfigModel["reviews"];
      return;
    case "submittals": {
      const settings = record.settings;
      if (settings !== undefined && (typeof settings !== "object" || settings === null || Array.isArray(settings))) {
        throw new Error(`${label} settings must be an object`);
      }
      model.submittals = { ...(record as SubmittalSettings), settings: (settings as Record<string, unknown>) ?? {} };
      return;
    }
    case "forms":
      model.forms = record as ConfigModel["forms"];
      return;
    case "assets":
      model.assets = record as AssetsConfig;
      return;
    case "locations":
      model.locations = record as ConfigModel["locations"];
      return;
    case "issues":
      model.issues = record as IssuesConfig;
      return;
    case "takeoff":
      model.takeoff = record as TakeoffConfig;
      return;
    default:
      throw new Error(`${label} cannot be replaced`);
  }
}
