/**
 * A fake APS for the live-source tests, installed on globalThis.__changeLabFetch.
 *
 * Response shapes follow docs/APS-ENDPOINTS.md and the public APS references:
 * Hub Admin envelopes ({pagination, results}), hq bare
 * arrays (snake_case), DM JSON:API collections with links.next, and the Docs
 * permissions bare array (USER rows with email/userType, GROUP "Everyone" with
 * subjectId = project id, unstable action order, sometimes no inheritActions).
 * Names and emails are fictional (.example).
 */

export const HUB_ID = "11111111-2222-4333-8444-555555555555";
export const PROJECT_ID = "66666666-7777-4888-8999-aaaaaaaaaaaa";
export const MEMBER_GROUP_ID = "200000001";

const BASE = "https://developer.api.autodesk.com";
const enc = encodeURIComponent;

// ---------------------------------------------------------------------------
// Fake transport
// ---------------------------------------------------------------------------

export type FakeRequest = {
  method: string;
  url: URL;
  /** Raw (still percent-encoded) pathname. */
  path: string;
  body: unknown;
  /** Lower-cased header names. */
  headers: Record<string, string>;
};

export type FakeReply = { status: number; body?: unknown; headers?: Record<string, string> };

type Handler = FakeReply | ((request: FakeRequest) => FakeReply);

export type FakeAps = {
  calls: FakeRequest[];
  /** Register (or replace) the reply for METHOD + exact pathname. */
  on(method: string, path: string, handler: Handler): void;
  install(): void;
  uninstall(): void;
  /** Every non-GET request, in order. */
  writes(): FakeRequest[];
};

export function json(body: unknown, status = 200): FakeReply {
  return { status, body };
}

/** The APS gateway's body for a route that does not exist. */
export const GATEWAY_404 = {
  developerMessage: "The requested resource does not exist.",
  moreInfo: "https://aps.autodesk.com/en/docs/oauth/v2/developers_guide/error_handling/",
  errorCode: "",
};

export function createFakeAps(): FakeAps {
  const routes = new Map<string, Handler>();
  const calls: FakeRequest[] = [];
  const fake: FakeAps = {
    calls,
    on(method, path, handler) {
      routes.set(`${method.toUpperCase()} ${path}`, handler);
    },
    install() {
      globalThis.__changeLabFetch = async (input, init) => {
        const url = new URL(String(input));
        const headers: Record<string, string> = {};
        for (const [name, value] of Object.entries((init?.headers ?? {}) as Record<string, string>)) {
          headers[name.toLowerCase()] = value;
        }
        const request: FakeRequest = {
          method: (init?.method ?? "GET").toUpperCase(),
          url,
          path: url.pathname,
          body: typeof init?.body === "string" ? JSON.parse(init.body) : undefined,
          headers,
        };
        calls.push(request);
        const handler = routes.get(`${request.method} ${request.path}`);
        const reply = handler ? (typeof handler === "function" ? handler(request) : handler) : json(GATEWAY_404, 404);
        if (reply.status === 204 || reply.body === undefined) return new Response(null, { status: reply.status });
        return new Response(JSON.stringify(reply.body), {
          status: reply.status,
          headers: { "content-type": "application/json", ...reply.headers },
        });
      };
    },
    uninstall() {
      globalThis.__changeLabFetch = undefined;
    },
    writes() {
      return calls.filter((call) => call.method !== "GET");
    },
  };
  return fake;
}

// ---------------------------------------------------------------------------
// Hub data
// ---------------------------------------------------------------------------

export const ROLES = {
  projectManager: { id: "cda845af-05f0-4c46-9108-71b993946c35", name: "Project Manager", group: "134823530" },
  architect: { id: "f4e35c1a-2b7e-4e8a-9a51-6c2d0e3b7a11", name: "Architect", group: "134823536" },
  documentController: { id: "0b7d3c2e-91aa-4f0e-8c33-5e7f1a2b3c44", name: "Document Controller", group: "134823540" },
  designConsultant: { id: "7cd13d3a-1b53-4747-b332-2252d2d19808", name: "Design Consultant", group: "134823541" },
  estimator: { id: "b8e84a73-7506-4d3f-b221-93691df2a359", name: "Estimator", group: "134823545" },
};

export const COMPANIES = {
  northwind: { id: "c32ffb13-83f8-43fb-bddf-3e5c0c2dda24", name: "Northwind Construction", trade: "General Contractor", group: "764893" },
  fabrikam: { id: "fc830fd8-1111-4b5e-9d8a-2a1b3c4d5e6f", name: "Fabrikam Architects", trade: "Architecture", group: "764894" },
  contoso: { id: "a1b2c3d4-2222-4c5d-8e9f-0a1b2c3d4e5f", name: "Contoso Mechanical", trade: "HVAC", group: "764895" },
  /** In the hub, not on the project. */
  tailspin: { id: "d4c3b2a1-3333-4d5e-9f0a-1b2c3d4e5f60", name: "Tailspin Development", trade: "Owner", group: "764899" },
};

export const USERS = {
  pat: {
    id: "39712a51-bd64-446a-9c72-48c4e43d0a0d",
    autodeskId: "L9EBJKCGCXBB",
    email: "Pat.Admin@northwind.example",
    name: "Pat Admin",
    role: ROLES.projectManager,
    company: COMPANIES.northwind,
    projectAdmin: true,
  },
  alex: {
    id: "12ea2c20-1fde-43ad-b4ec-6d4c4ca84994",
    autodeskId: "WDF5NJDPVJUV",
    email: "alex.lee@fabrikam.example",
    name: "Alex Lee",
    role: ROLES.architect,
    company: COMPANIES.fabrikam,
    projectAdmin: false,
  },
  casey: {
    id: "684c4e47-7720-4961-b0e9-ff5966d82edb",
    autodeskId: "45GPJ4KAX789",
    email: "casey.ng@contoso.example",
    name: "Casey Ng",
    role: ROLES.designConsultant,
    company: COMPANIES.contoso,
    projectAdmin: false,
  },
  dana: {
    id: "9d1e2f3a-4b5c-4d6e-8f7a-1b2c3d4e5f6a",
    autodeskId: "HWUBNU689CRU",
    email: "dana.cho@northwind.example",
    name: "Dana Cho",
    role: ROLES.estimator,
    company: COMPANIES.northwind,
    projectAdmin: false,
  },
};

const MANAGE = ["CONTROL", "EDIT", "PUBLISH", "PUBLISH_MARKUP", "VIEW", "DOWNLOAD", "COLLABORATE"];
const EDIT = ["EDIT", "PUBLISH", "PUBLISH_MARKUP", "VIEW", "DOWNLOAD", "COLLABORATE"];
const CREATE_UPLOAD = ["PUBLISH", "PUBLISH_MARKUP", "VIEW", "DOWNLOAD", "COLLABORATE"];
const VIEW_DOWNLOAD = ["DOWNLOAD", "VIEW", "COLLABORATE"];

export const FOLDERS = {
  projectFiles: { urn: "urn:adsk.wipprod:fs.folder:co.PF0aYwT3Q2uB8cR1d9xKpA", name: "Project Files", path: "/Project Files" },
  plans: { urn: "urn:adsk.wipprod:fs.folder:co.PL7mNcQ1R4sT2uV5wX8yZa", name: "Plans", path: "/Plans" },
  shared: { urn: "urn:adsk.wipprod:fs.folder:co.SH1bC2dE3fG4hI5jK6lM7n", name: "01 Shared", path: "/Project Files/01 Shared" },
  wip: { urn: "urn:adsk.wipprod:fs.folder:co.WP2oP3qR4sT5uV6wX7yZ8a", name: "02 WIP", path: "/Project Files/02 WIP" },
  architecture: { urn: "urn:adsk.wipprod:fs.folder:co.AR3bC4dE5fG6hI7jK8lM9n", name: "Architecture", path: "/Project Files/02 WIP/Architecture" },
  structure: { urn: "urn:adsk.wipprod:fs.folder:co.ST4oP5qR6sT7uV8wX9yZ0a", name: "Structure", path: "/Project Files/02 WIP/Structure" },
  commercial: { urn: "urn:adsk.wipprod:fs.folder:co.CM5bC6dE7fG8hI9jK0lM1n", name: "Commercial", path: "/Project Files/Commercial" },
  designCoordination: {
    urn: "urn:adsk.wipprod:fs.folder:co.DC6oP7qR8sT9uV0wX1yZ2a",
    name: "Design Coordination",
    path: "/Project Files/Design Coordination",
  },
};

export const NEW_FOLDER_URN = "urn:adsk.wipprod:fs.folder:co.NW9xY8wV7uT6sR5qP4oN3m";

export function adminProject(overrides: Record<string, unknown> = {}) {
  return {
    id: PROJECT_ID,
    accountId: HUB_ID,
    name: "Harbor Point Tower",
    type: "Office",
    classification: "production",
    platform: "acc",
    status: "active",
    jobNumber: "HPT-0001",
    templateId: null,
    businessUnitId: null,
    memberGroupId: MEMBER_GROUP_ID,
    adminGroupId: "200000002",
    memberCount: 4,
    companyCount: 3,
    createdAt: "2026-01-12T09:30:00.000Z",
    updatedAt: "2026-09-30T16:02:11.000Z",
    products: [
      { key: "projectAdministration", name: "Project Administration", status: "active", language: "en", icon: "https://example.invalid/i.svg" },
      { key: "docs", name: "Docs", status: "active", language: "en", icon: "https://example.invalid/i.svg" },
      { key: "build", name: "Build", status: "active", language: "en", icon: "https://example.invalid/i.svg" },
      { key: "insight", name: "Insight", status: "active", language: "en", icon: "https://example.invalid/i.svg" },
    ],
    ...overrides,
  };
}

function projectUser(user: (typeof USERS)[keyof typeof USERS], status = "active") {
  return {
    id: user.id,
    autodeskId: user.autodeskId,
    email: user.email,
    name: user.name,
    firstName: user.name.split(" ")[0],
    lastName: user.name.split(" ")[1],
    status,
    companyId: user.company.id,
    companyName: user.company.name,
    accessLevels: { accountAdmin: false, projectAdmin: user.projectAdmin, executive: false, accountStandardsAdministrator: false },
    roleIds: [user.role.id],
    roles: [{ id: user.role.id, name: user.role.name, roleGroupId: user.role.group }],
    products: user.projectAdmin
      ? [
          { key: "projectAdministration", access: "administrator" },
          { key: "docs", access: "administrator" },
          { key: "build", access: "administrator" },
          { key: "insight", access: "administrator" },
        ]
      : [
          { key: "projectAdministration", access: "none" },
          { key: "docs", access: "member" },
          { key: "build", access: "member" },
          { key: "insight", access: "member" },
        ],
    addedOn: "2026-01-12T09:45:00.000Z",
    updatedAt: "2026-06-01T08:00:00.000Z",
  };
}

export function projectUsers() {
  const results = [projectUser(USERS.pat), projectUser(USERS.alex), projectUser(USERS.casey, "pending"), projectUser(USERS.dana)];
  return {
    pagination: {
      limit: 200,
      offset: 0,
      totalResults: results.length,
      nextUrl: `${BASE}/construction/admin/v1/projects/${PROJECT_ID}/users?filter%5Bstatus%5D=active%2Cpending&limit=200&offset=200`,
    },
    results,
  };
}

export function industryRoles() {
  return Object.values(ROLES).map((role) => ({
    id: role.id,
    project_id: PROJECT_ID,
    name: role.name,
    services: {},
    member_group_id: role.group,
  }));
}

export function accountCompanies() {
  return {
    pagination: { limit: 200, offset: 0, totalResults: 4 },
    results: Object.values(COMPANIES).map((company) => ({
      id: company.id,
      accountId: HUB_ID,
      name: company.name,
      trade: company.trade,
      status: "active",
      addresses: [],
      createdAt: "2025-01-01T00:00:00.000Z",
      updatedAt: "2025-01-01T00:00:00.000Z",
    })),
  };
}

export function hqProjectCompanies() {
  return [COMPANIES.northwind, COMPANIES.fabrikam, COMPANIES.contoso].map((company) => ({
    id: company.id,
    account_id: HUB_ID,
    project_id: PROJECT_ID,
    name: company.name,
    trade: company.trade,
    member_group_id: company.group,
    created_at: "2026-01-12T09:30:00.000Z",
    updated_at: "2026-01-12T09:30:00.000Z",
  }));
}

function dmFolder(folder: { urn: string; name: string }, extra: Record<string, unknown> = {}, data: Record<string, unknown> = {}) {
  return {
    type: "folders",
    id: folder.urn,
    attributes: {
      name: folder.name,
      displayName: folder.name,
      hidden: false,
      objectCount: 3,
      createTime: "2026-01-12T09:31:00.000Z",
      lastModifiedTimeRollup: "2026-09-30T16:00:00.000Z",
      extension: {
        type: "folders:autodesk.bim360:Folder",
        version: "1.0",
        data: { folderType: "normal", namingStandardIds: [], ...data },
      },
      ...extra,
    },
  };
}

/** ~30 on the real hub; a representative handful of system folders plus the two user roots. */
export function topFolders() {
  return {
    jsonapi: { version: "1.0" },
    data: [
      dmFolder({ urn: "urn:adsk.wipprod:fs.folder:co.SYS1", name: "a3f1c9e2-5b6d-4e7f-8a9b-0c1d2e3f4a5b" }),
      dmFolder({ urn: "urn:adsk.wipprod:fs.folder:co.SYS2", name: "issue_8d7c6b5a-4e3f-2a1b-0c9d-8e7f6a5b4c3d" }),
      dmFolder({ urn: "urn:adsk.wipprod:fs.folder:co.SYS3", name: `rfis_project_${PROJECT_ID}` }),
      dmFolder({ urn: "urn:adsk.wipprod:fs.folder:co.SYS4", name: "submittals-attachments" }),
      dmFolder({ urn: "urn:adsk.wipprod:fs.folder:co.SYS5", name: "Project Files" }, { hidden: true }),
      dmFolder(FOLDERS.projectFiles, {}, { isRoot: true }),
      dmFolder(FOLDERS.plans, {}, { folderType: "plan" }),
    ],
  };
}

export function contentsPath(urn: string): string {
  return `/data/v1/projects/b.${PROJECT_ID}/folders/${enc(urn)}/contents`;
}

export function permissionsPath(urn: string): string {
  return `/bim360/docs/v1/projects/${PROJECT_ID}/folders/${enc(urn)}/permissions`;
}

function page(items: unknown[], urn: string, next?: number) {
  const self = `${BASE}${contentsPath(urn)}`;
  return {
    jsonapi: { version: "1.0" },
    links: {
      self: { href: self },
      ...(next !== undefined
        ? { next: { href: `${self}?filter%5Btype%5D=folders&page%5Bnumber%5D=${next}&page%5Blimit%5D=200` } }
        : {}),
    },
    data: items,
  };
}

/**
 * Folder contents. 02 WIP is paginated like the docs warn: page 0 holds
 * Architecture, page 1 is EMPTY (pagination before filtering) but has a next
 * link, page 2 holds Structure.
 */
export function folderContents(request: FakeRequest, urn: string): FakeReply {
  const number = Number(request.url.searchParams.get("page[number]") ?? "0");
  switch (urn) {
    case FOLDERS.projectFiles.urn:
      return json(
        page(
          [
            dmFolder(FOLDERS.designCoordination),
            dmFolder(FOLDERS.shared),
            dmFolder(FOLDERS.wip),
            dmFolder(FOLDERS.commercial),
            dmFolder({ urn: "urn:adsk.wipprod:fs.folder:co.OLD", name: "Old Drawings" }, { hidden: true }),
          ],
          urn,
        ),
      );
    case FOLDERS.wip.urn:
      if (number === 0) return json(page([dmFolder(FOLDERS.architecture)], urn, 1));
      if (number === 1) return json(page([], urn, 2));
      return json(page([dmFolder(FOLDERS.structure, { objectCount: 0 })], urn));
    default:
      return json(page([], urn));
  }
}

const ADMIN_ROW = {
  subjectId: USERS.pat.id,
  autodeskId: USERS.pat.autodeskId,
  name: USERS.pat.name,
  email: USERS.pat.email,
  userType: "PROJECT_ADMIN",
  subjectType: "USER",
  subjectStatus: "ACTIVE",
  actions: [],
  inheritActions: ["VIEW", "DOWNLOAD", "COLLABORATE", "PUBLISH", "PUBLISH_MARKUP", "EDIT", "CONTROL"],
};

function roleRow(role: { id: string; name: string; group: string }, actions: string[], inheritActions?: string[]) {
  return {
    subjectId: role.id,
    autodeskId: role.group,
    name: role.name,
    subjectStatus: "ACTIVE",
    subjectType: "ROLE",
    actions,
    ...(inheritActions ? { inheritActions } : {}),
  };
}

export function folderPermissions(urn: string): unknown[] {
  switch (urn) {
    case FOLDERS.projectFiles.urn:
      return [ADMIN_ROW, roleRow(ROLES.projectManager, MANAGE, []), roleRow(ROLES.documentController, [...MANAGE].reverse(), [])];
    case FOLDERS.shared.urn:
      return [
        ADMIN_ROW,
        roleRow(ROLES.projectManager, [], MANAGE),
        {
          subjectId: PROJECT_ID,
          autodeskId: MEMBER_GROUP_ID,
          name: "Everyone",
          subjectType: "GROUP",
          subjectStatus: "ACTIVE",
          actions: ["DOWNLOAD", "VIEW", "COLLABORATE"],
          inheritActions: [],
        },
      ];
    case FOLDERS.commercial.urn:
      return [
        ADMIN_ROW,
        roleRow(ROLES.estimator, EDIT, []),
        {
          subjectId: COMPANIES.contoso.id,
          autodeskId: COMPANIES.contoso.group,
          name: COMPANIES.contoso.name,
          subjectType: "COMPANY",
          subjectStatus: "ACTIVE",
          actions: CREATE_UPLOAD,
          inheritActions: EDIT,
        },
        {
          subjectId: USERS.alex.id,
          autodeskId: USERS.alex.autodeskId,
          name: USERS.alex.name,
          email: USERS.alex.email,
          userType: "PROJECT_MEMBER",
          subjectType: "USER",
          subjectStatus: "ACTIVE",
          actions: ["VIEW", "COLLABORATE", "SHARE"],
          inheritActions: [],
        },
      ];
    case FOLDERS.designCoordination.urn:
      // Design Consultant only inherits here (actions: []), as in the official tutorial.
      return [ADMIN_ROW, roleRow(ROLES.architect, VIEW_DOWNLOAD), roleRow(ROLES.designConsultant, [], ["PUBLISH"])];
    case FOLDERS.wip.urn:
      return [ADMIN_ROW, roleRow(ROLES.architect, EDIT, [])];
    default:
      return [ADMIN_ROW];
  }
}

export function workflows(status: string) {
  if (status === "INACTIVE") {
    return {
      results: [
        {
          id: "0b43cedf-5c02-462b-8166-7dfbb13d3476",
          name: "Legacy Approval",
          status: "INACTIVE",
          additionalOptions: { allowInitiatorToEdit: true },
          approvalStatusOptions: [
            { label: "Approved", value: "APPROVED", id: "a1", builtIn: true },
            { label: "Rejected", value: "REJECTED", id: "a2", builtIn: true },
          ],
          steps: [
            { id: "Lane_A", name: "Initial Review", type: "INITIATOR", candidates: { users: [], roles: [{ autodeskId: ROLES.projectManager.group, name: "Project Manager" }], companies: [] } },
            { id: "Lane_B", name: "Approve", type: "APPROVER", duration: 3, dueDateType: "CALENDAR_DAY", candidates: { users: [], roles: [{ autodeskId: ROLES.projectManager.group, name: "Project Manager" }], companies: [] } },
          ],
          copyFilesOptions: { enabled: false },
          createdAt: "2025-03-01T00:00:00.000Z",
          updatedAt: "2025-03-01T00:00:00.000Z",
        },
      ],
      pagination: { limit: 50, offset: 0, totalResults: 1 },
    };
  }
  return {
    results: [
      {
        id: "4e609369-e950-4097-b7d3-e6cf1c3c5415",
        name: "Drawing Approval",
        description: "Architect review, then PM approval",
        notes: "Attach the transmittal",
        status: "ACTIVE",
        additionalOptions: {
          allowInitiatorToEdit: true,
          initiatorEditPermissions: ["REVIEWER_ASSIGNMENTS_AND_DURATION", "APPROVERS"],
          approverEditPermissions: [],
        },
        approvalStatusOptions: [
          { label: "Approved", value: "APPROVED", id: "f44e623d", builtIn: true },
          { label: "Rejected", value: "REJECTED", id: "b2a3c3b7", builtIn: true },
          { label: "Approved with comments", value: "APPROVED", id: "e683e927", builtIn: false },
        ],
        steps: [
          {
            id: "Lane_vCfFkOixUp",
            name: "Initial Review",
            type: "INITIATOR",
            candidates: {
              users: [],
              roles: [
                { autodeskId: ROLES.architect.group, name: "Architect" },
                { autodeskId: ROLES.projectManager.group, name: "Project Manager" },
              ],
              companies: [],
            },
          },
          {
            id: "Lane_3ReoxO2T0o",
            name: "Architect review",
            type: "REVIEWER",
            duration: 5,
            dueDateType: "CALENDAR_DAY",
            groupReview: { enabled: false },
            candidates: {
              users: [
                { autodeskId: USERS.alex.autodeskId, name: USERS.alex.name },
                { autodeskId: "QZH2T4QCKRCHUUAK", name: "Former Member" },
              ],
              roles: [{ autodeskId: ROLES.designConsultant.group, name: "Design Consultant" }],
              companies: [{ autodeskId: COMPANIES.fabrikam.group, name: "Fabrikam Architects" }],
            },
          },
          {
            id: "Lane_Z76ZdpGSm5",
            name: "PM approval",
            type: "APPROVER",
            duration: 3,
            dueDateType: "WORKDAY",
            candidates: { users: [], roles: [{ autodeskId: ROLES.projectManager.group, name: "Project Manager" }], companies: [] },
          },
        ],
        copyFilesOptions: {
          enabled: true,
          allowOverride: true,
          condition: "ANY",
          folderUrn: FOLDERS.shared.urn,
          includeMarkups: false,
          disableOverrideMarkupSetting: false,
        },
        attachedAttributes: [],
        updateAttributesOptions: { enableAttachedAttributes: false, updateSourceAndCopiedFiles: false, allowApproverToUpdateRejectedFiles: false },
        createdAt: "2024-07-07T09:21:17.577Z",
        updatedAt: "2025-01-07T08:43:10.189Z",
      },
    ],
    pagination: { limit: 50, offset: 0, totalResults: 1 },
  };
}

export function submittalMappings() {
  return {
    pagination: { limit: 50, offset: 0, totalResults: 2, previousUrl: null, nextUrl: null },
    results: [
      {
        id: "eeb77e82-931a-4434-a423-b1bdef156632",
        userType: "3",
        oxygenId: ROLES.projectManager.group,
        autodeskId: ROLES.projectManager.group,
        submittalsRole: "1",
        createdBy: "MFEGJ9W5GGQL",
        createdAt: "2026-01-18T10:16:00.412194Z",
        updatedBy: "MFEGJ9W5GGQL",
        updatedAt: "2026-01-18T10:16:00.412208Z",
      },
      { id: "ffb77e82-931a-4434-a423-b1bdef156633", userType: "1", oxygenId: "ZZZZ9999ZZZZ", submittalsRole: "1" },
    ],
  };
}

export function submittalItemTypes() {
  return {
    pagination: { limit: 50, offset: 0, totalResults: 2, nextUrl: null },
    results: [
      { id: "5bab7f9b-61cf-45bc-8bce-f88ddd9d380e", key: "my-type", value: "Shop Drawings", platformId: "shop drawings", isActive: true, isInUse: true },
      { id: "6bab7f9b-61cf-45bc-8bce-f88ddd9d380f", key: "x", value: "Attic Stock", platformId: "attic stock", isActive: false, isInUse: false },
    ],
  };
}

export function submittalMetadata() {
  return {
    id: "e8302552-fc5a-42ac-ba4b-e9de9760c356",
    customIdentifierSequenceType: "1",
    isManagerMappingDefined: true,
    itemTypes: [],
    responses: [
      { id: "r1", key: "a", value: "Approved", platformId: "approved", isActive: true, categoryId: "1", isApproval: true, isInUse: false },
      { id: "r2", key: "b", value: "Revise and Resubmit", platformId: "rr", isActive: true, categoryId: "2", isApproval: false, isInUse: false },
    ],
    responseCategories: [{ id: "1", value: "Approved", isApproval: "true" }],
    defaultValues: { watchers: [], manager: "WD43ZJGKDFLFH", reviewTime: 10 },
  };
}

export function submittalsMe(admin = true) {
  return {
    id: USERS.pat.autodeskId,
    roles: admin ? ["4", "2"] : ["2"],
    permittedActions: admin
      ? [
          { id: "AdminMapping::list", fields: {}, mandatoryFields: [], transitions: [] },
          { id: "AdminMapping::create", fields: {}, mandatoryFields: ["autodeskId", "userType", "submittalsRole"], transitions: [] },
          { id: "AdminMapping::destroy", fields: {}, mandatoryFields: [], transitions: [] },
        ]
      : [{ id: "Item::create", fields: {}, mandatoryFields: [], transitions: [] }],
  };
}

export function formTemplates() {
  return {
    data: [
      { projectId: PROJECT_ID, id: "2f634a22-779d-4930-9f08-8391a41fea05", name: "Daily Report", status: "active", templateType: "pg.template_type.daily_report" },
      { projectId: PROJECT_ID, id: "3f634a22-779d-4930-9f08-8391a41fea06", name: "Safety Inspection", status: "inactive", templateType: "pg.template_type.safety" },
      { projectId: PROJECT_ID, id: "4f634a22-779d-4930-9f08-8391a41fea07", name: "Old Checklist", status: "deleted", templateType: "pg.template_type.other" },
    ],
    pagination: { offset: 0, limit: 200, totalResults: 3, nextUrl: null },
  };
}

export function assetCategories() {
  return {
    pagination: { limit: 25, offset: 0, totalResults: 6 },
    results: [
      { id: "1", name: "ROOT", parentId: null, isRoot: true, isLeaf: false, isActive: true },
      { id: "10", name: "Mechanical", parentId: "1", isRoot: false, isActive: true },
      { id: "11", name: "AHU", parentId: "10", isRoot: false, isActive: true },
      { id: "12", name: "VAV Box", parentId: "10", isRoot: false, isActive: true },
      { id: "20", name: "Electrical", parentId: "1", isRoot: false, isActive: true },
      { id: "30", name: "Retired", parentId: "1", isRoot: false, isActive: false },
    ],
  };
}

export function statusStepSets() {
  return {
    pagination: { limit: 200 },
    results: [
      {
        id: "6eb35939-e5fb-453a-98ed-e2e11f326e73",
        name: "Default",
        isDefault: true,
        isActive: true,
        values: [
          { id: "s2", label: "Delivered", sortOrder: 2, isActive: true },
          { id: "s1", label: "Ordered", sortOrder: 1, isActive: true },
          { id: "s3", label: "Installed", sortOrder: 3, isActive: true },
        ],
      },
    ],
  };
}

export function assetCustomAttributes() {
  return {
    pagination: { limit: 200 },
    results: [
      { id: "3063f212-6ce9-494e-b749-eb73b4445bf0", name: "ca1", displayName: "Manufacturer", dataType: "text", requiredOnIngress: true, isActive: true },
      { id: "4063f212-6ce9-494e-b749-eb73b4445bf1", name: "ca2", displayName: "Voltage", dataType: "select", enumValues: ["110 V", "220 V"], requiredOnIngress: false, isActive: true },
    ],
  };
}

export function locationNodes() {
  return {
    pagination: { limit: 10000, offset: 0, totalResults: 5, previousUrl: null, nextUrl: null },
    results: [
      { id: "n0", parentId: null, type: "Root", name: "Project", barcode: null, order: 0, documentCount: 0 },
      { id: "n2", parentId: "n0", type: "Area", name: "Building B", barcode: null, order: 1, documentCount: 0 },
      { id: "n1", parentId: "n0", type: "Area", name: "Building A", barcode: null, order: 0, documentCount: 0 },
      { id: "n11", parentId: "n1", type: "Level", name: "Level 1", barcode: "A-L1", order: 0, documentCount: 0 },
      { id: "n21", parentId: "n2", type: "Level", name: "Level 1", barcode: "B-L1", order: 0, documentCount: 0 },
    ],
  };
}

export function issueTypes() {
  return {
    pagination: { limit: 100, offset: 0, totalResults: 2 },
    results: [
      {
        id: "2220f222-0000-4000-8000-000000000001",
        title: "Quality",
        isActive: true,
        orderIndex: 1,
        subtypes: [
          { id: "st1", title: "Defect", code: "DEF", isActive: true, orderIndex: 1 },
          { id: "st2", title: "Retired", code: "RET", isActive: false, orderIndex: 2 },
        ],
      },
      { id: "2220f222-0000-4000-8000-000000000002", title: "Safety", isActive: true, orderIndex: 2, subtypes: [] },
    ],
  };
}

export function issueAttributeDefinitions() {
  return {
    pagination: { limit: 200, offset: 0, totalResults: 2 },
    results: [
      {
        id: "1110f111-0000-4000-8000-000000000001",
        title: "Cost Impact",
        dataType: "list",
        metadata: { list: { options: [{ id: "o1", value: "Yes" }, { id: "o2", value: "No" }] } },
        deletedAt: null,
      },
      { id: "1110f111-0000-4000-8000-000000000002", title: "Old Field", dataType: "text", deletedAt: "2026-01-01T00:00:00.000Z" },
    ],
  };
}

export function rootCauseCategories() {
  return {
    pagination: { limit: 100, offset: 0, totalResults: 1 },
    results: [
      {
        id: "rc1",
        title: "Design",
        isActive: true,
        rootCauses: [
          { id: "c1", title: "Design Error", isActive: true },
          { id: "c2", title: "Coordination", isActive: true },
          { id: "c3", title: "Obsolete", isActive: false },
        ],
      },
    ],
  };
}

/**
 * Registers every read the live source makes for PROJECT_ID, with the
 * fixtures above. Tests override single routes with fake.on(...).
 */
export function hubFixture(options: { platform?: "acc" | "bim360" } = {}): FakeAps {
  const fake = createFakeAps();
  const P = PROJECT_ID;
  const H = HUB_ID;
  fake.on("GET", `/construction/admin/v1/projects/${P}`, json(adminProject({ platform: options.platform ?? "acc" })));
  fake.on("GET", `/construction/admin/v1/projects/${P}/users`, json(projectUsers()));
  fake.on("GET", `/hq/v2/accounts/${H}/projects/${P}/industry_roles`, json(industryRoles()));
  fake.on("GET", `/construction/admin/v1/accounts/${H}/companies`, json(accountCompanies()));
  fake.on("GET", `/hq/v1/accounts/${H}/projects/${P}/companies`, json(hqProjectCompanies()));
  fake.on("GET", `/project/v1/hubs/b.${H}/projects/b.${P}/topFolders`, json(topFolders()));
  for (const folder of Object.values(FOLDERS)) {
    fake.on("GET", contentsPath(folder.urn), (request) => folderContents(request, folder.urn));
    fake.on("GET", permissionsPath(folder.urn), json(folderPermissions(folder.urn)));
  }
  fake.on("GET", `/construction/reviews/v1/projects/${P}/workflows`, (request) =>
    json(workflows(request.url.searchParams.get("filter[status]") ?? "ACTIVE")),
  );
  const S = `/construction/submittals/v2/projects/${P}`;
  fake.on("GET", `${S}/settings/mappings`, json(submittalMappings()));
  fake.on("GET", `${S}/item-types`, json(submittalItemTypes()));
  fake.on("GET", `${S}/metadata`, json(submittalMetadata()));
  fake.on("GET", `${S}/users/me`, json(submittalsMe()));
  fake.on("GET", `/construction/forms/v1/projects/${P}/form-templates`, json(formTemplates()));
  fake.on("GET", `/construction/assets/v1/projects/${P}/categories`, json(assetCategories()));
  fake.on("GET", `/construction/assets/v1/projects/${P}/status-step-sets`, json(statusStepSets()));
  fake.on("GET", `/construction/assets/v1/projects/${P}/custom-attributes`, json(assetCustomAttributes()));
  fake.on("GET", `/construction/locations/v2/projects/${P}/trees/default/nodes`, json(locationNodes()));
  fake.on("GET", `/construction/issues/v1/projects/${P}/issue-types`, json(issueTypes()));
  fake.on("GET", `/construction/issues/v1/projects/${P}/issue-attribute-definitions`, json(issueAttributeDefinitions()));
  fake.on("GET", `/construction/issues/v1/projects/${P}/issue-root-cause-categories`, json(rootCauseCategories()));
  fake.on(
    "GET",
    `/construction/takeoff/v1/projects/${P}/classification-systems`,
    json({ title: "Conflict", detail: "Project has migrated to CW-CS Classifications, Legacy Classifications are disabled" }, 409),
  );
  fake.on(
    "GET",
    `/construction/takeoff/v1/projects/${P}/assigned-structures`,
    json({ pagination: { limit: 5, offset: 0, nextUrl: null }, results: [{ structureId: "4d5a4fd0-0000-4000-8000-0000000000aa", createdAt: "2026-09-02T00:00:00Z" }] }),
  );
  fake.on(
    "GET",
    `/construction/classifications/v1/projects/${P}/trees/4d5a4fd0-0000-4000-8000-0000000000aa`,
    json({ id: "4d5a4fd0-0000-4000-8000-0000000000aa", name: "UniFormat 2010", description: "", treeConnectionType: "standalone" }),
  );
  return fake;
}
