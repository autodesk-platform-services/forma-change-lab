import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { diffModels } from "../src/lib/engine/diff";
import { applyEdit, applyEdits, describeEdit } from "../src/lib/engine/edits";
import { isInheritanceOnly, recomputeInheritance } from "../src/lib/engine/inheritance";
import { folderKey, permissionKey } from "../src/lib/model/keys";
import { LEVEL_ACTIONS, normalizeActions } from "../src/lib/model/permissions";
import { ALL_DOMAINS, cloneModel, pickDomains } from "../src/lib/model/model";
import type { ConfigModel, Edit, FolderPermission, PermissionLevel, SubjectType } from "../src/lib/model/types";
import { buildSampleModel, explicitPermission, folderNode, mulberry32, randomEdit, step, workflow } from "./fixtures/sample-model";

function perm(folderPath: string, subjectType: SubjectType, subjectName: string, level: PermissionLevel): Edit {
  return { type: "set_permission", folderPath, subjectType, subjectKey: subjectName, subjectName, level };
}

function row(model: ConfigModel, path: string, type: SubjectType, subjectKey: string): FolderPermission | undefined {
  const key = permissionKey(folderKey(path), type, subjectKey);
  return model.permissions.find((item) => item.key === key);
}

function actionsOf(model: ConfigModel, path: string, type: SubjectType, subjectKey: string) {
  const found = row(model, path, type, subjectKey);
  return found ? { actions: normalizeActions(found.actions), inherited: normalizeActions(found.inheritedActions) } : null;
}

/** One example of every Edit variant, valid against the sample model. */
const EVERY_EDIT: Edit[] = [
  perm("/Project Files/Design Coordination", "ROLE", "Architect", "EDIT"),
  { type: "add_folder", parentPath: "/Project Files", name: "05 Closeout" },
  { type: "remove_folder", path: "/Project Files/Commercial" },
  { type: "rename_folder", path: "/Project Files/02 WIP", name: "02 Work in Progress" },
  {
    type: "upsert_member",
    email: "Quinn.Harper@Adatum.example",
    name: "Quinn Harper",
    companyKey: "Northwind Construction",
    roleKeys: ["Project Engineer"],
    products: [{ key: "docs", access: "member" }],
  },
  { type: "remove_member", email: "drew.martin@contoso.example" },
  { type: "add_role", name: "Safety Manager" },
  { type: "add_company", name: "Litware Electrical", trade: "Electrical" },
  {
    type: "upsert_review_workflow",
    workflow: workflow("Submittal Package Review", ["Project Engineer"], [step(1, "Architect review", "REVIEWER", ["Architect"], 10)]),
  },
  { type: "remove_review_workflow", name: "Design Review" },
  {
    type: "set_submittal_managers",
    mappings: [{ key: "", subjectType: "ROLE", subjectKey: "Document Controller", subjectName: "Document Controller" }],
  },
  { type: "upsert_custom_attribute", tool: "issues", attribute: { key: "", name: "Area", dataType: "text", required: true } },
  { type: "remove_custom_attribute", tool: "assets", name: "Warranty End" },
  { type: "upsert_form_template", template: { key: "", name: "Punch Walk", type: "checklist", status: "active" } },
  { type: "upsert_issue_type", issueType: { key: "", title: "Commissioning", active: true, subtypes: ["Startup", "startup"] } },
  { type: "set_data_schema", entity: { key: "", entity: "takeoff_items", fields: ["id", "classification_id", "id"], version: "2" } },
  { type: "replace_domain", domain: "locations", value: { nodes: [] } },
];

describe("applyEdit — every Edit variant", () => {
  const sample = buildSampleModel();

  test("each variant applies, changes something, and never mutates its input", () => {
    const covered = new Set(EVERY_EDIT.map((edit) => edit.type));
    assert.equal(covered.size, 17, "every Edit type has an example");
    const snapshot = JSON.stringify(sample);
    for (const edit of EVERY_EDIT) {
      const after = applyEdit(sample, edit);
      assert.notEqual(after, sample);
      assert.ok(diffModels(sample, after).length > 0, `${edit.type} should produce a change`);
    }
    assert.equal(JSON.stringify(sample), snapshot);
  });

  test("describeEdit has a sentence for every variant", () => {
    assert.deepEqual(EVERY_EDIT.map(describeEdit), [
      "Set Architect on /Project Files/Design Coordination to Edit",
      "Add folder /Project Files/05 Closeout",
      "Remove folder /Project Files/Commercial and everything below it",
      'Rename folder /Project Files/02 WIP to "02 Work in Progress"',
      "Save member Quinn Harper (quinn.harper@adatum.example)",
      "Remove member drew.martin@contoso.example",
      'Add role "Safety Manager"',
      'Add company "Litware Electrical" (Electrical)',
      'Save review workflow "Submittal Package Review" (1 step)',
      'Remove review workflow "Design Review"',
      "Set submittal managers to Document Controller (role)",
      'Save Issues custom attribute "Area" (text, required)',
      'Remove Assets custom attribute "Warranty End"',
      'Save form template "Punch Walk"',
      'Save issue type "Commissioning"',
      "Set data schema takeoff_items (3 fields)",
      "Replace Locations",
    ]);
    assert.equal(describeEdit(perm("/Plans", "GROUP", "Everyone", "NONE")), "Remove explicit permission for Everyone on /Plans");
    assert.equal(describeEdit({ type: "set_submittal_managers", mappings: [] }), "Clear submittal managers");
  });

  test("keys are normalised the way the rest of the engine builds them", () => {
    const after = applyEdits(sample, EVERY_EDIT.slice(4, 5).concat(EVERY_EDIT.slice(14, 16)));
    const quinn = after.members.find((member) => member.key === "quinn.harper@adatum.example");
    assert.ok(quinn);
    assert.equal(quinn.email, "quinn.harper@adatum.example");
    assert.equal(quinn.companyKey, "northwind construction");
    assert.deepEqual(quinn.roleKeys, ["project engineer"]);
    assert.deepEqual(after.issues.types.find((item) => item.key === "commissioning")?.subtypes, ["Startup"]);
    assert.deepEqual(after.takeoff.dataSchema.find((item) => item.key === "takeoff_items")?.fields, ["id", "classification_id"]);
  });
});

describe("folder edits", () => {
  const sample = buildSampleModel();

  test("rename_folder rewrites the subtree's paths, keys, parents and permission keys", () => {
    const after = applyEdit(sample, { type: "rename_folder", path: "/Project Files/Commercial", name: "Commercial & Legal" });
    const renamed = after.folders.find((node) => node.path === "/Project Files/Commercial & Legal");
    const child = after.folders.find((node) => node.path === "/Project Files/Commercial & Legal/Contracts");
    assert.ok(renamed && child);
    assert.equal(renamed.key, folderKey("/Project Files/Commercial & Legal"));
    assert.equal(renamed.name, "Commercial & Legal");
    assert.equal(child.parentKey, renamed.key);
    assert.equal(child.key, "/project files/commercial & legal/contracts");
    assert.ok(!after.folders.some((node) => node.key.startsWith("/project files/commercial/") || node.key === "/project files/commercial"));

    for (const item of after.permissions) {
      assert.ok(!item.folderKey.startsWith("/project files/commercial/") && item.folderKey !== "/project files/commercial", item.key);
      assert.equal(item.key, permissionKey(item.folderKey, item.subjectType, item.subjectKey));
    }
    assert.deepEqual(actionsOf(after, "/Project Files/Commercial & Legal", "ROLE", "estimator")?.actions, normalizeActions(LEVEL_ACTIONS.EDIT));
    // Inheritance follows the rename.
    assert.deepEqual(actionsOf(after, "/Project Files/Commercial & Legal/Contracts", "ROLE", "estimator"), {
      actions: [],
      inherited: normalizeActions(LEVEL_ACTIONS.EDIT),
    });

    // A rename is a remove plus an add, folder by folder and grant by grant.
    const changes = diffModels(sample, after);
    const folders = changes.filter((change) => change.entity === "folder");
    assert.deepEqual(folders.map((change) => change.label).sort(), [
      "Folder /Project Files/Commercial & Legal added",
      "Folder /Project Files/Commercial & Legal/Contracts added",
      "Folder /Project Files/Commercial removed",
      "Folder /Project Files/Commercial/Contracts removed",
    ]);
    assert.equal(changes.filter((change) => change.entity === "permission" && change.op === "add").length, 3);
    assert.equal(changes.filter((change) => change.entity === "permission" && change.op === "remove").length, 3);
  });

  test("rename_folder to a case variant keeps the key and refreshes the display path", () => {
    const after = applyEdit(sample, { type: "rename_folder", path: "/Project Files/03 Published", name: "03 PUBLISHED" });
    assert.ok(after.folders.some((node) => node.path === "/Project Files/03 PUBLISHED" && node.key === "/project files/03 published"));
    assert.deepEqual(diffModels(sample, after), []);
  });

  test("remove_folder drops the subtree and its permissions", () => {
    const after = applyEdit(sample, { type: "remove_folder", path: "/project files/02 wip" });
    assert.ok(!after.folders.some((node) => node.key.startsWith("/project files/02 wip")));
    assert.ok(!after.permissions.some((item) => item.folderKey.startsWith("/project files/02 wip")));
    const removed = diffModels(sample, after);
    assert.ok(removed.every((change) => change.op === "remove"));
    assert.equal(removed.filter((change) => change.entity === "folder").length, 2);
    assert.equal(removed.filter((change) => change.entity === "permission").length, 4);
  });

  test("add_folder creates the node under its parent and the new folder inherits", () => {
    const after = applyEdit(sample, { type: "add_folder", parentPath: "/Project Files/Commercial", name: "  Change   Orders " });
    const node = after.folders.find((item) => item.path === "/Project Files/Commercial/Change Orders");
    assert.ok(node);
    assert.equal(node.parentKey, "/project files/commercial");
    assert.deepEqual(actionsOf(after, "/Project Files/Commercial/Change Orders", "ROLE", "subcontractor"), {
      actions: [],
      inherited: normalizeActions(LEVEL_ACTIONS.VIEW_DOWNLOAD),
    });
  });
});

describe("set_permission", () => {
  const sample = buildSampleModel();

  test("sets the explicit level and resolves the subject's display name", () => {
    const after = applyEdit(sample, {
      type: "set_permission",
      folderPath: "/project files/trade partners",
      subjectType: "COMPANY",
      subjectKey: "CONTOSO MECHANICAL",
      subjectName: "",
      level: "EDIT",
    });
    const created = row(after, "/Project Files/Trade Partners", "COMPANY", "contoso mechanical");
    assert.ok(created);
    assert.equal(created.subjectName, "Contoso Mechanical");
    assert.equal(created.folderPath, "/Project Files/Trade Partners");
    assert.deepEqual(normalizeActions(created.actions), normalizeActions(LEVEL_ACTIONS.EDIT));
  });

  test("NONE removes the explicit row", () => {
    const after = applyEdit(sample, perm("/Project Files/Commercial", "ROLE", "Subcontractor", "NONE"));
    assert.equal(row(after, "/Project Files/Commercial", "ROLE", "subcontractor"), undefined);
    // …and with it what it handed down.
    assert.equal(row(after, "/Project Files/Commercial/Contracts", "ROLE", "subcontractor"), undefined);
    assert.equal(diffModels(sample, after)[0].label, "Subcontractor loses explicit View + Download on /Project Files/Commercial");
  });

  test("NONE keeps an inheritance-only row when an ancestor still grants the subject", () => {
    const explicit = applyEdit(sample, perm("/Project Files/Commercial", "ROLE", "Project Manager", "EDIT"));
    assert.deepEqual(actionsOf(explicit, "/Project Files/Commercial", "ROLE", "project manager")?.actions, normalizeActions(LEVEL_ACTIONS.EDIT));
    const cleared = applyEdit(explicit, perm("/Project Files/Commercial", "ROLE", "Project Manager", "NONE"));
    assert.deepEqual(actionsOf(cleared, "/Project Files/Commercial", "ROLE", "project manager"), {
      actions: [],
      inherited: normalizeActions(LEVEL_ACTIONS.MANAGE),
    });
    assert.deepEqual(diffModels(sample, cleared), []);
  });

  test("NONE on a subject without an explicit row is a no-op", () => {
    const after = applyEdit(sample, perm("/Project Files/Commercial", "ROLE", "Architect", "NONE"));
    assert.deepEqual(after, sample);
  });
});

describe("edits refuse what Forma would refuse, with readable messages", () => {
  const sample = buildSampleModel();
  const cases: Array<[string, Edit, RegExp | string]> = [
    ["unknown folder", perm("/Project Files/Nope", "ROLE", "Architect", "EDIT"), "Folder /Project Files/Nope not found"],
    ["unknown role", perm("/Project Files/02 WIP", "ROLE", "Ghost Role", "EDIT"), 'Role "Ghost Role" not found'],
    ["unknown company", perm("/Project Files/02 WIP", "COMPANY", "Nobody Inc", "EDIT"), 'Company "Nobody Inc" not found'],
    ["unknown user", perm("/Project Files/02 WIP", "USER", "ghost@nowhere.example", "EDIT"), "Member ghost@nowhere.example not found"],
    ["add under unknown parent", { type: "add_folder", parentPath: "/Project Files/Nope", name: "X" }, "Folder /Project Files/Nope not found"],
    ["add duplicate folder", { type: "add_folder", parentPath: "/Project Files", name: "commercial" }, "Folder /Project Files/commercial already exists"],
    ["add at project root", { type: "add_folder", parentPath: "/", name: "Loose" }, /inside an existing folder/],
    ["bad folder name", { type: "add_folder", parentPath: "/Project Files", name: "a/b" }, /cannot contain/],
    ["remove unknown folder", { type: "remove_folder", path: "/Project Files/Old" }, "Folder /Project Files/Old not found"],
    ["remove a root", { type: "remove_folder", path: "/Plans" }, "/Plans is a root folder and cannot be removed"],
    ["rename a root", { type: "rename_folder", path: "/Project Files", name: "Files" }, "/Project Files is a root folder and cannot be renamed"],
    ["rename onto a sibling", { type: "rename_folder", path: "/Project Files/02 WIP", name: "Commercial" }, "Folder /Project Files/Commercial already exists"],
    [
      "member with unknown company",
      { type: "upsert_member", email: "a@b.example", name: "A", companyKey: "Nobody Inc", roleKeys: [] },
      'Company "Nobody Inc" not found',
    ],
    [
      "member with unknown role",
      { type: "upsert_member", email: "a@b.example", name: "A", roleKeys: ["Astronaut"] },
      'Role "Astronaut" not found',
    ],
    ["member with bad email", { type: "upsert_member", email: "not-an-email", name: "A", roleKeys: [] }, /not a valid email/],
    ["remove unknown member", { type: "remove_member", email: "ghost@nowhere.example" }, "Member ghost@nowhere.example not found"],
    ["duplicate role", { type: "add_role", name: "architect" }, 'Role "architect" already exists'],
    ["duplicate company", { type: "add_company", name: "Fabrikam Architects" }, 'Company "Fabrikam Architects" already exists'],
    [
      "workflow candidate role missing",
      // step() stores candidate roles as keys already, so the key is what was given.
      { type: "upsert_review_workflow", workflow: workflow("X", [], [step(1, "S", "REVIEWER", ["Astronaut"])]) },
      'Role "astronaut" not found',
    ],
    [
      "workflow with duplicate step numbers",
      { type: "upsert_review_workflow", workflow: workflow("X", [], [step(1, "A", "REVIEWER", []), step(1, "B", "APPROVER", [])]) },
      'Review workflow "X" has two steps numbered 1',
    ],
    ["remove unknown workflow", { type: "remove_review_workflow", name: "Nope" }, 'Review workflow "Nope" not found'],
    [
      "submittal manager role missing",
      { type: "set_submittal_managers", mappings: [{ key: "", subjectType: "ROLE", subjectKey: "astronaut", subjectName: "Astronaut" }] },
      'Role "Astronaut" not found',
    ],
    ["remove unknown attribute", { type: "remove_custom_attribute", tool: "issues", name: "Nope" }, 'Issues custom attribute "Nope" not found'],
    ["replace_domain with the wrong shape", { type: "replace_domain", domain: "issues", value: { types: [] } }, /must include a "customAttributes" list/],
    ["replace_domain list domain with an object", { type: "replace_domain", domain: "roles", value: {} }, "Roles must be a list"],
  ];
  for (const [name, edit, message] of cases) {
    test(name, () => {
      assert.throws(() => applyEdit(sample, edit), (error: unknown) => {
        assert.ok(error instanceof Error);
        if (typeof message === "string") assert.equal(error.message, message);
        else assert.match(error.message, message);
        return true;
      });
    });
  }

  test("edits to a domain the sandbox did not capture are refused", () => {
    const noPermissions = pickDomains(sample, ALL_DOMAINS.filter((domain) => domain !== "permissions"));
    assert.throws(
      () => applyEdit(noPermissions, perm("/Project Files/02 WIP", "ROLE", "Architect", "VIEW")),
      /Folder permissions not captured in this sandbox/,
    );
    const noReviews = pickDomains(sample, ALL_DOMAINS.filter((domain) => domain !== "reviews"));
    assert.throws(() => applyEdit(noReviews, { type: "remove_review_workflow", name: "Design Review" }), /Review workflows not captured/);
  });

  test("references are only checked against captured domains", () => {
    // A permissions-only sandbox has no role list to check against.
    const permissionsOnly = pickDomains(sample, ["folders", "permissions"]);
    const after = applyEdit(permissionsOnly, perm("/Project Files/02 WIP", "ROLE", "Commissioning Agent", "VIEW"));
    assert.ok(row(after, "/Project Files/02 WIP", "ROLE", "commissioning agent"));
  });
});

describe("member edits", () => {
  const sample = buildSampleModel();

  test("upsert_member updates in place and keeps fields the edit leaves out", () => {
    const withId = cloneModel(sample);
    withId.members[0].id = "user-1";
    const after = applyEdit(withId, {
      type: "upsert_member",
      email: "AVERY.CHEN@northwind.example",
      name: "Avery Chen",
      companyKey: "Northwind Construction",
      roleKeys: ["Project Manager", "Executive"],
    });
    const avery = after.members.filter((member) => member.key === "avery.chen@northwind.example");
    assert.equal(avery.length, 1);
    assert.equal(avery[0].id, "user-1");
    assert.equal(avery[0].projectAdmin, true, "projectAdmin kept when the edit omits it");
    assert.deepEqual(avery[0].products, sample.members[0].products);
    assert.deepEqual(avery[0].roleKeys, ["project manager", "executive"]);
  });

  test("remove_member takes the member's own folder grants with them", () => {
    const granted = applyEdit(sample, perm("/Project Files/Commercial", "USER", "jamie.rivera@tailspin.example", "VIEW"));
    assert.ok(row(granted, "/Project Files/Commercial", "USER", "jamie.rivera@tailspin.example"));
    const removed = applyEdit(granted, { type: "remove_member", email: "jamie.rivera@tailspin.example" });
    assert.ok(!removed.permissions.some((item) => item.subjectType === "USER"));
    assert.ok(!removed.members.some((member) => member.email === "jamie.rivera@tailspin.example"));
  });
});

describe("recomputeInheritance", () => {
  const sample = buildSampleModel();

  test("inherited actions are the union of the same subject's explicit actions on every ancestor", () => {
    const model = cloneModel(sample);
    model.folders.push(folderNode("/Project Files/02 WIP/Architecture/Models"));
    model.permissions.push(explicitPermission("/Project Files/02 WIP/Architecture", "ROLE", "Architect", "VIEW"));
    model.permissions.push(explicitPermission("/Project Files", "ROLE", "Architect", "UPLOAD_ONLY"));
    const out = recomputeInheritance(model);

    // Architect: UPLOAD_ONLY on /Project Files, EDIT on 02 WIP, VIEW on Architecture.
    assert.deepEqual(actionsOf(out, "/Project Files/02 WIP", "ROLE", "architect"), {
      actions: normalizeActions(LEVEL_ACTIONS.EDIT),
      inherited: ["PUBLISH"],
    });
    assert.deepEqual(actionsOf(out, "/Project Files/02 WIP/Architecture", "ROLE", "architect"), {
      actions: normalizeActions(LEVEL_ACTIONS.VIEW),
      inherited: normalizeActions(LEVEL_ACTIONS.EDIT),
    });
    assert.deepEqual(actionsOf(out, "/Project Files/02 WIP/Architecture/Models", "ROLE", "architect"), {
      actions: [],
      inherited: normalizeActions(LEVEL_ACTIONS.EDIT),
    });
    // Other subjects' grants never leak across.
    assert.deepEqual(actionsOf(out, "/Project Files/02 WIP/Architecture/Models", "COMPANY", "northwind construction"), {
      actions: [],
      inherited: normalizeActions(LEVEL_ACTIONS.VIEW_DOWNLOAD),
    });
    // Roots inherit nothing from inside the captured tree.
    assert.deepEqual(actionsOf(out, "/Project Files", "ROLE", "architect")?.inherited, []);
    assert.equal(row(out, "/Plans", "ROLE", "project manager"), undefined, "Plans is a separate tree");
  });

  test("subjects that only inherit get an Autodesk-style row with actions: []", () => {
    const pm = row(sample, "/Project Files/Commercial/Contracts", "ROLE", "project manager");
    assert.ok(pm);
    assert.deepEqual(pm.actions, []);
    assert.equal(pm.subjectName, "Project Manager");
    assert.equal(pm.folderPath, "/Project Files/Commercial/Contracts");
    assert.ok(isInheritanceOnly(pm));
    // Everyone on 01 Shared is explicit there, so its row is not inheritance-only.
    assert.ok(!isInheritanceOnly(row(sample, "/Project Files/01 Shared", "GROUP", "everyone")!));
  });

  test("inheritance-only rows nothing justifies any more are dropped", () => {
    const model = cloneModel(sample);
    model.permissions = model.permissions.filter((item) => !(item.folderKey === "/project files" && item.subjectKey === "project manager"));
    const out = recomputeInheritance(model);
    assert.ok(!out.permissions.some((item) => item.subjectKey === "project manager"));
  });

  test("is idempotent, canonical and does not mutate", () => {
    const snapshot = JSON.stringify(sample);
    const once = recomputeInheritance(sample);
    assert.deepEqual(recomputeInheritance(once), once);
    assert.equal(JSON.stringify(sample), snapshot);
    const shuffled = cloneModel(sample);
    shuffled.permissions.reverse();
    assert.deepEqual(recomputeInheritance(shuffled).permissions, once.permissions);
  });

  test("root rows' inherited actions come from the project root and flow down (project admins)", () => {
    const model = cloneModel(sample);
    model.permissions.push({
      key: permissionKey("/project files", "USER", "avery.chen@northwind.example"),
      folderKey: "/project files",
      folderPath: "/Project Files",
      subjectType: "USER",
      subjectKey: "avery.chen@northwind.example",
      subjectName: "Avery Chen",
      subjectId: "user-avery",
      actions: [],
      inheritedActions: [...LEVEL_ACTIONS.MANAGE],
    });
    const out = recomputeInheritance(model);
    const leaf = row(out, "/Project Files/Commercial/Contracts", "USER", "avery.chen@northwind.example");
    assert.ok(leaf);
    assert.deepEqual(normalizeActions(leaf.inheritedActions), normalizeActions(LEVEL_ACTIONS.MANAGE));
    assert.equal(leaf.subjectId, "user-avery");
    assert.ok(row(out, "/Project Files", "USER", "avery.chen@northwind.example"), "the captured root row survives");
    assert.equal(row(out, "/Plans", "USER", "avery.chen@northwind.example"), undefined, "only the tree it was reported on");
    assert.deepEqual(diffModels(sample, out), [], "none of it is explicit");
  });

  test("projectAdmins option reports admins on every folder like Autodesk", () => {
    const out = recomputeInheritance(sample, { projectAdmins: true });
    const admins = out.permissions.filter((item) => item.subjectType === "USER");
    assert.equal(admins.length, sample.folders.length, "one row per folder for the single admin");
    for (const item of admins) {
      assert.equal(item.subjectKey, "avery.chen@northwind.example");
      assert.deepEqual(item.actions, []);
      assert.deepEqual(normalizeActions(item.inheritedActions), normalizeActions(LEVEL_ACTIONS.MANAGE));
    }
    assert.deepEqual(diffModels(sample, out), []);
    // Later recomputes (after edits) keep them.
    const edited = applyEdit(out, { type: "add_folder", parentPath: "/Plans", name: "Superseded" });
    assert.ok(row(edited, "/Plans/Superseded", "USER", "avery.chen@northwind.example"));
  });

  test("random edit sequences always leave inheritance consistent with a fresh recompute", () => {
    for (let seed = 1; seed <= 40; seed++) {
      const rand = mulberry32(seed);
      let model = buildSampleModel();
      for (let i = 0; i < 12; i++) model = applyEdit(model, randomEdit(model, rand, seed * 100 + i));
      assert.deepEqual(recomputeInheritance(model), model, `seed ${seed}`);
      for (const item of model.permissions) {
        assert.ok(item.actions.length > 0 || item.inheritedActions.length > 0, `seed ${seed}: empty row ${item.key}`);
        assert.ok(model.folders.some((node) => node.key === item.folderKey), `seed ${seed}: row on a missing folder ${item.key}`);
      }
    }
  });
});
