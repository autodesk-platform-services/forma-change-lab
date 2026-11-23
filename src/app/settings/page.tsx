import type { Metadata } from "next";
import { ConfirmAction } from "@/components/ConfirmAction";
import { StickyForm } from "@/components/release/StickyForm";
import { RESET_DEMO_PHRASE } from "@/components/release/params";
import { Card, Checkbox, Field, Input, PageHeader, Pill } from "@/components/ui";
import { getRequestContext } from "@/lib/context";
import { ALL_DOMAINS, DOMAIN_LABELS } from "@/lib/model/model";
import { SETTINGS_LIMITS, defaultSettings, getSettings } from "@/lib/services/settings";
import { resetDemoAction, saveSettingsAction } from "./actions";

export const metadata: Metadata = { title: "Demo settings" };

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
      <Input
        id={`setting-${name}`}
        name={name}
        type="number"
        min={limits.min}
        max={limits.max}
        step={1}
        defaultValue={value}
        required
      />
    </Field>
  );
}

export default async function SettingsPage() {
  const { ctx } = await getRequestContext();
  const settings = getSettings(ctx);
  const defaults = defaultSettings("demo");

  return (
    <>
      <PageHeader
        title="Demo settings"
        subtitle="Tune the local synthetic workspace or restore the seeded walkthrough."
        meta={<Pill tone="accent">No sign-in required</Pill>}
      />

      <Card
        title="Synthetic demo hub"
        subtitle="Northwind Builders (Demo)"
        action={<Pill tone="good">Local only</Pill>}
      >
        <div className="max-w-3xl space-y-2 text-xs text-adsk-black">
          <p>
            Projects, people, companies and release activity are fictional and stored locally. This publication has no
            live-workspace switch or Autodesk OAuth route.
          </p>
          <p className="text-adsk-gray">
            Deployment, verification and rollback actions update only the synthetic demo records, so the full workflow
            can be explored without credentials.
          </p>
        </div>
      </Card>

      <Card
        title="Workspace settings · demo hub"
        subtitle="Approval policy, wave limits and capture defaults for the synthetic data."
        className="mt-4"
      >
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
                hint="Hard cap on any one synthetic wave."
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
                hint="Folders read per synthetic project."
              />
              <NumberField
                name="captureMaxDepth"
                label="Folder depth"
                value={settings.captureMaxDepth}
                hint="Levels below Project Files and Plans."
              />
            </fieldset>
          </div>

          <fieldset className="mt-4">
            <legend className="mb-1 font-legend text-xs text-adsk-black">Default capture domains</legend>
            <p className="mb-2 text-[11px] text-adsk-gray">
              Pre-selected when capturing a snapshot or creating a sandbox. Every synthetic domain is available locally.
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
      </Card>

      <Card title="Reset the demo hub" subtitle="Return to the seeded story for a clean walkthrough." className="mt-4">
        <ConfirmAction
          action={resetDemoAction}
          phrase={RESET_DEMO_PHRASE}
          title="Wipes every demo record"
          warning={
            <p>
              Deletes demo sandboxes, snapshots, personas, tests, packages, deployments, rollbacks and audit history,
              then rebuilds the synthetic Northwind Builders hub and seeded release story.
            </p>
          }
          submitLabel="Reset the demo hub"
          pendingLabel="Resetting…"
        />
      </Card>
    </>
  );
}
