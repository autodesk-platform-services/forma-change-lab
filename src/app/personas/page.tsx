import type { Metadata } from "next";
import { ActionForm } from "@/components/ConfirmAction";
import { WorkspaceGate } from "@/components/Gate";
import { PersonaCard, type PersonaAccessSummary } from "@/components/test/PersonaCard";
import { PersonaForm } from "@/components/test/PersonaForm";
import { param, type SearchParams } from "@/components/test/params";
import { productOptions, referenceSnapshot } from "@/components/test/reference";
import type { PersonaDraft } from "@/components/test/types";
import { Callout, Card, EmptyState, LinkButton, PageHeader, Pill, TextLink, plural } from "@/components/ui";
import { LIBRARY_PERSONAS } from "@/lib/engine/library";
import { getRequestContext } from "@/lib/context";
import { canSee, canUpload, includesAll, LEVEL_ACTIONS } from "@/lib/model/permissions";
import { normalizeKey } from "@/lib/model/keys";
import type { Persona, ProductAccessLevel } from "@/lib/model/types";
import { assertionPersonaId, getPersona, listPersonas, simulate } from "@/lib/services/personas";
import { listSnapshots } from "@/lib/services/snapshots";
import { listTests } from "@/lib/services/tests";
import { addLibraryPersonasAction, deletePersonaAction, deriveProductsAction, savePersonaAction } from "./actions";

export const metadata: Metadata = { title: "Test personas" };

function draftFor(persona: Persona | null): PersonaDraft {
  if (!persona) {
    return { name: "", description: "", companyName: "", roleNames: [], email: "", projectAdmin: false, products: {} };
  }
  const products: Record<string, ProductAccessLevel> = {};
  for (const product of persona.products) products[product.key] = product.access;
  return {
    id: persona.id,
    name: persona.name,
    description: persona.description,
    companyName: persona.companyName,
    roleNames: persona.roleNames,
    email: persona.email ?? "",
    projectAdmin: persona.projectAdmin,
    products,
  };
}

export default async function PersonasPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const { ctx, configProblems } = await getRequestContext();
  if (!ctx) return <WorkspaceGate configProblems={configProblems} />;
  const params = await searchParams;
  const edit = param(params, "edit");
  const notice = param(params, "notice");
  const error = param(params, "error");

  const personas = listPersonas(ctx);
  const snapshots = listSnapshots(ctx);
  const reference = referenceSnapshot(ctx, snapshots);
  const tests = listTests(ctx);

  const testCounts = new Map<string, number>();
  for (const test of tests) {
    const id = assertionPersonaId(test.assertion);
    if (id) testCounts.set(id, (testCounts.get(id) ?? 0) + 1);
  }

  // What each persona reaches on the reference model — the same simulation View As runs.
  const summaries = new Map<string, PersonaAccessSummary>();
  if (reference && reference.domains.includes("folders")) {
    for (const persona of personas) {
      try {
        const result = simulate(ctx, { personaId: persona.id, target: { kind: "snapshot", id: reference.id } });
        summaries.set(persona.id, {
          modelLabel: reference.label,
          total: result.files.length,
          visible: result.files.filter((file) => canSee(file.actions)).length,
          upload: result.files.filter((file) => canUpload(file.actions)).length,
          manage: result.files.filter((file) => includesAll(file.actions, LEVEL_ACTIONS.MANAGE)).length,
          warnings: result.warnings,
        });
      } catch {
        // A persona that can't be simulated still gets its card; View As explains why.
      }
    }
  }

  const editing = edit === "new" ? null : edit ? getPersona(ctx, edit) : null;
  const showEditor = edit === "new" || Boolean(editing);
  const missingLibrary = LIBRARY_PERSONAS.filter(
    (template) => !personas.some((persona) => normalizeKey(persona.name) === normalizeKey(template.name)),
  );

  const model = reference?.model ?? null;
  const companies = model && reference?.domains.includes("companies") ? model.companies.map((company) => company.name).sort() : [];
  const roles = model && reference?.domains.includes("roles") ? model.roles.map((role) => role.name).sort() : [];

  return (
    <>
      <PageHeader
        title="Test personas"
        subtitle="Personas stand for kinds of project member. Change Lab calculates what each one can access from configuration alone — permission simulation, not impersonation of anyone's Autodesk account."
        meta={
          <>
            <Pill>{plural(personas.length, "persona")}</Pill>
            {reference && <Pill title="Companies, roles and the access summaries come from this snapshot">Reference: {reference.label}</Pill>}
          </>
        }
        actions={
          <>
            <LinkButton href="/simulate?mode=role">View as role</LinkButton>
            <LinkButton href="/simulate">Permission simulation</LinkButton>
            <LinkButton href="/personas?edit=new#editor" variant="primary">
              New persona
            </LinkButton>
          </>
        }
      />

      <div className="space-y-4">
        {notice && (
          <Callout tone="success" role="status">
            {notice}
          </Callout>
        )}
        {error && (
          <Callout tone="danger" role="alert">
            {error}
          </Callout>
        )}
        {edit && edit !== "new" && !editing && (
          <Callout tone="warn" title="Persona not found">
            There is no persona {edit} in this workspace. Demo and live records never mix.
          </Callout>
        )}

        <Callout tone="info" title="Preview an existing project role">
          <p>
            <TextLink href="/simulate?mode=role">View as role</TextLink> previews captured role grants without creating a persona.
            Choose Superintendent, Project Manager or any role in the project, then select a captured member to include their company,
            other roles, individual grants, administrator status and product access. Tool access remains an estimate because role
            settings and item assignments can differ between members.
          </p>
        </Callout>

        <Callout tone="info" title="Why personas">
          <p>
            Instead of creating dozens of real dummy accounts, define personas: Project Manager (Company: GC, Role:
            Project Manager), Architect, Subcontractor PM (Company: Trade Partner, Role: Subcontractor), Owner Viewer
            (Company: Owner, Role: Executive). Change Lab works out what each persona should be able to access in any
            sandbox or snapshot, and tests assert on it.
          </p>
          <p className="text-adsk-gray">
            Nothing here signs in as anyone. Folder access comes from the captured ROLE, COMPANY, Everyone and
            (with an email) USER grants; tool access is simulated from product access.
          </p>
        </Callout>

        {!reference && (
          <Callout tone="warn" title="No reference model yet">
            Company and role pickers read from a snapshot. <TextLink href="/snapshots">Capture a baseline snapshot</TextLink>{" "}
            first, or type names that match Forma exactly.
          </Callout>
        )}

        {showEditor && (
          <Card
            id="editor"
            title={editing ? `Edit ${editing.name}` : "New persona"}
            subtitle={
              reference
                ? `Companies and roles come from ${reference.label}, the ${reference.kind === "baseline" ? "pinned production baseline" : "newest snapshot"}.`
                : "No snapshot to read companies and roles from yet."
            }
            footer={
              editing ? (
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <p className="max-w-prose">
                    Deleting is refused while a test still evaluates as this persona — change or delete those tests first.
                  </p>
                  <ActionForm
                    action={deletePersonaAction}
                    hidden={{ id: editing.id }}
                    submitLabel="Delete persona"
                    pendingLabel="Deleting…"
                    variant="danger"
                    size="sm"
                  />
                </div>
              ) : undefined
            }
          >
            <PersonaForm
              key={editing?.id ?? "new"}
              draft={draftFor(editing)}
              companies={companies}
              roles={roles}
              products={productOptions()}
              referenceLabel={reference?.label ?? null}
              saveAction={savePersonaAction}
              deriveAction={deriveProductsAction}
              cancelHref="/personas"
            />
          </Card>
        )}

        {missingLibrary.length > 0 && personas.length > 0 && (
          <Callout tone="warn" title="Library personas missing">
            <p>
              Test library templates refer to personas by name. Missing here:{" "}
              {missingLibrary.map((persona) => persona.name).join(", ")}. Library tests that need them can't be added.
            </p>
            <ActionForm action={addLibraryPersonasAction} submitLabel="Create the missing library personas" size="sm" />
          </Callout>
        )}

        {personas.length === 0 ? (
          <EmptyState
            title="No personas yet."
            action={
              <>
                <ActionForm action={addLibraryPersonasAction} submitLabel="Add the four library personas" variant="primary" />
                <LinkButton href="/personas?edit=new#editor">Create one</LinkButton>
              </>
            }
          >
            Start with the four the test library is written against — Project Manager, Architect, Subcontractor PM and
            Owner Viewer — or create your own. Then open Permission simulation to see what each can reach.
          </EmptyState>
        ) : (
          <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
            {personas.map((persona) => (
              <PersonaCard
                key={persona.id}
                persona={persona}
                summary={summaries.get(persona.id) ?? null}
                testCount={testCounts.get(persona.id) ?? 0}
              />
            ))}
          </div>
        )}

        {personas.length > 0 && (
          <p className="text-[11px] text-adsk-gray">
            Next: <TextLink href="/simulate?mode=matrix">compare every persona side by side</TextLink> on a sandbox, or{" "}
            <TextLink href="/tests/regression">write permission tests</TextLink> that assert what a persona must and
            must never reach.
          </p>
        )}
      </div>
    </>
  );
}
