import "server-only";

import type { PickerPreset, PickerProject } from "@/components/release/ProjectPicker";
import type { PersonaImpact } from "@/components/release/PackageFields";
import type { Change, ChangePackage, RegressionTest, Sandbox, TestRun } from "@/lib/model/types";
import type { ServiceContext } from "@/lib/services/context";
import { listPackages } from "@/lib/services/packages";
import { compareAccess, listPersonas } from "@/lib/services/personas";
import { sandboxChanges } from "@/lib/services/sandboxes";
import { getTestRun, listTests } from "@/lib/services/tests";
import type { ProjectSummary } from "@/lib/sources/types";

/**
 * Everything the package form (new and edit draft) needs, read once on the
 * server. Kept out of the page files so both pages build the defaults the
 * same way.
 */

export type PackageFormData = {
  changes: Change[];
  tests: RegressionTest[];
  lastRun: TestRun | null;
  /** Enabled tests that passed in the sandbox's latest run. */
  passedTestIds: string[];
  projects: PickerProject[];
  presets: PickerPreset[];
  personas: PersonaImpact[];
  /** Personas whose folder access the sandbox changes. */
  affectedPersonaIds: string[];
  /** Set when the hub's project list could not be read. */
  projectsError?: string;
};

function pickerProject(project: ProjectSummary): PickerProject {
  return {
    id: project.id,
    name: project.name,
    type: project.type,
    status: project.status,
    classification: project.classification,
    platform: project.platform,
  };
}

export async function loadPackageFormData(
  ctx: ServiceContext,
  sandbox: Sandbox,
  options: { excludePackageId?: string } = {},
): Promise<PackageFormData> {
  const changes = sandboxChanges(ctx, sandbox.id);
  const tests = listTests(ctx);
  const lastRun = sandbox.lastTestRunId ? getTestRun(ctx, sandbox.lastTestRunId) : null;
  const enabled = new Set(tests.filter((test) => test.enabled).map((test) => test.id));
  const passedTestIds = (lastRun?.results ?? [])
    .filter((result) => result.status === "pass" && enabled.has(result.testId))
    .map((result) => result.testId);

  let projects: PickerProject[] = [];
  let projectsError: string | undefined;
  try {
    const listed = await ctx.source.listProjects({ includeTemplates: false });
    projects = listed.filter((project) => !project.isSandbox).map(pickerProject);
  } catch (error) {
    projectsError = error instanceof Error ? error.message : String(error);
  }

  const presets: PickerPreset[] = [];
  const production = projects
    .filter((project) => (project.classification ?? "production") === "production" && (project.status ?? "active") === "active")
    .map((project) => project.id);
  if (production.length > 0) {
    presets.push({
      label: "All active production projects",
      ids: production,
      hint: "Every active, non-template, non-sandbox project the hub lists.",
    });
  }
  const earlier = listPackages(ctx).find(
    (pkg: ChangePackage) => pkg.id !== options.excludePackageId && pkg.deploymentTargets.length > 0,
  );
  if (earlier) {
    presets.push({
      label: `Same targets as ${earlier.id}`,
      ids: earlier.deploymentTargets,
      hint: `The deployment targets of ${earlier.id} "${earlier.title}".`,
    });
  }

  const personas: PersonaImpact[] = listPersonas(ctx).map((persona) => {
    try {
      return { persona, deltas: compareAccess(ctx, { personaId: persona.id, sandboxId: sandbox.id }) };
    } catch (error) {
      return { persona, deltas: null, error: error instanceof Error ? error.message : String(error) };
    }
  });
  const affectedPersonaIds = personas.filter((item) => item.deltas && item.deltas.length > 0).map((item) => item.persona.id);

  return { changes, tests, lastRun, passedTestIds, projects, presets, personas, affectedPersonaIds, projectsError };
}
