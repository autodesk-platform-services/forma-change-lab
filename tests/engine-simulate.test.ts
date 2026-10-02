import { test } from "node:test";
import assert from "node:assert/strict";

import {
  compareFolderPaths,
  comparePersonaAccess,
  derivePersonaProducts,
  effectiveFolderActions,
  simulatePersona,
} from "../src/lib/engine/simulate";
import { LEVEL_ACTIONS, normalizeActions } from "../src/lib/model/permissions";
import { pickDomains } from "../src/lib/model/model";
import type { Persona, SimulationResult } from "../src/lib/model/types";
import {
  architectPersona,
  ownerViewerPersona,
  projectManagerPersona,
  q4ReviewRefreshModel,
  STANDARD_FOLDERS,
  standardModel,
  subcontractorPmPersona,
  withGrant,
} from "./fixtures/standard-model";

function file(result: SimulationResult, path: string) {
  const found = result.files.find((item) => item.path === path);
  assert.ok(found, `expected ${path} in files`);
  return found;
}

function tool(result: SimulationResult, id: string) {
  const found = result.tools.find((item) => item.tool === id);
  assert.ok(found, `expected tool ${id}`);
  return found;
}

test("View As Subcontractor PM matches the brief", () => {
  const result = simulatePersona(standardModel(), subcontractorPmPersona());

  assert.equal(result.personaName, "Subcontractor PM");
  assert.equal(result.modelLabel, "2026 Standard Project Template");
  assert.deepEqual(result.warnings, []);

  // Files
  assert.equal(file(result, "/Project Files/01 Shared").level, "VIEW_DOWNLOAD");
  assert.equal(file(result, "/Project Files/Subcontractors/Mechanical").level, "EDIT");
  assert.equal(file(result, "/Project Files/Commercial").level, "VIEW_DOWNLOAD");
  assert.equal(file(result, "/Project Files/Owner Confidential").level, "NONE");
  assert.equal(file(result, "/Project Files/Trade Partners").level, "VIEW_DOWNLOAD_UPLOAD");
  // Other trades' folders: only the role's View inherited from Subcontractors.
  assert.equal(file(result, "/Project Files/Subcontractors/Electrical").level, "VIEW");
  assert.equal(file(result, "/Project Files/02 WIP").level, "NONE");
  assert.equal(file(result, "/Project Files/Commercial/Contracts").level, "VIEW_DOWNLOAD");

  // Tools
  assert.equal(tool(result, "issues").summary, "Create / edit assigned");
  assert.equal(tool(result, "issues").access, "member");
  assert.equal(tool(result, "submittals").summary, "Respond");
  assert.equal(tool(result, "cost").access, "none");
  assert.equal(tool(result, "cost").summary, "No access");
  assert.match(tool(result, "files").summary, /^Per folder permissions \(\d+ of 22 folders visible\)$/);
  for (const item of result.tools) {
    assert.ok(item.basis.length > 0, `${item.tool} has a basis`);
    if (item.access !== "none" && item.tool !== "files") assert.match(item.basis, /tool permission settings and item assignments were not captured/);
  }

  assert.equal(result.submittals.isManager, false);
});

test("grants explain the access, nearest first, with inherited flags", () => {
  const result = simulatePersona(standardModel(), subcontractorPmPersona());
  const mechanical = file(result, "/Project Files/Subcontractors/Mechanical");
  assert.deepEqual(
    mechanical.grants.map((grant) => [grant.subjectType, grant.subjectName, grant.fromPath, grant.inherited]),
    [
      ["COMPANY", "Contoso Mechanical", "/Project Files/Subcontractors/Mechanical", false],
      ["ROLE", "Subcontractor", "/Project Files/Subcontractors", true],
    ],
  );
  assert.deepEqual(mechanical.actions, normalizeActions(LEVEL_ACTIONS.EDIT));
  assert.equal(file(result, "/Project Files/Owner Confidential").grants.length, 0);
});

test("files are every captured folder in tree order with root depth 0", () => {
  const result = simulatePersona(standardModel(), ownerViewerPersona());
  assert.equal(result.files.length, STANDARD_FOLDERS.length);
  const paths = result.files.map((item) => item.path);
  assert.deepEqual(paths, [...paths].sort(compareFolderPaths));
  assert.equal(paths[0], "/Plans");
  assert.ok(paths.indexOf("/Project Files/02 WIP") < paths.indexOf("/Project Files/02 WIP/Architecture"));
  assert.ok(paths.indexOf("/Project Files/02 WIP/MEP") < paths.indexOf("/Project Files/03 Published"));
  assert.equal(file(result, "/Project Files").depth, 0);
  assert.equal(file(result, "/Project Files/02 WIP/MEP").depth, 2);
});

test("tree order sorts by segment, not by raw string", () => {
  // "/A B" < "/A/C" as raw strings (space < slash), but /A's children belong right after /A.
  const sorted = ["/A B", "/A/C", "/A"].sort(compareFolderPaths);
  assert.deepEqual(sorted, ["/A", "/A/C", "/A B"]);
});

test("project administrator has Manage on every folder", () => {
  const result = simulatePersona(standardModel(), projectManagerPersona());
  for (const item of result.files) {
    assert.equal(item.level, "MANAGE", item.path);
    assert.equal(item.grants[0].subjectName, "Project administrator");
  }
  assert.equal(result.submittals.isManager, true);
  assert.match(result.submittals.basis, /ROLE Project Manager/);
  assert.equal(tool(result, "submittals").summary, "Administer");
  assert.equal(tool(result, "projectAdministration").access, "administrator");
});

test("Owner Viewer: Everyone grants only, never Commercial", () => {
  const result = simulatePersona(standardModel(), ownerViewerPersona());
  assert.equal(file(result, "/Project Files/Commercial").level, "NONE");
  assert.equal(file(result, "/Project Files/03 Published").level, "VIEW_DOWNLOAD");
  assert.equal(file(result, "/Project Files/Owner Confidential").level, "EDIT");
  assert.equal(file(result, "/Plans/Superseded").level, "VIEW_DOWNLOAD");
  assert.deepEqual(file(result, "/Project Files/03 Published").grants.map((grant) => grant.subjectType), ["GROUP"]);
  assert.equal(tool(result, "issues").access, "none");
  assert.equal(tool(result, "insight").summary, "View dashboards");
});

test("inheritedActions on captured rows are ignored", () => {
  const model = standardModel();
  // Autodesk says Subcontractor inherits Manage on Owner Confidential. It
  // doesn't (no explicit ancestor grant), so the simulation must not believe it.
  model.permissions.push({
    key: "/project files/owner confidential|ROLE|subcontractor",
    folderKey: "/project files/owner confidential",
    folderPath: "/Project Files/Owner Confidential",
    subjectType: "ROLE",
    subjectKey: "subcontractor",
    subjectName: "Subcontractor",
    actions: [],
    inheritedActions: [...LEVEL_ACTIONS.MANAGE],
  });
  assert.equal(effectiveFolderActions(model, subcontractorPmPersona(), "/Project Files/Owner Confidential").level, "NONE");
});

test("a subfolder adds to, never removes, what the parent grants", () => {
  // Subcontractor has View on /Subcontractors; an explicit Upload only on a child still includes the inherited View.
  const model = withGrant(standardModel(), "/Project Files/Subcontractors/Drywall", "ROLE", "Subcontractor", "UPLOAD_ONLY");
  const access = effectiveFolderActions(model, subcontractorPmPersona(), "/Project Files/Subcontractors/Drywall");
  assert.deepEqual(access.actions, ["VIEW", "COLLABORATE", "PUBLISH"]);
});

test("USER grants match the persona email; GROUP Everyone matches everyone", () => {
  const persona: Persona = { ...subcontractorPmPersona(), email: "Luis.Ortega@Contoso.example" };
  const model = withGrant(standardModel(), "/Project Files/Owner Confidential", "USER", "luis.ortega@contoso.example", "VIEW");
  assert.equal(effectiveFolderActions(model, persona, "/Project Files/Owner Confidential").level, "VIEW");
  assert.equal(effectiveFolderActions(model, subcontractorPmPersona(), "/Project Files/Owner Confidential").level, "NONE");

  const nobody: Persona = { ...ownerViewerPersona(), companyName: "", roleNames: [] };
  assert.equal(effectiveFolderActions(standardModel(), nobody, "/Project Files/01 Shared").level, "VIEW_DOWNLOAD");
});

test("role and company matching is normalised", () => {
  const persona: Persona = { ...subcontractorPmPersona(), companyName: "  contoso   MECHANICAL ", roleNames: ["subcontractor "] };
  assert.equal(effectiveFolderActions(standardModel(), persona, "/Project Files/Subcontractors/Mechanical").level, "EDIT");
});

test("warnings for unknown roles and companies", () => {
  const persona: Persona = { ...subcontractorPmPersona(), companyName: "Globex Plumbing", roleNames: ["Subcontractor", "Plumber"] };
  const result = simulatePersona(standardModel(), persona);
  assert.equal(result.warnings.length, 2);
  assert.match(result.warnings[0], /Role "Plumber" does not exist/);
  assert.match(result.warnings[1], /Company "Globex Plumbing" does not exist/);
  // Still simulated with the role that does exist.
  assert.equal(file(result, "/Project Files/Trade Partners").level, "VIEW_DOWNLOAD_UPLOAD");
});

test("reviews: initiators and candidate steps", () => {
  const architect = simulatePersona(standardModel(), architectPersona());
  const byName = new Map(architect.reviews.map((review) => [review.workflowName, review]));
  assert.equal(byName.get("Drawing Approval")?.canInitiate, true);
  assert.deepEqual(byName.get("Drawing Approval")?.steps, [{ order: 1, name: "Architect review", type: "REVIEWER" }]);
  assert.equal(byName.get("Design Review")?.canInitiate, true);
  assert.deepEqual(byName.get("Design Review")?.steps, []);
  assert.equal(byName.get("Submittal Package Review")?.canInitiate, false);
  assert.equal(byName.get("Submittal Package Review")?.steps.length, 1);

  const owner = simulatePersona(standardModel(), ownerViewerPersona());
  const design = owner.reviews.find((review) => review.workflowName === "Design Review");
  assert.equal(design?.canInitiate, false);
  assert.deepEqual(design?.steps, [{ order: 2, name: "Owner Approval", type: "APPROVER" }]);
});

test("reviews: empty initiators let any member start; inactive workflows nobody", () => {
  const model = standardModel();
  model.reviews.workflows[2].initiators = { roles: [], users: [], companies: [] };
  model.reviews.workflows[1].status = "INACTIVE";
  const owner = simulatePersona(model, ownerViewerPersona());
  assert.equal(owner.reviews.find((review) => review.workflowName === "Submittal Package Review")?.canInitiate, true);
  const architect = simulatePersona(model, architectPersona());
  assert.equal(architect.reviews.find((review) => review.workflowName === "Design Review")?.canInitiate, false);
});

test("submittal manager mapping by company or user also matches", () => {
  const model = standardModel();
  model.submittals.managerMappings.push({
    key: "COMPANY|contoso mechanical",
    subjectType: "COMPANY",
    subjectKey: "contoso mechanical",
    subjectName: "Contoso Mechanical",
  });
  const result = simulatePersona(model, subcontractorPmPersona());
  assert.equal(result.submittals.isManager, true);
  assert.equal(tool(result, "submittals").summary, "Manage");
  assert.match(tool(result, "submittals").basis, /COMPANY Contoso Mechanical/);
});

test("uncaptured domains are reported, not guessed", () => {
  const model = pickDomains(standardModel(), ["roles", "companies", "members", "folders"]);
  const result = simulatePersona(model, subcontractorPmPersona());
  assert.equal(result.files.length, STANDARD_FOLDERS.length);
  assert.ok(result.files.every((item) => item.level === "NONE"));
  assert.ok(result.warnings.some((warning) => /Folder permissions not captured/.test(warning)));
  assert.ok(result.warnings.some((warning) => /Review workflows not captured/.test(warning)));
  assert.equal(result.submittals.basis, "Submittal settings not captured.");
  assert.deepEqual(result.reviews, []);
});

test("simulation never mutates its input", () => {
  const model = standardModel();
  const persona = subcontractorPmPersona();
  const before = JSON.stringify([model, persona]);
  simulatePersona(model, persona);
  comparePersonaAccess(model, q4ReviewRefreshModel(), persona);
  derivePersonaProducts(model, persona.companyName, persona.roleNames);
  assert.equal(JSON.stringify([model, persona]), before);
});

test("comparePersonaAccess lists only folders whose access changed", () => {
  const diff = comparePersonaAccess(standardModel(), q4ReviewRefreshModel(), subcontractorPmPersona());
  assert.deepEqual(diff, [{ path: "/Project Files/Trade Partners", before: "VIEW_DOWNLOAD_UPLOAD", after: "VIEW_DOWNLOAD" }]);
  assert.deepEqual(comparePersonaAccess(standardModel(), q4ReviewRefreshModel(), ownerViewerPersona()), []);
});

test("comparePersonaAccess: added and removed folders read as No access on the other side", () => {
  const after = standardModel();
  after.folders = after.folders.filter((folder) => folder.path !== "/Project Files/Safety");
  after.permissions = after.permissions.filter((row) => row.folderPath !== "/Project Files/Safety");
  after.folders.push({ key: "/project files/05 closeout", path: "/Project Files/05 Closeout", name: "05 Closeout", parentKey: "/project files" });
  const diff = comparePersonaAccess(standardModel(), after, ownerViewerPersona());
  assert.deepEqual(diff, [{ path: "/Project Files/Safety", before: "VIEW_DOWNLOAD", after: "NONE" }]);
  // The PM is admin: the new folder goes from absent to Manage.
  const pm = comparePersonaAccess(standardModel(), after, projectManagerPersona());
  assert.deepEqual(pm, [
    { path: "/Project Files/05 Closeout", before: "NONE", after: "MANAGE" },
    { path: "/Project Files/Safety", before: "MANAGE", after: "NONE" },
  ]);
});

test("derivePersonaProducts picks the most common access for the company and role", () => {
  assert.deepEqual(derivePersonaProducts(standardModel(), "Contoso Mechanical", ["Subcontractor"]), [
    { key: "docs", access: "member" },
    { key: "build", access: "member" },
    { key: "cost", access: "none" },
  ]);
  assert.deepEqual(derivePersonaProducts(standardModel(), "Tailspin Development", ["Owner Representative"]), [
    { key: "docs", access: "member" },
    { key: "insight", access: "member" },
  ]);
  // Unknown company falls back to the role.
  assert.deepEqual(derivePersonaProducts(standardModel(), "Globex", ["Architect"]), [
    { key: "docs", access: "member" },
    { key: "designCollaboration", access: "member" },
  ]);
  assert.deepEqual(derivePersonaProducts(standardModel(), "Globex", ["Plumber"]), []);
});

test("derivePersonaProducts breaks ties toward less access", () => {
  const model = standardModel();
  const contoso = model.members.filter((member) => member.companyKey === "contoso mechanical");
  assert.equal(contoso.length, 2);
  contoso[0].products = [{ key: "build", access: "administrator" }];
  contoso[1].products = [{ key: "build", access: "member" }];
  assert.deepEqual(derivePersonaProducts(model, "Contoso Mechanical", ["Subcontractor"]), [{ key: "build", access: "member" }]);
});
