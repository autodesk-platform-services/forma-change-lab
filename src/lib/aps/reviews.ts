import "server-only";

import { bareId, collectOffset, type ApsClient } from "./admin";

/**
 * Forma Reviews (construction/reviews/v1): approval workflow definitions.
 *
 * Reviews is CREATE-ONLY through APS: GET workflows, GET one workflow, POST a
 * new workflow. There is no PATCH, PUT, DELETE or deactivate endpoint, and the
 * UI can only deactivate a finalized workflow (see docs/APS-ENDPOINTS.md and
 * docs/LIMITATIONS.md). Not available on BIM 360 projects. With a 3-legged token
 * no x-user-id header is needed; the token's user must be a project admin to
 * create workflows and to see the settings-page list.
 */

export type RawCandidate = { autodeskId?: string; name?: string };

export type RawCandidates = { users?: RawCandidate[]; roles?: RawCandidate[]; companies?: RawCandidate[] };

export type RawStep = {
  id?: string;
  name?: string;
  /** INITIATOR | REVIEWER | APPROVER */
  type?: string;
  duration?: number;
  dueDateType?: string;
  groupReview?: { enabled?: boolean; type?: string; min?: number };
  /** The reference shows an object; one tutorial shows a flat array. Parse defensively. */
  candidates?: RawCandidates | unknown[];
};

export type RawApprovalStatus = { id?: string; label?: string; value?: string; builtIn?: boolean };

export type RawCopyFilesOptions = {
  enabled?: boolean;
  allowOverride?: boolean;
  condition?: string;
  folderUrn?: string;
  includeMarkups?: boolean;
  disableOverrideMarkupSetting?: boolean;
};

export type RawWorkflow = {
  id: string;
  name?: string;
  description?: string;
  notes?: string;
  /** ACTIVE | INACTIVE, read-only. */
  status?: string;
  additionalOptions?: {
    /** Deprecated (== REVIEWER_ASSIGNMENTS_AND_DURATION). Never sent. */
    allowInitiatorToEdit?: boolean;
    initiatorEditPermissions?: string[];
    approverEditPermissions?: string[];
  };
  approvalStatusOptions?: RawApprovalStatus[];
  steps?: RawStep[];
  copyFilesOptions?: RawCopyFilesOptions;
  attachedAttributes?: Array<{ id: number; required?: boolean }>;
  updateAttributesOptions?: Record<string, unknown>;
  createdAt?: string;
  updatedAt?: string;
};

export type WorkflowStepBody = {
  name: string;
  type: "INITIATOR" | "REVIEWER" | "APPROVER";
  duration?: number;
  dueDateType?: string;
  groupReview?: { enabled: boolean; type?: string; min?: number };
  candidates: {
    users: Array<{ autodeskId: string }>;
    roles: Array<{ autodeskId: string }>;
    companies: Array<{ autodeskId: string }>;
  };
};

/** POST workflows body (docs/APS-ENDPOINTS.md §3.1). Step order is execution order. */
export type WorkflowCreateBody = {
  name: string;
  description?: string;
  notes?: string;
  additionalOptions?: { initiatorEditPermissions?: string[]; approverEditPermissions?: string[] };
  additionalApprovalStatusOptions?: Array<{ label: string; value: string }>;
  steps: WorkflowStepBody[];
  /** Required; `{enabled: false}` is the minimal valid form (APS Postman sample). */
  copyFilesOptions: RawCopyFilesOptions & { enabled: boolean };
  updateAttributesOptions?: Record<string, unknown>;
};

export const reviewsPaths = {
  workflows: (projectId: string) => `/construction/reviews/v1/projects/${encodeURIComponent(bareId(projectId))}/workflows`,
};

/** One status pass; a full capture needs ACTIVE and INACTIVE (ACTIVE is the default filter). */
export async function listWorkflows(
  client: ApsClient,
  projectId: string,
  status: "ACTIVE" | "INACTIVE",
): Promise<RawWorkflow[]> {
  return collectOffset<RawWorkflow>(client, "reviews.read", reviewsPaths.workflows(projectId), {
    limit: 50,
    searchParams: { "filter[status]": status },
  });
}

/** 201 with the created workflow; 409 when the name is taken. Never retried. */
export async function createWorkflow(
  client: ApsClient,
  projectId: string,
  body: WorkflowCreateBody,
): Promise<RawWorkflow> {
  return client.request<RawWorkflow>("reviews.write", reviewsPaths.workflows(projectId), { method: "POST", body });
}
