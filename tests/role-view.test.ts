import { test } from "node:test";
import assert from "node:assert/strict";
import { previewRole, roleViewRoles } from "../src/lib/engine/role-view";
import { emailKey, normalizeKey } from "../src/lib/model/keys";
import { pickDomains } from "../src/lib/model/model";
import type { ConfigModel, Role } from "../src/lib/model/types";
import { standardModel, withGrant } from "./fixtures/standard-model";

const SUPERINTENDENT: Role = { key: "superintendent", name: "Superintendent" };
const PM: Role = { key: "project manager", name: "Project Manager" };

function access(model: ConfigModel, path: string, memberKey?: string) {
  const result = previewRole(model, { role: SUPERINTENDENT, memberKey });
  const folder = result.simulation.files.find((file) => file.path === path);
  assert.ok(folder, `Expected captured access for ${path}`);
  return folder;
}

function superintendent(model: ConfigModel) {
  const member = model.members.find((entry) => entry.roleKeys.includes("superintendent"));
  assert.ok(member);
  return member;
}

test("role-only preview includes Everyone and inherited role grants, and excludes company, user and administrator grants", () => {
  let model = standardModel();
  const member = superintendent(model);
  member.projectAdmin = true;
  model = withGrant(model, "/Project Files", "ROLE", "Superintendent", "VIEW_DOWNLOAD_MARKUP");
  model = withGrant(model, "/Project Files/02 WIP", "GROUP", "Everyone", "UPLOAD_ONLY");
  model = withGrant(model, "/Project Files/02 WIP", "COMPANY", "Northwind Construction", "MANAGE");
  model = withGrant(model, "/Project Files/02 WIP", "USER", member.email, "MANAGE");
  const file = access(model, "/Project Files/02 WIP/Architecture");
  assert.equal(file.level, "VIEW_DOWNLOAD_UPLOAD");
  assert.deepEqual(file.grants.map((grant) => [grant.subjectType, grant.subjectName, grant.inherited]), [
    ["GROUP", "Everyone", true],
    ["ROLE", "Superintendent", true],
  ]);
  const result = previewRole(model, { role: SUPERINTENDENT });
  assert.equal(result.mode, "role");
  assert.equal(result.persona.companyName, "");
  assert.equal(result.persona.email, undefined);
  assert.equal(result.persona.projectAdmin, false);
  assert.deepEqual(result.persona.roleNames, ["Superintendent"]);
  assert.deepEqual(result.persona.products, []);
});

test("member preview combines all captured roles, company and direct-user grants", () => {
  let model = standardModel();
  const member = superintendent(model);
  member.roleKeys = [" SUPERINTENDENT ", " Architect "];
  model = withGrant(model, "/Project Files/02 WIP", "ROLE", "Architect", "VIEW");
  model = withGrant(model, "/Project Files/02 WIP", "COMPANY", "Northwind Construction", "VIEW_DOWNLOAD_MARKUP");
  model = withGrant(model, "/Project Files/02 WIP", "USER", member.email, "UPLOAD_ONLY");
  const result = previewRole(model, { role: SUPERINTENDENT, memberKey: ` ${member.key.toUpperCase()} ` });
  assert.equal(result.mode, "member");
  assert.equal(result.persona.companyName, "Northwind Construction");
  assert.equal(result.persona.email, member.email);
  assert.deepEqual(result.persona.roleNames, ["Superintendent", "Architect"]);
  const file = result.simulation.files.find((entry) => entry.path === "/Project Files/02 WIP")!;
  assert.equal(file.level, "VIEW_DOWNLOAD_UPLOAD");
  assert.deepEqual(new Set(file.grants.map((grant) => grant.subjectType)), new Set(["ROLE", "COMPANY", "USER"]));
  assert.equal(result.simulation.tools.find((tool) => tool.tool === "issues")?.access, "member");
});

test("member preview includes administrator overrides without applying them to the role alone", () => {
  const model = standardModel();
  const member = model.members.find((entry) => entry.roleKeys.includes("project manager"))!;
  member.products = [{ key: "docs", access: "member" }, { key: "build", access: "member" }, { key: "takeoff", access: "none" }];
  const result = previewRole(model, { role: PM, memberKey: member.key });
  assert.equal(result.persona.projectAdmin, true);
  assert.ok(result.simulation.files.every((file) => file.level === "MANAGE"));
  assert.equal(result.simulation.tools.find((tool) => tool.tool === "projectAdministration")?.access, "administrator");
  assert.equal(result.simulation.tools.find((tool) => tool.tool === "issues")?.access, "member", "Captured product levels remain visible");
  assert.match(result.simulation.tools.find((tool) => tool.tool === "issues")?.summary ?? "", /Administrator context/);
  assert.match(result.simulation.tools.find((tool) => tool.tool === "files")?.basis ?? "", /tool-specific exceptions/);
  assert.equal(result.simulation.tools.find((tool) => tool.tool === "takeoff")?.access, "none", "Admin override does not enable an unused product");
  const distribution = result.products.find((product) => product.key === "projectAdministration")!;
  assert.equal(distribution.administrator, 2);
  const roleResult = previewRole(model, { role: PM });
  assert.equal(roleResult.persona.projectAdmin, false);
  assert.ok(roleResult.simulation.files.some((file) => file.level !== "MANAGE"));
});

test("a member outside the selected role cannot be previewed as that role", () => {
  const model = standardModel();
  const architect = model.members.find((entry) => entry.roleKeys.includes("architect"))!;
  assert.throws(() => previewRole(model, { role: SUPERINTENDENT, memberKey: architect.key }), /does not have the Superintendent role/);
  assert.throws(() => previewRole(model, { role: SUPERINTENDENT, memberKey: "missing@example.invalid" }), /does not have/);
});

test("uncaptured members cannot be selected or counted even if stale member arrays remain", () => {
  const model = standardModel();
  const member = superintendent(model);
  model.domains = model.domains.filter((domain) => domain !== "members");
  assert.throws(() => previewRole(model, { role: SUPERINTENDENT, memberKey: member.key }), /Members were not captured/);
  const result = previewRole(model, { role: SUPERINTENDENT });
  assert.deepEqual(result.members, []);
  assert.deepEqual(result.products, []);
  assert.equal(result.coverage.members, false);
  assert.ok(result.warnings.some((warning) => /membership and product-access variation.*unknown/.test(warning)));
});

test("role product distribution preserves variation, duplicates use highest access and unknown products remain visible", () => {
  const model = standardModel();
  const members = model.members.filter((member) => member.roleKeys.includes("superintendent"));
  assert.equal(members.length, 3);
  members[0].products = [{ key: "build", access: "member" }, { key: "build", access: "administrator" }, { key: "futureProduct", access: "member" }];
  members[1].products = [{ key: "build", access: "member" }];
  members[2].products = [];
  const result = previewRole(model, { role: SUPERINTENDENT });
  assert.deepEqual(result.products.find((product) => product.key === "build"), {
    key: "build", none: 1, member: 1, administrator: 1, total: 3,
  });
  assert.deepEqual(result.products.find((product) => product.key === "futureProduct"), {
    key: "futureProduct", none: 2, member: 1, administrator: 0, total: 3,
  });
  assert.deepEqual(result.persona.products, [], "A majority/default must never stand in for role-wide product access");
  assert.deepEqual(result.simulation.tools, [], "Role-only tools are unknown, not No access");
});

test("uncaptured permissions hide folder results and avoid a false zero-visible Files tool summary", () => {
  const model = standardModel();
  const member = superintendent(model);
  model.domains = model.domains.filter((domain) => domain !== "permissions");
  const result = previewRole(model, { role: SUPERINTENDENT, memberKey: member.key });
  assert.deepEqual(result.simulation.files, []);
  assert.equal(result.coverage.permissions, false);
  const files = result.simulation.tools.find((tool) => tool.tool === "files")!;
  assert.equal(files.summary, "Per folder permissions");
  assert.match(files.basis, /folder visibility is unknown/);
  assert.ok(result.warnings.some((warning) => /folder access is unknown/.test(warning)));
  assert.ok(!result.warnings.some((warning) => /every folder shows No access/.test(warning)));
});

test("uncaptured folders, reviews and submittals never use stale domain data", () => {
  const model = standardModel();
  model.domains = model.domains.filter((domain) => !["folders", "reviews", "submittals"].includes(domain));
  const result = previewRole(model, { role: PM });
  assert.deepEqual(result.simulation.files, []);
  assert.deepEqual(result.simulation.reviews, []);
  assert.equal(result.simulation.submittals.isManager, false);
  assert.match(result.simulation.submittals.basis, /not captured/);
  assert.ok(result.warnings.some((warning) => /manager access is unknown/.test(warning)));
});

test("missing company and role catalogs produce incomplete-member warnings without inventing names", () => {
  const model = standardModel();
  const member = superintendent(model);
  const limited = pickDomains(model, ["members", "folders", "permissions", "reviews", "submittals"]);
  const result = previewRole(limited, { role: SUPERINTENDENT, memberKey: member.key });
  assert.equal(result.persona.companyName, "northwind construction");
  assert.deepEqual(result.persona.roleNames, ["superintendent"]);
  assert.equal(result.coverage.roles, false);
  assert.equal(result.coverage.companies, false);
  assert.ok(result.warnings.some((warning) => /Member role context is incomplete/.test(warning)));
  assert.ok(result.warnings.some((warning) => /Member company context is incomplete/.test(warning)));
});

test("role catalog unions baseline and working captured roles with normalized natural keys", () => {
  const before = standardModel();
  const after = standardModel();
  after.roles = after.roles.filter((role) => role.key !== "superintendent");
  after.roles.push({ key: "bim coordinator", name: "BIM Coordinator" });
  after.roles.find((role) => role.key === "project manager")!.name = "PROJECT MANAGER";
  const uncaptured = standardModel();
  uncaptured.domains = uncaptured.domains.filter((domain) => domain !== "roles");
  uncaptured.roles.push({ key: "stale role", name: "Stale role" });
  const roles = roleViewRoles([after, before, uncaptured]);
  assert.equal(roles.filter((role) => normalizeKey(role.name) === "project manager").length, 1);
  assert.ok(roles.some((role) => role.key === "superintendent"));
  assert.ok(roles.some((role) => role.key === "bim coordinator"));
  assert.ok(!roles.some((role) => role.key === "stale role"));
  assert.deepEqual(roles.map((role) => role.name), [...roles.map((role) => role.name)].sort((a, b) => a.localeCompare(b)));
  assert.ok(previewRole(after, { role: SUPERINTENDENT }).warnings.some((warning) => /does not exist/.test(warning)));
});

test("capture warnings propagate, requested label is respected and previews never mutate or share mutable model data", () => {
  const model = standardModel();
  model.warnings.push("Members capture truncated at 100 records.");
  const member = superintendent(model);
  const before = structuredClone(model);
  const result = previewRole(model, { role: SUPERINTENDENT, memberKey: member.key, modelLabel: "Proposed standard" });
  const roles = roleViewRoles([model]);
  assert.equal(result.simulation.modelLabel, "Proposed standard");
  assert.ok(result.warnings.includes("Members capture truncated at 100 records."));
  assert.deepEqual(result.simulation.warnings, result.warnings);
  assert.deepEqual(model, before);
  result.members[0].products.length = 0;
  result.persona.products.length = 0;
  result.role.name = "Changed";
  roles[0].name = "Changed";
  assert.deepEqual(model, before);
  assert.equal(SUPERINTENDENT.name, "Superintendent");
  assert.equal(emailKey(result.persona.email!), emailKey(member.email));
});
