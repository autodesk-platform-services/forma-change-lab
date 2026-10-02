import type {
  ApplyResult,
  Change,
  ChangeSupport,
  ConfigModel,
  Domain,
  ModelStats,
  Workspace,
} from "../model/types";

/**
 * A HubSource is where configuration comes from and where approved changes go.
 *
 * Two implementations share this contract:
 * - DemoSource (src/lib/sources/demo): a synthetic hub persisted in the local
 *   store. Writes really change the demo projects, so deploy → verify →
 *   rollback behave end to end without touching Autodesk.
 * - LiveSource (src/lib/sources/live): the configured Forma hub through APS,
 *   acting as the signed-in user.
 *
 * Services never know which one they hold.
 */

export type ProjectSummary = {
  id: string;
  name: string;
  type?: string;
  /** production | template | sample | component */
  classification?: string;
  status?: string;
  platform?: string;
  jobNumber?: string;
  memberCount?: number;
  createdAt?: string;
  updatedAt?: string;
  /** True for projects Change Lab created as sandboxes. */
  isSandbox?: boolean;
};

export type CaptureOptions = {
  domains: Domain[];
  /** Folder walk limits; capture records a warning when it truncates. */
  maxFolders?: number;
  maxDepth?: number;
  onProgress?: (message: string) => void;
};

export type CaptureResult = {
  model: ConfigModel;
  /** Same as model.warnings; surfaced separately for convenience. */
  warnings: string[];
  stats: ModelStats;
  durationMs: number;
  /** Count of APS (or simulated) reads made. */
  requests: number;
};

export type NewProjectInput = {
  name: string;
  type?: string;
  jobNumber?: string;
  /** Create from this template project (Hub Admin "create from template"). */
  templateProjectId?: string;
};

export type ApplyOptions = {
  /** Resolve and validate every change without writing. */
  dryRun?: boolean;
  onProgress?: (message: string) => void;
};

export interface HubSource {
  readonly workspace: Workspace;
  /** "Demo hub (synthetic)" or the live hub's name. */
  readonly label: string;

  listProjects(options?: { includeTemplates?: boolean }): Promise<ProjectSummary[]>;
  getProject(projectId: string): Promise<ProjectSummary | null>;

  /** Read a project's configuration into a ConfigModel. Never writes. */
  capture(projectId: string, options: CaptureOptions): Promise<CaptureResult>;

  /** Create a project (sandbox projects). Live: Hub Admin POST projects. */
  createProject(input: NewProjectInput): Promise<ProjectSummary>;

  /**
   * Apply changes to one project. Each change gets exactly one ApplyResult, in
   * input order. Must not throw for per-change failures — report them.
   * Writes are never retried automatically.
   */
  applyChanges(projectId: string, changes: Change[], options?: ApplyOptions): Promise<ApplyResult[]>;

  /** How this source can apply a given change (overrides Change.support where it knows better). */
  supportFor(change: Change): ChangeSupport;
}
