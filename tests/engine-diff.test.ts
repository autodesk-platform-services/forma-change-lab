import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { diffModels, groupChanges } from "../src/lib/engine/diff";
import { applyEdit, applyEdits } from "../src/lib/engine/edits";
import {
  ENTITY_DESCRIPTORS,
  ENTITY_ORDER,
  GROUP_ORDER,
  domainIndex,
  reversibleOf,
  riskOf,
  supportOf,
} from "../src/lib/engine/entities";
import { recomputeInheritance } from "../src/lib/engine/inheritance";
import { changeId, folderKey, permissionKey } from "../src/lib/model/keys";
import { ALL_DOMAINS, cloneModel, pickDomains } from "../src/lib/model/model";
import type { Change, ConfigModel, Edit, PermissionLevel, ProductAccess, SubjectType } from "../src/lib/model/types";
import { buildSampleModel, candidates, step, workflow } from "./fixtures/sample-model";

function perm(folderPath: string, subjectType: SubjectType, subjectName: string, level: PermissionLevel): Edit {
  return { type: "set_permission", folderPath, subjectType, subjectKey: subjectName, subjectName, level };
}

function only(changes: Change[]): Change {
  assert.equal(changes.length, 1, `expected one change, got: ${changes.map((change) => change.label).join(" | ")}`);
  return changes[0];
}

function labelOf(before: ConfigModel, after: ConfigModel): string {
  return only(diffModels(before, after)).label;
}

describe("diffModels — labels from ARCHITECTURE › Labels", () => {
  const sample = buildSampleModel();

  test("permission modify that only gains names the new level", () => {
    const after = applyEdit(sample, perm("/Project Files/Design Coordination", "ROLE", "Architect", "EDIT"));
    const change = only(diffModels(sample, after));
    assert.equal(change.label, "Architect gains Edit on /Project Files/Design Coordination");
    assert.equal(change.op, "modify");
    assert.deepEqual(change.fields?.map((item) => item.field), ["actions"]);
  });

  test("permission modify that only loses lists the lost verbs", () => {
    const after = applyEdit(sample, perm("/Project Files/Commercial", "ROLE", "Subcontractor", "VIEW"));
    assert.equal(labelOf(sample, after), "Subcontractor loses Download on /Project Files/Commercial");
  });

  test("mixed permission modify reads 'changes from … to …'", () => {
    const before = applyEdits(sample, [
      { type: "add_folder", parentPath: "/Project Files", name: "Shared" },
      perm("/Project Files/Shared", "ROLE", "Subcontractor", "VIEW_DOWNLOAD"),
    ]);
    const after = applyEdit(before, perm("/Project Files/Shared", "ROLE", "Subcontractor", "UPLOAD_ONLY"));
    assert.equal(labelOf(before, after), "Subcontractor changes from View + Download to Upload only on /Project Files/Shared");
  });

  test("permission add and remove", () => {
    const before = applyEdits(sample, [
      { type: "add_folder", parentPath: "/Project Files", name: "Plans" },
      perm("/Project Files/Plans", "GROUP", "Everyone", "VIEW_DOWNLOAD"),
    ]);
    const after = applyEdit(before, perm("/Project Files/Plans", "GROUP", "Everyone", "NONE"));
    assert.equal(labelOf(before, after), "Everyone loses explicit View + Download on /Project Files/Plans");
    assert.equal(labelOf(after, before), "Everyone gains View + Download on /Project Files/Plans");
  });

  test("folders added and removed", () => {
    const closeout = applyEdit(sample, { type: "add_folder", parentPath: "/Project Files", name: "05 Closeout" });
    assert.equal(labelOf(sample, closeout), "Folder /Project Files/05 Closeout added");
    const old = applyEdit(sample, { type: "add_folder", parentPath: "/Project Files", name: "Old" });
    assert.equal(labelOf(old, sample), "Folder /Project Files/Old removed");
  });

  test("members", () => {
    const withoutJordan = applyEdit(sample, { type: "remove_member", email: "jordan.lee@fabrikam.example" });
    const jordan = (roleKeys: string[], products: ProductAccess[] = [{ key: "docs", access: "member" }]): Edit => ({
      type: "upsert_member",
      email: "jordan.lee@fabrikam.example",
      name: "Jordan Lee",
      companyKey: "fabrikam architects",
      roleKeys,
      products,
    });
    const added = applyEdit(withoutJordan, jordan(["design consultant"]));
    assert.equal(labelOf(withoutJordan, added), "Jordan Lee (jordan.lee@fabrikam.example) added as Design Consultant");

    const architect = applyEdit(sample, jordan(["architect"]));
    const consultant = applyEdit(architect, jordan(["design consultant"]));
    assert.equal(labelOf(architect, consultant), "Jordan Lee: role Architect → Design Consultant");

    const builder = applyEdit(
      architect,
      jordan(["architect"], [
        { key: "docs", access: "member" },
        { key: "build", access: "administrator" },
      ]),
    );
    assert.equal(labelOf(architect, builder), "Jordan Lee gains Build administrator");
  });

  test("review workflows", () => {
    const withoutDesignReview = applyEdit(sample, { type: "remove_review_workflow", name: "Design Review" });
    assert.equal(labelOf(withoutDesignReview, sample), 'Review workflow "Design Review" added');

    const threeSteps = workflow("Drawing Approval", ["Architect"], [
      step(1, "Coordinator check", "REVIEWER", ["Document Controller"], 2),
      step(2, "Architect review", "REVIEWER", ["Architect"], 5),
      step(3, "Final approval", "APPROVER", ["Project Manager"], 3),
    ]);
    const base = applyEdit(sample, { type: "upsert_review_workflow", workflow: threeSteps });

    const withOwner = structuredClone(threeSteps);
    withOwner.steps[2].candidates = candidates(["Project Manager", "Owner Representative"]);
    assert.equal(
      labelOf(base, applyEdit(base, { type: "upsert_review_workflow", workflow: withOwner })),
      "Drawing Approval adds Owner Representative to step 3",
    );

    const longer = structuredClone(threeSteps);
    longer.steps[1].durationDays = 7;
    assert.equal(
      labelOf(base, applyEdit(base, { type: "upsert_review_workflow", workflow: longer })),
      'Drawing Approval: step 2 "Architect review" duration 5 → 7 days',
    );

    const designReview = structuredClone(sample.reviews.workflows.find((item) => item.name === "Design Review")!);
    designReview.steps = designReview.steps.filter((item) => item.name !== "Owner Approval");
    assert.equal(
      labelOf(sample, applyEdit(sample, { type: "upsert_review_workflow", workflow: designReview })),
      'Design Review removes step "Owner Approval"',
    );
  });

  test("submittal manager mappings", () => {
    const after = applyEdit(sample, {
      type: "set_submittal_managers",
      mappings: [{ key: "", subjectType: "ROLE", subjectKey: "Document Controller", subjectName: "Document Controller" }],
    });
    assert.deepEqual(
      diffModels(sample, after).map((change) => change.label),
      ["Submittal manager mapping added: Document Controller (role)", "Submittal manager mapping removed: Project Manager (role)"],
    );
  });

  test("data schema field removal", () => {
    const items = sample.takeoff.dataSchema.find((item) => item.entity === "takeoff_items")!;
    const after = applyEdit(sample, {
      type: "set_data_schema",
      entity: { ...items, fields: items.fields.filter((name) => name !== "classification1_id") },
    });
    const change = only(diffModels(sample, after));
    assert.equal(change.label, "Takeoff items: field classification1_id removed");
    assert.equal(change.group, "Integrations");
    assert.equal(change.risk, "high");
  });

  test("a modify touching several things names the most important plus 'and N more'", () => {
    const after = applyEdit(sample, {
      type: "upsert_member",
      email: "jordan.lee@fabrikam.example",
      name: "Jordan Lee",
      companyKey: "northwind construction",
      roleKeys: ["design consultant"],
      projectAdmin: true,
      products: [{ key: "docs", access: "member" }],
    });
    const change = only(diffModels(sample, after));
    // projectAdmin first; then role, company and the lost Design Collaboration access.
    assert.equal(change.label, "Jordan Lee gains Project administrator and 3 more");
    assert.deepEqual(change.fields?.map((item) => item.field), ["projectAdmin", "roleKeys", "companyKey", "products"]);
    assert.equal(change.risk, "high");
  });
});

describe("diffModels — semantics", () => {
  const sample = buildSampleModel();

  test("identical models produce no changes", () => {
    assert.deepEqual(diffModels(sample, buildSampleModel()), []);
    assert.deepEqual(diffModels(sample, sample), []);
  });

  test("ids are deterministic: changeId(entity, key), stable across re-diffs", () => {
    const after = applyEdits(sample, [
      perm("/Project Files/Design Coordination", "ROLE", "Architect", "EDIT"),
      { type: "add_folder", parentPath: "/Project Files", name: "05 Closeout" },
      { type: "remove_review_workflow", name: "Design Review" },
      { type: "add_role", name: "Commissioning Agent" },
    ]);
    const first = diffModels(sample, after);
    const second = diffModels(cloneModel(sample), cloneModel(after));
    assert.deepEqual(first, second);
    assert.ok(first.length >= 4);
    for (const change of first) assert.equal(change.id, changeId(change.entity, change.key));
    assert.equal(new Set(first.map((change) => change.id)).size, first.length);
  });

  test("output order: domain display order, then entity kind, then key", () => {
    const after = applyEdits(sample, [
      { type: "add_role", name: "Commissioning Agent" },
      { type: "add_company", name: "Proseware Commissioning", trade: "Commissioning" },
      perm("/Project Files/Trade Partners", "ROLE", "Subcontractor", "EDIT"),
      perm("/Project Files/01 Shared", "GROUP", "Everyone", "VIEW"),
      { type: "add_folder", parentPath: "/Plans", name: "Superseded" },
      { type: "upsert_form_template", template: { key: "", name: "Punch Walk", status: "active" } },
      { type: "upsert_issue_type", issueType: { key: "", title: "Commissioning", active: true, subtypes: [] } },
      { type: "upsert_custom_attribute", tool: "issues", attribute: { key: "", name: "Area", dataType: "text", required: false } },
    ]);
    const changes = diffModels(sample, after);
    const domains = changes.map((change) => domainIndex(change.domain));
    assert.deepEqual(domains, [...domains].sort((a, b) => a - b));
    const permissionKeys = changes.filter((change) => change.entity === "permission").map((change) => change.key);
    assert.deepEqual(permissionKeys, [...permissionKeys].sort());
    assert.deepEqual(
      changes.map((change) => change.entity),
      ["company", "role", "folder", "permission", "permission", "formTemplate", "issueType", "issueCustomAttribute"],
    );
  });

  test("domains not captured on either side are skipped, never reported as removals", () => {
    const changedReviews = applyEdit(sample, { type: "remove_review_workflow", name: "Design Review" });
    const noReviews = pickDomains(sample, ALL_DOMAINS.filter((domain) => domain !== "reviews"));
    assert.deepEqual(diffModels(noReviews, changedReviews), []);
    assert.deepEqual(diffModels(changedReviews, noReviews), []);
    // A capture of only two domains looks "empty" everywhere else; still no changes.
    assert.deepEqual(diffModels(sample, pickDomains(sample, ["project", "folders"])), []);
  });

  test("options.domains narrows the comparison", () => {
    const after = applyEdits(sample, [
      { type: "add_role", name: "Commissioning Agent" },
      perm("/Project Files/Commercial", "ROLE", "Subcontractor", "VIEW"),
    ]);
    assert.deepEqual(diffModels(sample, after, { domains: ["roles"] }).map((change) => change.entity), ["role"]);
    assert.equal(diffModels(sample, after).length, 2);
  });

  test("inheritance-only permission rows (empty explicit actions) are ignored", () => {
    const after = cloneModel(sample);
    // An extra inheritance-only row for a subject with no explicit grant here…
    after.permissions.push({
      key: permissionKey(folderKey("/Project Files/Commercial"), "ROLE", "architect"),
      folderKey: folderKey("/Project Files/Commercial"),
      folderPath: "/Project Files/Commercial",
      subjectType: "ROLE",
      subjectKey: "architect",
      subjectName: "Architect",
      actions: [],
      inheritedActions: ["VIEW", "COLLABORATE", "DOWNLOAD", "PUBLISH_MARKUP", "PUBLISH", "EDIT"],
    });
    // …and different inherited actions on an explicit row.
    const explicitRow = after.permissions.find((row) => row.actions.length > 0)!;
    explicitRow.inheritedActions = ["VIEW"];
    assert.deepEqual(diffModels(sample, after), []);

    // Dropping every inheritance-only row is not a change either.
    const stripped = cloneModel(sample);
    stripped.permissions = stripped.permissions.filter((row) => row.actions.length > 0);
    assert.ok(stripped.permissions.length < sample.permissions.length);
    assert.deepEqual(diffModels(sample, stripped), []);
  });

  test("an explicit grant replacing an inherited-only row is an add", () => {
    const after = applyEdit(sample, perm("/Project Files/Commercial", "ROLE", "Project Manager", "EDIT"));
    const change = only(diffModels(sample, after));
    assert.equal(change.op, "add");
    assert.equal(change.label, "Project Manager gains Edit on /Project Files/Commercial");
  });

  test("permission actions compare as sets", () => {
    const after = cloneModel(sample);
    for (const row of after.permissions) row.actions = [...row.actions].reverse();
    assert.deepEqual(diffModels(sample, after), []);
  });

  test("project settings never compare name, jobNumber, status or classification", () => {
    const after = cloneModel(sample);
    after.project = { ...after.project!, name: "Sandbox — 2027", jobNumber: "SBX-1", status: "archived", classification: "sample" };
    assert.deepEqual(diffModels(sample, after), []);

    after.project.timezone = "America/Chicago";
    after.project.products = after.project.products.filter((product) => product.key !== "insight");
    const change = only(diffModels(sample, after));
    assert.equal(change.entity, "project");
    assert.equal(change.label, "Project disables Insight and 1 more");
    assert.deepEqual(change.fields?.map((item) => item.field), ["products", "timezone"]);
  });

  test("review steps compare by order with candidate sets", () => {
    const after = cloneModel(sample);
    for (const wf of after.reviews.workflows) {
      wf.steps.reverse();
      for (const item of wf.steps) item.candidates.roles.reverse();
      wf.initiators.roles.reverse();
    }
    assert.deepEqual(diffModels(sample, after), []);
  });

  test("submittal settings compare deep-equal by top-level key", () => {
    const reordered = cloneModel(sample);
    reordered.submittals.settings = { defaultReviewDays: 10, customIdentifier: { sequenceType: "global", enabled: true } };
    assert.deepEqual(diffModels(sample, reordered), []);

    const changed = cloneModel(sample);
    changed.submittals.settings = { ...changed.submittals.settings, defaultReviewDays: 14 };
    const change = only(diffModels(sample, changed));
    assert.equal(change.label, "Submittal settings: defaultReviewDays 10 → 14");
    assert.deepEqual(change.fields, [{ field: "defaultReviewDays", before: 10, after: 14 }]);
  });

  test("member products: `none` equals no access; roles compare as a set", () => {
    const after = cloneModel(sample);
    const drew = after.members.find((item) => item.email === "drew.martin@contoso.example")!;
    drew.products = drew.products.filter((product) => product.access !== "none").reverse();
    drew.roleKeys = ["Subcontractor"];
    assert.deepEqual(diffModels(sample, after), []);
  });

  test("never mutates its inputs", () => {
    const before = buildSampleModel();
    const after = applyEdit(before, perm("/Project Files/Commercial", "ROLE", "Subcontractor", "VIEW"));
    const snapshot = [JSON.stringify(before), JSON.stringify(after)];
    const changes = diffModels(before, after);
    (changes[0].after as { actions: string[] }).actions.push("CONTROL");
    assert.deepEqual([JSON.stringify(before), JSON.stringify(after)], snapshot);
  });
});

describe("registry defaults", () => {
  test("every entity has a descriptor whose domain and group are known", () => {
    for (const entity of ENTITY_ORDER) {
      const descriptor = ENTITY_DESCRIPTORS[entity];
      assert.equal(descriptor.entity, entity);
      assert.ok(ALL_DOMAINS.includes(descriptor.domain));
      assert.ok(GROUP_ORDER.includes(descriptor.group));
    }
    assert.equal(Object.keys(ENTITY_DESCRIPTORS).length, ENTITY_ORDER.length);
    assert.deepEqual(GROUP_ORDER, [
      "Project settings",
      "Companies",
      "Roles",
      "Members",
      "Folder structure",
      "Permissions",
      "Reviews",
      "Submittals",
      "Forms",
      "Assets",
      "Locations",
      "Issues",
      "Takeoff",
      "Integrations",
    ]);
  });

  test("support and reversibility follow the entity table", () => {
    assert.equal(supportOf("folder", "add"), "api");
    assert.equal(supportOf("folder", "remove"), "manual");
    assert.equal(reversibleOf("folder", "add"), false);
    assert.equal(supportOf("permission", "modify"), "api");
    assert.equal(reversibleOf("permission", "remove"), true);
    assert.equal(supportOf("member", "add"), "api");
    // Reviews is create-only through APS (docs/APS-ENDPOINTS.md).
    assert.equal(supportOf("reviewWorkflow", "add"), "api");
    assert.equal(supportOf("reviewWorkflow", "modify"), "manual");
    assert.equal(supportOf("reviewWorkflow", "remove"), "manual");
    assert.equal(reversibleOf("reviewWorkflow", "add"), false);
    assert.equal(reversibleOf("reviewWorkflow", "modify"), false);
    assert.equal(reversibleOf("reviewWorkflow", "remove"), false);
    assert.equal(supportOf("submittalManager", "add"), "needs_validation");
    assert.equal(supportOf("assetCategory", "add"), "needs_validation");
    assert.equal(supportOf("location", "add"), "needs_validation");
    for (const entity of ["project", "company", "role", "submittalItemType", "formTemplate", "issueType", "dataSchema"] as const) {
      assert.equal(supportOf(entity, "add"), "manual", entity);
      assert.equal(reversibleOf(entity, "modify"), false, entity);
    }
  });

  test("permission risk: high for CONTROL gained, a GROUP subject or VIEW lost", () => {
    const row = (subjectType: SubjectType, actions: string[]) => ({ subjectType, actions, inheritedActions: [] });
    const modify = (before: unknown, after: unknown) => riskOf({ entity: "permission", op: "modify", before, after });
    assert.equal(modify(row("ROLE", ["VIEW", "COLLABORATE"]), row("ROLE", ["VIEW", "COLLABORATE", "DOWNLOAD"])), "medium");
    assert.equal(modify(row("ROLE", ["VIEW"]), row("ROLE", ["VIEW", "CONTROL"])), "high");
    assert.equal(modify(row("GROUP", ["VIEW", "COLLABORATE"]), row("GROUP", ["VIEW", "COLLABORATE", "DOWNLOAD"])), "high");
    assert.equal(riskOf({ entity: "permission", op: "remove", before: row("ROLE", ["VIEW", "COLLABORATE"]), after: null }), "high");
    assert.equal(riskOf({ entity: "folder", op: "remove", before: {}, after: null }), "high");
    assert.equal(riskOf({ entity: "folder", op: "add", before: null, after: {} }), "low");
  });
});

describe("groupChanges", () => {
  test("groups in display order, keeping change order inside a group", () => {
    const sample = buildSampleModel();
    const after = applyEdits(sample, [
      { type: "remove_review_workflow", name: "Design Review" },
      perm("/Project Files/Trade Partners", "ROLE", "Subcontractor", "EDIT"),
      perm("/Project Files/01 Shared", "GROUP", "Everyone", "VIEW"),
      { type: "add_folder", parentPath: "/Project Files", name: "05 Closeout" },
    ]);
    const changes = diffModels(sample, after);
    const groups = groupChanges([...changes].reverse());
    assert.deepEqual(groups.map((group) => group.group), ["Folder structure", "Permissions", "Reviews"]);
    const permissions = groups[1].changes.map((change) => change.key);
    assert.deepEqual(permissions, changes.filter((change) => change.group === "Permissions").map((change) => change.key).reverse());
    assert.deepEqual(groupChanges([]), []);
  });

  test("unknown groups go last", () => {
    const sample = buildSampleModel();
    const changes = diffModels(sample, applyEdit(sample, { type: "add_role", name: "Commissioning Agent" }));
    const odd = { ...changes[0], group: "Something else" };
    assert.deepEqual(groupChanges([odd, changes[0]]).map((group) => group.group), ["Roles", "Something else"]);
  });
});

test("recomputeInheritance output does not change the diff", () => {
  const sample = buildSampleModel();
  assert.deepEqual(diffModels(sample, recomputeInheritance(sample)), []);
});
