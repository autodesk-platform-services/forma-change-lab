import { ALL_DOMAINS } from "../model/model";
import { canonicalJson, changeId, emailKey, folderKey, normalizeKey, normalizePath, subjectKeyFor } from "../model/keys";
import {
  ACTION_LABELS,
  LEVEL_LABELS,
  PERMISSION_ACTIONS,
  actionDelta,
  isNamedLevel,
  levelFromActions,
  normalizeActions,
} from "../model/permissions";
import type {
  AssetCategory,
  AssetStatusSet,
  Change,
  ChangeEntity,
  ChangeSupport,
  Company,
  ConfigModel,
  CustomAttribute,
  DataSchemaEntity,
  Domain,
  FolderNode,
  FolderPermission,
  FormTemplate,
  IssueType,
  LocationNode,
  Member,
  PermissionAction,
  ProductAccess,
  ProjectSettings,
  ReviewCandidates,
  ReviewStep,
  ReviewWorkflow,
  Role,
  SubmittalItemType,
  SubmittalManagerMapping,
  TakeoffConfig,
} from "../model/types";
import { isInheritanceOnly, permissionRowKey } from "./inheritance";

/**
 * Entity registry.
 *
 * One descriptor per ChangeEntity says, for that kind of configuration item:
 * which domain and diff group it belongs to, how to list it (with its natural
 * key) from a model, which fields are compared and how, how to write or delete
 * it in a model, how to describe a change to it in release-note English, and
 * how far Change Lab can take it through APS (support / reversible / risk).
 *
 * diff, apply, verify and lookupEntity all go through this table so they can
 * never disagree about what "the same entity" or "equal" means.
 *
 * Writes (upsert/remove) mutate the model they are given; callers pass a
 * clone. Everything else is read-only.
 */

export type ChangeOp = Change["op"];
export type ChangeRisk = Change["risk"];
export type FieldDiff = { field: string; before: unknown; after: unknown };

/** Display names for keys referenced by other entities (roles in review steps, a member's company…). */
export type NameBook = {
  role(key: string): string;
  company(key: string): string;
  user(email: string): string;
  assetCategory(key: string): string;
};

export type EntityDescriptor = {
  entity: ChangeEntity;
  domain: Domain;
  group: string;
  /** Items that take part in diffs, with their natural keys (first occurrence of a key wins). */
  list(model: ConfigModel): Array<{ key: string; item: unknown }>;
  /** The listed item with this key, or null. Returns the model's own object: clone before handing out. */
  get(model: ConfigModel, key: string): unknown | null;
  /** Names of every compared field (dynamic for submittal settings). */
  fieldNames(before: unknown, after: unknown): string[];
  /** Compared fields that differ, in importance order. */
  compare(before: unknown, after: unknown): FieldDiff[];
  /**
   * Insert or update in place. On an existing item only the compared fields
   * are written (all of them, or just `fields`), so ids and capture-only
   * details of the target project survive a deployment.
   */
  upsert(model: ConfigModel, key: string, item: unknown, fields?: string[]): void;
  remove(model: ConfigModel, key: string): void;
  label(op: ChangeOp, before: unknown, after: unknown, names: NameBook): string;
  /** Short human rendering of `fields` of an item, for verification checks ("Edit", "View + Download"). */
  summarize(item: unknown, fields: string[], names: NameBook): string;
  support: Record<ChangeOp, ChangeSupport>;
  reversible: Record<ChangeOp, boolean>;
  risk(op: ChangeOp, before: unknown, after: unknown): ChangeRisk;
};

// ---------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------

type Rec = Record<string, unknown>;

function clone<T>(value: T): T {
  return value === undefined ? value : structuredClone(value);
}

function rec(value: unknown): Rec {
  return value && typeof value === "object" ? (value as Rec) : {};
}

export function compareText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function sortedUnique(values: Iterable<unknown> | undefined, norm: (value: string) => string): string[] {
  const out = new Set<string>();
  for (const value of values ?? []) {
    const normalized = norm(String(value));
    if (normalized) out.add(normalized);
  }
  return [...out].sort(compareText);
}

function trimmed(value: unknown): string {
  return value === undefined || value === null ? "" : String(value).trim();
}

function setDelta(before: string[], after: string[]): { added: string[]; removed: string[] } {
  const b = new Set(before);
  const a = new Set(after);
  return { added: after.filter((item) => !b.has(item)), removed: before.filter((item) => !a.has(item)) };
}

function titleCase(key: string): string {
  return key
    .split(" ")
    .map((word) => (word ? word[0].toUpperCase() + word.slice(1) : word))
    .join(" ");
}

/** "takeoff_items" -> "Takeoff items" */
export function humanizeIdentifier(value: string): string {
  const spaced = value.replace(/[_-]+/g, " ").replace(/([a-z])([A-Z])/g, "$1 $2").trim().toLowerCase();
  return spaced ? spaced[0].toUpperCase() + spaced.slice(1) : value;
}

function formatValue(value: unknown): string {
  if (value === undefined || value === null) return "unset";
  if (typeof value === "string") return value === "" ? '""' : value;
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  const json = canonicalJson(value);
  return json.length > 60 ? json.slice(0, 57) + "..." : json;
}

function list(values: string[], empty: string): string {
  return values.length ? values.join(", ") : empty;
}

/** "N more" labels: the most important phrase plus a count of the rest. */
function joinPhrases(phrases: string[], fallback: string): string {
  if (phrases.length === 0) return fallback;
  return phrases.length === 1 ? phrases[0] : `${phrases[0]} and ${phrases.length - 1} more`;
}

function setField(target: Rec, name: string, value: unknown): void {
  if (value === undefined) delete target[name];
  else target[name] = clone(value);
}

// ---------------------------------------------------------------------------
// Names
// ---------------------------------------------------------------------------

/**
 * A name book over one or more models. Earlier models win, so diff passes
 * (after, before) and labels use the names the admin is moving to. Unknown
 * keys fall back to a title-cased key ("owner representative" -> "Owner
 * Representative"), which reads right for the normalised names Forma uses.
 */
export function nameBook(...models: Array<ConfigModel | null | undefined>): NameBook {
  const maps = emptyMaps();
  addModels(maps, models);
  return bookFrom(maps);
}

type NameMaps = {
  roles: Map<string, string>;
  companies: Map<string, string>;
  users: Map<string, string>;
  categories: Map<string, string>;
};

function emptyMaps(): NameMaps {
  return { roles: new Map(), companies: new Map(), users: new Map(), categories: new Map() };
}

function addModels(maps: NameMaps, models: Array<ConfigModel | null | undefined>): void {
  const { roles, companies, users, categories } = maps;
  for (const model of [...models].reverse()) {
    if (!model) continue;
    for (const role of model.roles) roles.set(normalizeKey(role.name), role.name);
    for (const company of model.companies) companies.set(normalizeKey(company.name), company.name);
    for (const member of model.members) users.set(emailKey(member.email), member.name || member.email);
    for (const category of model.assets.categories) categories.set(normalizeKey(category.key || category.name), category.name);
  }
}

/**
 * Names harvested from changes themselves (role/company/member entities,
 * permission and submittal-manager subjects), overlaid with any models given
 * (models win). For relabelling without a full model — invertChanges.
 */
export function nameBookFromChanges(changes: Change[], models: Array<ConfigModel | null | undefined> = []): NameBook {
  const maps = emptyMaps();
  const { roles, companies, users, categories } = maps;
  for (const change of changes) {
    for (const value of [change.before, change.after]) {
      if (!value || typeof value !== "object") continue;
      const item = value as Rec;
      if (change.entity === "role") roles.set(normalizeKey(String(item.name)), String(item.name));
      if (change.entity === "company") companies.set(normalizeKey(String(item.name)), String(item.name));
      if (change.entity === "member") users.set(emailKey(String(item.email)), String(item.name || item.email));
      if (change.entity === "assetCategory") categories.set(normalizeKey(String(item.key || item.name)), String(item.name));
      if (change.entity === "permission" || change.entity === "submittalManager") {
        const type = String(item.subjectType);
        const key = String(item.subjectKey);
        const name = String(item.subjectName || item.subjectKey);
        if (type === "ROLE") roles.set(normalizeKey(key), name);
        if (type === "COMPANY") companies.set(normalizeKey(key), name);
        if (type === "USER") users.set(emailKey(key), name);
      }
    }
  }
  addModels(maps, models);
  return bookFrom(maps);
}

function bookFrom({ roles, companies, users, categories }: NameMaps): NameBook {
  return {
    role: (key) => roles.get(normalizeKey(key)) ?? titleCase(normalizeKey(key)),
    company: (key) => companies.get(normalizeKey(key)) ?? titleCase(normalizeKey(key)),
    user: (email) => users.get(emailKey(email)) ?? emailKey(email),
    assetCategory: (key) => categories.get(normalizeKey(key)) ?? key,
  };
}

const EMPTY_BOOK = nameBook();

// ---------------------------------------------------------------------------
// Vocabulary shared with labels
// ---------------------------------------------------------------------------

export const PRODUCT_LABELS: Record<string, string> = {
  projectAdministration: "Project Administration",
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

export function productLabel(key: string): string {
  return PRODUCT_LABELS[key] ?? humanizeIdentifier(key);
}

const ACCESS_RANK: Record<string, number> = { none: 0, member: 1, administrator: 2 };

/** "Edit", "View + Download", or verbs for a custom set ("View + Upload"). */
export function actionSetLabel(actions: Iterable<string>): string {
  const normalized = normalizeActions(actions);
  if (normalized.length === 0) return LEVEL_LABELS.NONE;
  if (isNamedLevel(normalized)) return LEVEL_LABELS[levelFromActions(normalized)];
  return normalized.map((action) => ACTION_LABELS[action]).join(" + ");
}

/**
 * Gained verbs, collapsed the way an admin says them: gaining Edit implies the
 * upload/markup/download verbs below it, Upload implies markups, View implies
 * Collaborate. VIEW_DOWNLOAD -> EDIT reads "gains Edit", VIEW -> VIEW_DOWNLOAD
 * reads "gains Download".
 */
const IMPLIES: Partial<Record<PermissionAction, PermissionAction[]>> = {
  CONTROL: ["VIEW", "COLLABORATE", "DOWNLOAD", "PUBLISH_MARKUP", "PUBLISH", "EDIT"],
  EDIT: ["VIEW", "COLLABORATE", "DOWNLOAD", "PUBLISH_MARKUP", "PUBLISH"],
  PUBLISH: ["PUBLISH_MARKUP"],
  VIEW: ["COLLABORATE"],
};

function gainedVerbs(gained: PermissionAction[]): string {
  const implied = new Set<PermissionAction>();
  for (const action of gained) for (const sub of IMPLIES[action] ?? []) implied.add(sub);
  return verbs(gained.filter((action) => !implied.has(action)));
}

/** Lost verbs are listed one by one (an admin wants to see each), except Collaborate rides with View. */
function lostVerbs(lost: PermissionAction[]): string {
  return verbs(lost.includes("VIEW") ? lost.filter((action) => action !== "COLLABORATE") : lost);
}

function verbs(actions: PermissionAction[]): string {
  return PERMISSION_ACTIONS.filter((action) => actions.includes(action))
    .map((action) => ACTION_LABELS[action])
    .join(" + ");
}

function stepTypeLabel(type: string): string {
  return humanizeIdentifier(String(type || "step"));
}

// ---------------------------------------------------------------------------
// Field specs
// ---------------------------------------------------------------------------

type FieldSpec = {
  name: string;
  get: (item: unknown) => unknown;
  /** Canonical comparable form; compared through canonicalJson. */
  norm: (value: unknown) => unknown;
  format: (value: unknown, names: NameBook) => string;
};

function field(
  name: string,
  options: Partial<Pick<FieldSpec, "get" | "norm" | "format">> = {},
): FieldSpec {
  return {
    name,
    get: options.get ?? ((item) => rec(item)[name]),
    norm: options.norm ?? ((value) => (value === undefined ? null : value)),
    format: options.format ?? ((value) => `${name} ${formatValue(value)}`),
  };
}

function textField(name: string, label = name): FieldSpec {
  return field(name, { norm: trimmed, format: (value) => `${label} ${trimmed(value) || "none"}` });
}

function diffFields(specs: FieldSpec[], before: unknown, after: unknown): FieldDiff[] {
  const out: FieldDiff[] = [];
  for (const spec of specs) {
    const b = spec.get(before);
    const a = spec.get(after);
    if (canonicalJson(spec.norm(b)) !== canonicalJson(spec.norm(a))) {
      out.push({ field: spec.name, before: clone(b), after: clone(a) });
    }
  }
  return out;
}

function summarizeFields(specs: FieldSpec[], item: unknown, fields: string[], names: NameBook): string {
  const parts = fields
    .map((name) => specs.find((spec) => spec.name === name))
    .filter((spec): spec is FieldSpec => Boolean(spec))
    .map((spec) => spec.format(spec.get(item), names));
  return parts.length ? parts.join(" · ") : "present";
}

// ---------------------------------------------------------------------------
// Descriptor factories
// ---------------------------------------------------------------------------

type Support = ChangeSupport | Partial<Record<ChangeOp, ChangeSupport>>;
type Reversible = boolean | Partial<Record<ChangeOp, boolean>>;

type CommonSpec<T> = {
  entity: ChangeEntity;
  domain: Domain;
  group: string;
  fields: FieldSpec[] | ((before: T | null, after: T | null) => FieldSpec[]);
  /** Used for fallback labels: `Role "Architect"`. */
  title(item: T, names: NameBook): string;
  addLabel?(item: T, names: NameBook): string;
  removeLabel?(item: T, names: NameBook): string;
  /** Modify phrases, most important first. */
  modifyPhrases(before: T, after: T, names: NameBook): string[];
  support: Support;
  reversible: Reversible;
  risk: ChangeRisk | ((op: ChangeOp, before: T | null, after: T | null) => ChangeRisk);
};

type ListSpec<T> = CommonSpec<T> & {
  items(model: ConfigModel): T[];
  keyOf(item: T): string;
  /** Whether an item takes part in diffs (permissions: explicit rows only). */
  listed?(item: T): boolean;
  /** What is left of an item when it is removed; null deletes it. */
  afterRemove?(item: T): T | null;
};

type SingletonSpec<T> = CommonSpec<T> & {
  key: string;
  read(model: ConfigModel): T | null;
  write(model: ConfigModel, value: T | null): void;
  /** Replace the whole value on upsert instead of merging fields. */
  whole?: boolean;
};

function opRecord<V>(value: V | Partial<Record<ChangeOp, V>>, fallback: V): Record<ChangeOp, V> {
  if (value && typeof value === "object" && !Array.isArray(value)) {
    const partial = value as Partial<Record<ChangeOp, V>>;
    return {
      add: partial.add ?? fallback,
      modify: partial.modify ?? partial.add ?? fallback,
      remove: partial.remove ?? fallback,
    };
  }
  const scalar = value as V;
  return { add: scalar, modify: scalar, remove: scalar };
}

function common<T>(spec: CommonSpec<T>) {
  const specsFor = (before: unknown, after: unknown): FieldSpec[] =>
    typeof spec.fields === "function" ? spec.fields((before as T) ?? null, (after as T) ?? null) : spec.fields;
  return {
    entity: spec.entity,
    domain: spec.domain,
    group: spec.group,
    specsFor,
    fieldNames: (before: unknown, after: unknown) => specsFor(before, after).map((item) => item.name),
    compare: (before: unknown, after: unknown) => diffFields(specsFor(before, after), before, after),
    label(op: ChangeOp, before: unknown, after: unknown, names: NameBook): string {
      if (op === "add") {
        const item = after as T;
        return spec.addLabel ? spec.addLabel(item, names) : `${spec.title(item, names)} added`;
      }
      if (op === "remove") {
        const item = before as T;
        return spec.removeLabel ? spec.removeLabel(item, names) : `${spec.title(item, names)} removed`;
      }
      const changed = diffFields(specsFor(before, after), before, after).map((item) => item.field);
      return joinPhrases(
        spec.modifyPhrases(before as T, after as T, names),
        `${spec.title(after as T, names)} updated (${list(changed, "no compared fields")})`,
      );
    },
    summarize: (item: unknown, fields: string[], names: NameBook) => summarizeFields(specsFor(item, item), item, fields, names),
    support: opRecord<ChangeSupport>(spec.support, "manual"),
    reversible: opRecord<boolean>(spec.reversible, false),
    risk(op: ChangeOp, before: unknown, after: unknown): ChangeRisk {
      return typeof spec.risk === "function" ? spec.risk(op, (before as T) ?? null, (after as T) ?? null) : spec.risk;
    },
  };
}

function listEntity<T>(spec: ListSpec<T>): EntityDescriptor {
  const base = common(spec);
  const listed = spec.listed ?? (() => true);
  const descriptor: EntityDescriptor = {
    entity: base.entity,
    domain: base.domain,
    group: base.group,
    list(model) {
      const seen = new Set<string>();
      const out: Array<{ key: string; item: unknown }> = [];
      for (const item of spec.items(model)) {
        if (!listed(item)) continue;
        const key = spec.keyOf(item);
        if (seen.has(key)) continue;
        seen.add(key);
        out.push({ key, item });
      }
      return out;
    },
    get(model, key) {
      return spec.items(model).find((item) => listed(item) && spec.keyOf(item) === key) ?? null;
    },
    fieldNames: base.fieldNames,
    compare: base.compare,
    upsert(model, key, item, fields) {
      if (item === null || item === undefined) throw new Error(`Cannot write ${spec.entity} ${key}: no value`);
      const items = spec.items(model);
      // Matches include unlisted items (an inheritance-only permission row) so
      // an explicit grant lands on the subject's existing row.
      const matches = items.flatMap((existing, index) => (spec.keyOf(existing) === key ? [index] : []));
      if (matches.length === 0) {
        items.push(clone(item as T));
        return;
      }
      const [first, ...duplicates] = matches;
      const merged = clone(items[first]) as Rec;
      for (const name of fields ?? base.fieldNames(items[first], item)) setField(merged, name, rec(item)[name]);
      items[first] = merged as T;
      for (const index of duplicates.reverse()) items.splice(index, 1);
    },
    remove(model, key) {
      const items = spec.items(model);
      for (let index = items.length - 1; index >= 0; index--) {
        if (spec.keyOf(items[index]) !== key) continue;
        const rest = spec.afterRemove ? spec.afterRemove(items[index]) : null;
        if (rest) items[index] = rest;
        else items.splice(index, 1);
      }
    },
    label: base.label,
    summarize: base.summarize,
    support: base.support,
    reversible: base.reversible,
    risk: base.risk,
  };
  return descriptor;
}

function singletonEntity<T>(spec: SingletonSpec<T>): EntityDescriptor {
  const base = common(spec);
  return {
    entity: base.entity,
    domain: base.domain,
    group: base.group,
    list(model) {
      const item = spec.read(model);
      return item === null || item === undefined ? [] : [{ key: spec.key, item }];
    },
    get(model, key) {
      return key === spec.key ? (spec.read(model) ?? null) : null;
    },
    fieldNames: base.fieldNames,
    compare: base.compare,
    upsert(model, key, item, fields) {
      if (key !== spec.key) return;
      if (item === null || item === undefined) throw new Error(`Cannot write ${spec.entity}: no value`);
      const existing = spec.read(model);
      if (spec.whole || existing === null || existing === undefined) {
        spec.write(model, clone(item as T));
        return;
      }
      const merged = clone(existing) as Rec;
      for (const name of fields ?? base.fieldNames(existing, item)) setField(merged, name, rec(item)[name]);
      spec.write(model, merged as T);
    },
    remove(model, key) {
      if (key === spec.key) spec.write(model, null);
    },
    label: base.label,
    summarize: base.summarize,
    support: base.support,
    reversible: base.reversible,
    risk: base.risk,
  };
}

// ---------------------------------------------------------------------------
// Shared normalisers
// ---------------------------------------------------------------------------

function normCandidates(value: unknown): ReviewCandidates {
  const candidates = rec(value) as Partial<ReviewCandidates>;
  return {
    roles: sortedUnique(candidates.roles, normalizeKey),
    users: sortedUnique(candidates.users, emailKey),
    companies: sortedUnique(candidates.companies, normalizeKey),
  };
}

function candidateNames(value: unknown, names: NameBook): string[] {
  const candidates = normCandidates(value);
  return [
    ...candidates.roles.map((key) => names.role(key)),
    ...candidates.companies.map((key) => names.company(key)),
    ...candidates.users.map((email) => names.user(email)),
  ];
}

function normSteps(value: unknown): unknown {
  const steps = Array.isArray(value) ? (value as ReviewStep[]) : [];
  return [...steps]
    .sort((a, b) => Number(a.order) - Number(b.order))
    .map((step) => ({
      order: Number(step.order),
      name: trimmed(step.name),
      type: trimmed(step.type).toUpperCase(),
      durationDays: step.durationDays ?? null,
      candidates: normCandidates(step.candidates),
      options: step.options ?? {},
    }));
}

function stepsByOrder(steps: ReviewStep[] | undefined): Map<number, ReviewStep> {
  const out = new Map<number, ReviewStep>();
  for (const step of steps ?? []) if (!out.has(Number(step.order))) out.set(Number(step.order), step);
  return out;
}

/** Products a member actually has: `none` entries carry no access and compare equal to absence. */
function productSet(value: unknown): string[] {
  const products = Array.isArray(value) ? (value as ProductAccess[]) : [];
  return sortedUnique(
    products.filter((product) => product.access !== "none").map((product) => `${product.key}:${product.access}`),
    (item) => item,
  );
}

function productMap(value: unknown): Map<string, string> {
  const out = new Map<string, string>();
  for (const product of Array.isArray(value) ? (value as ProductAccess[]) : []) {
    if (product.access !== "none") out.set(product.key, product.access);
  }
  return out;
}

function formatProducts(value: unknown): string {
  const products = [...productMap(value).entries()].sort(([a], [b]) => compareText(a, b));
  return list(
    products.map(([key, access]) => `${productLabel(key)} ${access}`),
    "no product access",
  );
}

function folderPathOf(row: FolderPermission): string {
  return normalizePath(row.folderPath || row.folderKey);
}

function subjectLabel(row: FolderPermission): string {
  return row.subjectName || row.subjectKey;
}

// ---------------------------------------------------------------------------
// Descriptors
// ---------------------------------------------------------------------------

const PROJECT_FIELDS: FieldSpec[] = [
  field("products", {
    norm: (value) =>
      sortedUnique(
        (Array.isArray(value) ? (value as ProjectSettings["products"]) : []).map(
          (product) => `${product.key}:${trimmed(product.status)}`,
        ),
        (item) => item,
      ),
    format: (value) =>
      list(
        (Array.isArray(value) ? (value as ProjectSettings["products"]) : []).map(
          (product) => productLabel(product.key) + (product.status ? ` (${product.status})` : ""),
        ),
        "no products",
      ),
  }),
  textField("type"),
  textField("timezone"),
];

const project = singletonEntity<ProjectSettings>({
  entity: "project",
  domain: "project",
  group: "Project settings",
  key: "project",
  read: (model) => model.project,
  write: (model, value) => {
    model.project = value;
  },
  // name, jobNumber, status and classification are deliberately absent:
  // sandboxes and templates differ from production on those by design.
  fields: PROJECT_FIELDS,
  title: () => "Project settings",
  modifyPhrases(before, after) {
    const phrases: string[] = [];
    const b = new Map((before.products ?? []).map((product) => [product.key, trimmed(product.status)]));
    const a = new Map((after.products ?? []).map((product) => [product.key, trimmed(product.status)]));
    for (const key of [...b.keys()].filter((key) => !a.has(key)).sort(compareText)) {
      phrases.push(`Project disables ${productLabel(key)}`);
    }
    for (const key of [...a.keys()].filter((key) => !b.has(key)).sort(compareText)) {
      phrases.push(`Project enables ${productLabel(key)}`);
    }
    for (const key of [...a.keys()].filter((key) => b.has(key) && b.get(key) !== a.get(key)).sort(compareText)) {
      phrases.push(`Project: ${productLabel(key)} status ${b.get(key) || "none"} → ${a.get(key) || "none"}`);
    }
    if (trimmed(before.type) !== trimmed(after.type)) {
      phrases.push(`Project type: ${trimmed(before.type) || "none"} → ${trimmed(after.type) || "none"}`);
    }
    if (trimmed(before.timezone) !== trimmed(after.timezone)) {
      phrases.push(`Project timezone: ${trimmed(before.timezone) || "none"} → ${trimmed(after.timezone) || "none"}`);
    }
    return phrases;
  },
  support: "manual",
  reversible: false,
  risk: "low",
});

const company = listEntity<Company>({
  entity: "company",
  domain: "companies",
  group: "Companies",
  items: (model) => model.companies,
  keyOf: (item) => normalizeKey(item.name),
  fields: [textField("trade")],
  title: (item) => `Company "${item.name}"`,
  addLabel: (item) => `Company "${item.name}"${trimmed(item.trade) ? ` (${trimmed(item.trade)})` : ""} added`,
  modifyPhrases: (before, after) =>
    trimmed(before.trade) !== trimmed(after.trade)
      ? [`${after.name}: trade ${trimmed(before.trade) || "none"} → ${trimmed(after.trade) || "none"}`]
      : [],
  support: "manual",
  reversible: false,
  risk: "low",
});

const role = listEntity<Role>({
  entity: "role",
  domain: "roles",
  group: "Roles",
  items: (model) => model.roles,
  keyOf: (item) => normalizeKey(item.name),
  fields: [],
  title: (item) => `Role "${item.name}"`,
  modifyPhrases: () => [],
  support: "manual",
  reversible: false,
  risk: "low",
});

const member = listEntity<Member>({
  entity: "member",
  domain: "members",
  group: "Members",
  items: (model) => model.members,
  keyOf: (item) => emailKey(item.email),
  fields: [
    field("projectAdmin", {
      norm: (value) => Boolean(value),
      format: (value) => (value ? "project admin" : "not project admin"),
    }),
    field("roleKeys", {
      norm: (value) => sortedUnique(value as string[], normalizeKey),
      format: (value, names) =>
        list(
          sortedUnique(value as string[], normalizeKey).map((key) => names.role(key)),
          "no role",
        ),
    }),
    field("companyKey", {
      norm: (value) => (value ? normalizeKey(String(value)) : ""),
      format: (value, names) => (value ? names.company(String(value)) : "no company"),
    }),
    field("products", { norm: productSet, format: formatProducts }),
  ],
  title: (item) => item.name || item.email,
  addLabel(item, names) {
    const roles = sortedUnique(item.roleKeys, normalizeKey).map((key) => names.role(key));
    return `${item.name || item.email} (${emailKey(item.email)}) added${roles.length ? ` as ${roles.join(", ")}` : ""}`;
  },
  removeLabel: (item) => `${item.name || item.email} (${emailKey(item.email)}) removed`,
  modifyPhrases(before, after, names) {
    const who = after.name || before.name || after.email;
    const phrases: string[] = [];
    if (Boolean(before.projectAdmin) !== Boolean(after.projectAdmin)) {
      phrases.push(`${who} ${after.projectAdmin ? "gains" : "loses"} Project administrator`);
    }
    const roleBefore = sortedUnique(before.roleKeys, normalizeKey);
    const roleAfter = sortedUnique(after.roleKeys, normalizeKey);
    if (canonicalJson(roleBefore) !== canonicalJson(roleAfter)) {
      const noun = roleBefore.length > 1 || roleAfter.length > 1 ? "roles" : "role";
      const show = (keys: string[]) => list(keys.map((key) => names.role(key)), "none");
      phrases.push(`${who}: ${noun} ${show(roleBefore)} → ${show(roleAfter)}`);
    }
    const companyBefore = before.companyKey ? normalizeKey(before.companyKey) : "";
    const companyAfter = after.companyKey ? normalizeKey(after.companyKey) : "";
    if (companyBefore !== companyAfter) {
      const show = (key: string) => (key ? names.company(key) : "none");
      phrases.push(`${who}: company ${show(companyBefore)} → ${show(companyAfter)}`);
    }
    const pb = productMap(before.products);
    const pa = productMap(after.products);
    for (const key of [...new Set([...pb.keys(), ...pa.keys()])].sort(compareText)) {
      const from = pb.get(key) ?? "none";
      const to = pa.get(key) ?? "none";
      if (from === to) continue;
      const label = productLabel(key);
      if ((ACCESS_RANK[to] ?? 0) > (ACCESS_RANK[from] ?? 0)) phrases.push(`${who} gains ${label} ${to}`);
      else if (to === "none") phrases.push(`${who} loses ${label} access`);
      else phrases.push(`${who} loses ${label} ${from}`);
    }
    return phrases;
  },
  support: "api",
  reversible: true,
  risk: (_op, before, after) => (Boolean(before?.projectAdmin) !== Boolean(after?.projectAdmin) ? "high" : "medium"),
});

const folder = listEntity<FolderNode>({
  entity: "folder",
  domain: "folders",
  group: "Folder structure",
  items: (model) => model.folders,
  keyOf: (item) => folderKey(item.path),
  // A rename is a remove plus an add: Docs URNs differ per project, so a
  // folder is its path and nothing else.
  fields: [],
  title: (item) => `Folder ${normalizePath(item.path)}`,
  modifyPhrases: () => [],
  support: { add: "api", modify: "manual", remove: "manual" },
  // Change Lab never deletes folders, so neither direction can be undone by it.
  reversible: false,
  risk: (op) => (op === "remove" ? "high" : "low"),
});

const permission = listEntity<FolderPermission>({
  entity: "permission",
  domain: "permissions",
  group: "Permissions",
  items: (model) => model.permissions,
  keyOf: permissionRowKey,
  // Inheritance-only rows (no explicit actions) are what Autodesk derived from
  // an ancestor. They are never diffed, deployed or verified.
  listed: (row) => !isInheritanceOnly(row),
  // Deleting the explicit grant leaves whatever the folder inherits, the same
  // as Docs does after permissions:batch-delete.
  afterRemove: (row) =>
    normalizeActions(row.inheritedActions ?? []).length > 0 ? { ...clone(row), actions: [] } : null,
  fields: [field("actions", { norm: (value) => normalizeActions((value as string[]) ?? []), format: (value) => actionSetLabel((value as string[]) ?? []) })],
  title: (item) => `${subjectLabel(item)} on ${folderPathOf(item)}`,
  addLabel: (item) => `${subjectLabel(item)} gains ${actionSetLabel(item.actions)} on ${folderPathOf(item)}`,
  removeLabel: (item) => `${subjectLabel(item)} loses explicit ${actionSetLabel(item.actions)} on ${folderPathOf(item)}`,
  modifyPhrases(before, after) {
    const { gained, lost } = actionDelta(before.actions, after.actions);
    const who = subjectLabel(after);
    const where = folderPathOf(after);
    if (gained.length === 0 && lost.length === 0) return [];
    if (lost.length === 0) return [`${who} gains ${gainedVerbs(gained)} on ${where}`];
    if (gained.length === 0) return [`${who} loses ${lostVerbs(lost)} on ${where}`];
    return [`${who} changes from ${actionSetLabel(before.actions)} to ${actionSetLabel(after.actions)} on ${where}`];
  },
  support: "api",
  reversible: true,
  risk(_op, before, after) {
    const { gained, lost } = actionDelta(before?.actions ?? [], after?.actions ?? []);
    const subjectType = (after ?? before)?.subjectType;
    return gained.includes("CONTROL") || subjectType === "GROUP" || lost.includes("VIEW") ? "high" : "medium";
  },
});

const reviewWorkflow = listEntity<ReviewWorkflow>({
  entity: "reviewWorkflow",
  domain: "reviews",
  group: "Reviews",
  items: (model) => model.reviews.workflows,
  keyOf: (item) => normalizeKey(item.name),
  fields: [
    field("status", { norm: (value) => trimmed(value).toUpperCase(), format: (value) => `status ${trimmed(value) || "none"}` }),
    field("steps", {
      norm: normSteps,
      format: (value, names) =>
        list(
          [...((value as ReviewStep[]) ?? [])]
            .sort((a, b) => a.order - b.order)
            .map(
              (step) =>
                `${step.order}. ${step.name} (${stepTypeLabel(step.type)}; ${list(candidateNames(step.candidates, names), "no candidates")}; ${
                  step.durationDays ?? "no"
                } days)`,
            ),
          "no steps",
        ),
    }),
    field("initiators", {
      norm: normCandidates,
      format: (value, names) => `initiators ${list(candidateNames(value, names), "any member")}`,
    }),
    textField("description"),
    field("options", { norm: (value) => value ?? {}, format: (value) => `options ${formatValue(value ?? {})}` }),
  ],
  title: (item) => `Review workflow "${item.name}"`,
  modifyPhrases(before, after, names) {
    const n = after.name || before.name;
    const ranked: Array<[number, string]> = [];
    const push = (rank: number, phrase: string) => ranked.push([rank, phrase]);

    const statusBefore = trimmed(before.status).toUpperCase();
    const statusAfter = trimmed(after.status).toUpperCase();
    if (statusBefore !== statusAfter) {
      if (statusAfter === "INACTIVE") push(0, `Review workflow "${n}" deactivated`);
      else if (statusAfter === "ACTIVE") push(0, `Review workflow "${n}" activated`);
      else push(0, `${n}: status ${before.status || "none"} → ${after.status || "none"}`);
    }

    const bs = stepsByOrder(before.steps);
    const as = stepsByOrder(after.steps);
    const orders = [...new Set([...bs.keys(), ...as.keys()])].sort((x, y) => x - y);
    for (const order of orders) {
      const sb = bs.get(order);
      const sa = as.get(order);
      if (sb && !sa) {
        push(1, `${n} removes step "${sb.name}"`);
        continue;
      }
      if (!sb && sa) {
        const who = candidateNames(sa.candidates, names);
        push(2, `${n} adds step ${order} "${sa.name}"${who.length ? ` (${who.join(", ")})` : ""}`);
        continue;
      }
      if (!sb || !sa) continue;
      const cb = normCandidates(sb.candidates);
      const ca = normCandidates(sa.candidates);
      const kinds: Array<[keyof ReviewCandidates, (key: string) => string]> = [
        ["roles", names.role],
        ["companies", names.company],
        ["users", names.user],
      ];
      for (const [kind, show] of kinds) {
        const { added, removed } = setDelta(cb[kind], ca[kind]);
        for (const key of removed) push(3, `${n} removes ${show(key)} from step ${order}`);
        for (const key of added) push(4, `${n} adds ${show(key)} to step ${order}`);
      }
      if (trimmed(sb.type).toUpperCase() !== trimmed(sa.type).toUpperCase()) {
        push(5, `${n}: step ${order} "${sa.name}" type ${stepTypeLabel(sb.type)} → ${stepTypeLabel(sa.type)}`);
      }
      if (trimmed(sb.name) !== trimmed(sa.name)) push(6, `${n}: step ${order} renamed "${sb.name}" → "${sa.name}"`);
      if ((sb.durationDays ?? null) !== (sa.durationDays ?? null)) {
        push(7, `${n}: step ${order} "${sa.name}" duration ${sb.durationDays ?? "none"} → ${sa.durationDays ?? "none"} days`);
      }
      if (canonicalJson(sb.options ?? {}) !== canonicalJson(sa.options ?? {})) {
        push(9, `${n}: step ${order} "${sa.name}" options updated`);
      }
    }

    const ib = normCandidates(before.initiators);
    const ia = normCandidates(after.initiators);
    const initiatorKinds: Array<[keyof ReviewCandidates, (key: string) => string]> = [
      ["roles", names.role],
      ["companies", names.company],
      ["users", names.user],
    ];
    for (const [kind, show] of initiatorKinds) {
      const { added, removed } = setDelta(ib[kind], ia[kind]);
      for (const key of removed) push(8, `${n} removes initiator ${show(key)}`);
      for (const key of added) push(8, `${n} adds initiator ${show(key)}`);
    }
    if (trimmed(before.description) !== trimmed(after.description)) push(10, `${n}: description updated`);
    if (canonicalJson(before.options ?? {}) !== canonicalJson(after.options ?? {})) push(10, `${n}: options updated`);

    return ranked.sort((x, y) => x[0] - y[0]).map(([, phrase]) => phrase);
  },
  // Reviews is create-only through APS (docs/APS-ENDPOINTS.md): POST workflows
  // exists, but there is no PATCH, deactivate or delete. Editing an existing
  // workflow is a manual UI step, and a created workflow can only be deactivated
  // in the UI — so nothing here is reversible by API.
  support: { add: "api", modify: "manual", remove: "manual" },
  reversible: { add: false, modify: false, remove: false },
  risk: "medium",
});

function mappingName(item: SubmittalManagerMapping, names: NameBook): string {
  if (item.subjectName) return item.subjectName;
  if (item.subjectType === "ROLE") return names.role(item.subjectKey);
  if (item.subjectType === "COMPANY") return names.company(item.subjectKey);
  return names.user(item.subjectKey);
}

const submittalManager = listEntity<SubmittalManagerMapping>({
  entity: "submittalManager",
  domain: "submittals",
  group: "Submittals",
  items: (model) => model.submittals.managerMappings,
  keyOf: (item) => `${item.subjectType}|${subjectKeyFor(item.subjectType, item.subjectKey)}`,
  fields: [],
  title: (item, names) => `Submittal manager mapping ${mappingName(item, names)} (${item.subjectType.toLowerCase()})`,
  addLabel: (item, names) => `Submittal manager mapping added: ${mappingName(item, names)} (${item.subjectType.toLowerCase()})`,
  removeLabel: (item, names) => `Submittal manager mapping removed: ${mappingName(item, names)} (${item.subjectType.toLowerCase()})`,
  modifyPhrases: () => [],
  support: "needs_validation",
  reversible: true,
  risk: "medium",
});

const activeField = field("active", { norm: (value) => Boolean(value), format: (value) => (value ? "active" : "inactive") });

const submittalItemType = listEntity<SubmittalItemType>({
  entity: "submittalItemType",
  domain: "submittals",
  group: "Submittals",
  items: (model) => model.submittals.itemTypes,
  keyOf: (item) => normalizeKey(item.title),
  fields: [activeField],
  title: (item) => `Submittal item type "${item.title}"`,
  modifyPhrases: (before, after) =>
    Boolean(before.active) !== Boolean(after.active)
      ? [`Submittal item type "${after.title}" ${after.active ? "activated" : "deactivated"}`]
      : [],
  support: "manual",
  reversible: false,
  risk: "low",
});

function settingsFields(before: Rec | null, after: Rec | null): FieldSpec[] {
  const keys = [...new Set([...Object.keys(before ?? {}), ...Object.keys(after ?? {})])].sort(compareText);
  return keys.map((key) => field(key, { format: (value) => `${key} ${formatValue(value)}` }));
}

const submittalSettings = singletonEntity<Rec>({
  entity: "submittalSettings",
  domain: "submittals",
  group: "Submittals",
  key: "settings",
  read: (model) => model.submittals.settings ?? {},
  write: (model, value) => {
    model.submittals.settings = value ?? {};
  },
  fields: settingsFields,
  title: () => "Submittal settings",
  modifyPhrases: (before, after) =>
    diffFields(settingsFields(before, after), before, after).map(
      (diff) => `Submittal settings: ${diff.field} ${formatValue(diff.before)} → ${formatValue(diff.after)}`,
    ),
  support: "manual",
  reversible: false,
  risk: "low",
});

const formTemplate = listEntity<FormTemplate>({
  entity: "formTemplate",
  domain: "forms",
  group: "Forms",
  items: (model) => model.forms.templates,
  keyOf: (item) => normalizeKey(item.name),
  fields: [textField("status"), textField("type")],
  title: (item) => `Form template "${item.name}"`,
  modifyPhrases(before, after) {
    const phrases: string[] = [];
    for (const name of ["status", "type"] as const) {
      if (trimmed(before[name]) !== trimmed(after[name])) {
        phrases.push(`Form template "${after.name}": ${name} ${trimmed(before[name]) || "none"} → ${trimmed(after[name]) || "none"}`);
      }
    }
    return phrases;
  },
  support: "manual",
  reversible: false,
  risk: "low",
});

const assetCategory = listEntity<AssetCategory>({
  entity: "assetCategory",
  domain: "assets",
  group: "Assets",
  items: (model) => model.assets.categories,
  keyOf: (item) => normalizeKey(item.key || item.name),
  fields: [
    field("parentKey", {
      norm: (value) => (value ? normalizeKey(String(value)) : null),
      format: (value, names) => (value ? `under ${names.assetCategory(String(value))}` : "top level"),
    }),
  ],
  title: (item) => `Asset category "${item.name}"`,
  modifyPhrases(before, after, names) {
    const show = (key: string | null) => (key ? names.assetCategory(key) : "top level");
    return (before.parentKey ? normalizeKey(before.parentKey) : null) !== (after.parentKey ? normalizeKey(after.parentKey) : null)
      ? [`Asset category "${after.name}": parent ${show(before.parentKey)} → ${show(after.parentKey)}`]
      : [];
  },
  support: "needs_validation",
  reversible: false,
  risk: "low",
});

const assetStatusSet = listEntity<AssetStatusSet>({
  entity: "assetStatusSet",
  domain: "assets",
  group: "Assets",
  items: (model) => model.assets.statusSets,
  keyOf: (item) => normalizeKey(item.name),
  fields: [
    field("statuses", {
      norm: (value) => ((value as string[]) ?? []).map(trimmed),
      format: (value) => `statuses ${list(((value as string[]) ?? []).map(trimmed), "none")}`,
    }),
  ],
  title: (item) => `Asset status set "${item.name}"`,
  modifyPhrases: (before, after) =>
    canonicalJson((before.statuses ?? []).map(trimmed)) !== canonicalJson((after.statuses ?? []).map(trimmed))
      ? [`Asset status set "${after.name}": statuses ${list(before.statuses ?? [], "none")} → ${list(after.statuses ?? [], "none")}`]
      : [],
  support: "manual",
  reversible: false,
  risk: "low",
});

function customAttributeEntity(
  entity: "assetCustomAttribute" | "issueCustomAttribute",
  domain: "assets" | "issues",
  noun: string,
  items: (model: ConfigModel) => CustomAttribute[],
  support: ChangeSupport,
): EntityDescriptor {
  const valuesOf = (item: CustomAttribute) => (item.values ?? []).map(trimmed);
  return listEntity<CustomAttribute>({
    entity,
    domain,
    group: domain === "assets" ? "Assets" : "Issues",
    items,
    keyOf: (item) => normalizeKey(item.name),
    fields: [
      field("required", { norm: (value) => Boolean(value), format: (value) => (value ? "required" : "optional") }),
      field("dataType", { norm: (value) => normalizeKey(trimmed(value)), format: (value) => `type ${trimmed(value) || "none"}` }),
      field("values", {
        norm: (value) => ((value as string[]) ?? []).map(trimmed),
        format: (value) => `values ${list(((value as string[]) ?? []).map(trimmed), "none")}`,
      }),
    ],
    title: (item) => `${noun} custom attribute "${item.name}"`,
    addLabel: (item) =>
      `${noun} custom attribute "${item.name}" added (${trimmed(item.dataType) || "untyped"}${item.required ? ", required" : ""})`,
    modifyPhrases(before, after) {
      const title = `${noun} custom attribute "${after.name}"`;
      const phrases: string[] = [];
      if (Boolean(before.required) !== Boolean(after.required)) {
        phrases.push(after.required ? `${title} becomes required` : `${title} is no longer required`);
      }
      if (normalizeKey(trimmed(before.dataType)) !== normalizeKey(trimmed(after.dataType))) {
        phrases.push(`${title}: type ${trimmed(before.dataType) || "none"} → ${trimmed(after.dataType) || "none"}`);
      }
      const vb = valuesOf(before);
      const va = valuesOf(after);
      const { added, removed } = setDelta(vb, va);
      for (const value of removed) phrases.push(`${title} removes value "${value}"`);
      for (const value of added) phrases.push(`${title} adds value "${value}"`);
      if (!added.length && !removed.length && canonicalJson(vb) !== canonicalJson(va)) phrases.push(`${title}: values reordered`);
      return phrases;
    },
    support,
    reversible: false,
    risk: "low",
  });
}

const assetCustomAttribute = customAttributeEntity(
  "assetCustomAttribute",
  "assets",
  "Asset",
  (model) => model.assets.customAttributes,
  "needs_validation",
);

const location = listEntity<LocationNode>({
  entity: "location",
  domain: "locations",
  group: "Locations",
  items: (model) => model.locations.nodes,
  keyOf: (item) => folderKey(item.path || item.name),
  fields: [],
  title: (item) => `Location "${normalizePath(item.path || item.name).slice(1)}"`,
  modifyPhrases: () => [],
  support: "needs_validation",
  reversible: false,
  risk: "low",
});

const issueType = listEntity<IssueType>({
  entity: "issueType",
  domain: "issues",
  group: "Issues",
  items: (model) => model.issues.types,
  keyOf: (item) => normalizeKey(item.title),
  fields: [
    activeField,
    field("subtypes", {
      norm: (value) => sortedUnique(value as string[], normalizeKey),
      format: (value) => `subtypes ${list(((value as string[]) ?? []).map(trimmed), "none")}`,
    }),
  ],
  title: (item) => `Issue type "${item.title}"`,
  modifyPhrases(before, after) {
    const title = `Issue type "${after.title}"`;
    const phrases: string[] = [];
    if (Boolean(before.active) !== Boolean(after.active)) phrases.push(`${title} ${after.active ? "activated" : "deactivated"}`);
    const display = new Map<string, string>();
    for (const value of [...(before.subtypes ?? []), ...(after.subtypes ?? [])]) display.set(normalizeKey(value), trimmed(value));
    const { added, removed } = setDelta(sortedUnique(before.subtypes, normalizeKey), sortedUnique(after.subtypes, normalizeKey));
    for (const key of removed) phrases.push(`${title} removes subtype "${display.get(key)}"`);
    for (const key of added) phrases.push(`${title} adds subtype "${display.get(key)}"`);
    return phrases;
  },
  support: "manual",
  reversible: false,
  risk: "low",
});

const issueCustomAttribute = customAttributeEntity(
  "issueCustomAttribute",
  "issues",
  "Issue",
  (model) => model.issues.customAttributes,
  "manual",
);

const issueRootCauses = singletonEntity<string[]>({
  entity: "issueRootCauses",
  domain: "issues",
  group: "Issues",
  key: "rootCauses",
  read: (model) => model.issues.rootCauses ?? [],
  write: (model, value) => {
    model.issues.rootCauses = value ?? [];
  },
  whole: true,
  fields: [
    field("rootCauses", {
      get: (item) => item,
      norm: (value) => sortedUnique(value as string[], normalizeKey),
      format: (value) => `root causes ${list(((value as string[]) ?? []).map(trimmed), "none")}`,
    }),
  ],
  title: () => "Issue root causes",
  modifyPhrases(before, after) {
    const display = new Map<string, string>();
    for (const value of [...before, ...after]) display.set(normalizeKey(value), trimmed(value));
    const { added, removed } = setDelta(sortedUnique(before, normalizeKey), sortedUnique(after, normalizeKey));
    return [
      ...removed.map((key) => `Issue root cause "${display.get(key)}" removed`),
      ...added.map((key) => `Issue root cause "${display.get(key)}" added`),
    ];
  },
  support: "manual",
  reversible: false,
  risk: "low",
});

type ClassificationSystem = TakeoffConfig["classificationSystems"][number];

const schemaFieldsSpec = field("fields", {
  norm: (value) => sortedUnique(value as string[], (item) => item.trim()),
  format: (value) => `fields ${list(sortedUnique(value as string[], (item) => item.trim()), "none")}`,
});

function fieldPhrases(prefix: string, before: string[] | undefined, after: string[] | undefined): string[] {
  const { added, removed } = setDelta(
    sortedUnique(before, (item) => item.trim()),
    sortedUnique(after, (item) => item.trim()),
  );
  // Removed fields first: they are what breaks a downstream consumer.
  return [...removed.map((name) => `${prefix}: field ${name} removed`), ...added.map((name) => `${prefix}: field ${name} added`)];
}

const classificationSystem = listEntity<ClassificationSystem>({
  entity: "classificationSystem",
  domain: "takeoff",
  group: "Takeoff",
  items: (model) => model.takeoff.classificationSystems,
  keyOf: (item) => normalizeKey(item.name),
  fields: [schemaFieldsSpec],
  title: (item) => `Classification system "${item.name}"`,
  modifyPhrases: (before, after) => fieldPhrases(`Classification system "${after.name}"`, before.fields, after.fields),
  support: "manual",
  reversible: false,
  risk: "medium",
});

const dataSchema = listEntity<DataSchemaEntity>({
  entity: "dataSchema",
  domain: "takeoff",
  group: "Integrations",
  items: (model) => model.takeoff.dataSchema,
  keyOf: (item) => normalizeKey(item.entity),
  fields: [schemaFieldsSpec, textField("version")],
  title: (item) => `${humanizeIdentifier(item.entity)} schema`,
  addLabel: (item) => `${humanizeIdentifier(item.entity)} schema added (${(item.fields ?? []).length} fields)`,
  modifyPhrases(before, after) {
    const prefix = humanizeIdentifier(after.entity);
    const phrases = fieldPhrases(prefix, before.fields, after.fields);
    if (trimmed(before.version) !== trimmed(after.version)) {
      phrases.push(`${prefix}: version ${trimmed(before.version) || "none"} → ${trimmed(after.version) || "none"}`);
    }
    return phrases;
  },
  support: "manual",
  reversible: false,
  risk: "high",
});

// ---------------------------------------------------------------------------
// Registry
// ---------------------------------------------------------------------------

/** Every entity, in diff output order (follows ALL_DOMAINS). */
export const ENTITY_ORDER: ChangeEntity[] = [
  "project",
  "company",
  "role",
  "member",
  "folder",
  "permission",
  "reviewWorkflow",
  "submittalManager",
  "submittalItemType",
  "submittalSettings",
  "formTemplate",
  "assetCategory",
  "assetStatusSet",
  "assetCustomAttribute",
  "location",
  "issueType",
  "issueCustomAttribute",
  "issueRootCauses",
  "classificationSystem",
  "dataSchema",
];

export const ENTITY_DESCRIPTORS: Record<ChangeEntity, EntityDescriptor> = {
  project,
  company,
  role,
  member,
  folder,
  permission,
  reviewWorkflow,
  submittalManager,
  submittalItemType,
  submittalSettings,
  formTemplate,
  assetCategory,
  assetStatusSet,
  assetCustomAttribute,
  location,
  issueType,
  issueCustomAttribute,
  issueRootCauses,
  classificationSystem,
  dataSchema,
};

/** Diff groups in display order. */
export const GROUP_ORDER: string[] = [...new Set(ENTITY_ORDER.map((entity) => ENTITY_DESCRIPTORS[entity].group))];

const DOMAIN_INDEX = new Map<Domain, number>(ALL_DOMAINS.map((domain, index) => [domain, index]));
const ENTITY_INDEX = new Map<ChangeEntity, number>(ENTITY_ORDER.map((entity, index) => [entity, index]));

export function domainIndex(domain: Domain): number {
  return DOMAIN_INDEX.get(domain) ?? ALL_DOMAINS.length;
}

export function entityIndex(entity: ChangeEntity): number {
  return ENTITY_INDEX.get(entity) ?? ENTITY_ORDER.length;
}

export function descriptorOf(entity: ChangeEntity): EntityDescriptor {
  const descriptor = ENTITY_DESCRIPTORS[entity];
  if (!descriptor) throw new Error(`Unknown change entity "${entity}"`);
  return descriptor;
}

export function supportOf(entity: ChangeEntity, op: ChangeOp): ChangeSupport {
  return descriptorOf(entity).support[op];
}

export function reversibleOf(entity: ChangeEntity, op: ChangeOp): boolean {
  return descriptorOf(entity).reversible[op];
}

export function riskOf(change: Pick<Change, "entity" | "op" | "before" | "after">): ChangeRisk {
  return descriptorOf(change.entity).risk(change.op, change.before, change.after);
}

const SUPPORT_RANK: Record<ChangeSupport, number> = { manual: 0, needs_validation: 1, api: 2 };

/** The less capable of two support levels (an inverse can't claim more than its registry op allows). */
export function weakerSupport(a: ChangeSupport, b: ChangeSupport): ChangeSupport {
  return SUPPORT_RANK[a] <= SUPPORT_RANK[b] ? a : b;
}

/** Field diffs between two items of an entity (all compared fields). */
export function compareEntity(entity: ChangeEntity, before: unknown, after: unknown): FieldDiff[] {
  return descriptorOf(entity).compare(before, after);
}

/** Release-note label for a change, from its entity, op and before/after. */
export function labelFor(
  change: Pick<Change, "entity" | "op" | "before" | "after">,
  names: NameBook = EMPTY_BOOK,
): string {
  return descriptorOf(change.entity).label(change.op, change.before, change.after, names);
}

/**
 * Builds a complete Change for one entity. diffModels uses it; services can
 * too (e.g. to restore a single entity), so ids, labels and registry defaults
 * always come out the same way.
 */
export function buildChange(
  entity: ChangeEntity,
  op: ChangeOp,
  key: string,
  before: unknown | null,
  after: unknown | null,
  names: NameBook = EMPTY_BOOK,
): Change {
  const descriptor = descriptorOf(entity);
  const change: Change = {
    id: changeId(entity, key),
    domain: descriptor.domain,
    entity,
    op,
    key,
    label: descriptor.label(op, before, after, names),
    group: descriptor.group,
    before: op === "add" ? null : (clone(before) ?? null),
    after: op === "remove" ? null : (clone(after) ?? null),
    support: descriptor.support[op],
    reversible: descriptor.reversible[op],
    risk: descriptor.risk(op, before, after),
  };
  if (op === "modify") change.fields = descriptor.compare(before, after);
  return change;
}
