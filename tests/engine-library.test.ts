import { test } from "node:test";
import assert from "node:assert/strict";

import { describeAssertion, evaluateTest, runTests } from "../src/lib/engine/assertions";
import {
  LIBRARY_PERSONAS,
  TEST_LIBRARY,
  getTemplate,
  instantiateTemplate,
  resolvePersonaRef,
  templatePersonaNames,
} from "../src/lib/engine/library";
import type { ConfigModel, Persona, RegressionTest, TestResult } from "../src/lib/model/types";
import { newClassificationsModel, q4ReviewRefreshModel, standardModel, standardPersonas } from "./fixtures/standard-model";

const NOW = "2026-10-01T09:00:00.000Z";

function libraryTests(personas: Persona[]): RegressionTest[] {
  return TEST_LIBRARY.map((template, index) => {
    const made = instantiateTemplate(template, personas, NOW);
    assert.ok(made.ok, made.ok ? "" : made.error);
    return { id: `test_${String(index + 1).padStart(2, "0")}`, ...made.test };
  });
}

function failures(model: ConfigModel): TestResult[] {
  const personas = standardPersonas();
  return runTests(libraryTests(personas), model, personas).results.filter((result) => result.status !== "pass");
}

test("library has ~20 templates with unique, stable keys across every suite", () => {
  assert.ok(TEST_LIBRARY.length >= 18 && TEST_LIBRARY.length <= 26, `${TEST_LIBRARY.length} templates`);
  const keys = TEST_LIBRARY.map((template) => template.key);
  assert.equal(new Set(keys).size, keys.length);
  for (const key of keys) assert.match(key, /^(perm|struct|gov|wf|int)\.[a-z0-9-]+$/);
  assert.deepEqual(
    [...new Set(TEST_LIBRARY.map((template) => template.suite))].sort(),
    ["governance", "integration", "permissions", "structure", "workflow"],
  );
  assert.ok(getTemplate("perm.owner-never-commercial"));
  assert.equal(getTemplate("nope"), null);
});

test("templates reference only the four library personas, by name", () => {
  const names = new Set(LIBRARY_PERSONAS.map((persona) => persona.name));
  assert.deepEqual([...names].sort(), ["Architect", "Owner Viewer", "Project Manager", "Subcontractor PM"]);
  for (const template of TEST_LIBRARY) {
    for (const name of templatePersonaNames(template)) assert.ok(names.has(name), `${template.key} → ${name}`);
  }
});

test("instantiateTemplate resolves persona names to ids (normalised)", () => {
  const personas = standardPersonas().map((persona) => ({ ...persona, name: persona.name.toUpperCase() }));
  const made = instantiateTemplate(getTemplate("perm.sub-upload-trade-partners")!, personas, NOW);
  assert.ok(made.ok);
  assert.equal(made.test.libraryKey, "perm.sub-upload-trade-partners");
  assert.equal(made.test.enabled, true);
  assert.equal(made.test.createdAt, NOW);
  assert.equal(made.test.updatedAt, NOW);
  assert.equal(made.test.assertion.kind, "folder_access");
  assert.equal("personaId" in made.test.assertion && made.test.assertion.personaId, "persona_subcontractor_pm");
  // The template itself is untouched.
  const template = getTemplate("perm.sub-upload-trade-partners")!;
  assert.equal("personaId" in template.assertion && template.assertion.personaId, "persona:Subcontractor PM");
});

test("instantiateTemplate fails clearly when the persona is missing", () => {
  const personas = standardPersonas().filter((persona) => persona.name !== "Owner Viewer");
  const made = instantiateTemplate(getTemplate("perm.owner-never-commercial")!, personas, NOW);
  assert.equal(made.ok, false);
  assert.match(made.ok ? "" : made.error, /needs a persona named "Owner Viewer"/);
  // Model-only templates need no persona at all.
  assert.ok(instantiateTemplate(getTemplate("struct.required-folders")!, [], NOW).ok);
});

test("resolvePersonaRef accepts ids and persona:<Name> references", () => {
  const personas = standardPersonas();
  assert.equal(resolvePersonaRef("persona_architect", personas)?.name, "Architect");
  assert.equal(resolvePersonaRef("persona: architect ".trimEnd(), personas)?.name, "Architect");
  assert.equal(resolvePersonaRef("persona:Nobody", personas), null);
  assert.equal(resolvePersonaRef("persona_nobody", personas), null);
});

test("GUARDRAIL: every library template passes on the 2026 Standard Project Template", () => {
  const personas = standardPersonas();
  const { results, summary } = runTests(libraryTests(personas), standardModel(), personas);
  const red = results.filter((result) => result.status !== "pass");
  assert.deepEqual(
    red.map((result) => `${result.testName}: ${result.status} — ${result.message}`),
    [],
  );
  assert.equal(summary.passed, TEST_LIBRARY.length);
});

test("templates evaluate even before instantiation (persona:<Name> references)", () => {
  const personas = standardPersonas();
  for (const template of TEST_LIBRARY) {
    const result = evaluateTest(
      { id: template.key, ...template, enabled: true, createdAt: NOW, updatedAt: NOW },
      standardModel(),
      personas,
    );
    assert.equal(result.status, "pass", `${template.key}: ${result.message}`);
  }
});

test("new Classifications schema (Riverside Takeoff Pilot) fails exactly the two classification templates", () => {
  const red = failures(newClassificationsModel());
  assert.deepEqual(
    red.map((result) => [result.testName, result.status, result.message]),
    [
      ["ExecutiveTakeoff.pbix expects takeoff_items.classification1_id", "fail", "ExecutiveTakeoff.pbix expects classification1_id"],
      ["Classification system \"UniFormat 2010\" exists", "fail", "Classification system \"UniFormat 2010\" is missing"],
    ],
  );
  const executive = red[0];
  assert.equal(executive.expected, "takeoff_items.classification1_id");
  assert.equal(executive.actual, "Missing: classification1_id");
  assert.ok(executive.evidence?.some((line) => line.includes("classification_id")));
});

test("Q4 Review workflow refresh edits make exactly the two expected tests fail", () => {
  const red = failures(q4ReviewRefreshModel());
  assert.deepEqual(
    red.map((result) => [result.testName, result.message]),
    [
      ["Subcontractor PM can upload to /Project Files/Trade Partners", "Subcontractor PM cannot upload to /Project Files/Trade Partners"],
      ["Design Review contains Owner Approval", "Design Review workflow no longer contains Owner Approval"],
    ],
  );
  const upload = red[0];
  assert.equal(upload.expected, "At least View + Download + Upload");
  assert.equal(upload.actual, "View + Download");
  assert.deepEqual(upload.evidence, ["ROLE Subcontractor: View + Download on /Project Files/Trade Partners"]);
});

test("each Q4 edit alone fails only its own test", () => {
  const personas = standardPersonas();
  const tests = libraryTests(personas);
  const onlyPermission = standardModel();
  const row = onlyPermission.permissions.find((item) => item.key === "/project files/trade partners|ROLE|subcontractor")!;
  row.actions = ["VIEW", "DOWNLOAD", "COLLABORATE"];
  assert.deepEqual(
    runTests(tests, onlyPermission, personas).results.filter((r) => r.status !== "pass").map((r) => r.testName),
    ["Subcontractor PM can upload to /Project Files/Trade Partners"],
  );
});

test("describeAssertion reads naturally for every template", () => {
  const personas = standardPersonas();
  const lines = new Map(TEST_LIBRARY.map((template) => [template.key, describeAssertion(template.assertion, personas)]));
  for (const [key, line] of lines) {
    assert.ok(line.length > 10, key);
    assert.doesNotMatch(line, /persona:|undefined|\[object/, key);
  }
  assert.equal(lines.get("perm.owner-never-commercial"), "Owner Viewer must have no access to /Project Files/Commercial");
  assert.equal(lines.get("int.executive-takeoff-classification"), "ExecutiveTakeoff.pbix expects takeoff_items.classification1_id");
});
