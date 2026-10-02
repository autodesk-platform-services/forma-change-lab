import type { Metadata } from "next";
import { signOut } from "@/app/actions";
import { ConfirmAction } from "@/components/ConfirmAction";
import { SignInRequired } from "@/components/Gate";
import { StickyForm } from "@/components/release/StickyForm";
import { RESET_DEMO_PHRASE } from "@/components/release/params";
import {
  Callout,
  Card,
  Checkbox,
  Code,
  Field,
  Input,
  KeyValue,
  LinkButton,
  Mono,
  PageHeader,
  Pill,
  StatusIcon,
  SupportBadge,
  SupportLegend,
  TBody,
  TD,
  TH,
  THead,
  TR,
  Table,
  Time,
  buttonClass,
} from "@/components/ui";
import { SCOPES } from "@/lib/aps/auth";
import { getRequestContext } from "@/lib/context";
import { ENTITY_DESCRIPTORS, ENTITY_ORDER, reversibleOf, supportOf } from "@/lib/engine/entities";
import { env } from "@/lib/env";
import { ALL_DOMAINS, DOMAINS_NEEDING_USER, DOMAIN_LABELS } from "@/lib/model/model";
import type { Change, ChangeEntity } from "@/lib/model/types";
import { SETTINGS_LIMITS, defaultSettings, getSettings } from "@/lib/services/settings";
import { SUPPORT_NOTES } from "@/lib/sources/live/support";
import { resetDemoAction, saveSettingsAction } from "./actions";

export const metadata: Metadata = { title: "Settings & connection" };

/** What each requested scope is for (mirrors the comment on SCOPES in src/lib/aps/auth.ts). */
const SCOPE_PURPOSE: Record<string, string> = {
  "data:read": "Folders, folder permissions, Reviews, Submittals, Forms, Assets, Locations, Issues",
  "data:write": "Folder permission, Reviews workflow and Submittals settings writes",
  "data:create": "Folder creation",
  "account:read": "Hub Admin reads: projects, users, companies, roles, templates",
  "account:write": "Sandbox project creation, project membership changes",
  "user-profile:read": "Who you are, so releases record who did what",
  openid: "Sign-in identity",
};

const ENTITY_LABELS: Record<ChangeEntity, string> = {
  project: "Project settings",
  company: "Company",
  role: "Role",
  member: "Member",
  folder: "Folder",
  permission: "Folder permission",
  reviewWorkflow: "Review workflow",
  submittalManager: "Submittal manager mapping",
  submittalItemType: "Submittal item type",
  submittalSettings: "Submittal settings",
  formTemplate: "Form template",
  assetCategory: "Asset category",
  assetStatusSet: "Asset status set",
  assetCustomAttribute: "Asset custom attribute",
  location: "Location",
  issueType: "Issue type",
  issueCustomAttribute: "Issue custom attribute",
  issueRootCauses: "Issue root causes",
  classificationSystem: "Classification system",
  dataSchema: "Integration data schema",
};

const OPS: Array<Change["op"]> = ["add", "modify", "remove"];

/** Reads an env value without throwing when it is missing. */
function optional(read: () => string | undefined): string | undefined {
  try {
    return read();
  } catch {
    return undefined;
  }
}

/** Client ids are not secret, but there's no reason to print one in full either. */
function mask(value: string | undefined): string {
  if (!value) return "Not set";
  if (value.length <= 8) return "••••";
  return `${value.slice(0, 4)}…${value.slice(-4)}`;
}

function NumberField({
  name,
  label,
  value,
  hint,
}: {
  name: keyof typeof SETTINGS_LIMITS;
  label: string;
  value: number;
  hint: string;
}) {
  const limits = SETTINGS_LIMITS[name];
  return (
    <Field label={label} htmlFor={`setting-${name}`} hint={`${hint} ${limits.min}–${limits.max}.`}>
      <Input id={`setting-${name}`} name={name} type="number" min={limits.min} max={limits.max} step={1} defaultValue={value} required />
    </Field>
  );
}

export default async function SettingsPage() {
  const { ctx, configProblems, workspace, session } = await getRequestContext();

  const configured = configProblems.length === 0;
  const clientId = optional(() => process.env.APS_CLIENT_ID);
  const secretSet = Boolean(optional(() => process.env.APS_CLIENT_SECRET));
  const callbackUrl = optional(() => env.callbackUrl);
  const hubId = optional(() => env.hubId);
  const region = optional(() => env.region);
  const settings = ctx ? getSettings(ctx) : null;
  const defaults = defaultSettings(workspace);
  const grantedScopes = new Set((session?.scope ?? "").split(/\s+/).filter(Boolean));

  return (
    <>
      <PageHeader
        title="Settings & connection"
        subtitle="Which hub Change Lab talks to, as whom, what it is allowed to read and write there, and the rules every release follows."
      />

      <div className="grid gap-4 lg:grid-cols-2">
        <Card
          title="Workspace"
          subtitle="Two workspaces that never share records."
          action={workspace === "demo" ? <Pill tone="accent">Demo hub</Pill> : <Pill tone="warn">Live hub</Pill>}
        >
          <ul className="space-y-3 text-xs">
            <li className="flex items-start gap-2">
              <StatusIcon tone={workspace === "demo" ? "accent" : "default"} label={workspace === "demo" ? "Current" : "Available"} />
              <div>
                <p className="font-medium text-adsk-black">Demo hub — Northwind Builders (synthetic)</p>
                <p className="text-adsk-gray">
                  Fictional projects, people and companies, stored locally. Nothing is sent to Autodesk. Deployments really
                  change the demo projects, so verify and rollback work end to end.
                </p>
              </div>
            </li>
            <li className="flex items-start gap-2">
              <StatusIcon tone={workspace === "live" ? "accent" : "default"} label={workspace === "live" ? "Current" : "Available"} />
              <div>
                <p className="font-medium text-adsk-black">Live hub — {session?.hubName ?? "the configured Forma hub"}</p>
                <p className="text-adsk-gray">
                  Reads and writes the configured hub as the signed-in user. Writes happen only from deployment waves,
                  rollbacks and sandbox-project creation, each after a typed confirmation.
                </p>
              </div>
            </li>
          </ul>
          <div className="mt-4 flex flex-wrap gap-2">
            {workspace === "demo" ? (
              <LinkButton href="?workspace=live" native variant="primary">
                Switch to the live hub
              </LinkButton>
            ) : (
              <LinkButton href="?workspace=demo" native>
                Switch to the demo hub
              </LinkButton>
            )}
          </div>
        </Card>

        <Card
          title="Live connection"
          subtitle="Autodesk Platform Services, three-legged sign-in."
          action={
            !configured ? (
              <Pill tone="bad">Not configured</Pill>
            ) : session ? (
              <Pill tone="good">Signed in</Pill>
            ) : (
              <Pill tone="warn">Signed out</Pill>
            )
          }
        >
          {!configured && (
            <Callout tone="warn" title="Live hub not configured" className="mb-3">
              <p>
                Set these in <Code>.env.local</Code> and restart the dev server. The APS app&apos;s callback must be registered
                as the bare origin, <Code>http://localhost:8080/</Code>.
              </p>
              <ul className="list-disc pl-4">
                {configProblems.map((problem) => (
                  <li key={problem}>{problem}</li>
                ))}
              </ul>
            </Callout>
          )}
          <KeyValue
            columns={2}
            items={[
              {
                label: "Signed-in user",
                value: session ? (
                  <>
                    {session.userName ?? "Unnamed user"}
                    {session.userEmail && <span className="block text-adsk-gray">{session.userEmail}</span>}
                  </>
                ) : (
                  <span className="text-adsk-gray">Nobody</span>
                ),
              },
              {
                label: "Hub membership",
                value: session?.hubVerifiedAt ? (
                  <>
                    Verified <Time value={session.hubVerifiedAt} mode="relative" />
                  </>
                ) : (
                  <span className="text-adsk-gray">Checked at sign-in</span>
                ),
                hint: "Change Lab confirms the account belongs to the hub before creating a session, and re-checks periodically.",
              },
              { label: "Hub", value: session?.hubName ?? <span className="text-adsk-gray">Known after sign-in</span> },
              { label: "Hub id", value: hubId ? <Mono>{hubId}</Mono> : <span className="text-adsk-gray">FORMA_HUB_ID not set</span> },
              { label: "Region", value: region ?? "US (default)" },
              { label: "Client id", value: <Mono>{mask(clientId)}</Mono>, hint: "Masked. The client secret is never shown." },
              { label: "Client secret", value: secretSet ? "Set (never shown)" : <span className="text-status-fail">Not set</span> },
              { label: "Callback URL", value: callbackUrl ? <Mono>{callbackUrl}</Mono> : <span className="text-adsk-gray">APS_CALLBACK_URL not set</span> },
              {
                label: "Session expires",
                value: session ? <Time value={session.expiresAt} mode="relative" /> : <span className="text-adsk-gray">—</span>,
                hint: "Tokens refresh automatically while the refresh token is valid.",
              },
            ]}
          />
          <div className="mt-4 flex flex-wrap gap-2">
            {session ? (
              <form action={signOut}>
                <button type="submit" className={buttonClass("secondary", "md")}>
                  Sign out
                </button>
              </form>
            ) : configured ? (
              <LinkButton href="/api/aps/login" native variant="primary">
                Sign in with Autodesk
              </LinkButton>
            ) : null}
          </div>
          <p className="mt-2 text-[11px] text-adsk-gray">
            Signing out ends the local session only and returns to the demo hub. Nothing is sent to Autodesk.
          </p>
        </Card>
      </div>

      <div className="mt-4 grid gap-4 lg:grid-cols-2">
        <Card title="Scopes requested" subtitle="What the sign-in asks Autodesk for. Changing them needs a fresh sign-in." flush>
          <Table caption="OAuth scopes">
            <THead>
              <TH>Scope</TH>
              <TH>Used for</TH>
              {session && <TH>Granted</TH>}
            </THead>
            <TBody>
              {SCOPES.map((scope) => (
                <TR key={scope}>
                  <TD mono nowrap>
                    {scope}
                  </TD>
                  <TD>{SCOPE_PURPOSE[scope] ?? "—"}</TD>
                  {session && (
                    <TD>
                      {grantedScopes.size === 0 ? (
                        <span className="text-adsk-gray">Not reported</span>
                      ) : grantedScopes.has(scope) ? (
                        <StatusIcon tone="good" label="Granted" />
                      ) : (
                        <StatusIcon tone="warn" label="Not granted" />
                      )}
                    </TD>
                  )}
                </TR>
              ))}
            </TBody>
          </Table>
        </Card>

        <Card
          title="What each credential can read"
          subtitle="Based on the APS authentication requirements used by the live source. Change Lab reads live domains as the signed-in user."
          flush
        >
          <Table caption="Domains by credential">
            <THead>
              <TH>Domain</TH>
              <TH>App only (two-legged)</TH>
              <TH>Signed-in user (three-legged)</TH>
            </THead>
            <TBody>
              {ALL_DOMAINS.map((domain) => {
                const needsUser = DOMAINS_NEEDING_USER.includes(domain);
                return (
                  <TR key={domain}>
                    <TD>{DOMAIN_LABELS[domain]}</TD>
                    <TD>
                      {needsUser ? (
                        <span className="inline-flex items-center gap-1.5">
                          <StatusIcon tone="bad" label="Refused" />
                          <span className="text-adsk-gray">401/403 — needs a user</span>
                        </span>
                      ) : (
                        <StatusIcon tone="good" label="Readable" />
                      )}
                    </TD>
                    <TD>
                      <StatusIcon tone="good" label="Readable" />
                    </TD>
                  </TR>
                );
              })}
            </TBody>
          </Table>
        </Card>
      </div>

      <Card
        title={`Workspace settings · ${workspace === "demo" ? "demo hub" : "live hub"}`}
        subtitle="Approval policy, wave limits and capture limits. Each workspace keeps its own."
        className="mt-4"
      >
        {!ctx || !settings ? (
          <SignInRequired reason="Sign in to view and change the live workspace's settings." />
        ) : (
          <StickyForm action={saveSettingsAction} buttons={[{ label: "Save settings", pendingLabel: "Saving…" }]}>
            <div className="grid gap-x-6 gap-y-4 md:grid-cols-2 xl:grid-cols-3">
              <fieldset className="space-y-3">
                <legend className="mb-2 font-legend text-xs text-adsk-black">Approvals</legend>
                <NumberField
                  name="requiredApprovals"
                  label="Required approvals"
                  value={settings.requiredApprovals}
                  hint="Approvals a package needs. Applies to packages submitted from now on."
                />
                <Checkbox
                  name="allowSelfApproval"
                  defaultChecked={settings.allowSelfApproval}
                  label="Allow the author to approve their own package"
                  hint="Recorded and flagged as self-approved in the release history."
                />
              </fieldset>
              <fieldset className="space-y-3">
                <legend className="mb-2 font-legend text-xs text-adsk-black">Release waves</legend>
                <NumberField
                  name="maxProjectsPerWave"
                  label="Projects per wave"
                  value={settings.maxProjectsPerWave}
                  hint="Hard cap on any one wave; live writes run one project at a time."
                />
                <NumberField
                  name="maxExceptionsPerWave"
                  label="Exceptions per wave (default)"
                  value={settings.maxExceptionsPerWave}
                  hint="More open exceptions than this pauses a rollout. No more than projects per wave."
                />
              </fieldset>
              <fieldset className="space-y-3">
                <legend className="mb-2 font-legend text-xs text-adsk-black">Capture</legend>
                <NumberField
                  name="captureMaxFolders"
                  label="Folder limit"
                  value={settings.captureMaxFolders}
                  hint="Folders read per project; a capture that stops early says so."
                />
                <NumberField name="captureMaxDepth" label="Folder depth" value={settings.captureMaxDepth} hint="Levels below Project Files and Plans." />
              </fieldset>
            </div>
            <fieldset className="mt-4">
              <legend className="mb-1 font-legend text-xs text-adsk-black">Default capture domains</legend>
              <p className="mb-2 text-[11px] text-adsk-gray">
                Pre-selected when capturing a snapshot or creating a sandbox.{" "}
                {workspace === "live"
                  ? "Live default: access and workflows only — forms, assets, locations, issues and takeoff each cost several extra requests per project."
                  : "The demo hub is free to read, so it defaults to everything."}
              </p>
              <div className="grid gap-1.5 sm:grid-cols-2 lg:grid-cols-4">
                {ALL_DOMAINS.map((domain) => (
                  <Checkbox
                    key={domain}
                    name="defaultDomains"
                    value={domain}
                    defaultChecked={settings.defaultDomains.includes(domain)}
                    label={DOMAIN_LABELS[domain]}
                    hint={defaults.defaultDomains.includes(domain) ? undefined : "Off by default"}
                  />
                ))}
              </div>
            </fieldset>
          </StickyForm>
        )}
      </Card>

      <Card
        title="APS write support"
        subtitle="How the live hub applies each kind of change, per the verified research. Change Lab never claims a universal rollback: only reversible changes are undone, the rest are listed as blocked."
        className="mt-4"
        flush
      >
        <div className="border-b border-adsk-lightgray p-4">
          <SupportLegend />
        </div>
        <Table caption="Write support by entity and operation" minWidth="72rem">
          <THead sticky>
            <TH>Entity</TH>
            <TH>Operation</TH>
            <TH>Live support</TH>
            <TH>Reversible</TH>
            <TH>What Change Lab does</TH>
            <TH>Manual step</TH>
            <TH>Source</TH>
          </THead>
          <TBody>
            {ENTITY_ORDER.flatMap((entity) => {
              const notes = SUPPORT_NOTES.filter((note) => note.entity === entity);
              const group = ENTITY_DESCRIPTORS[entity].group;
              if (notes.length === 0) {
                return OPS.map((op, index) => (
                  <TR key={`${entity}-${op}`}>
                    <TD>{index === 0 && <EntityCell label={ENTITY_LABELS[entity]} group={group} />}</TD>
                    <TD>{op}</TD>
                    <TD>
                      <SupportBadge support={supportOf(entity, op)} />
                    </TD>
                    <TD>{reversibleOf(entity, op) ? "Yes" : "No"}</TD>
                    <TD muted>Registry default; no live research note.</TD>
                    <TD muted>—</TD>
                    <TD muted>Entity registry</TD>
                  </TR>
                ));
              }
              return notes.map((note, index) => (
                <TR key={`${entity}-${note.op}-${note.when ?? index}`}>
                  <TD>{index === 0 && <EntityCell label={ENTITY_LABELS[entity]} group={group} />}</TD>
                  <TD nowrap>
                    {note.op === "any" ? (note.when ? "any" : "other") : note.op}
                    {note.when && <span className="block text-[10px] text-adsk-gray">{note.when}</span>}
                  </TD>
                  <TD>
                    <SupportBadge support={note.support} />
                  </TD>
                  <TD>
                    {note.op === "any"
                      ? OPS.map((op) => `${op}: ${reversibleOf(entity, op) ? "yes" : "no"}`).join(" · ")
                      : reversibleOf(entity, note.op)
                        ? "Yes"
                        : "No"}
                  </TD>
                  <TD className="min-w-[22rem] max-w-[34rem]">{note.summary}</TD>
                  <TD className="max-w-[16rem]">{note.manualStep ?? <span className="text-adsk-gray">—</span>}</TD>
                  <TD muted className="max-w-[14rem] text-[11px]">
                    {note.source}
                  </TD>
                </TR>
              ));
            })}
          </TBody>
        </Table>
      </Card>

      {ctx && workspace === "demo" && (
        <Card title="Reset the demo hub" subtitle="Back to the seeded story, for a clean demo." className="mt-4">
          <ConfirmAction
            action={resetDemoAction}
            phrase={RESET_DEMO_PHRASE}
            title="Wipes every demo record"
            warning={
              <p>
                Deletes all demo sandboxes, snapshots, personas, tests, packages, deployments, rollbacks and audit history,
                rebuilds the synthetic Northwind Builders hub, then seeds the story again (CP-0024, DEP-0007 paused at the
                gate, the Q4 Review workflow refresh sandbox with two failing tests). The live workspace is not touched.
              </p>
            }
            submitLabel="Reset the demo hub"
            pendingLabel="Resetting…"
          />
        </Card>
      )}
    </>
  );
}

function EntityCell({ label, group }: { label: string; group: string }) {
  return (
    <>
      <span className="font-medium">{label}</span>
      <span className="block text-[10px] text-adsk-gray">{group}</span>
    </>
  );
}
