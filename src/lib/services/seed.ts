import "server-only";

import { LIBRARY_PERSONAS, TEST_LIBRARY } from "../engine/library";
import { normalizeKey } from "../model/keys";
import { ALL_DOMAINS } from "../model/model";
import type { Edit, ReviewStep, ReviewWorkflow, Sandbox, SubjectType, TestSuite } from "../model/types";
import {
  createDemoSource,
  DEMO_PROJECT_GROUPS,
  DEMO_TAKEOFF_PILOT_NAME,
  DEMO_TEMPLATE_NAMES,
  DEMO_PILOT_NAMES,
  demoProjectIdByName,
  resetDemoHub,
} from "../sources/demo";
import type { HubSource } from "../sources/types";
import { bumpSequence, countDocs, deleteWorkspace, getDoc, putDoc } from "../store";
import { recordAudit } from "./audit";
import type { Actor, ServiceContext } from "./context";
import { executeWave, isDeploymentRunning, listDeployments, planDeployment } from "./deployments";
import { createPackage, decidePackage, submitPackage } from "./packages";
import { savePersona } from "./personas";
import { applySandboxEdits, createSandbox, requireSandbox } from "./sandboxes";
import { getSettings } from "./settings";
import { captureSnapshot, dateStamp } from "./snapshots";
import { addTestFromLibrary, runTestSuite } from "./tests";

/**
 * The seeded demo story (docs/ARCHITECTURE.md › Seeded demo story).
 *
 * Everything is built through the real services against the demo hub, so each
 * record is what Change Lab itself would have produced: the package's hash is
 * a real hash, DEP-0007's results are real deploy → read-back → verify
 * outcomes (Cedar Ridge Elementary's exception is the demo hub genuinely
 * lacking the folder), and the failing Q4 run is the test library genuinely
 * failing. The services run on a staged clock over the previous two weeks, so
 * snapshots, runs, the audit trail and the release history read like a real
 * fortnight of standards work.
 */

const SEED_DOC_ID = "seed";
const SEED_VERSION = 1;

export const SEEDED_PACKAGE_ID = "CP-0024";
export const SEEDED_DEPLOYMENT_ID = "DEP-0007";
export const SEEDED_SANDBOX_NAME = "2027 Standard Project Permissions";
export const SEEDED_Q4_SANDBOX_NAME = "Q4 Review workflow refresh";

/** Fictional people of Northwind Builders who appear in the seeded history. */
export const SEED_ACTORS = {
  standardsLead: { id: "demo-standards-lead", name: "Avery Lindqvist", email: "avery.lindqvist@northwind.example" },
  approver: { id: "demo-ops-director", name: "Marcus Okafor", email: "marcus.okafor@northwind.example" },
  secondApprover: { id: "demo-it-governance", name: "Selma Tanaka", email: "selma.tanaka@northwind.example" },
  documentController: { id: "demo-document-controller", name: "Priya Castillo", email: "priya.castillo@northwind.example" },
} satisfies Record<string, Actor>;

type SeedRecord = {
  id: typeof SEED_DOC_ID;
  version: number;
  seededAt: string;
  packageId: string;
  deploymentId: string;
};

declare global {
  // eslint-disable-next-line no-var
  var __changeLabDemoSeeding: Promise<void> | undefined;
}

// ---------------------------------------------------------------------------
// Staged clock
// ---------------------------------------------------------------------------

/** Small deterministic PRNG (mulberry32), so every seed has the same rhythm. */
function prng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * A clock that starts 14 days before `today`, ticks a few seconds on every
 * read (so a wave of twenty projects takes a believable half hour) and can be
 * moved forward to a given day and time. It never runs backwards.
 */
function stagedClock(today: Date): { now: () => Date; at: (day: number, hour: number, minute?: number) => void } {
  const origin = Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate() - 14);
  const random = prng(2027);
  let t = origin + 8 * 3600_000;
  return {
    now: () => {
      t += 2000 + Math.floor(random() * 7000);
      return new Date(t);
    },
    at: (day, hour, minute = 0) => {
      const target = origin + day * 86_400_000 + hour * 3600_000 + minute * 60_000;
      if (target > t) t = target;
    },
  };
}

// ---------------------------------------------------------------------------
// Edits
// ---------------------------------------------------------------------------

function grant(
  folderPath: string,
  subjectType: SubjectType,
  subjectName: string,
  level: Extract<Edit, { type: "set_permission" }>["level"],
): Edit {
  return { type: "set_permission", folderPath, subjectType, subjectKey: normalizeKey(subjectName), subjectName, level };
}

function roleCandidates(...names: string[]): ReviewStep["candidates"] {
  return { roles: names.map(normalizeKey), users: [], companies: [] };
}

function workflow(sandbox: Sandbox, name: string): ReviewWorkflow {
  const found = sandbox.working.reviews.workflows.find((item) => item.key === normalizeKey(name));
  if (!found) throw new Error(`The seed expects review workflow "${name}" in sandbox "${sandbox.name}".`);
  return structuredClone(found);
}

/**
 * Drawing Approval in the Q4 refresh: a longer architect review and an owner
 * sign-off step. Reviews workflows cannot be edited through APS, so this is a
 * manual change — kept out of CP-0024, which only carries API-writable changes.
 */
function drawingApprovalQ4(sandbox: Sandbox): ReviewWorkflow {
  const next = workflow(sandbox, "Drawing Approval");
  const first = next.steps.find((step) => step.order === 1);
  if (first) first.durationDays = 7;
  const approver = next.steps.find((step) => step.type === "APPROVER");
  next.steps = [
    ...next.steps.filter((step) => step.order < 3),
    {
      order: 3,
      name: "Owner sign-off",
      type: "APPROVER",
      durationDays: 5,
      candidates: roleCandidates("Owner Representative"),
      options: approver?.options ? structuredClone(approver.options) : undefined,
    },
  ];
  return next;
}

/** Design Review in the Q4 refresh: the Owner Approval step dropped (which the test library catches). */
function designReviewQ4(sandbox: Sandbox): ReviewWorkflow {
  const next = workflow(sandbox, "Design Review");
  next.description = "Q4 refresh: consultant review only; owner sign-off handled outside the workflow.";
  next.steps = next.steps
    .filter((step) => normalizeKey(step.name) !== normalizeKey("Owner Approval"))
    .map((step, index) => ({ ...step, order: index + 1 }));
  return next;
}

function submittalReviewQ4(sandbox: Sandbox): ReviewWorkflow {
  const next = workflow(sandbox, "Submittal Package Review");
  for (const step of next.steps) if (step.durationDays === 10) step.durationDays = 7;
  return next;
}

// ---------------------------------------------------------------------------
// The story
// ---------------------------------------------------------------------------

async function seedStory(today: Date): Promise<void> {
  const clock = stagedClock(today);
  // A demo source on the staged clock too, so captures and project updates
  // carry the same historic times as the records around them.
  const source: HubSource = createDemoSource({ now: clock.now });
  const as = (actor: Actor): ServiceContext => ({ workspace: "demo", actor, source, now: clock.now });
  const lead = as(SEED_ACTORS.standardsLead);
  const controller = as(SEED_ACTORS.documentController);

  const templateId = demoProjectIdByName(DEMO_TEMPLATE_NAMES.standard);
  const projects = await source.listProjects({ includeTemplates: true });
  const projectNames = Object.fromEntries(projects.map((project) => [project.id, project.name]));

  // Day 0 — personas, the test library, the production baseline.
  clock.at(0, 9, 5);
  for (const persona of LIBRARY_PERSONAS) savePersona(lead, persona);
  clock.at(0, 9, 40);
  for (const template of TEST_LIBRARY) addTestFromLibrary(lead, template.key);
  clock.at(0, 11, 15);
  const baseline = await captureSnapshot(lead, {
    projectId: templateId,
    domains: ALL_DOMAINS,
    kind: "baseline",
    pinned: true,
    label: `Production baseline ${dateStamp(lead)}`,
  });

  // Days 1–2 — the 2027 standard, built edit by edit.
  clock.at(1, 10, 0);
  const standard = await createSandbox(lead, {
    name: SEEDED_SANDBOX_NAME,
    description:
      "Permission changes for the 2027 project standard: architects edit coordination models, subcontractors " +
      "stop downloading commercial documents, estimators lose edit on Commercial, submittals move to document " +
      "control, and a closeout folder.",
    kind: "model",
    domains: ALL_DOMAINS,
    source: { kind: "baseline", snapshotId: baseline.id },
  });
  const standardEdits: Array<[number, number, number, () => Edit[]]> = [
    [1, 10, 20, () => [grant("/Project Files/Design Coordination", "ROLE", "Architect", "EDIT")]],
    [1, 10, 45, () => [grant("/Project Files/Commercial", "ROLE", "Subcontractor", "VIEW")]],
    [1, 14, 10, () => [grant("/Project Files/Commercial", "ROLE", "Estimator", "VIEW_DOWNLOAD_UPLOAD")]],
    [
      2,
      9,
      30,
      () => [
        {
          type: "set_submittal_managers",
          mappings: [
            {
              key: `ROLE|${normalizeKey("Document Controller")}`,
              subjectType: "ROLE",
              subjectKey: normalizeKey("Document Controller"),
              subjectName: "Document Controller",
            },
          ],
        },
      ],
    ],
    // Already MANAGE in the 2026 standard: kept, and recorded, but no change.
    [2, 9, 50, () => [grant("/Project Files/Design Coordination", "ROLE", "BIM Manager", "MANAGE")]],
    [2, 10, 15, () => [{ type: "add_folder", parentPath: "/Project Files", name: "05 Closeout" }]],
    [2, 10, 20, () => [grant("/Project Files/05 Closeout", "ROLE", "Document Controller", "MANAGE")]],
    [2, 10, 25, () => [grant("/Project Files/05 Closeout", "GROUP", "Everyone", "VIEW_DOWNLOAD")]],
  ];
  for (const [day, hour, minute, edits] of standardEdits) {
    clock.at(day, hour, minute);
    applySandboxEdits(lead, standard.id, edits());
  }

  // Day 3 — a passing run, then CP-0024.
  clock.at(3, 11, 0);
  const standardRun = await runTestSuite(lead, { target: { kind: "sandbox", id: standard.id } });
  const validationSuites: TestSuite[] = ["permissions", "structure", "governance", "workflow"];
  const validationTestIds = standardRun.results
    .filter((result) => result.status === "pass" && validationSuites.includes(result.suite))
    .map((result) => result.testId);
  bumpSequence("demo", "package", 24);
  clock.at(3, 13, 30);
  const draft = createPackage(lead, {
    sandboxId: standard.id,
    title: SEEDED_SANDBOX_NAME,
    description:
      "Rolls the 2027 permission standard out to every production project on the 2026 template. Pilot first, " +
      "then Wave 1, then the enterprise rollout, with read-back verification after every project.",
    validationTestIds,
    deploymentTargets: [...DEMO_PROJECT_GROUPS.pilots, ...DEMO_PROJECT_GROUPS.wave1, ...DEMO_PROJECT_GROUPS.enterprise],
  });
  clock.at(3, 15, 0);
  submitPackage(lead, draft.id);

  // Day 4 — approval by people other than the author.
  clock.at(4, 10, 30);
  const required = Math.max(1, getSettings(lead).requiredApprovals);
  const approvers = [SEED_ACTORS.approver, SEED_ACTORS.secondApprover, SEED_ACTORS.documentController].slice(0, required);
  for (const [index, approver] of approvers.entries()) {
    clock.at(4, 10 + index, 30);
    decidePackage(as(approver), draft.id, {
      decision: "approved",
      comment:
        index === 0
          ? "Reviewed the permission matrix and the submittal manager move with the design leads. Pilot first."
          : "Governance review complete.",
    });
  }

  // Day 5 — DEP-0007 planned; the sandbox wave.
  bumpSequence("demo", "deployment", 7);
  clock.at(5, 9, 0);
  const deployment = planDeployment(lead, {
    packageId: draft.id,
    waves: [
      { name: "Pilot projects", kind: "pilot", projectIds: DEMO_PROJECT_GROUPS.pilots },
      { name: "Wave 1", kind: "wave", projectIds: DEMO_PROJECT_GROUPS.wave1 },
      { name: "Enterprise rollout", kind: "enterprise", projectIds: DEMO_PROJECT_GROUPS.enterprise },
    ],
    // Pause at the first wave with any open exception: the policy the story shows.
    policy: { maxExceptionsPerWave: 0, haltOnFailure: true, requireManualPromotion: true },
    projectNames,
  });
  clock.at(5, 9, 30);
  await executeWave(lead, deployment.id, 0);

  // Day 6 — the pilots.
  clock.at(6, 10, 0);
  await executeWave(lead, deployment.id, 1);

  // Days 7–8 — the Q4 review workflow sandbox, by the document controller.
  clock.at(7, 9, 15);
  const q4 = await createSandbox(controller, {
    name: SEEDED_Q4_SANDBOX_NAME,
    description:
      "Streamlines review workflows for Q4: shorter submittal reviews, an owner sign-off on drawings and a lighter Design Review.",
    kind: "model",
    domains: ALL_DOMAINS,
    source: { kind: "baseline", snapshotId: baseline.id },
  });
  clock.at(7, 9, 40);
  applySandboxEdits(controller, q4.id, [{ type: "upsert_review_workflow", workflow: submittalReviewQ4(requireSandbox(controller, q4.id)) }]);
  clock.at(7, 10, 10);
  applySandboxEdits(controller, q4.id, [{ type: "upsert_review_workflow", workflow: drawingApprovalQ4(requireSandbox(controller, q4.id)) }]);
  clock.at(7, 11, 5);
  applySandboxEdits(controller, q4.id, [{ type: "upsert_review_workflow", workflow: designReviewQ4(requireSandbox(controller, q4.id)) }]);
  clock.at(8, 14, 20);
  applySandboxEdits(controller, q4.id, [grant("/Project Files/Trade Partners", "ROLE", "Subcontractor", "VIEW_DOWNLOAD")]);

  // Day 9 — Wave 1: 19 verified, Cedar Ridge Elementary an exception, paused at the gate.
  clock.at(9, 13, 0);
  await executeWave(lead, deployment.id, 2);

  // Day 10 — the Q4 sandbox's run catches two regressions.
  clock.at(10, 10, 0);
  await runTestSuite(controller, { target: { kind: "sandbox", id: q4.id } });

  // Day 11 — the Classifications scenario: legacy schema passes, the new one breaks a dashboard.
  clock.at(11, 14, 0);
  const legacy = await captureSnapshot(lead, {
    projectId: demoProjectIdByName(DEMO_PILOT_NAMES[0]),
    domains: ["takeoff"],
    kind: "capture",
    label: "Legacy classification configuration",
  });
  clock.at(11, 14, 20);
  const next = await captureSnapshot(lead, {
    projectId: demoProjectIdByName(DEMO_TAKEOFF_PILOT_NAME),
    domains: ["takeoff"],
    kind: "capture",
    label: "New classification configuration",
  });
  clock.at(11, 14, 35);
  await runTestSuite(lead, { target: { kind: "snapshot", id: legacy.id }, suites: ["integration"] });
  clock.at(11, 14, 50);
  await runTestSuite(lead, { target: { kind: "snapshot", id: next.id }, suites: ["integration"] });

  putDoc<SeedRecord>("demo", "settings", {
    id: SEED_DOC_ID,
    version: SEED_VERSION,
    seededAt: today.toISOString(),
    packageId: draft.id,
    deploymentId: deployment.id,
  });
}

/** Change Lab records that would collide with the story (names, CP/DEP numbers). */
function hasChangeLabRecords(): boolean {
  return (["persona", "test", "sandbox", "package", "deployment", "snapshot"] as const).some(
    (kind) => countDocs("demo", kind) > 0,
  );
}

function wipeDemo(): void {
  deleteWorkspace("demo");
  resetDemoHub();
}

async function seedOnce(today: Date): Promise<void> {
  // Records without the seed marker are a half-finished seed (or predate it):
  // start from a clean hub so the story's names and numbers are free.
  if (hasChangeLabRecords()) wipeDemo();
  try {
    await seedStory(today);
  } catch (error) {
    console.error("Seeding the demo workspace failed:", error);
    wipeDemo();
    throw error;
  }
}

/** Idempotent: seeds the demo workspace's Change Lab story once (see docs/ARCHITECTURE.md › Seeded demo story). */
export async function ensureDemoSeeded(ctx: ServiceContext): Promise<void> {
  if (ctx.workspace !== "demo") return;
  if (getDoc<SeedRecord>("demo", "settings", SEED_DOC_ID)) return;
  // Parallel first requests share one seed.
  if (globalThis.__changeLabDemoSeeding) return globalThis.__changeLabDemoSeeding;
  const today = ctx.now ? ctx.now() : new Date();
  const run = seedOnce(today).finally(() => {
    globalThis.__changeLabDemoSeeding = undefined;
  });
  globalThis.__changeLabDemoSeeding = run;
  return run;
}

/** Wipes the demo workspace (hub + records) and seeds it again. */
export async function resetDemoWorkspace(ctx: ServiceContext): Promise<void> {
  if (ctx.workspace !== "demo") throw new Error("Only the demo workspace can be reset.");
  if (globalThis.__changeLabDemoSeeding) {
    try {
      await globalThis.__changeLabDemoSeeding;
    } catch {
      // A failed seed has already wiped the workspace.
    }
  }
  const running = listDeployments(ctx).find((deployment) => isDeploymentRunning(ctx, deployment.id));
  if (running) throw new Error(`A wave of ${running.id} is running. Wait for it to finish before resetting the demo.`);

  wipeDemo();
  await ensureDemoSeeded(ctx);
  recordAudit(ctx, {
    action: "settings.reset_demo",
    entityType: "settings",
    entityId: SEED_DOC_ID,
    summary: `Reset the demo workspace and reseeded the Change Lab story`,
  });
}
