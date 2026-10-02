/**
 * Forma Change Lab — canonical types.
 *
 * Everything Change Lab does is expressed over a ConfigModel: a normalised,
 * source-independent picture of one project's configuration. Live capture
 * (APS) and the demo hub both produce it; the diff, simulation, assertion,
 * deployment and verification engines only ever consume it.
 *
 * Identity rule: entities are keyed by NATURAL keys (folder path, role name,
 * company name, member email, workflow name), never by Autodesk ids. Ids differ
 * between projects, and a change captured in a sandbox must be applicable to
 * any other project. Ids are kept alongside (`id?`) for the live writer to use
 * against the project they were captured from. Build keys with normalizeKey()
 * and folderKey() from ./keys so every module agrees on them.
 *
 * This file is plain types only (erasable syntax), so Node's type stripping can
 * run the engine tests directly.
 */

import type { PermissionAction, PermissionLevel } from "./permissions";

export type { PermissionAction, PermissionLevel } from "./permissions";

export type Workspace = "demo" | "live";

/** Configuration areas Change Lab can capture. Order is display order. */
export type Domain =
  | "project"
  | "companies"
  | "roles"
  | "members"
  | "folders"
  | "permissions"
  | "reviews"
  | "submittals"
  | "forms"
  | "assets"
  | "locations"
  | "issues"
  | "takeoff";

export type SubjectType = "USER" | "ROLE" | "COMPANY" | "GROUP";

/** Forma Admin product keys seen on project users. Open-ended: hubs add more. */
export type ProductKey =
  | "projectAdministration"
  | "docs"
  | "build"
  | "designCollaboration"
  | "modelCoordination"
  | "insight"
  | "cost"
  | "takeoff"
  | "autoSpecs"
  | "capitalPlanning"
  | (string & {});

export type ProductAccessLevel = "none" | "member" | "administrator";

export type ProductAccess = { key: ProductKey; access: ProductAccessLevel };

// ---------------------------------------------------------------------------
// ConfigModel
// ---------------------------------------------------------------------------

export type ModelSource = {
  kind: "project" | "template" | "baseline" | "blank" | "sandbox";
  workspace: Workspace;
  projectId?: string;
  projectName?: string;
  snapshotId?: string;
  sandboxId?: string;
};

export type ProjectSettings = {
  name: string;
  type?: string;
  classification?: string;
  status?: string;
  platform?: string;
  jobNumber?: string;
  timezone?: string;
  /** Services enabled on the project (Admin `products[]`). */
  products: Array<{ key: ProductKey; name?: string; status?: string }>;
};

export type Company = {
  /** normalizeKey(name) */
  key: string;
  id?: string;
  name: string;
  trade?: string;
  /**
   * Company member-group id in the captured project (hq/v1 project companies
   * `member_group_id`). Reviews candidates and Submittals manager mappings
   * reference companies by this id, not by `id`.
   */
  groupId?: string;
};

export type Role = {
  /** normalizeKey(name) */
  key: string;
  /** Project industry role id. Same id is used by folder-permission ROLE subjects. */
  id?: string;
  name: string;
  /**
   * Role member-group id (industry_roles `member_group_id` == project user
   * `roles[].roleGroupId`). Reviews candidates and Submittals manager mappings
   * reference roles by this id, not by `id`.
   */
  groupId?: string;
};

export type Member = {
  /** lower-cased email */
  key: string;
  /** Project user id (Admin API). */
  id?: string;
  autodeskId?: string;
  email: string;
  name: string;
  companyKey?: string;
  roleKeys: string[];
  projectAdmin: boolean;
  products: ProductAccess[];
  status?: string;
};

export type FolderNode = {
  /** folderKey(path) — lower-cased, normalised path. */
  key: string;
  /** Display path, e.g. "/Project Files/01 Shared". Always starts with "/". */
  path: string;
  name: string;
  /** null for a root (Project Files, Plans). */
  parentKey: string | null;
  /** Data Management folder URN in the captured project. */
  id?: string;
};

export type FolderPermission = {
  /** permissionKey(folderKey, subjectType, subjectKey) */
  key: string;
  folderKey: string;
  folderPath: string;
  subjectType: SubjectType;
  /**
   * ROLE/COMPANY: normalizeKey(name). USER: lower-cased email.
   * GROUP: normalizeKey(name), e.g. "everyone".
   */
  subjectKey: string;
  subjectName: string;
  /** Subject id in the captured project (role id, company id, user id). */
  subjectId?: string;
  /** Actions set explicitly on this folder. This is what diffs and deploys. */
  actions: PermissionAction[];
  /** Actions inherited from an ancestor, as reported by Autodesk. Informational. */
  inheritedActions: PermissionAction[];
};

export type ReviewStepType = "INITIATOR" | "REVIEWER" | "APPROVER" | "FINAL_APPROVER" | (string & {});

export type ReviewCandidates = {
  /** Role keys. */
  roles: string[];
  /** Member emails (lower-cased). */
  users: string[];
  /** Company keys. */
  companies: string[];
};

export type ReviewStep = {
  order: number;
  name: string;
  type: ReviewStepType;
  durationDays?: number;
  candidates: ReviewCandidates;
  /** Review all at once vs claim, etc. Preserved verbatim. */
  options?: Record<string, unknown>;
};

export type ReviewWorkflow = {
  /** normalizeKey(name) */
  key: string;
  id?: string;
  name: string;
  description?: string;
  status: "ACTIVE" | "INACTIVE" | (string & {});
  initiators: ReviewCandidates;
  steps: ReviewStep[];
  /** Approval status options, copy-files options, attribute settings… preserved verbatim. */
  options?: Record<string, unknown>;
};

export type SubmittalManagerMapping = {
  /** `${subjectType}|${subjectKey}` */
  key: string;
  id?: string;
  subjectType: Exclude<SubjectType, "GROUP">;
  subjectKey: string;
  subjectName: string;
};

export type SubmittalItemType = { key: string; id?: string; title: string; active: boolean };

export type SubmittalSettings = {
  managerMappings: SubmittalManagerMapping[];
  itemTypes: SubmittalItemType[];
  /** Identifier/numbering and other admin settings, preserved verbatim. */
  settings: Record<string, unknown>;
};

export type FormTemplate = { key: string; id?: string; name: string; type?: string; status?: string };

export type AssetCategory = { key: string; id?: string; name: string; parentKey: string | null };
export type AssetStatusSet = { key: string; id?: string; name: string; statuses: string[] };
export type CustomAttribute = {
  key: string;
  id?: string;
  name: string;
  dataType: string;
  required: boolean;
  /** List values, when the attribute is a list. */
  values?: string[];
};

export type AssetsConfig = {
  categories: AssetCategory[];
  statusSets: AssetStatusSet[];
  customAttributes: CustomAttribute[];
};

export type LocationNode = { key: string; id?: string; name: string; path: string; parentKey: string | null };

export type IssueType = { key: string; id?: string; title: string; active: boolean; subtypes: string[] };

export type IssuesConfig = {
  types: IssueType[];
  customAttributes: CustomAttribute[];
  rootCauses: string[];
};

/** A field-level description of one dataset a downstream consumer depends on. */
export type DataSchemaEntity = { key: string; entity: string; fields: string[]; version?: string };

export type TakeoffConfig = {
  classificationSystems: Array<{ key: string; id?: string; name: string; fields: string[] }>;
  /**
   * Field-level schema of the datasets downstream integrations read (Data
   * Connector tables, semantic models). Integration tests assert against this.
   */
  dataSchema: DataSchemaEntity[];
};

export type ConfigModel = {
  schemaVersion: 1;
  capturedAt: string;
  source: ModelSource;
  /** Domains actually present in this model. Absent domains are "not captured", not "empty". */
  domains: Domain[];
  project: ProjectSettings | null;
  companies: Company[];
  roles: Role[];
  members: Member[];
  folders: FolderNode[];
  permissions: FolderPermission[];
  reviews: { workflows: ReviewWorkflow[] };
  submittals: SubmittalSettings;
  forms: { templates: FormTemplate[] };
  assets: AssetsConfig;
  locations: { nodes: LocationNode[] };
  issues: IssuesConfig;
  takeoff: TakeoffConfig;
  /** Capture-time warnings (truncation, unreadable domains, unknown action sets). */
  warnings: string[];
};

// ---------------------------------------------------------------------------
// Changes
// ---------------------------------------------------------------------------

export type ChangeEntity =
  | "project"
  | "company"
  | "role"
  | "member"
  | "folder"
  | "permission"
  | "reviewWorkflow"
  | "submittalManager"
  | "submittalItemType"
  | "submittalSettings"
  | "formTemplate"
  | "assetCategory"
  | "assetStatusSet"
  | "assetCustomAttribute"
  | "location"
  | "issueType"
  | "issueCustomAttribute"
  | "issueRootCauses"
  | "classificationSystem"
  | "dataSchema";

/**
 * Whether a change can be written to a live Forma project through APS.
 * - api: a documented, verified write endpoint exists and Change Lab uses it
 * - needs_validation: an endpoint exists but its behaviour for this case is unconfirmed
 * - manual: no write API; Change Lab lists it as a manual step and still verifies it
 */
export type ChangeSupport = "api" | "needs_validation" | "manual";

export type Change = {
  /** Deterministic: changeId(entity, key). Stable across re-diffs. */
  id: string;
  domain: Domain;
  entity: ChangeEntity;
  op: "add" | "remove" | "modify";
  /** The entity's natural key (see each entity type). */
  key: string;
  /** Human sentence: "Subcontractor loses Download on /Project Files/Commercial". */
  label: string;
  /** Short group label for the diff view, e.g. "Permissions", "Reviews". */
  group: string;
  /** Full entity before/after (null for add/remove respectively). */
  before: unknown | null;
  after: unknown | null;
  /** For modify: the fields that differ. */
  fields?: Array<{ field: string; before: unknown; after: unknown }>;
  support: ChangeSupport;
  reversible: boolean;
  risk: "low" | "medium" | "high";
};

// ---------------------------------------------------------------------------
// Sandboxes and edits
// ---------------------------------------------------------------------------

/** One administrator edit to a sandbox's working model. */
export type Edit =
  | {
      type: "set_permission";
      folderPath: string;
      subjectType: SubjectType;
      subjectKey: string;
      subjectName: string;
      /** Explicit level; NONE removes the explicit row. */
      level: PermissionLevel;
    }
  | { type: "add_folder"; parentPath: string; name: string }
  | { type: "remove_folder"; path: string }
  | { type: "rename_folder"; path: string; name: string }
  | {
      type: "upsert_member";
      email: string;
      name: string;
      companyKey?: string;
      roleKeys: string[];
      projectAdmin?: boolean;
      products?: ProductAccess[];
    }
  | { type: "remove_member"; email: string }
  | { type: "add_role"; name: string }
  | { type: "add_company"; name: string; trade?: string }
  | { type: "upsert_review_workflow"; workflow: ReviewWorkflow }
  | { type: "remove_review_workflow"; name: string }
  | { type: "set_submittal_managers"; mappings: SubmittalManagerMapping[] }
  | { type: "upsert_custom_attribute"; tool: "issues" | "assets"; attribute: CustomAttribute }
  | { type: "remove_custom_attribute"; tool: "issues" | "assets"; name: string }
  | { type: "upsert_form_template"; template: FormTemplate }
  | { type: "upsert_issue_type"; issueType: IssueType }
  | { type: "set_data_schema"; entity: DataSchemaEntity }
  /** Escape hatch for domains without a dedicated editor. Replaces the whole domain value. */
  | { type: "replace_domain"; domain: Exclude<Domain, "project">; value: unknown };

export type EditLogEntry = { at: string; by: string; summary: string; edit: Edit };

export type Sandbox = {
  id: string;
  name: string;
  description: string;
  /**
   * model: an isolated configuration model held by Change Lab (no Forma writes).
   * project: additionally backed by a real Forma project created for testing.
   */
  kind: "model" | "project";
  source: ModelSource;
  domains: Domain[];
  /** Snapshot the sandbox was cut from. diff(baseline, working) is the proposed change. */
  baselineSnapshotId: string;
  working: ConfigModel;
  sandboxProjectId?: string;
  sandboxProjectName?: string;
  status: "active" | "packaged" | "archived";
  edits: EditLogEntry[];
  lastTestRunId?: string;
  createdAt: string;
  updatedAt: string;
  createdBy: string;
};

// ---------------------------------------------------------------------------
// Snapshots
// ---------------------------------------------------------------------------

export type SnapshotKind = "baseline" | "capture" | "pre-deploy" | "post-deploy" | "pre-rollback" | "sandbox";

export type ModelStats = {
  companies: number;
  roles: number;
  members: number;
  folders: number;
  permissions: number;
  reviewWorkflows: number;
  submittalManagers: number;
  formTemplates: number;
  assetCategories: number;
  locations: number;
  issueTypes: number;
  customAttributes: number;
};

export type Snapshot = {
  id: string;
  /** "Production baseline 2026.10.01" */
  label: string;
  kind: SnapshotKind;
  projectId?: string;
  projectName?: string;
  domains: Domain[];
  model: ConfigModel;
  stats: ModelStats;
  /** sha256 of the canonical model JSON — proves a snapshot was not altered. */
  hash: string;
  pinned: boolean;
  deploymentId?: string;
  createdAt: string;
  createdBy: string;
  warnings: string[];
};

// ---------------------------------------------------------------------------
// Personas and simulation
// ---------------------------------------------------------------------------

export type Persona = {
  id: string;
  name: string;
  description: string;
  /** Matched against ConfigModel.companies by normalizeKey(name). */
  companyName: string;
  /** Matched against ConfigModel.roles by normalizeKey(name). */
  roleNames: string[];
  /** Optional: also apply USER-level grants for this email. */
  email?: string;
  projectAdmin: boolean;
  /** Product access the persona would be given. */
  products: ProductAccess[];
  createdAt: string;
  updatedAt: string;
};

export type FileAccess = {
  folderKey: string;
  path: string;
  depth: number;
  level: PermissionLevel;
  actions: PermissionAction[];
  /** Why: every grant that contributed, nearest first. */
  grants: Array<{
    subjectType: SubjectType;
    subjectName: string;
    fromPath: string;
    inherited: boolean;
    actions: PermissionAction[];
  }>;
};

export type ToolAccess = {
  tool: string;
  label: string;
  access: ProductAccessLevel;
  /** "Create/Edit assigned", "Respond", "No access". */
  summary: string;
  basis: string;
};

export type SimulationResult = {
  personaId: string;
  personaName: string;
  modelLabel: string;
  files: FileAccess[];
  tools: ToolAccess[];
  reviews: Array<{
    workflowKey: string;
    workflowName: string;
    canInitiate: boolean;
    steps: Array<{ order: number; name: string; type: string }>;
  }>;
  submittals: { isManager: boolean; basis: string };
  /** Persona fields that match nothing in the model (unknown role/company). */
  warnings: string[];
};

// ---------------------------------------------------------------------------
// Regression tests
// ---------------------------------------------------------------------------

export type TestSuite = "permissions" | "workflow" | "integration" | "structure" | "governance";

export type LevelOp = "at_least" | "at_most" | "exactly" | "none";

export type Assertion =
  | { kind: "folder_access"; personaId: string; folderPath: string; op: LevelOp; level: PermissionLevel }
  | { kind: "folder_exists"; paths: string[] }
  | { kind: "folder_absent"; paths: string[] }
  | { kind: "no_direct_user_permissions"; exceptPaths: string[] }
  | { kind: "max_managers"; folderPath: string; max: number }
  | {
      kind: "tool_access";
      personaId: string;
      tool: ProductKey;
      op: "at_least" | "at_most" | "exactly";
      access: ProductAccessLevel;
    }
  | { kind: "member_role_count"; roleName: string; min?: number; max?: number }
  | { kind: "review_workflow_exists"; workflowName: string; expectActive: boolean }
  | {
      kind: "review_step_candidate";
      workflowName: string;
      candidateType: "role" | "company" | "user";
      candidate: string;
      stepType?: ReviewStepType;
      present: boolean;
      /**
       * Optional: only steps with this name (normalizeKey) count. Lets a test
       * say "Design Review no longer contains Owner Approval" when the step
       * itself is removed, not just its candidate.
       */
      stepName?: string;
    }
  | { kind: "review_can_initiate"; personaId: string; workflowName: string; expected: boolean }
  | { kind: "review_max_step_days"; workflowName: string; maxDays: number }
  | { kind: "submittal_managers_only"; roleNames: string[] }
  | { kind: "custom_attribute_required"; tool: "issues" | "assets"; name: string }
  | { kind: "form_template_exists"; name: string }
  | { kind: "issue_type_exists"; title: string }
  | { kind: "location_exists"; path: string }
  | { kind: "schema_fields_present"; consumer: string; entity: string; fields: string[] }
  | { kind: "schema_fields_absent"; consumer: string; entity: string; fields: string[] }
  | { kind: "classification_system_exists"; name: string };

export type AssertionKind = Assertion["kind"];

export type Severity = "blocker" | "major" | "minor";

export type RegressionTest = {
  id: string;
  name: string;
  description: string;
  suite: TestSuite;
  assertion: Assertion;
  severity: Severity;
  enabled: boolean;
  tags: string[];
  /** Set when added from the built-in test library. */
  libraryKey?: string;
  createdAt: string;
  updatedAt: string;
};

export type TestStatus = "pass" | "fail" | "error" | "skipped";

export type TestResult = {
  testId: string;
  testName: string;
  suite: TestSuite;
  severity: Severity;
  status: TestStatus;
  message: string;
  expected?: string;
  actual?: string;
  evidence?: string[];
};

export type TestRunTarget = {
  kind: "sandbox" | "snapshot" | "project" | "deployment";
  id: string;
  label: string;
  projectId?: string;
};

export type TestSummary = { total: number; passed: number; failed: number; errored: number; skipped: number };

export type TestRun = {
  /** "2026.10.01.04" — date plus that day's sequence. */
  id: string;
  target: TestRunTarget;
  /** Snapshot the run evaluated, when the target was captured for it. */
  snapshotId?: string;
  suites: TestSuite[];
  results: TestResult[];
  summary: TestSummary;
  startedAt: string;
  completedAt: string;
  triggeredBy: string;
  context?: { packageId?: string; deploymentId?: string; waveIndex?: number; phase?: "pre" | "post" | "rollback" };
};

// ---------------------------------------------------------------------------
// Change packages and approvals
// ---------------------------------------------------------------------------

export type PackageStatus =
  | "draft"
  | "in_review"
  | "approved"
  | "rejected"
  | "deploying"
  | "released"
  | "rolled_back"
  | "superseded";

export type ApprovalDecision = "approved" | "rejected" | "changes_requested";

export type Approval = {
  approver: string;
  decision: ApprovalDecision;
  comment: string;
  at: string;
  /** Actor id of the approver (names are for display; self-approval checks compare ids). */
  approverId?: string;
};

export type ChangePackage = {
  /** "CP-0024" */
  id: string;
  title: string;
  description: string;
  status: PackageStatus;
  sandboxId: string;
  baselineSnapshotId: string;
  changes: Change[];
  /** Test run that validated the sandbox. Required before review. */
  testRunId?: string;
  testSummary?: TestSummary;
  affectedPersonaIds: string[];
  /** Regression tests re-run after every deployment wave. */
  validationTestIds: string[];
  /** Candidate deployment targets (project ids). */
  deploymentTargets: string[];
  requiredApprovals: number;
  approvals: Approval[];
  /** sha256 over the immutable content; set on submit, re-checked on approve and deploy. */
  contentHash?: string;
  createdAt: string;
  createdBy: string;
  submittedAt?: string;
  approvedAt?: string;
  approvedBy?: string;
  /** Actor id of the author, for the self-approval rule. */
  createdById?: string;
};

// ---------------------------------------------------------------------------
// Deployments, verification, rollback
// ---------------------------------------------------------------------------

export type ApplyStatus = "applied" | "noop" | "manual" | "skipped" | "failed";

export type ApplyResult = {
  changeId: string;
  label: string;
  status: ApplyStatus;
  message: string;
  /** "POST /bim360/docs/v1/projects/…/permissions:batch-create" — for the audit trail. */
  request?: string;
};

export type VerificationCheck = {
  changeId: string;
  label: string;
  ok: boolean;
  expected: string;
  actual: string;
};

export type ProjectResultStatus =
  | "pending"
  | "running"
  | "verified"
  | "exception"
  | "failed"
  | "skipped"
  | "rolled_back";

export type ProjectResult = {
  projectId: string;
  projectName: string;
  status: ProjectResultStatus;
  preSnapshotId?: string;
  postSnapshotId?: string;
  apply: ApplyResult[];
  verification: VerificationCheck[];
  testRunId?: string;
  testSummary?: TestSummary;
  message: string;
  startedAt?: string;
  completedAt?: string;
  /** Set when a person accepted this project's exception; it then counts as verified for the wave gate. */
  acceptance?: { by: string; at: string; comment: string };
};

export type WaveStatus =
  | "pending"
  | "running"
  | "passed"
  | "passed_with_exceptions"
  | "failed"
  | "paused"
  | "skipped"
  | "rolled_back";

export type Wave = {
  index: number;
  /** "Sandbox", "Pilot projects", "Wave 1", "Enterprise rollout" */
  name: string;
  kind: "sandbox" | "pilot" | "wave" | "enterprise";
  projectIds: string[];
  status: WaveStatus;
  results: ProjectResult[];
  startedAt?: string;
  completedAt?: string;
};

export type DeploymentStatus = "planned" | "running" | "paused" | "completed" | "failed" | "rolled_back" | "cancelled";

export type DeploymentPolicy = {
  /** Pause the rollout when a wave has more exceptions than this. */
  maxExceptionsPerWave: number;
  /** Stop a wave at the first failed project. */
  haltOnFailure: boolean;
  /** Each wave after the first must be started by a person. */
  requireManualPromotion: boolean;
};

export type Deployment = {
  /** "DEP-0007" */
  id: string;
  packageId: string;
  packageTitle: string;
  /** Package content hash at deployment start; deployment refuses a mismatch. */
  packageHash: string;
  status: DeploymentStatus;
  policy: DeploymentPolicy;
  waves: Wave[];
  createdAt: string;
  createdBy: string;
  completedAt?: string;
  /**
   * Why the deployment is paused: "gate" (a wave had more open exceptions than
   * the policy allows — cleared automatically once they are accepted or fixed),
   * "halt" (haltOnFailure stopped a wave), "manual" (a person paused it).
   */
  pause?: { reason: "gate" | "halt" | "manual"; message: string; at: string; waveIndex?: number };
};

export type RollbackItem = {
  projectId: string;
  projectName: string;
  /** Inverse changes that restore the pre-deployment state, computed against the live state. */
  changes: Change[];
  /** Package changes that cannot be reversed here, with the reason. */
  blocked: Array<{ changeId: string; label: string; reason: string }>;
  status: "planned" | "rolled_back" | "partial" | "failed" | "skipped";
  apply: ApplyResult[];
  verification: VerificationCheck[];
  preRollbackSnapshotId?: string;
  /** Package changes that need nothing here (in place before the deployment, never applied, or already restored). */
  unchanged?: Array<{ changeId: string; label: string; reason: string }>;
};

export type Rollback = {
  /** "RB-0003" */
  id: string;
  deploymentId: string;
  packageId: string;
  status: "planned" | "running" | "completed" | "partial" | "failed" | "cancelled";
  items: RollbackItem[];
  createdAt: string;
  createdBy: string;
  executedAt?: string;
};

// ---------------------------------------------------------------------------
// Audit
// ---------------------------------------------------------------------------

export type AuditEntry = {
  seq: number;
  at: string;
  actorId: string | null;
  actorName: string | null;
  action: string;
  entityType: string;
  entityId: string | null;
  summary: string;
  detail?: unknown;
};

// ---------------------------------------------------------------------------
// Settings, validation, history, home
// ---------------------------------------------------------------------------

export type WorkspaceSettings = {
  /** Approvals needed before a package is approved. */
  requiredApprovals: number;
  /** Let the package author approve it (shown with a warning). */
  allowSelfApproval: boolean;
  maxProjectsPerWave: number;
  maxExceptionsPerWave: number;
  captureMaxFolders: number;
  captureMaxDepth: number;
  defaultDomains: Domain[];
};

export type ReleaseValidationProject = {
  projectId: string;
  projectName: string;
  ok: boolean;
  snapshotId?: string;
  checks: VerificationCheck[];
  testSummary?: TestSummary;
  /** Package-touched entities that changed again since the deployment verified them. */
  drift: Change[];
  message: string;
};

export type ReleaseValidation = {
  /** "VAL-0003" */
  id: string;
  deploymentId: string;
  packageId: string;
  status: "running" | "completed" | "failed";
  projects: ReleaseValidationProject[];
  summary: { total: number; verified: number; exceptions: number };
  createdAt: string;
  createdBy: string;
};

export type HistoryKind =
  | "snapshot"
  | "sandbox"
  | "test"
  | "package"
  | "approval"
  | "deployment"
  | "wave"
  | "validation"
  | "rollback"
  | "settings";

export type ReleaseHistoryEntry = {
  at: string;
  kind: HistoryKind;
  title: string;
  detail: string;
  actor: string | null;
  href?: string;
  tone?: "default" | "good" | "warn" | "bad";
};

export type LifecycleStage = "Capture" | "Sandbox" | "Change" | "Test" | "Compare" | "Approve" | "Release" | "Verify";

export type HomeSummary = {
  workspace: Workspace;
  hubLabel: string;
  counts: {
    projects: number;
    templates: number;
    snapshots: number;
    sandboxes: number;
    activeSandboxes: number;
    personas: number;
    tests: number;
    packages: number;
    awaitingApproval: number;
    activeDeployments: number;
  };
  lifecycle: Array<{ stage: LifecycleStage; count: number; label: string; href: string }>;
  latestRun?: { id: string; label: string; summary: TestSummary; at: string };
  activeDeployment?: {
    id: string;
    packageId: string;
    title: string;
    status: DeploymentStatus;
    waves: Array<{ name: string; status: WaveStatus; verified: number; exceptions: number; failed: number; total: number }>;
  };
  /** Outcome measures from the brief; every value says how it was derived. */
  metrics: Array<{ key: string; label: string; value: string; hint: string }>;
  recent: ReleaseHistoryEntry[];
};
