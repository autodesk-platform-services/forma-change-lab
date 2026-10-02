import { AccessTree } from "@/components/AccessTree";
import { AutoSubmitSelect } from "@/components/ConfirmAction";
import { param, type SearchParams } from "@/components/test/params";
import { modelTargetGroups, parseTarget, referenceSnapshot } from "@/components/test/reference";
import { ReviewsTable, ToolsTable } from "@/components/test/Simulation";
import {
  Button, Callout, Card, Chip, EmptyState, Field, KeyValue, LinkButton, PageHeader, Pill, Stat,
  TBody, TD, TH, THead, TR, Table, Tabs, TextLink, plural,
} from "@/components/ui";
import { TOOL_CATALOG, productLabel } from "@/lib/engine/tools";
import type { RoleViewResult } from "@/lib/engine/role-view";
import { canSee, canUpload, includesAll, LEVEL_ACTIONS } from "@/lib/model/permissions";
import type { Sandbox, Snapshot } from "@/lib/model/types";
import type { ServiceContext } from "@/lib/services/context";
import { loadRoleView } from "@/lib/services/role-view";

type LoadedRoleView = Awaited<ReturnType<typeof loadRoleView>>;

function roleHref(base: Record<string, string | undefined>, patch: Record<string, string | undefined> = {}): string {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries({ ...base, ...patch, mode: "role" })) if (value) query.set(key, value);
  return `/simulate?${query.toString()}`;
}

function QueryFields({ values }: { values: Record<string, string | undefined> }) {
  return <>{Object.entries(values).filter(([, value]) => value !== undefined).map(([key, value]) => (
    <input key={key} type="hidden" name={key} value={value} />
  ))}</>;
}

function FolderStats({ result }: { result: RoleViewResult }) {
  const files = result.simulation.files;
  return (
    <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
      <Stat label="Folders with View grants" value={`${files.filter((file) => canSee(file.actions)).length} / ${files.length}`} />
      <Stat label="Folders with Upload grants" value={files.filter((file) => canUpload(file.actions)).length} />
      <Stat label="Folders with Manage grants" value={files.filter((file) => includesAll(file.actions, LEVEL_ACTIONS.MANAGE)).length} />
      <Stat label="No matching folder grants" value={files.filter((file) => file.actions.length === 0).length} />
    </div>
  );
}

function RoleTools({ result }: { result: RoleViewResult }) {
  const distributions = new Map(result.products.map((product) => [product.key, product]));
  const catalogProducts = new Set(TOOL_CATALOG.map((tool) => tool.product));
  const tools = [...TOOL_CATALOG, ...result.products.filter((product) => !catalogProducts.has(product.key)).map((product) => ({
    tool: product.key, label: productLabel(product.key), product: product.key,
  }))];
  return (
    <Table caption="Tools and captured member product access" minWidth="44rem">
      <THead><TH>Tool</TH><TH>Product</TH><TH>Role preview</TH><TH>Members with this role</TH></THead>
      <TBody>
        {tools.map((tool) => {
          const product = distributions.get(tool.product);
          return (
            <TR key={tool.tool}>
              <TD className="font-medium">{tool.label}</TD>
              <TD>{productLabel(tool.product)}</TD>
              <TD><Pill tone="warn">Not determined by role</Pill></TD>
              <TD muted>
                {!result.coverage.members ? "Members were not captured" : !product || product.total === 0
                  ? "No matching captured members"
                  : `${product.member} member · ${product.administrator} administrator · ${product.none} no access`}
              </TD>
            </TR>
          );
        })}
      </TBody>
    </Table>
  );
}

function RoleMembers({ result, base }: { result: RoleViewResult; base: Record<string, string | undefined> }) {
  if (!result.coverage.members) return <div className="p-4"><EmptyState title="Project members were not captured." /></div>;
  if (result.members.length === 0) return <div className="p-4"><EmptyState title="No captured members have this role." /></div>;
  return (
    <Table caption="Captured members with the selected role" minWidth="54rem">
      <THead><TH>Member</TH><TH>Company</TH><TH>All assigned roles</TH><TH>Project admin</TH><TH>Product access</TH><TH>Preview</TH></THead>
      <TBody>
        {result.members.map((member) => (
          <TR key={member.key} tone={result.mode === "member" && result.persona.email === member.email ? "info" : undefined}>
            <TD><span className="block font-medium">{member.name || member.email}</span><span className="text-[11px] text-adsk-gray">{member.email}</span></TD>
            <TD muted>{member.companyName || "No company resolved"}</TD>
            <TD><span className="flex flex-wrap gap-1">{member.roleNames.map((role) => <Chip key={role}>{role}</Chip>)}</span></TD>
            <TD>{member.projectAdmin ? <Pill tone="accent">Yes</Pill> : "No"}</TD>
            <TD><span className="flex flex-wrap gap-1">{member.products.filter((product) => product.access !== "none").map((product) => (
              <Chip key={product.key}>{productLabel(product.key)}: {product.access === "administrator" ? "Admin" : "Member"}</Chip>
            ))}{member.products.every((product) => product.access === "none") && <span className="text-adsk-gray">None listed</span>}</span></TD>
            <TD><TextLink href={roleHref(base, { member: member.key, changed: undefined })}>View member context</TextLink></TD>
          </TR>
        ))}
      </TBody>
    </Table>
  );
}

/** Read-only preview of captured role configuration, with optional full member context. */
export async function RoleSimulation({ ctx, params, sandboxes, snapshots }: {
  ctx: ServiceContext; params: SearchParams; sandboxes: Sandbox[]; snapshots: Snapshot[];
}) {
  const requestedTarget = param(params, "target");
  const reference = referenceSnapshot(ctx, snapshots);
  const fallback = reference ? { kind: "snapshot" as const, id: reference.id }
    : sandboxes[0] ? { kind: "sandbox" as const, id: sandboxes[0].id } : null;
  const parsed = requestedTarget ? parseTarget(requestedTarget) : fallback;
  const target = parsed && parsed.kind !== "project" ? { kind: parsed.kind, id: parsed.id } : null;
  const view = target?.kind === "sandbox" && param(params, "view") === "baseline" ? "baseline" : "working";
  const requestedRole = param(params, "role");
  const requestedMember = param(params, "member");
  const onlyChanged = param(params, "changed") === "1";
  let loaded: LoadedRoleView | null = null;
  let options: LoadedRoleView | null = null;
  let problem: string | null = requestedTarget && !target ? "Choose a stored snapshot or sandbox in this workspace." : null;
  if (target) {
    try {
      loaded = await loadRoleView(ctx, { target, view, roleKey: requestedRole, memberKey: requestedMember });
      options = loaded;
    } catch (error) {
      problem = error instanceof Error ? error.message : String(error);
      // Recovery supplies picker options only; never substitute a different role's access result.
      try { options = await loadRoleView(ctx, { target, view }); } catch { /* The target itself may be unavailable. */ }
    }
  }
  const result = loaded?.after ?? null;
  const previous = loaded?.before ?? null;
  const role = loaded?.selectedRole ?? null;
  const roleValue = loaded?.selectedRole?.key ?? requestedRole ?? options?.selectedRole?.key;
  const targetValue = target ? `${target.kind}:${target.id}` : requestedTarget;
  const groups = modelTargetGroups(sandboxes, snapshots);
  const base = { target: targetValue, role: role?.key ?? requestedRole, member: requestedMember, view, changed: onlyChanged ? "1" : undefined };
  const folderComparison = previous?.coverage.folders && previous.coverage.permissions ? previous.simulation.files : undefined;
  const reviewsComparison = previous?.coverage.reviews ? previous.simulation.reviews : undefined;
  const warnings = [...new Set([
    ...(loaded?.warnings ?? []), ...(result?.warnings ?? []),
    ...(previous?.warnings ?? []).map((warning) => `Baseline: ${warning}`),
  ])];
  const targetHref = target ? `/${target.kind === "sandbox" ? "sandboxes" : "snapshots"}/${encodeURIComponent(target.id)}` : undefined;
  const modeQuery = targetValue ? `&target=${encodeURIComponent(targetValue)}` : "";

  return (
    <>
      <PageHeader
        title={role ? `View as role: ${role.name}` : "View as role"}
        subtitle="Preview a role's captured configuration across folders and workflows, then inspect a member's full access context. The preview runs locally from a snapshot or sandbox."
        meta={<><Pill tone="info">Captured configuration preview</Pill>{loaded && <Pill>{loaded.label}</Pill>}{result && <Pill tone={result.mode === "member" ? "accent" : "default"}>{result.mode === "member" ? `Member context: ${result.persona.name}` : "Role grants only"}</Pill>}</>}
        actions={<><LinkButton href="/personas">Test personas</LinkButton>{targetHref && <LinkButton href={targetHref}>Open {target?.kind}</LinkButton>}</>}
      />
      <div className="space-y-4">
        <Tabs active="role" label="Simulation view" tabs={[
          { id: "persona", label: "Saved persona", href: `/simulate${targetValue ? `?target=${encodeURIComponent(targetValue)}` : ""}` },
          { id: "matrix", label: "All personas side by side", href: `/simulate?mode=matrix${modeQuery}` },
          { id: "role", label: "View as role", href: roleHref(base) },
        ]} />

        <Callout tone="info" title="Choose the scope of the preview">
          <p>Role grants only combines the selected role with Everyone grants and folder inheritance. Choose a captured member to include their company, every assigned role, individual grants, project administrator status and product access.</p>
          <p className="text-adsk-gray">A role does not define one universal tool view. Tool permissions and item assignments can vary; this preview does not sign in as another Autodesk account or display that person's actual project content.</p>
        </Callout>

        {groups.length === 0 ? (
          <EmptyState title="Capture a project before previewing its roles." action={<LinkButton href="/snapshots" variant="primary">Capture a snapshot</LinkButton>}>
            A stored project snapshot or sandbox supplies its role catalogue, memberships and permission configuration.
          </EmptyState>
        ) : (
          <Card key={JSON.stringify([targetValue, view, roleValue, requestedMember])} bodyClassName="px-4 py-3">
            <div className="grid items-end gap-3 lg:grid-cols-[2fr_1fr_2fr]">
              <form method="get" action="/simulate">
                <QueryFields values={{ mode: "role" }} />
                <Field label="Project configuration" htmlFor="role-target" hint="Changing configuration starts a new role preview.">
                  <AutoSubmitSelect id="role-target" name="target" defaultValue={targetValue}>
                    {requestedTarget && !groups.some((group) => group.options.some((option) => option.value === requestedTarget)) && <option value={requestedTarget}>Unavailable target</option>}
                    {groups.map((group) => <optgroup key={group.label} label={group.label}>{group.options.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}</optgroup>)}
                  </AutoSubmitSelect>
                </Field>
                <Button size="sm" variant="ghost" className="mt-1">Load configuration</Button>
              </form>
              <form method="get" action="/simulate">
                <QueryFields values={{ mode: "role", target: targetValue, view }} />
                <Field label="Role" htmlFor="role-choice" hint="Roles come from this captured project.">
                  <AutoSubmitSelect id="role-choice" name="role" defaultValue={roleValue} disabled={!options?.roles.length}>
                    {requestedRole && !loaded?.selectedRole && !options?.roles.some((candidate) => candidate.key === requestedRole) && <option value={requestedRole}>Unavailable role: {requestedRole}</option>}
                    {!options?.roles.length && <option value="">No captured roles</option>}
                    {options?.roles.map((candidate) => <option key={candidate.key} value={candidate.key}>{candidate.name}</option>)}
                  </AutoSubmitSelect>
                </Field>
                <Button size="sm" variant="ghost" className="mt-1" disabled={!options?.roles.length}>Preview role</Button>
              </form>
              <form method="get" action="/simulate">
                <QueryFields values={{ mode: "role", target: targetValue, view, role: roleValue }} />
                <Field label="Access context" htmlFor="role-member" hint="Member context includes all of their grants.">
                  <AutoSubmitSelect id="role-member" name="member" defaultValue={requestedMember ?? ""} disabled={!result}>
                    <option value="">Role grants only</option>
                    {requestedMember && !result?.members.some((member) => member.key === requestedMember) && <option value={requestedMember}>Unavailable member: {requestedMember}</option>}
                    {result?.members.map((member) => <option key={member.key} value={member.key}>{member.name || member.email} · {member.companyName || "No company"}{member.projectAdmin ? " · Project admin" : ""}</option>)}
                  </AutoSubmitSelect>
                </Field>
                <Button size="sm" variant="ghost" className="mt-1" disabled={!result}>Preview context</Button>
              </form>
            </div>
          </Card>
        )}

        {target?.kind === "sandbox" && <Tabs active={view} param="view" label="Sandbox model" tabs={[
          { id: "working", label: "Working copy vs baseline", href: roleHref(base, { view: "working" }) },
          { id: "baseline", label: "Baseline only", href: roleHref(base, { view: "baseline", changed: undefined }) },
        ]} />}
        {problem && <Callout tone="danger" title="Role preview unavailable" role="alert"><p>{problem}</p>{requestedMember && target && <p className="mt-1"><TextLink href={roleHref(base, { member: undefined, changed: undefined })}>Return to role grants only</TextLink></p>}</Callout>}
        {warnings.length > 0 && <Callout tone="warn" title="Preview coverage and limits"><ul className="list-disc space-y-1 pl-4">{warnings.map((warning) => <li key={warning}>{warning}</li>)}</ul></Callout>}
        {loaded && !result && <EmptyState title="No captured role is available to preview." action={<LinkButton href="/snapshots">Capture project roles</LinkButton>}>Select a configuration that includes its role catalogue.</EmptyState>}

        {result && (
          <>
            {result.mode === "member" && <Card title="Included member context"><KeyValue columns={3} items={[
              { label: "Member", value: result.persona.email ?? result.persona.name },
              { label: "Company", value: result.persona.companyName || "None resolved" },
              { label: "All roles", value: result.persona.roleNames.join(", ") || "None resolved" },
              { label: "Project administrator", value: result.persona.projectAdmin ? "Yes — folder administrator override applies" : "No" },
            ]} /></Card>}

            {result.coverage.folders && result.coverage.permissions ? <>
              <FolderStats result={result} />
              <Card title="Folder permission preview" subtitle="Matching explicit grants accumulate and inherit down the tree. The Via column explains each grant; opening Files also requires product access."
                action={folderComparison ? <LinkButton size="sm" href={roleHref(base, { changed: onlyChanged ? undefined : "1" })}>{onlyChanged ? "Show all folders" : "Only folders that change"}</LinkButton> : undefined}>
                <AccessTree files={result.simulation.files} compareTo={folderComparison} beforeLabel={loaded?.baselineLabel ?? "Baseline"} afterLabel={target?.kind === "sandbox" && view === "working" ? "Working copy" : "Snapshot"} onlyChanged={Boolean(folderComparison) && onlyChanged} />
              </Card>
            </> : <Callout tone="warn" title="Folder access is unknown">Folder structure and permissions must both be captured. Missing configuration is not evidence of no access.</Callout>}

            <Card title={result.mode === "role" ? "Tools: role alone cannot determine access" : "Tools: estimates from captured product access"}
              subtitle={result.mode === "role" ? "Counts describe captured members with this role. Select a member below to preview product defaults; actual tool permissions and item visibility still need validation in Forma."
                : "These are product defaults, not the member's actual tool permission templates or item visibility. Role settings and assignments can reduce or change access."} flush>
              {result.mode === "role" ? <RoleTools result={result} /> : <ToolsTable tools={result.simulation.tools} compareTo={previous?.mode === "member" && previous.coverage.members ? previous.simulation.tools : undefined} compareLabel="Baseline" />}
            </Card>

            <div className="grid gap-4 xl:grid-cols-2">
              <Card title="Review workflow eligibility" subtitle="Configured initiators and step candidates. Starting a review also depends on product and folder access; individual review visibility is not captured." flush>
                {result.coverage.reviews ? <ReviewsTable reviews={result.simulation.reviews} compareTo={reviewsComparison} compareLabel="Baseline" />
                  : <div className="p-4"><EmptyState title="Review workflows were not captured." /></div>}
              </Card>
              <Card title="Submittal manager mapping" subtitle="A matching configuration grants manager eligibility only when the member can access Submittals. Individual item assignments are not captured.">
                {result.coverage.submittals ? <KeyValue columns={1} items={[
                  { label: "Matching manager mapping", value: <span>{result.simulation.submittals.isManager ? "Yes" : "No"}{previous?.coverage.submittals && previous.simulation.submittals.isManager !== result.simulation.submittals.isManager && <Pill tone="warn">Baseline: {previous.simulation.submittals.isManager ? "Yes" : "No"}</Pill>}</span> },
                  { label: "Basis", value: result.simulation.submittals.basis },
                ]} /> : <EmptyState title="Submittal manager mappings were not captured." />}
              </Card>
            </div>

            <Card title={`Why members with this role can see different things (${plural(result.members.length, "captured member")})`}
              subtitle="Company grants, additional roles, individual grants, product access and project administrator status combine for each member." flush>
              <RoleMembers result={result} base={base} />
            </Card>
            <p className="text-[11px] text-adsk-gray">To keep an access requirement as a regression check, <TextLink href="/personas?edit=new#editor">save a test persona</TextLink> with the required company, roles and products, then <TextLink href="/tests/regression">add permission tests</TextLink>.</p>
          </>
        )}
      </div>
    </>
  );
}
