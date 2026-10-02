import type { Metadata } from "next";
import { ActionForm } from "@/components/ConfirmAction";
import { WorkspaceGate } from "@/components/Gate";
import { KIND_META, suitePagePath } from "@/components/test/assertion-form";
import { SUITE_HINTS, SUITE_LABELS } from "@/components/status";
import { Callout, Card, Chip, Code, LinkButton, PageHeader, Pill, StatusPill, TextLink, plural } from "@/components/ui";
import { describeAssertion } from "@/lib/engine/assertions";
import { templatePersonaNames } from "@/lib/engine/library";
import { getRequestContext } from "@/lib/context";
import { normalizeKey } from "@/lib/model/keys";
import { listPersonas } from "@/lib/services/personas";
import { TEST_SUITES, listLibrary } from "@/lib/services/tests";
import { addAllLibraryTestsAction, addLibraryTestAction } from "../actions";

export const metadata: Metadata = { title: "Test library" };

export default async function TestLibraryPage() {
  const { ctx, configProblems } = await getRequestContext();
  if (!ctx) return <WorkspaceGate configProblems={configProblems} />;

  const library = listLibrary(ctx);
  const personas = listPersonas(ctx);
  const personaKeys = new Set(personas.map((persona) => normalizeKey(persona.name)));
  const added = library.filter((entry) => entry.testId).length;
  const pending = library.length - added;
  const missingPersonas = [
    ...new Set(
      library.flatMap((entry) => templatePersonaNames(entry.template)).filter((name) => !personaKeys.has(normalizeKey(name))),
    ),
  ];

  return (
    <>
      <PageHeader
        title="Test library"
        subtitle="Ready-made tests for the rules most hubs share. Add one and it becomes your test — edit it, disable it, or run it like any other."
        meta={
          <>
            <Pill>{plural(library.length, "template")}</Pill>
            <Pill tone={pending === 0 ? "good" : "default"}>{added} added</Pill>
          </>
        }
        actions={
          pending > 0 ? (
            <ActionForm action={addAllLibraryTestsAction} submitLabel={`Add all ${pending} missing`} pendingLabel="Adding…" variant="primary" />
          ) : (
            <LinkButton href="/tests/regression" variant="primary">
              Run your tests
            </LinkButton>
          )
        }
      />

      <div className="space-y-4">
        <Callout tone="info" title="Personas are referenced by name">
          <p>
            Library tests that evaluate as someone name the persona, e.g. <Code>persona:Owner Viewer</Code>. When you add
            one, Change Lab binds it to your persona with that name (case and spacing don&apos;t matter). From then on the
            test stores the persona&apos;s id, so renaming the persona later doesn&apos;t break it.
          </p>
        </Callout>

        {missingPersonas.length > 0 && (
          <Callout tone="warn" title="Some templates need personas you don't have">
            <p>
              Missing: {missingPersonas.join(", ")}. Those templates can&apos;t be added until a persona with that name exists.{" "}
              <TextLink href="/personas">Create the library personas</TextLink> on the Test personas page.
            </p>
          </Callout>
        )}

        {TEST_SUITES.map((suite) => {
          const entries = library.filter((entry) => entry.template.suite === suite);
          if (entries.length === 0) return null;
          return (
            <Card
              key={suite}
              title={`${SUITE_LABELS[suite]} (${entries.length})`}
              subtitle={SUITE_HINTS[suite]}
              action={<TextLink href={suitePagePath(suite)}>Open {SUITE_LABELS[suite].toLowerCase()} tests</TextLink>}
              flush
            >
              <ul className="divide-y divide-adsk-offwhite">
                {entries.map(({ template, testId }) => {
                  const needs = templatePersonaNames(template);
                  const missing = needs.filter((name) => !personaKeys.has(normalizeKey(name)));
                  return (
                    <li key={template.key} className="flex flex-wrap items-start justify-between gap-3 px-4 py-3">
                      <div className="min-w-0 max-w-3xl flex-1">
                        <p className="text-xs font-medium text-adsk-black">{template.name}</p>
                        <p className="mt-0.5 text-[11px] text-adsk-black">
                          <span aria-hidden="true" className="mr-1 text-adsk-gray">
                            ✓
                          </span>
                          {describeAssertion(template.assertion, personas)}
                        </p>
                        <p className="mt-0.5 text-[11px] text-adsk-gray">{template.description}</p>
                        <div className="mt-1.5 flex flex-wrap items-center gap-1">
                          <StatusPill kind="severity" value={template.severity} />
                          <Chip title={KIND_META[template.assertion.kind]?.hint}>{KIND_META[template.assertion.kind]?.label}</Chip>
                          {needs.map((name) => (
                            <Chip
                              key={name}
                              title={missing.includes(name) ? "No persona with this name in this workspace" : "Bound to your persona with this name"}
                              className={missing.includes(name) ? "border-status-warn bg-status-warn/10" : ""}
                            >
                              persona:{name}
                              {missing.includes(name) ? " — missing" : ""}
                            </Chip>
                          ))}
                          {template.tags.map((tag) => (
                            <Chip key={tag} className="text-adsk-gray">
                              {tag}
                            </Chip>
                          ))}
                        </div>
                      </div>
                      <div className="shrink-0">
                        {testId ? (
                          <div className="flex items-center gap-2">
                            <Pill tone="good">Added</Pill>
                            <TextLink href={`${suitePagePath(template.suite)}#test-${testId}`}>View test</TextLink>
                          </div>
                        ) : (
                          <ActionForm
                            action={addLibraryTestAction}
                            hidden={{ templateKey: template.key }}
                            submitLabel="Add to my tests"
                            pendingLabel="Adding…"
                            size="sm"
                            variant={missing.length ? "secondary" : "primary"}
                          />
                        )}
                      </div>
                    </li>
                  );
                })}
              </ul>
            </Card>
          );
        })}
      </div>
    </>
  );
}
