import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { applyChanges, invertChanges, lookupEntity, precheckChange } from "../src/lib/engine/apply";
import { diffModels } from "../src/lib/engine/diff";
import { applyEdit, applyEdits } from "../src/lib/engine/edits";
import { ENTITY_ORDER, buildChange } from "../src/lib/engine/entities";
import { changeId, folderKey, permissionKey } from "../src/lib/model/keys";
import { normalizeActions } from "../src/lib/model/permissions";
import { ALL_DOMAINS, cloneModel, pickDomains } from "../src/lib/model/model";
import type { ConfigModel, Edit, FolderPermission, Member, PermissionLevel, ReviewWorkflow, SubjectType } from "../src/lib/model/types";
import { buildSampleModel, mulberry32, randomEdit, randomProjectTweak } from "./fixtures/sample-model";

function perm(folderPath: string, subjectType: SubjectType, subjectName: string, level: PermissionLevel): Edit {
  return { type: "set_permission", folderPath, subjectType, subjectKey: subjectName, subjectName, level };
}

/** Explicit + inherited access per row key, order-free. */
function permissionPicture(model: ConfigModel): Array<[string, string, string]> {
  return model.permissions
    .map((row): [string, string, string] => [
      permissionKey(folderKey(row.folderKey), row.subjectType, row.subjectKey),
      normalizeActions(row.actions).join(","),
      normalizeActions(row.inheritedActions).join(","),
    ])
    .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
}

function randomTarget(seed: number): { a: ConfigModel; b: ConfigModel; edits: Edit[] } {
  const rand = mulberry32(seed);
  const a = buildSampleModel();
  let b = a;
  const edits: Edit[] = [];
  const count = 1 + Math.floor(rand() * 15);
  for (let i = 0; i < count; i++) {
    const edit = randomEdit(b, rand, seed * 100 + i);
    edits.push(edit);
    b = applyEdit(b, edit);
  }
  // Project settings have no editor; vary them directly on some seeds.
  if (rand() < 0.4) b = randomProjectTweak(b, rand);
  return { a, b, edits };
}

describe("applyChanges — properties (seeded random edit sequences)", () => {
  const SEEDS = Array.from({ length: 80 }, (_, index) => index + 1);

  test("diffModels(applyChanges(a, diffModels(a, b)), b) is empty", () => {
    let nonEmpty = 0;
    for (const seed of SEEDS) {
      const { a, b, edits } = randomTarget(seed);
      const changes = diffModels(a, b);
      if (changes.length) nonEmpty++;
      const applied = applyChanges(a, changes);
      assert.deepEqual(
        diffModels(applied, b).map((change) => change.label),
        [],
        `seed ${seed}: ${edits.map((edit) => edit.type).join(", ")}`,
      );
      // Inheritance comes out the same as editing the model directly did.
      assert.deepEqual(permissionPicture(applied), permissionPicture(b), `seed ${seed}: inherited access differs`);
    }
    assert.ok(nonEmpty > SEEDS.length * 0.8, "the generator should mostly produce real changes");
  });

  test("the generator reaches every entity kind", () => {
    const seen = new Set<string>();
    for (const seed of SEEDS) for (const change of diffModels(randomTarget(seed).a, randomTarget(seed).b)) seen.add(change.entity);
    const missing = ENTITY_ORDER.filter((entity) => !seen.has(entity));
    assert.deepEqual(missing, []);
  });

  test("applyChanges(applyChanges(a, d), invertChanges(d)) has an empty diff against a", () => {
    for (const seed of SEEDS) {
      const { a, b } = randomTarget(seed);
      const d = diffModels(a, b);
      const restored = applyChanges(applyChanges(a, d), invertChanges(d));
      assert.deepEqual(diffModels(restored, a).map((change) => change.label), [], `seed ${seed}`);
      assert.deepEqual(diffModels(a, restored), [], `seed ${seed}`);
      assert.deepEqual(permissionPicture(restored), permissionPicture(a), `seed ${seed}: inherited access not restored`);
    }
  });

  test("the inverse of a diff relabels like the reverse diff", () => {
    for (const seed of SEEDS.slice(0, 30)) {
      const { a, b } = randomTarget(seed);
      const changes = diffModels(a, b);
      const reverse = diffModels(b, a);
      const byId = new Map(reverse.map((change) => [change.id, change]));
      // With the models for names, every label matches the reverse diff.
      const inverse = invertChanges(changes, [a, b]);
      assert.equal(inverse.length, reverse.length, `seed ${seed}`);
      for (const change of inverse) {
        const twin = byId.get(change.id);
        assert.ok(twin, `seed ${seed}: ${change.label} has no twin`);
        assert.equal(change.op, twin.op);
        assert.deepEqual(change.after, twin.after);
        assert.equal(change.label, twin.label, `seed ${seed}`);
        assert.equal(change.risk, twin.risk, `seed ${seed}: ${change.label}`);
        assert.equal(change.reversible, twin.reversible, `seed ${seed}: ${change.label}`);
      }
      // Without them, entities that carry their own names still match exactly.
      for (const change of invertChanges(changes)) {
        if (["folder", "permission", "role", "company", "submittalManager"].includes(change.entity)) {
          assert.equal(change.label, byId.get(change.id)!.label, `seed ${seed}`);
        }
      }
    }
  });

  test("ids are deterministic across runs of the same seed", () => {
    for (const seed of SEEDS.slice(0, 20)) {
      const first = diffModels(randomTarget(seed).a, randomTarget(seed).b);
      const second = diffModels(randomTarget(seed).a, randomTarget(seed).b);
      assert.deepEqual(first, second);
      for (const change of first) assert.equal(change.id, changeId(change.entity, change.key));
    }
  });
});

describe("applyChanges — behaviour", () => {
  const sample = buildSampleModel();

  test("never mutates the model or the changes", () => {
    const { a, b } = randomTarget(7);
    const changes = diffModels(a, b);
    const snapshot = [JSON.stringify(a), JSON.stringify(changes)];
    const applied = applyChanges(a, changes);
    invertChanges(changes);
    assert.notEqual(applied, a);
    assert.deepEqual([JSON.stringify(a), JSON.stringify(changes)], snapshot);
  });

  test("a modify writes only the changed fields onto the target's entity", () => {
    const sandbox = applyEdit(sample, {
      type: "upsert_review_workflow",
      workflow: (() => {
        const wf = structuredClone(sample.reviews.workflows[0]);
        wf.steps[0].durationDays = 7;
        return wf;
      })(),
    });
    const changes = diffModels(sample, sandbox);
    assert.deepEqual(changes[0].fields?.map((item) => item.field), ["steps"]);

    // A production project that drifted on initiators and carries its own id.
    const production = cloneModel(sample);
    const target = production.reviews.workflows[0];
    target.id = "wf-production-1";
    target.initiators = { roles: ["project manager"], users: [], companies: [] };
    const deployed = applyChanges(production, changes);
    const result = lookupEntity(deployed, "reviewWorkflow", "drawing approval") as ReviewWorkflow;
    assert.equal(result.id, "wf-production-1");
    assert.deepEqual(result.initiators.roles, ["project manager"]);
    assert.equal(result.steps[0].durationDays, 7);
  });

  test("a member modify keeps the target project's user id", () => {
    const sandbox = applyEdit(sample, {
      type: "upsert_member",
      email: "jordan.lee@fabrikam.example",
      name: "Jordan Lee",
      companyKey: "fabrikam architects",
      roleKeys: ["design consultant"],
      products: [{ key: "docs", access: "member" }, { key: "designCollaboration", access: "member" }],
    });
    const production = cloneModel(sample);
    production.members.find((member) => member.email === "jordan.lee@fabrikam.example")!.id = "user-42";
    const deployed = applyChanges(production, diffModels(sample, sandbox));
    const jordan = lookupEntity(deployed, "member", "jordan.lee@fabrikam.example") as Member;
    assert.equal(jordan.id, "user-42");
    assert.deepEqual(jordan.roleKeys, ["design consultant"]);
  });

  test("a modify of an entity the target lacks inserts it", () => {
    const sandbox = applyEdit(sample, perm("/Project Files/Commercial", "ROLE", "Subcontractor", "VIEW"));
    const production = applyEdit(sample, perm("/Project Files/Commercial", "ROLE", "Subcontractor", "NONE"));
    const key = permissionKey(folderKey("/Project Files/Commercial"), "ROLE", "subcontractor");
    assert.equal(lookupEntity(production, "permission", key), null);
    const deployed = applyChanges(production, diffModels(sample, sandbox));
    assert.deepEqual(normalizeActions((lookupEntity(deployed, "permission", key) as FolderPermission).actions), ["VIEW", "COLLABORATE"]);
  });

  test("permission and folder changes recompute inheritance", () => {
    const sandbox = applyEdits(sample, [
      { type: "add_folder", parentPath: "/Project Files", name: "05 Closeout" },
      perm("/Project Files/05 Closeout", "ROLE", "Document Controller", "MANAGE"),
    ]);
    const deployed = applyChanges(sample, diffModels(sample, sandbox));
    const pm = deployed.permissions.find(
      (row) => row.folderKey === folderKey("/Project Files/05 Closeout") && row.subjectKey === "project manager",
    );
    assert.ok(pm, "Project Manager inherits on the new folder");
    assert.deepEqual(pm.actions, []);
    assert.equal(normalizeActions(pm.inheritedActions).length, 7);
  });

  test("removing an explicit grant leaves what the folder inherits", () => {
    const withPm = applyEdit(sample, perm("/Project Files/Commercial", "ROLE", "Project Manager", "EDIT"));
    const key = permissionKey(folderKey("/Project Files/Commercial"), "ROLE", "project manager");
    const [removal] = diffModels(withPm, sample);
    assert.equal(removal.op, "remove");
    const after = applyChanges(withPm, [removal]);
    assert.equal(lookupEntity(after, "permission", key), null, "no explicit grant any more");
    const row = after.permissions.find((item) => item.key === key);
    assert.ok(row, "the inherited row is still reported");
    assert.deepEqual(row.actions, []);
    assert.equal(normalizeActions(row.inheritedActions).length, 7);
  });

  test("changes for domains a diff excluded are left alone", () => {
    const after = applyEdits(sample, [{ type: "add_role", name: "Commissioning Agent" }, { type: "remove_review_workflow", name: "Design Review" }]);
    const applied = applyChanges(sample, diffModels(sample, after, { domains: ["roles"] }));
    assert.ok(applied.roles.some((role) => role.name === "Commissioning Agent"));
    assert.equal(applied.reviews.workflows.length, 2);
  });
});

describe("invertChanges", () => {
  const sample = buildSampleModel();
  const sandbox = applyEdits(sample, [
    { type: "add_folder", parentPath: "/Project Files", name: "05 Closeout" },
    perm("/Project Files/Commercial", "ROLE", "Subcontractor", "VIEW"),
    { type: "remove_review_workflow", name: "Design Review" },
  ]);
  const changes = diffModels(sample, sandbox);
  const inverse = invertChanges(changes);

  test("reverses order, swaps add/remove and before/after, keeps ids", () => {
    assert.deepEqual(inverse.map((change) => change.id), changes.map((change) => change.id).reverse());
    assert.deepEqual(inverse.map((change) => change.op), changes.map((change) => change.op).reverse().map((op) =>
      op === "add" ? "remove" : op === "remove" ? "add" : "modify",
    ));
    for (const [index, change] of inverse.entries()) {
      const original = changes[changes.length - 1 - index];
      assert.deepEqual(change.before, original.after);
      assert.deepEqual(change.after, original.before);
    }
  });

  test("relabels for the inverse op and swaps field diffs", () => {
    const permission = inverse.find((change) => change.entity === "permission")!;
    assert.equal(permission.label, "Subcontractor gains Download on /Project Files/Commercial");
    assert.deepEqual(permission.fields?.[0].after, changes.find((change) => change.entity === "permission")!.fields?.[0].before);
    assert.equal(inverse.find((change) => change.entity === "folder")!.label, "Folder /Project Files/05 Closeout removed");
    assert.equal(inverse.find((change) => change.entity === "reviewWorkflow")!.label, 'Review workflow "Design Review" added');
  });

  test("reversible from the registry; support never stronger than the inverse op allows", () => {
    const folder = inverse.find((change) => change.entity === "folder")!;
    assert.equal(changes.find((change) => change.entity === "folder")!.support, "api");
    assert.equal(folder.support, "manual", "undoing a folder add is a folder removal, which Change Lab never automates");
    assert.equal(folder.reversible, false);
    assert.equal(folder.risk, "high");

    const permission = inverse.find((change) => change.entity === "permission")!;
    assert.equal(permission.support, "api");
    assert.equal(permission.reversible, true);

    const workflow = inverse.find((change) => change.entity === "reviewWorkflow")!;
    assert.equal(changes.find((change) => change.entity === "reviewWorkflow")!.support, "manual");
    assert.equal(workflow.support, "manual", "keeps the original support when it is already the weaker one");
    assert.equal(workflow.reversible, false, "a created workflow can only be deactivated in the Forma UI");
  });

  test("double inversion restores the original changes", () => {
    assert.deepEqual(
      invertChanges(inverse).map(({ id, op, before, after, fields }) => ({ id, op, before, after, fields })),
      changes.map(({ id, op, before, after, fields }) => ({ id, op, before, after, fields })),
    );
  });
});

describe("lookupEntity", () => {
  const sample = buildSampleModel();

  test("finds entities by natural key and returns a copy", () => {
    const architect = lookupEntity(sample, "role", "architect") as { name: string };
    assert.equal(architect.name, "Architect");
    architect.name = "Changed";
    assert.equal(sample.roles.find((role) => role.key === "architect")!.name, "Architect");
    assert.ok(lookupEntity(sample, "folder", folderKey("/Project Files/Commercial")));
    assert.deepEqual(lookupEntity(sample, "submittalSettings", "settings"), sample.submittals.settings);
    assert.deepEqual(lookupEntity(sample, "issueRootCauses", "rootCauses"), sample.issues.rootCauses);
    assert.equal((lookupEntity(sample, "project", "project") as { name: string }).name, "Sample Project");
    assert.equal(lookupEntity(sample, "role", "nobody"), null);
  });

  test("an inheritance-only permission row is not an explicit permission", () => {
    const key = permissionKey(folderKey("/Project Files/Commercial"), "ROLE", "project manager");
    assert.ok(sample.permissions.some((row) => row.key === key && row.actions.length === 0), "fixture has the inherited row");
    assert.equal(lookupEntity(sample, "permission", key), null);
    const explicit = permissionKey(folderKey("/Project Files"), "ROLE", "project manager");
    assert.ok(lookupEntity(sample, "permission", explicit));
  });
});

describe("precheckChange", () => {
  const sample = buildSampleModel();
  const sandbox = applyEdit(sample, perm("/Project Files/Design Coordination", "ROLE", "Architect", "EDIT"));
  const [change] = diffModels(sample, sandbox);

  test("a project without the folder cannot take a permission write there", () => {
    const cedarRidge = applyEdit(sample, { type: "remove_folder", path: "/Project Files/Design Coordination" });
    assert.equal(precheckChange(cedarRidge, change), "Folder /Project Files/Design Coordination does not exist in this project");
    assert.equal(precheckChange(sample, change), null);
  });

  test("unknown roles, companies and users are named", () => {
    const noArchitect = cloneModel(sample);
    noArchitect.roles = noArchitect.roles.filter((role) => role.key !== "architect");
    assert.equal(precheckChange(noArchitect, change), "Role 'Architect' does not exist in this project");

    const companyGrant = buildChange("permission", "add", "k", null, {
      ...sample.permissions[0],
      subjectType: "COMPANY",
      subjectKey: "litware electrical",
      subjectName: "Litware Electrical",
    });
    assert.equal(precheckChange(sample, companyGrant), "Company 'Litware Electrical' does not exist in this project");

    const member = buildChange("member", "add", "x@y.example", null, {
      key: "x@y.example",
      email: "x@y.example",
      name: "X",
      roleKeys: ["ghost"],
      projectAdmin: false,
      products: [],
    });
    assert.equal(precheckChange(sample, member), "Role 'ghost' does not exist in this project");
  });

  test("a domain the project did not capture is reported", () => {
    const noPermissions = pickDomains(sample, ALL_DOMAINS.filter((domain) => domain !== "permissions"));
    assert.equal(precheckChange(noPermissions, change), "Folder permissions not captured in this project");
  });

  test("removals always pass", () => {
    const [removal] = invertChanges(diffModels(sample, applyEdit(sample, { type: "add_role", name: "Temp" })));
    assert.equal(precheckChange(sample, removal), null);
  });
});
