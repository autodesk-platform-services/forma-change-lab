import { test } from "node:test";
import assert from "node:assert/strict";

import { assertionDomains, describeAssertion, evaluateTest, levelText, runTests } from "../src/lib/engine/assertions";
import { pickDomains } from "../src/lib/model/model";
import type { Assertion, AssertionKind, ConfigModel, Persona, RegressionTest } from "../src/lib/model/types";
import { standardModel, standardPersonas, withGrant } from "./fixtures/standard-model";

const NOW = "2026-10-01T09:00:00.000Z";
const personas = standardPersonas();

function makeTest(assertion: Assertion, overrides: Partial<RegressionTest> = {}): RegressionTest {
  return {
    id: "t1",
    name: "Test",
    description: "",
    suite: "governance",
    assertion,
    severity: "major",
    enabled: true,
    tags: [],
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides,
  };
}

function run(assertion: Assertion, model: ConfigModel = standardModel(), list: Persona[] = personas) {
  return evaluateTest(makeTest(assertion), model, list);
}

// One example per assertion kind — used for the coverage, skip and describe tests.
const EXAMPLES: Record<AssertionKind, Assertion> = {
  folder_access: { kind: "folder_access", personaId: "persona_subcontractor_pm", folderPath: "/Project Files/Trade Partners", op: "at_least", level: "VIEW_DOWNLOAD_UPLOAD" },
  folder_exists: { kind: "folder_exists", paths: ["/Project Files/Commercial"] },
  folder_absent: { kind: "folder_absent", paths: ["/Project Files/Old Drawings"] },
  no_direct_user_permissions: { kind: "no_direct_user_permissions", exceptPaths: [] },
  max_managers: { kind: "max_managers", folderPath: "/Project Files/Commercial", max: 2 },
  tool_access: { kind: "tool_access", personaId: "persona_subcontractor_pm", tool: "build", op: "at_least", access: "member" },
  member_role_count: { kind: "member_role_count", roleName: "Document Controller", min: 1 },
  review_workflow_exists: { kind: "review_workflow_exists", workflowName: "Design Review", expectActive: true },
  review_step_candidate: { kind: "review_step_candidate", workflowName: "Design Review", candidateType: "role", candidate: "Owner Representative", stepType: "APPROVER", present: true },
  review_can_initiate: { kind: "review_can_initiate", personaId: "persona_architect", workflowName: "Drawing Approval", expected: true },
  review_max_step_days: { kind: "review_max_step_days", workflowName: "Drawing Approval", maxDays: 10 },
  submittal_managers_only: { kind: "submittal_managers_only", roleNames: ["Project Manager", "Document Controller"] },
  custom_attribute_required: { kind: "custom_attribute_required", tool: "issues", name: "Cost Impact" },
  form_template_exists: { kind: "form_template_exists", name: "Daily Report" },
  issue_type_exists: { kind: "issue_type_exists", title: "Safety" },
  location_exists: { kind: "location_exists", path: "Building A > Level 3" },
  schema_fields_present: { kind: "schema_fields_present", consumer: "ExecutiveTakeoff.pbix", entity: "takeoff_items", fields: ["classification1_id"] },
  schema_fields_absent: { kind: "schema_fields_absent", consumer: "Data Connector extract", entity: "takeoff_items", fields: ["legacy_type_id"] },
  classification_system_exists: { kind: "classification_system_exists", name: "UniFormat 2010" },
};

test("every assertion kind passes on the standard model", () => {
  for (const [kind, assertion] of Object.entries(EXAMPLES)) {
    const result = run(assertion);
    assert.equal(result.status, "pass", `${kind}: ${result.message}`);
    assert.ok(result.message.length > 0, kind);
  }
});

test("a test whose domain is not captured is skipped, never passed or failed", () => {
  for (const [kind, assertion] of Object.entries(EXAMPLES)) {
    const needs = assertionDomains(assertion);
    if (needs.length === 0) continue;
    const model = pickDomains(standardModel(), standardModel().domains.filter((domain) => !needs.includes(domain)));
    const result = run(assertion, model);
    assert.equal(result.status, "skipped", kind);
    assert.match(result.message, / not captured$/, kind);
  }
  assert.equal(run(EXAMPLES.review_can_initiate, pickDomains(standardModel(), ["folders"])).message, "Review workflows not captured");
});

test("describeAssertion has a sentence for every kind", () => {
  const expected: Record<AssertionKind, string> = {
    folder_access: "Subcontractor PM must be able to upload to /Project Files/Trade Partners (at least View + Download + Upload)",
    folder_exists: "/Project Files/Commercial must exist",
    folder_absent: "/Project Files/Old Drawings must not exist",
    no_direct_user_permissions: "No folder may grant permissions directly to a user (project administrators exempt)",
    max_managers: "At most 2 subjects may be granted Manage on /Project Files/Commercial",
    tool_access: "Subcontractor PM must have at least member access to Build",
    member_role_count: "At least 1 member must hold the Document Controller role",
    review_workflow_exists: "Review workflow \"Design Review\" must exist and be active",
    review_step_candidate: "Design Review must include Owner Representative (role) on an APPROVER step",
    review_can_initiate: "Architect must be able to initiate Drawing Approval",
    review_max_step_days: "Every step of Drawing Approval must take at most 10 days",
    submittal_managers_only: "Only the Project Manager, Document Controller roles may manage Submittals (no user or company mappings)",
    custom_attribute_required: "Issues must have a required custom attribute \"Cost Impact\"",
    form_template_exists: "Form template \"Daily Report\" must exist",
    issue_type_exists: "Issue type \"Safety\" must exist",
    location_exists: "Location Building A > Level 3 must exist",
    schema_fields_present: "ExecutiveTakeoff.pbix expects takeoff_items.classification1_id",
    schema_fields_absent: "Data Connector extract must not reference takeoff_items.legacy_type_id",
    classification_system_exists: "Classification system \"UniFormat 2010\" must exist",
  };
  for (const [kind, assertion] of Object.entries(EXAMPLES) as Array<[AssertionKind, Assertion]>) {
    assert.equal(describeAssertion(assertion, personas), expected[kind]);
  }
  assert.equal(
    describeAssertion({ kind: "folder_access", personaId: "persona:Owner Viewer", folderPath: "/Project Files/Commercial", op: "none", level: "NONE" }, []),
    "Owner Viewer must have no access to /Project Files/Commercial",
  );
  assert.match(describeAssertion({ kind: "bogus" } as unknown as Assertion, personas), /Unrecognised assertion/);
});

// ---------------------------------------------------------------------------
// folder_access
// ---------------------------------------------------------------------------

test("folder_access: at_least failure names the persona, verb and folder, with grants as evidence", () => {
  const model = withGrant(standardModel(), "/Project Files/Trade Partners", "ROLE", "Subcontractor", "VIEW_DOWNLOAD");
  const result = run(EXAMPLES.folder_access, model);
  assert.equal(result.status, "fail");
  assert.equal(result.message, "Subcontractor PM cannot upload to /Project Files/Trade Partners");
  assert.equal(result.expected, "At least View + Download + Upload");
  assert.equal(result.actual, "View + Download");
  assert.deepEqual(result.evidence, ["ROLE Subcontractor: View + Download on /Project Files/Trade Partners"]);
});

test("folder_access: none", () => {
  const assertion: Assertion = { kind: "folder_access", personaId: "persona_owner_viewer", folderPath: "/Project Files/Commercial", op: "none", level: "NONE" };
  const ok = run(assertion);
  assert.equal(ok.status, "pass");
  assert.equal(ok.message, "Owner Viewer has no access to /Project Files/Commercial");
  assert.equal(ok.actual, "No access");
  assert.match(ok.evidence?.[0] ?? "", /No grant on \/Project Files\/Commercial or its parent folders matches Owner Viewer \(Tailspin Development \/ Owner Representative\)/);

  const leaked = run(assertion, withGrant(standardModel(), "/Project Files", "GROUP", "Everyone", "VIEW"));
  assert.equal(leaked.status, "fail");
  assert.equal(leaked.message, "Owner Viewer can see /Project Files/Commercial");
  assert.deepEqual(leaked.evidence, ["GROUP Everyone: View inherited from /Project Files"]);

  // Upload-only is still access: someone can drop files into the folder.
  const dropBox = run(assertion, withGrant(standardModel(), "/Project Files/Commercial", "COMPANY", "Tailspin Development", "UPLOAD_ONLY"));
  assert.equal(dropBox.status, "fail");
  assert.equal(dropBox.message, "Owner Viewer can upload to /Project Files/Commercial");
  assert.equal(dropBox.actual, "Upload only");
});

test("folder_access: at_most and exactly", () => {
  const atMost: Assertion = { kind: "folder_access", personaId: "persona_subcontractor_pm", folderPath: "/Project Files/Commercial", op: "at_most", level: "VIEW_DOWNLOAD" };
  assert.equal(run(atMost).status, "pass");
  const raised = run(atMost, withGrant(standardModel(), "/Project Files/Commercial", "ROLE", "Subcontractor", "EDIT"));
  assert.equal(raised.status, "fail");
  assert.equal(raised.message, "Subcontractor PM has more than View + Download on /Project Files/Commercial");
  assert.equal(raised.actual, "Edit");

  const exactly: Assertion = { ...atMost, op: "exactly", level: "VIEW" };
  const result = run(exactly);
  assert.equal(result.status, "fail");
  assert.equal(result.message, "Subcontractor PM has View + Download on /Project Files/Commercial, not View");
  assert.equal(run({ ...exactly, level: "VIEW_DOWNLOAD" }).message, "Subcontractor PM has exactly View + Download on /Project Files/Commercial");
});

test("folder_access: missing folder fails; project admin evidence; unknown persona errors", () => {
  const missing = run({ ...EXAMPLES.folder_access, folderPath: "/Project Files/Nope" } as Assertion);
  assert.equal(missing.status, "fail");
  assert.equal(missing.message, "Folder /Project Files/Nope not found");
  assert.equal(missing.actual, "folder not found");

  const pm = run({ kind: "folder_access", personaId: "persona:Project Manager", folderPath: "/Project Files/Commercial", op: "at_least", level: "MANAGE" });
  assert.equal(pm.status, "pass");
  assert.equal(pm.message, "Project Manager can manage /Project Files/Commercial");
  assert.equal(pm.evidence?.[0], "Project administrator: Manage on every folder");
  assert.ok(pm.evidence?.includes("ROLE Project Manager: Manage inherited from /Project Files"));

  const ghost = run({ ...EXAMPLES.folder_access, personaId: "persona:Ghost" } as Assertion);
  assert.equal(ghost.status, "error");
  assert.match(ghost.message, /Persona "Ghost" not found/);
  const deleted = run({ ...EXAMPLES.folder_access, personaId: "persona_deleted" } as Assertion);
  assert.equal(deleted.status, "error");
});

test("folder_access: persona role the model lacks is explained in evidence", () => {
  const persona: Persona = { ...personas[2], id: "p_x", roleNames: ["Trade Partner"] };
  const result = run({ ...EXAMPLES.folder_access, personaId: "p_x" } as Assertion, standardModel(), [persona]);
  assert.equal(result.status, "fail");
  assert.ok(result.evidence?.some((line) => /Role "Trade Partner" does not exist in this model/.test(line)));
});

test("levelText labels custom action sets honestly", () => {
  assert.equal(levelText([]), "No access");
  assert.equal(levelText(["VIEW", "COLLABORATE"]), "View");
  assert.equal(levelText(["VIEW", "PUBLISH"]), "Custom (View + Upload)");
});

// ---------------------------------------------------------------------------
// folders, governance
// ---------------------------------------------------------------------------

test("folder_exists / folder_absent", () => {
  const model = standardModel();
  model.folders = model.folders.filter((folder) => folder.path !== "/Project Files/02 WIP");
  const missing = run({ kind: "folder_exists", paths: ["/Project Files/01 Shared", "/Project Files/02 WIP", "/project files//03 published/"] }, model);
  assert.equal(missing.status, "fail");
  assert.equal(missing.message, "/Project Files/02 WIP is missing");
  assert.equal(missing.actual, "Missing: /Project Files/02 WIP");
  assert.equal(run({ kind: "folder_exists", paths: ["/Project Files/01 Shared", "/Project Files/03 Published"] }).message, "All 2 required folders exist");

  model.folders.push({ key: "/project files/old drawings", path: "/Project Files/Old Drawings", name: "Old Drawings", parentKey: "/project files" });
  const legacy = run(EXAMPLES.folder_absent, model);
  assert.equal(legacy.status, "fail");
  assert.equal(legacy.message, "/Project Files/Old Drawings still exists");
});

test("no_direct_user_permissions: flags user rows, exempts admins and excepted subtrees", () => {
  const model = withGrant(standardModel(), "/Project Files/Commercial", "USER", "ben.carter@litware.example", "EDIT");
  const result = run(EXAMPLES.no_direct_user_permissions, model);
  assert.equal(result.status, "fail");
  assert.equal(result.message, "/Project Files/Commercial grants Edit directly to ben.carter@litware.example");
  assert.deepEqual(result.evidence, ["USER ben.carter@litware.example: Edit on /Project Files/Commercial"]);

  assert.equal(run({ kind: "no_direct_user_permissions", exceptPaths: ["/Project Files"] }, model).status, "pass");

  const admin = withGrant(standardModel(), "/Project Files/Commercial", "USER", "avery.collins@northwind.example", "MANAGE");
  assert.equal(run(EXAMPLES.no_direct_user_permissions, admin).status, "pass");

  // Without members captured an admin cannot be recognised — fail, and say why.
  const noMembers = pickDomains(admin, admin.domains.filter((domain) => domain !== "members"));
  const strict = run(EXAMPLES.no_direct_user_permissions, noMembers);
  assert.equal(strict.status, "fail");
  assert.ok(strict.evidence?.some((line) => /project administrators could not be excluded/.test(line)));

  // An inherited-only USER row (empty explicit actions) is not a direct grant.
  const inheritedOnly = standardModel();
  inheritedOnly.permissions.push({ ...inheritedOnly.permissions[0], key: "x", subjectType: "USER", subjectKey: "x@y.example", subjectName: "X", actions: [], inheritedActions: ["VIEW"] });
  assert.equal(run(EXAMPLES.no_direct_user_permissions, inheritedOnly).status, "pass");
});

test("max_managers counts explicit Manage on the folder only", () => {
  const ok = run(EXAMPLES.max_managers);
  assert.equal(ok.status, "pass");
  assert.equal(ok.message, "/Project Files/Commercial has 0 explicit managers (max 2)");
  assert.ok(ok.evidence?.some((line) => line === "ROLE Project Manager: Manage inherited from /Project Files (not counted)"));

  let model = standardModel();
  for (const role of ["Estimator", "Executive", "Subcontractor"]) model = withGrant(model, "/Project Files/Commercial", "ROLE", role, "MANAGE");
  const tooMany = run(EXAMPLES.max_managers, model);
  assert.equal(tooMany.status, "fail");
  assert.equal(tooMany.message, "/Project Files/Commercial has 3 explicit managers (max 2)");
  assert.equal(tooMany.actual, "3");

  const gone = run({ kind: "max_managers", folderPath: "/Project Files/Gone", max: 1 });
  assert.equal(gone.status, "fail");
  assert.equal(gone.actual, "folder not found");
});

test("tool_access compares none < member < administrator", () => {
  const ok = run(EXAMPLES.tool_access);
  assert.equal(ok.message, "Subcontractor PM has Build member access");
  assert.ok(ok.evidence?.includes("Submittals: Respond"));
  assert.ok(ok.evidence?.some((line) => /APS does not expose tool-level permission templates/.test(line)));

  const cost = run({ kind: "tool_access", personaId: "persona_subcontractor_pm", tool: "cost", op: "at_least", access: "member" });
  assert.equal(cost.status, "fail");
  assert.equal(cost.message, "Subcontractor PM has no Cost Management access (needs at least member)");
  assert.equal(cost.actual, "No access");

  assert.equal(run({ kind: "tool_access", personaId: "persona_subcontractor_pm", tool: "build", op: "at_most", access: "member" }).status, "pass");
  const admin = run({ kind: "tool_access", personaId: "persona_project_manager", tool: "build", op: "at_most", access: "member" });
  assert.equal(admin.status, "fail");
  assert.equal(admin.message, "Project Manager has Build administrator access (allowed at most member)");
  assert.equal(run({ kind: "tool_access", personaId: "persona_owner_viewer", tool: "insight", op: "exactly", access: "member" }).status, "pass");
  // tool_access needs no captured domain.
  assert.equal(run(EXAMPLES.tool_access, pickDomains(standardModel(), [])).status, "pass");
});

test("member_role_count", () => {
  const ok = run(EXAMPLES.member_role_count);
  assert.equal(ok.message, "2 members hold Document Controller");
  assert.ok(ok.evidence?.includes("Quinn Walker (quinn.walker@northwind.example)"));

  const model = standardModel();
  model.members = model.members.filter((member) => !member.roleKeys.includes("document controller"));
  const none = run(EXAMPLES.member_role_count, model);
  assert.equal(none.status, "fail");
  assert.equal(none.message, "No member holds Document Controller (needs at least 1)");

  const capped = run({ kind: "member_role_count", roleName: "Superintendent", max: 2 });
  assert.equal(capped.status, "fail");
  assert.equal(capped.message, "3 members hold Superintendent (max 2)");

  const unknown = run({ kind: "member_role_count", roleName: "Plumber", min: 1 });
  assert.ok(unknown.evidence?.includes('Role "Plumber" does not exist in this model.'));
});

// ---------------------------------------------------------------------------
// reviews
// ---------------------------------------------------------------------------

test("review_workflow_exists", () => {
  assert.equal(run(EXAMPLES.review_workflow_exists).message, 'Review workflow "Design Review" exists and is active');
  const model = standardModel();
  model.reviews.workflows[1].status = "INACTIVE";
  const inactive = run(EXAMPLES.review_workflow_exists, model);
  assert.equal(inactive.status, "fail");
  assert.equal(inactive.message, 'Review workflow "Design Review" exists but is INACTIVE');
  assert.equal(run({ kind: "review_workflow_exists", workflowName: "Design Review", expectActive: false }, model).status, "pass");

  model.reviews.workflows.splice(1, 1);
  const missing = run(EXAMPLES.review_workflow_exists, model);
  assert.equal(missing.status, "fail");
  assert.equal(missing.message, 'Review workflow "Design Review" does not exist');
  assert.deepEqual(missing.evidence, ["Workflows in this model: Drawing Approval, Submittal Package Review"]);
});

test("review_step_candidate: removed step, removed candidate, and present=false", () => {
  const named: Assertion = { ...EXAMPLES.review_step_candidate, stepName: "Owner Approval" } as Assertion;
  assert.equal(run(named).message, "Design Review workflow contains Owner Approval (Owner Representative (role))");

  const noStep = standardModel();
  noStep.reviews.workflows[1].steps.pop();
  const removed = run(named, noStep);
  assert.equal(removed.status, "fail");
  assert.equal(removed.message, "Design Review workflow no longer contains Owner Approval");
  assert.equal(removed.actual, 'No step named "Owner Approval"');
  assert.deepEqual(removed.evidence, ['Step 1 "Consultant review" (REVIEWER, 7 days): roles Design Consultant']);

  const noCandidate = standardModel();
  noCandidate.reviews.workflows[1].steps[1].candidates.roles = ["project manager"];
  assert.equal(run(named, noCandidate).message, "Owner Approval in Design Review no longer includes Owner Representative (role)");
  assert.equal(
    run(EXAMPLES.review_step_candidate, noCandidate).message,
    "Design Review workflow no longer has Owner Representative (role) on an APPROVER step",
  );

  const absent: Assertion = { kind: "review_step_candidate", workflowName: "Drawing Approval", candidateType: "company", candidate: "Contoso Mechanical", present: false };
  assert.equal(run(absent).status, "pass");
  const added = standardModel();
  added.reviews.workflows[0].steps[0].candidates.companies = ["contoso mechanical"];
  const leaked = run(absent, added);
  assert.equal(leaked.status, "fail");
  assert.equal(leaked.message, 'Drawing Approval workflow includes Contoso Mechanical (company) on step 1 "Architect review"');
});

test("review_can_initiate", () => {
  const ok = run(EXAMPLES.review_can_initiate);
  assert.equal(ok.message, "Architect can initiate Drawing Approval");
  assert.equal(ok.evidence?.[0], "Initiators: roles Architect, Project Manager, Document Controller");

  const owner = run({ kind: "review_can_initiate", personaId: "persona_owner_viewer", workflowName: "Design Review", expected: false });
  assert.equal(owner.status, "pass");
  assert.equal(owner.message, "Owner Viewer cannot initiate Design Review");

  const model = standardModel();
  model.reviews.workflows[0].initiators.roles = ["project manager"];
  const lost = run(EXAMPLES.review_can_initiate, model);
  assert.equal(lost.status, "fail");
  assert.equal(lost.message, "Architect cannot initiate Drawing Approval");
  assert.equal(lost.expected, "Can initiate");
  assert.equal(lost.actual, "Cannot initiate");
});

test("review_max_step_days", () => {
  assert.equal(run(EXAMPLES.review_max_step_days).message, "Every Drawing Approval step takes at most 10 days");
  const model = standardModel();
  model.reviews.workflows[0].steps[0].durationDays = 12;
  const slow = run(EXAMPLES.review_max_step_days, model);
  assert.equal(slow.status, "fail");
  assert.equal(slow.message, 'Drawing Approval step 1 "Architect review" takes 12 days (max 10)');
  assert.equal(slow.actual, "Longest step 12 days");
});

// ---------------------------------------------------------------------------
// submittals, tools config, takeoff
// ---------------------------------------------------------------------------

test("submittal_managers_only rejects other roles and any user or company mapping", () => {
  assert.equal(run(EXAMPLES.submittal_managers_only).message, "Submittals are managed only by Project Manager");
  const model = standardModel();
  model.submittals.managerMappings.push(
    { key: "COMPANY|contoso mechanical", subjectType: "COMPANY", subjectKey: "contoso mechanical", subjectName: "Contoso Mechanical" },
    { key: "ROLE|superintendent", subjectType: "ROLE", subjectKey: "superintendent", subjectName: "Superintendent" },
  );
  const result = run(EXAMPLES.submittal_managers_only, model);
  assert.equal(result.status, "fail");
  assert.equal(result.message, "Submittal managers include COMPANY Contoso Mechanical, ROLE Superintendent");
  assert.deepEqual(result.evidence, [
    "ROLE Project Manager: allowed",
    "COMPANY Contoso Mechanical: company mapping — map a role instead",
    "ROLE Superintendent: role not on the allowed list",
  ]);
});

test("custom_attribute_required: missing, optional, assets", () => {
  const model = standardModel();
  model.issues.customAttributes[0].required = false;
  const optional = run(EXAMPLES.custom_attribute_required, model);
  assert.equal(optional.status, "fail");
  assert.equal(optional.message, 'Issues custom attribute "Cost Impact" is not required');
  model.issues.customAttributes.shift();
  assert.equal(run(EXAMPLES.custom_attribute_required, model).message, 'Issues custom attribute "Cost Impact" is missing');

  assert.equal(run({ kind: "custom_attribute_required", tool: "assets", name: "manufacturer" }).status, "pass");
  assert.equal(run({ kind: "custom_attribute_required", tool: "assets", name: "Warranty End" }).status, "fail");
  // The tool picks the domain: assets not captured ⇒ skipped even when issues are.
  const noAssets = pickDomains(standardModel(), ["issues"]);
  assert.equal(run({ kind: "custom_attribute_required", tool: "assets", name: "Manufacturer" }, noAssets).status, "skipped");
});

test("form, issue type, location and classification presence", () => {
  assert.equal(run({ kind: "form_template_exists", name: "Commissioning Checklist" }).message, 'Form template "Commissioning Checklist" is missing');
  assert.equal(run({ kind: "issue_type_exists", title: "warranty" }).status, "fail");
  assert.equal(run({ kind: "issue_type_exists", title: "punch list" }).message, 'Issue type "Punch List" exists');
  assert.equal(run({ kind: "location_exists", path: "/Building B/Level 2" }).status, "pass");
  assert.equal(run({ kind: "location_exists", path: "Building B › Level 3" }).status, "fail");
  assert.equal(run({ kind: "classification_system_exists", name: "MasterFormat 2018" }).message, 'Classification system "MasterFormat 2018" is missing');
});

test("schema_fields_present / schema_fields_absent name the consumer", () => {
  const model = standardModel();
  const items = model.takeoff.dataSchema.find((entity) => entity.entity === "takeoff_items")!;
  items.fields = items.fields.filter((field) => field !== "quantity" && field !== "unit");
  items.fields.push("legacy_type_id");

  const present = run({ kind: "schema_fields_present", consumer: "Cost dashboard", entity: "takeoff_items", fields: ["quantity", "unit"] }, model);
  assert.equal(present.status, "fail");
  assert.equal(present.message, "Cost dashboard expects quantity, unit");
  assert.equal(present.expected, "takeoff_items.quantity, takeoff_items.unit");

  const absent = run(EXAMPLES.schema_fields_absent, model);
  assert.equal(absent.status, "fail");
  assert.equal(absent.message, "Data Connector extract must not reference legacy_type_id");
  assert.equal(absent.actual, "Present: legacy_type_id");

  const noDataset = run({ kind: "schema_fields_present", consumer: "Model QA.pbix", entity: "model_elements", fields: ["id"] });
  assert.equal(noDataset.status, "fail");
  assert.equal(noDataset.message, "Model QA.pbix expects id");
  assert.equal(noDataset.actual, "model_elements not in schema");
  assert.equal(run({ kind: "schema_fields_absent", consumer: "X", entity: "model_elements", fields: ["id"] }).status, "pass");
});

// ---------------------------------------------------------------------------
// never throws, runTests
// ---------------------------------------------------------------------------

test("evaluateTest never throws: malformed tests become errors", () => {
  const unknownKind = evaluateTest(makeTest({ kind: "bogus" } as unknown as Assertion), standardModel(), personas);
  assert.equal(unknownKind.status, "error");
  assert.match(unknownKind.message, /Unknown assertion kind "bogus"/);

  const badLevel = run({ ...EXAMPLES.folder_access, level: "SUPER" } as unknown as Assertion);
  assert.equal(badLevel.status, "error");

  const noAssertion = evaluateTest({ ...makeTest(EXAMPLES.folder_exists), assertion: undefined } as unknown as RegressionTest, standardModel(), personas);
  assert.equal(noAssertion.status, "error");

  const brokenModel = evaluateTest(makeTest(EXAMPLES.folder_exists), { domains: ["folders"], folders: null } as unknown as ConfigModel, personas);
  assert.ok(["fail", "error"].includes(brokenModel.status));

  const nullModel = evaluateTest(makeTest(EXAMPLES.folder_exists), null as unknown as ConfigModel, personas);
  assert.equal(nullModel.status, "error");
  assert.equal(nullModel.testId, "t1");
});

test("runTests skips disabled tests and summarises in input order", () => {
  const model = withGrant(standardModel(), "/Project Files/Trade Partners", "ROLE", "Subcontractor", "VIEW");
  const tests = [
    makeTest(EXAMPLES.folder_exists, { id: "a", name: "A" }),
    makeTest(EXAMPLES.folder_access, { id: "b", name: "B", severity: "blocker", suite: "permissions" }),
    makeTest(EXAMPLES.folder_exists, { id: "c", name: "C", enabled: false }),
    makeTest({ kind: "folder_access", personaId: "persona:Ghost", folderPath: "/Plans", op: "at_least", level: "VIEW" }, { id: "d", name: "D" }),
  ];
  const { results, summary } = runTests(tests, pickDomains(model, model.domains.filter((d) => d !== "reviews")), personas);
  assert.deepEqual(results.map((result) => [result.testId, result.status]), [["a", "pass"], ["b", "fail"], ["c", "skipped"], ["d", "error"]]);
  assert.equal(results[1].severity, "blocker");
  assert.equal(results[1].suite, "permissions");
  assert.equal(results[2].message, "Test is disabled");
  assert.deepEqual(summary, { total: 4, passed: 1, failed: 1, errored: 1, skipped: 1 });
});
