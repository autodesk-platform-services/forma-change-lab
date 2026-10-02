import { DOMAIN_LABELS, DOMAINS_NEEDING_USER } from "@/lib/model/model";
import type { Domain, Workspace } from "@/lib/model/types";
import { Chip, labelClass } from "@/components/ui";

/**
 * "What should be represented": one checkbox per configuration domain, in the
 * brief's vocabulary, grouped the way an administrator thinks about a project.
 * Server-compatible; plain checkboxes named `name` (default "domains").
 */

const GROUPS: Array<{ title: string; domains: Domain[] }> = [
  { title: "Project structure", domains: ["project"] },
  { title: "Members, roles and companies", domains: ["members", "roles", "companies"] },
  { title: "Folders", domains: ["folders", "permissions"] },
  { title: "Workflows", domains: ["reviews", "submittals"] },
  { title: "Forms and tool configuration", domains: ["forms", "assets", "locations", "issues", "takeoff"] },
];

const HINTS: Record<Domain, string> = {
  project: "Type, timezone and enabled products.",
  members: "Who is on the project, their company, roles, admin flag and product access.",
  roles: "Industry roles. Permissions, reviews and submittals refer to them by name.",
  companies: "Companies on the project and their trades.",
  folders: "Project Files and Plans folder tree.",
  permissions: "Explicit folder permissions per role, company, group or user.",
  reviews: "Review workflows: initiators, steps, candidates, durations.",
  submittals: "Submittal manager mappings, item types and numbering settings.",
  forms: "Form templates.",
  assets: "Asset categories, status sets and custom attributes.",
  locations: "The location breakdown structure.",
  issues: "Issue types, custom attributes and root causes.",
  takeoff: "Classification systems and the integration data schema.",
};

export function DomainPicker({
  defaults,
  workspace,
  available,
  name = "domains",
  legend = "What should be represented",
}: {
  defaults: Domain[];
  workspace: Workspace;
  /** Domains the source actually holds (a stored baseline); others are shown as unavailable. */
  available?: Domain[];
  name?: string;
  legend?: string;
}) {
  const checked = new Set(defaults);
  const present = available ? new Set(available) : null;
  const needsUser = new Set(DOMAINS_NEEDING_USER);
  return (
    <fieldset className="space-y-2">
      <legend className={labelClass}>{legend}</legend>
      <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
        {GROUPS.map((group) => (
          <div key={group.title} className="rounded border border-adsk-lightgray bg-adsk-white p-2.5">
            <p className="mb-1.5 font-legend text-[11px] text-adsk-black">{group.title}</p>
            <div className="space-y-1.5">
              {group.domains.map((domain) => {
                const missing = present ? !present.has(domain) : false;
                return (
                  <label key={domain} className={`flex cursor-pointer items-start gap-2 text-xs ${missing ? "text-adsk-gray" : "text-adsk-black"}`}>
                    <input
                      type="checkbox"
                      name={name}
                      value={domain}
                      defaultChecked={checked.has(domain) && !missing}
                      disabled={missing}
                      className="mt-0.5 accent-adsk-yellow"
                    />
                    <span>
                      <span className="flex flex-wrap items-center gap-1">
                        {DOMAIN_LABELS[domain]}
                        {workspace === "live" && needsUser.has(domain) && (
                          <Chip title="Read with your own Autodesk sign-in. If your account can't open this tool in the source project, the capture leaves it out with a warning.">
                            signed-in user
                          </Chip>
                        )}
                        {missing && <Chip>not in this baseline</Chip>}
                      </span>
                      <span className="block text-[10px] text-adsk-gray">{HINTS[domain]}</span>
                    </span>
                  </label>
                );
              })}
            </div>
          </div>
        ))}
      </div>
      <p className="text-[10px] text-adsk-gray">
        Folder permissions bring the folder structure with them; members, permissions, reviews and submittals bring roles and companies, because
        they refer to them by name.{" "}
        {workspace === "live"
          ? "Areas marked “signed-in user” are read with your own Autodesk access — capture can take a while, and an area you can't read is recorded as a warning and left out, never shown as empty."
          : "In the live hub, reviews, submittals, forms, assets, locations, issues and takeoff are read with the signed-in user's own access."}
      </p>
    </fieldset>
  );
}
