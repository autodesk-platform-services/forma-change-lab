import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { applyChanges, invertChanges } from "../src/lib/engine/apply";
import { diffModels } from "../src/lib/engine/diff";
import { applyEdit, applyEdits } from "../src/lib/engine/edits";
import { changeSatisfied, verifyChanges } from "../src/lib/engine/verify";
import { folderKey, permissionKey } from "../src/lib/model/keys";
import { ALL_DOMAINS, cloneModel, pickDomains } from "../src/lib/model/model";
import type { Edit, PermissionLevel, SubjectType } from "../src/lib/model/types";
import { buildSampleModel, mulberry32, randomEdit, step } from "./fixtures/sample-model";

function perm(folderPath: string, subjectType: SubjectType, subjectName: string, level: PermissionLevel): Edit {
  return { type: "set_permission", folderPath, subjectType, subjectKey: subjectName, subjectName, level };
}

const sample = buildSampleModel();

/** The seeded "2027 Standard Project Permissions" story, in miniature. */
const sandbox = applyEdits(sample, [
  perm("/Project Files/Design Coordination", "ROLE", "Architect", "EDIT"),
  perm("/Project Files/Commercial", "ROLE", "Subcontractor", "VIEW"),
  { type: "add_folder", parentPath: "/Project Files", name: "05 Closeout" },
  perm("/Project Files/05 Closeout", "ROLE", "Document Controller", "MANAGE"),
  {
    type: "upsert_review_workflow",
    workflow: (() => {
      const wf = structuredClone(sample.reviews.workflows.find((item) => item.name === "Drawing Approval")!);
      wf.steps[0].durationDays = 7;
      wf.steps.push(step(3, "Owner sign-off", "APPROVER", ["Owner Representative"], 2));
      return wf;
    })(),
  },
  {
    type: "set_submittal_managers",
    mappings: [{ key: "", subjectType: "ROLE", subjectKey: "document controller", subjectName: "Document Controller" }],
  },
]);
const changes = diffModels(sample, sandbox);

describe("verifyChanges", () => {
  test("every change verifies once applied — one check per change, in input order", () => {
    const deployed = applyChanges(sample, changes);
    const checks = verifyChanges(changes, deployed);
    assert.equal(checks.length, changes.length);
    assert.deepEqual(checks.map((check) => check.changeId), changes.map((change) => change.id));
    assert.deepEqual(checks.map((check) => check.label), changes.map((change) => change.label));
    for (const check of checks) assert.ok(check.ok, `${check.label}: expected ${check.expected}, actual ${check.actual}`);

    const architect = checks.find((check) => check.label === "Architect gains Edit on /Project Files/Design Coordination")!;
    assert.equal(architect.expected, "Edit");
    assert.equal(architect.actual, "Edit");
    const removed = checks.find((check) => check.label === "Submittal manager mapping removed: Project Manager (role)")!;
    assert.deepEqual([removed.expected, removed.actual], ["absent", "absent"]);
  });

  test("nothing verifies against the untouched project, with short human strings", () => {
    const checks = verifyChanges(changes, sample);
    assert.ok(checks.every((check) => !check.ok));
    const byLabel = new Map(checks.map((check) => [check.label, check]));

    const architect = byLabel.get("Architect gains Edit on /Project Files/Design Coordination")!;
    assert.deepEqual([architect.expected, architect.actual], ["Edit", "View + Download"]);
    const subcontractor = byLabel.get("Subcontractor loses Download on /Project Files/Commercial")!;
    assert.deepEqual([subcontractor.expected, subcontractor.actual], ["View", "View + Download"]);
    const folder = byLabel.get("Folder /Project Files/05 Closeout added")!;
    assert.deepEqual([folder.expected, folder.actual], ["present", "absent"]);
    const grant = byLabel.get("Document Controller gains Manage on /Project Files/05 Closeout")!;
    assert.deepEqual([grant.expected, grant.actual], ["Manage", "absent"]);
    const pmMapping = byLabel.get("Submittal manager mapping removed: Project Manager (role)")!;
    assert.deepEqual([pmMapping.expected, pmMapping.actual], ["absent", "present"]);
    const workflow = checks.find((check) => check.label.startsWith("Drawing Approval"))!;
    assert.match(workflow.expected, /3\. Owner sign-off \(Approver; Owner Representative; 2 days\)/);
    assert.doesNotMatch(workflow.actual, /Owner sign-off/);
  });

  test("a remove passes once the explicit grant is gone, even if the folder still inherits", () => {
    const withPm = applyEdit(sample, perm("/Project Files/Commercial", "ROLE", "Project Manager", "EDIT"));
    const removal = diffModels(withPm, sample);
    assert.equal(removal.length, 1);
    assert.equal(removal[0].op, "remove");

    const failed = verifyChanges(removal, withPm)[0];
    assert.deepEqual([failed.ok, failed.expected, failed.actual], [false, "absent", "Edit"]);

    // sample still carries Project Manager's inheritance-only row on Commercial.
    const key = permissionKey(folderKey("/Project Files/Commercial"), "ROLE", "project manager");
    assert.ok(sample.permissions.some((row) => row.key === key && row.actions.length === 0));
    const passed = verifyChanges(removal, sample)[0];
    assert.deepEqual([passed.ok, passed.expected, passed.actual], [true, "absent", "absent"]);
  });

  test("a domain missing from the capture fails as 'not captured'", () => {
    const noPermissions = pickDomains(applyChanges(sample, changes), ALL_DOMAINS.filter((domain) => domain !== "permissions"));
    const checks = verifyChanges(changes, noPermissions);
    for (const [index, change] of changes.entries()) {
      const check = checks[index];
      if (change.domain === "permissions") {
        assert.equal(check.ok, false, change.label);
        assert.equal(check.actual, "not captured");
      } else {
        assert.equal(check.ok, true, change.label);
      }
    }
    // Absence of an uncaptured domain never passes for a remove either.
    const removal = invertChanges(changes).find((change) => change.domain === "permissions" && change.op === "remove")!;
    const check = verifyChanges([removal], noPermissions)[0];
    assert.deepEqual([check.ok, check.expected, check.actual], [false, "absent", "not captured"]);
  });

  test("a modify is verified on the fields it changed, so unrelated drift is not an exception", () => {
    const durationOnly = diffModels(
      sample,
      applyEdit(sample, {
        type: "upsert_review_workflow",
        workflow: (() => {
          const wf = structuredClone(sample.reviews.workflows[0]);
          wf.steps[0].durationDays = 7;
          return wf;
        })(),
      }),
    );
    const drifted = cloneModel(sample);
    drifted.reviews.workflows[0].initiators = { roles: ["project manager"], users: [], companies: [] };
    drifted.reviews.workflows[0].description = "Local variant";
    const deployed = applyChanges(drifted, durationOnly);
    const [check] = verifyChanges(durationOnly, deployed);
    assert.ok(check.ok, `${check.expected} vs ${check.actual}`);

    // …but drift on the changed field itself fails, naming just that field.
    const tampered = cloneModel(deployed);
    tampered.reviews.workflows[0].steps[0].durationDays = 4;
    const [bad] = verifyChanges(durationOnly, tampered);
    assert.equal(bad.ok, false);
    assert.match(bad.expected, /Architect review .*7 days/);
    assert.match(bad.actual, /Architect review .*4 days/);
  });

  test("an add is verified on every compared field", () => {
    const addMember = diffModels(
      applyEdit(sample, { type: "remove_member", email: "jordan.lee@fabrikam.example" }),
      sample,
    );
    assert.equal(addMember[0].op, "add");
    const wrongRole = cloneModel(sample);
    wrongRole.members.find((member) => member.email === "jordan.lee@fabrikam.example")!.roleKeys = ["design consultant"];
    const [check] = verifyChanges(addMember, wrongRole);
    assert.deepEqual([check.ok, check.expected, check.actual], [false, "Architect", "Design Consultant"]);
    assert.ok(verifyChanges(addMember, sample)[0].ok);
  });

  test("comparison is semantic: action order, key case and ids don't matter", () => {
    const deployed = applyChanges(sample, changes);
    for (const row of deployed.permissions) {
      row.actions = [...row.actions].reverse();
      row.subjectId = "id-in-another-project";
    }
    for (const node of deployed.folders) node.id = "urn:other";
    assert.ok(verifyChanges(changes, deployed).every((check) => check.ok));
  });

  test("random sandboxes verify after deployment and fail before it", () => {
    for (let seed = 1; seed <= 40; seed++) {
      const rand = mulberry32(seed);
      let target = sample;
      for (let i = 0; i < 8; i++) target = applyEdit(target, randomEdit(target, rand, seed * 100 + i));
      const diff = diffModels(sample, target);
      const deployed = applyChanges(sample, diff);
      assert.ok(verifyChanges(diff, deployed).every((check) => check.ok), `seed ${seed}`);
      assert.ok(verifyChanges(diff, sample).every((check) => !check.ok), `seed ${seed}: some change verified without applying`);
      // Rolling back verifies too.
      const rollback = invertChanges(diff);
      assert.ok(verifyChanges(rollback, applyChanges(deployed, rollback)).every((check) => check.ok), `seed ${seed}: rollback`);
    }
  });
});

describe("changeSatisfied", () => {
  test("tells a deployment which changes are already in their after state", () => {
    assert.ok(changes.every((change) => !changeSatisfied(change, sample)));
    assert.ok(changes.every((change) => changeSatisfied(change, sandbox)));
  });
});
