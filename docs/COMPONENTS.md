# Forma Change Lab — Components and page conventions

> **Demo branch:** shared UI examples below also describe the full application on [`main`](https://github.com/autodesk-platform-services/forma-change-lab/tree/main). This runtime always supplies the synthetic context, has no sign-in gate or workspace switch, and uses `force-dynamic` in its layout instead of reading authentication cookies.

Everything a page needs to look and behave like the rest of Change Lab. The shell (black header,
workspace switch, sidebar, ribbons, footer) is `src/app/layout.tsx`; pages render only their
content. Theme: `src/app/globals.css` (Autodesk palette from Hub Lens + Change Lab status tokens).

```text
src/components/
  ui.tsx                 primitives (server-compatible): Card, PageHeader, Table…, StatusPill, Button…
  status.ts              tone/label maps for every status union + pure helpers (formatters, grouping…)
  Gate.tsx               WorkspaceGate, SignInRequired, SetupRequired, LiveWriteNotice
  ConfirmAction.tsx      "use client": ConfirmAction, ActionForm, SubmitButton, AutoSubmitSelect, ActionMessage
  DiffList.tsx           grouped change list (+ checkboxes for plain forms)
  PermissionMatrix.tsx   "use client": PermissionMatrix, EditablePermissionMatrix
  AccessTree.tsx         View As folder tree (+ before → after)
  test/RoleSimulation.tsx Server component: captured role/member preview, coverage and product variation
  WaveTimeline.tsx       WaveTimeline (stage chain), ProjectResultsTable
  TestResultsTable.tsx   TestResultsTable, TestSummaryBar
  LifecycleStepper.tsx   Capture → … → Verify
  ModelSummary.tsx       ConfigModel / ModelStats summary
  Nav.tsx                "use client": the sidebar (used by the layout only)
src/app/actions.ts       switchWorkspace(formData), signOut(), type ActionResult
```

Unless marked `"use client"`, a component is **server-compatible**: no hooks, safe in server
components, and also importable from client components.

---

## 1. Page conventions

### Page skeleton (server component)

```tsx
// src/app/packages/page.tsx
import type { Metadata } from "next";
import { getRequestContext } from "@/lib/context";
import { listPackages } from "@/lib/services/packages";
import { WorkspaceGate } from "@/components/Gate";
import { Card, EmptyState, LinkButton, PageHeader, StatusPill, TBody, TD, TH, THead, TR, Table, Time } from "@/components/ui";

export const metadata: Metadata = { title: "Change packages" }; // → "Change packages · Forma Change Lab"

export default async function PackagesPage({ searchParams }: { searchParams: Promise<{ tab?: string }> }) {
  const { ctx, configProblems } = await getRequestContext(); // React-cached: same call the layout made
  if (!ctx) return <WorkspaceGate configProblems={configProblems} />; // live workspace, not signed in / not configured
  const { tab = "open" } = await searchParams; // Next 16: params and searchParams are Promises

  const packages = listPackages(ctx);
  return (
    <>
      <PageHeader
        title="Change packages"
        subtitle="Approved packages are immutable; their content hash is re-checked before every wave."
        actions={<LinkButton href="/sandboxes" variant="primary">New from a sandbox</LinkButton>}
      />
      <Card title="Packages" flush>
        {packages.length === 0 ? (
          <div className="p-4"><EmptyState title="No packages yet." /></div>
        ) : (
          <Table caption="Change packages">
            <THead><TH>Package</TH><TH>Status</TH><TH>Created</TH></THead>
            <TBody>
              {packages.map((pkg) => (
                <TR key={pkg.id}>
                  <TD>{pkg.id} · {pkg.title}</TD>
                  <TD><StatusPill kind="package" value={pkg.status} /></TD>
                  <TD muted><Time value={pkg.createdAt} mode="relative" /></TD>
                </TR>
              ))}
            </TBody>
          </Table>
        )}
      </Card>
    </>
  );
}
```

Rules:

- **Always** start with `getRequestContext()` before calling services. This branch always returns
  the synthetic context. The `WorkspaceGate` and sign-in examples apply to the full application
  on `main`; never add a live source or authentication-cookie lookup to this demo.
- Records are per workspace. A detail page whose record is missing calls `notFound()` (from
  `next/navigation`); `src/app/not-found.tsx` explains that demo and live records never mix.
- Every demo page is dynamic through the layout's `export const dynamic = "force-dynamic"`.
- Wrap the page in nothing: the layout already provides `<main>` (max-width 1500px, padding).
  Lay out with plain Tailwind (`grid gap-4 lg:grid-cols-3`, `space-y-4`).
- Long reads (live capture) are fine in server components; `src/app/loading.tsx` shows a skeleton.
- Clock-dependent output (`relativeTime`, `<Time mode="relative">`) only in server components.

### Server actions

Put a page's actions in `src/app/<route>/actions.ts`:

```ts
"use server";

import { revalidatePath } from "next/cache";
import type { ActionResult } from "@/app/actions";
import { requireServiceContext } from "@/lib/context";
import { startWave } from "@/lib/services/deployments";

export async function startWaveAction(formData: FormData): Promise<ActionResult> {
  try {
    const ctx = await requireServiceContext(); // throws LiveSignInRequiredError when signed out
    const deploymentId = String(formData.get("deploymentId") ?? "");
    const waveIndex = Number(formData.get("waveIndex"));
    // The typed confirmation is re-checked server-side by the service.
    startWave(ctx, deploymentId, waveIndex, { confirm: String(formData.get("confirm") ?? "") });
    revalidatePath(`/deployments/${deploymentId}`);
    return { ok: true, message: `Wave ${waveIndex} started.` };
  } catch (error) {
    // Return, don't throw: Next strips thrown messages in production.
    return { ok: false, message: error instanceof Error ? error.message : String(error) };
  }
}
```

Two action shapes, and which components take which:

| Shape | Use with |
| --- | --- |
| `(formData: FormData) => Promise<ActionResult>` where `ActionResult = { ok: boolean; message?: string }` | `ConfirmAction`, `ActionForm`, `EditablePermissionMatrix.onSetLevel` — they show `message` inline (teal for ok, red for failure). |
| `(formData: FormData) => Promise<void>` | A plain `<form action={…}>` (React's type requires `void`). Finish with `revalidatePath(…)` and/or `redirect(…)`. Errors go to `error.tsx`. |

Both are single-argument — **not** the `(prevState, formData)` form of `useActionState`; the
client wrappers handle state. A thrown error in an `ActionResult` action is caught and shown as
`{ ok: false }`; `redirect()`/`notFound()` still work.

`ActionResult` is exported from `@/app/actions` (also re-exported by `@/components/ConfirmAction`).

### Forms

- Plain `<form action={serverAction}>` with `Field`/`Input`/`Select`/`Textarea`/`Checkbox` from
  `ui.tsx` and `<SubmitButton>` (client; shows pending state) from `ConfirmAction.tsx`.
- Hidden ids: `<input type="hidden" name="sandboxId" value={sandbox.id} />`, or the `hidden` prop of
  `ActionForm`/`ConfirmAction`.
- Multi-select of changes: `<DiffList selectable name="changeIds" … />` inside the form, then
  `formData.getAll("changeIds").map(String)` (may be empty — say so in the result).
- Filters that re-render the page: `<form method="get">` with `AutoSubmitSelect` (submits on
  change, `<noscript>` button fallback), then read `searchParams`.

### Writes to Forma

Anything that writes to the live hub (start wave, retry project, execute rollback, create a
sandbox project) uses `ConfirmAction` with the record id as the phrase, preceded by
`<LiveWriteNotice workspace={ctx.workspace} … />`. The notice adapts to the demo workspace.

### Links

- `LinkButton` / `TextLink` / `Link` for app pages.
- **Never** `next/link` for `/api/*` (sign-in) or `?workspace=…` (the proxy switches workspace on
  GET; a prefetch would flip it). `LinkButton`/`TextLink` detect these and render a plain `<a>`
  (`isNativeHref(href)`); otherwise pass `native`.
- Workspace switch from a page: `<LinkButton href="?workspace=demo" native>Use the demo hub</LinkButton>`.

### Client components

`"use client"` files may import from lib only: types (`import type`), `@/lib/model/permissions`,
`@/lib/model/model`. Never `keys.ts` (node:crypto), store, services, sources, aps, context. They
may import `@/components/ui` and `@/components/status` (both client-safe). Functions exported from a
`"use client"` file can't be called on the server — that's why all matrix/diff logic lives in
`status.ts`.

### Colour and tone

Tones (`type Tone`): `good` teal tint (verified, pass, API) · `warn` gold (exception, needs
validation, paused) · `bad` the brand red `#D34612` (failed, blocker) · `info` blue (running, in
review) · `accent` Yellow (the action accent; black text, `#D5D5CB` border) · `default` light gray.
Use `StatusPill` for statuses instead of choosing tones by hand. Theme utilities:
`bg-adsk-*`, `text-adsk-*`, `border-adsk-*` (black, white, gray, offwhite, gold, blue, teal, yellow,
lightgray, link, linkvisited) and status tokens `bg-status-pass/15`, `text-status-fail`,
`border-status-warn`, `bg-status-info/10`, `status-neutral`. Fonts: `font-legend` (headings,
badges; h1–h4 get it automatically) and Artifakt Element body. Density: body is 13px; tables and
chrome use `text-xs` / `text-[11px]` / `text-[10px]`. Focus rings are global (yellow on a black
hairline) — don't remove outlines.

---

## 2. `@/components/ui`

```ts
import { Card, PageHeader, StatusPill, … } from "@/components/ui";
```

### Containers

```ts
Card(props: {
  title?: ReactNode; subtitle?: ReactNode;
  action?: ReactNode;            // right side of the header
  children: ReactNode; footer?: ReactNode;
  className?: string; bodyClassName?: string;
  flush?: boolean;               // no body padding (tables edge to edge)
  id?: string;
})
Section(props: { title: ReactNode; description?: ReactNode; actions?: ReactNode; children: ReactNode; id?: string; className?: string })
PageHeader(props: {
  title: ReactNode; subtitle?: ReactNode; actions?: ReactNode;
  breadcrumbs?: Array<{ label: string; href?: string }>; // last crumb is the current page
  meta?: ReactNode;              // pills under the title
})
EmptyState(props: { title: string; children?: ReactNode; action?: ReactNode })
Callout(props: { tone?: "info" | "warn" | "danger" | "success"; title?: ReactNode; children?: ReactNode; className?: string; role?: "alert" | "status" | "note" })
Disclosure(props: { summary: ReactNode; children: ReactNode; defaultOpen?: boolean; className?: string }) // <details> with chevron
```

```tsx
<PageHeader
  title="CP-0024 · 2027 Standard Project Permissions"
  breadcrumbs={[{ label: "Change packages", href: "/packages" }, { label: "CP-0024" }]}
  meta={<><StatusPill kind="package" value={pkg.status} /><Pill>{pkg.changes.length} changes</Pill></>}
  actions={<LinkButton href={`/deployments/new?package=${pkg.id}`} variant="primary">Plan deployment</LinkButton>}
/>
<Callout tone="warn" title="Hash mismatch">The package content changed after approval.</Callout>
```

### Numbers and status

```ts
Stat(props: { label: string; value: ReactNode /* numbers get thousands separators */; hint?: ReactNode; tone?: "default" | "good" | "warn" | "bad"; href?: string })
Pill(props: { children: ReactNode; tone?: Tone; title?: string; className?: string })
StatusPill<K extends StatusKind>(props: { kind: K; value: StatusValues[K]; title?: string; dot?: boolean; className?: string })
StatusDot(props: { tone?: Tone; label?: string })
StatusIcon(props: { tone: Tone; label: string; size?: "sm" | "md" })   // ✓ ✕ ! • –
SupportBadge(props: { support: ChangeSupport; className?: string })    // API / Needs validation / Manual + tooltip
SupportLegend(props: { className?: string })                           // the three levels explained
RiskBadge(props: { risk: "low" | "medium" | "high"; hideLow?: boolean })
DomainChips(props: { domains: Domain[]; showMissing?: boolean; className?: string })
BarList(props: { items: Array<{ key: string; label: string; count: number; href?: string }>; emptyLabel?: string; tone?: Tone })
ProgressBar(props: { value: number; max?: number; tone?: Tone; label?: string; showValue?: boolean; className?: string })
Meter(props: { segments: Array<{ value: number; tone: Tone; label: string }>; total?: number; label?: string; height?: "xs" | "sm" | "md"; className?: string })
```

`StatusPill` kinds (`StatusKind`) and their value unions:

| kind | values from `types.ts` |
| --- | --- |
| `package` | `PackageStatus` |
| `deployment` | `DeploymentStatus` |
| `wave` | `WaveStatus` |
| `project` | `ProjectResultStatus` |
| `apply` | `ApplyStatus` |
| `test` | `TestStatus` |
| `rollback` / `rollbackItem` | `Rollback["status"]` / `RollbackItem["status"]` |
| `sandbox` / `sandboxKind` | `Sandbox["status"]` / `Sandbox["kind"]` |
| `validation` | `ReleaseValidation["status"]` |
| `severity` | `Severity` |
| `support` | `ChangeSupport` |
| `risk` | `Change["risk"]` |
| `op` | `Change["op"]` |
| `approval` | `ApprovalDecision` |
| `snapshot` | `SnapshotKind` |
| `waveKind` | `Wave["kind"]` |

```tsx
<div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
  <Stat label="Awaiting approval" value={summary.counts.awaitingApproval} href="/approvals" tone={summary.counts.awaitingApproval ? "warn" : "default"} />
</div>
<StatusPill kind="wave" value={wave.status} />            // "Passed with exceptions", gold
<SupportBadge support={change.support} />
<Meter total={20} label="Wave 1" segments={[{ value: 19, tone: "good", label: "verified" }, { value: 1, tone: "warn", label: "exceptions" }]} />
```

### Buttons and links

```ts
type ButtonVariant = "primary" /* yellow */ | "secondary" | "danger" | "ghost" | "dark" /* on black */;
type ButtonSize = "xs" | "sm" | "md";
Button(props: ComponentPropsWithoutRef<"button"> & { variant?: ButtonVariant; size?: ButtonSize })  // HTML default type is "submit"
LinkButton(props: { href: string; variant?: ButtonVariant; size?: ButtonSize; children: ReactNode; className?: string; native?: boolean; title?: string; disabled?: boolean; "aria-label"?: string })
TextLink(props: { href: string; children: ReactNode; className?: string })
buttonClass(variant?: ButtonVariant, size?: ButtonSize, extra?: string): string   // style a <summary>/<label> like a button
isNativeHref(href: string): boolean
```

### Tabs (link-based)

```ts
Tabs(props: {
  tabs: Array<{ id: string; label: string; count?: number; href?: string }>;
  active: string;
  param?: string;                 // default "tab"
  basePath?: string;              // default "" (current path)
  query?: Record<string, string | undefined>; // other params to keep
  label?: string;
})
```

```tsx
const { tab = "changes" } = await searchParams;
<Tabs active={tab} basePath={`/packages/${pkg.id}`} tabs={[
  { id: "changes", label: "Changes", count: pkg.changes.length },
  { id: "tests", label: "Tests" },
  { id: "approvals", label: "Approvals", count: pkg.approvals.length },
]} />
{tab === "changes" && <DiffList changes={pkg.changes} />}
```

### Tables (dense)

```ts
Table(props: { children: ReactNode; caption?: string /* sr-only */; className?: string; minWidth?: string /* e.g. "48rem" */ })
THead(props: { children: ReactNode /* TH cells; wrapped in one <tr> */; sticky?: boolean })
TBody(props: { children: ReactNode })
TR(props: { children: ReactNode; tone?: Tone /* row tint */; className?: string; id?: string })
TH(props: { children?: ReactNode; align?: "left" | "right" | "center"; className?: string; title?: string; scope?: "col" | "row" })
TD(props: { children?: ReactNode; align?; mono?: boolean; muted?: boolean; nowrap?: boolean; className?: string; colSpan?: number; title?: string })
```

Inside a `Card`, use `flush` so the table runs edge to edge.

### Text, time, data

```ts
KeyValue(props: { items: Array<{ label: string; value: ReactNode; hint?: string }>; columns?: 1 | 2 | 3 | 4; className?: string })
Code(props: { children: ReactNode; className?: string })                 // inline: ids, env vars
Mono(props: { children: ReactNode; muted?: boolean; className?: string }) // hashes, request lines
CodeBlock(props: { children: ReactNode; maxHeight?: string; className?: string })
Chip(props: { children: ReactNode; title?: string; className?: string })
Time(props: { value: string | number | Date | null | undefined; mode?: "relative" | "date" | "datetime" })
```

```tsx
<KeyValue columns={3} items={[
  { label: "Content hash", value: <Mono>{pkg.contentHash?.slice(0, 12)}</Mono> },
  { label: "Baseline", value: <TextLink href={`/snapshots/${pkg.baselineSnapshotId}`}>{pkg.baselineSnapshotId}</TextLink> },
  { label: "Submitted", value: <Time value={pkg.submittedAt} /> },
]} />
```

### Form controls

```ts
labelClass: string; inputClass: string;
Field(props: { label: ReactNode; htmlFor?: string; hint?: ReactNode; error?: ReactNode; children: ReactNode; className?: string })
Input / Select / Textarea (props: the element's own props)
Checkbox(props: input props without "type" & { label: ReactNode; hint?: ReactNode })
```

```tsx
<form action={createPersonaAction} className="grid gap-3 md:grid-cols-2">
  <Field label="Name" htmlFor="name"><Input id="name" name="name" required /></Field>
  <Field label="Company" htmlFor="company">
    <Select id="company" name="companyName">{companies.map((c) => <option key={c.key}>{c.name}</option>)}</Select>
  </Field>
  <Checkbox name="projectAdmin" label="Project administrator" />
  <div><SubmitButton pendingLabel="Saving…">Save persona</SubmitButton></div>
</form>
```

### Formatters (re-exported from `status.ts`)

```ts
formatDate(v): string          // "2026-10-01" (UTC)
formatDateTime(v): string      // "2026-10-01 14:05Z" (UTC)
relativeTime(v, now?): string  // "5m ago", "in 10m", date after 60 days — server only
formatDuration(ms): string     // "850ms", "4.2s", "3m 05s"
durationBetween(a, b): string
formatCount(n): string         // "1,234"
plural(n, "project", "projects"?): string
percent(part, total): number
humanize("passed_with_exceptions"): "Passed with exceptions"
statusMeta(kind, value): { label; tone; hint? }   statusLabel(kind, value)   statusTone(kind, value)
```

---

## 3. `@/components/status` (pure, server + client + tests)

Use these instead of re-deriving in pages:

```ts
STATUS, statusMeta, statusLabel, statusTone, historyTone, type Tone, type StatusKind, type StatusValues
SUITE_ORDER, SUITE_LABELS, SUITE_HINTS, HISTORY_KIND_LABELS, SUBJECT_TYPE_LABELS, SUBJECT_TYPE_ORDER
LIFECYCLE_STAGES, LIFECYCLE_HINTS, LIFECYCLE_HREFS, NAV_GROUPS, activeNavHref(pathname, search)
describeActions(actions): "View + Download" | "No access" | "View + Upload (custom)"
describeDelta(before, after): "gains Edit" | "loses Download" | "View + Download → Upload only" | "unchanged"
formatValue(value, field?), fieldLabel(field), changeFieldRows(change)
groupChanges(changes): ChangeGroup[]          changeCounts(changes): { total, add, remove, modify, api, needsValidation, manual, highRisk, irreversible }
folderTree(folders): Array<{ folder; depth }>
buildPermissionMatrix({ folders, permissions, before?, highlight?, subjects? }): { subjects; rows }
permissionHighlights(changes): Record<permissionKey, "added" | "removed" | "changed">
compareAccessRows(files, compareTo?): AccessRow[]
waveCounts(wave), applyCounts(apply), applySummaryText(apply), verificationCounts(checks)
summarizeResults(results), testSummaryText(summary), testSummaryTone(summary), groupResultsBySuite(results)
MODEL_STAT_FIELDS
normalizeName(name) / matrixPermissionKey(folderKey, type, subjectKey)  // client-safe mirrors of keys.ts
```

---

## 4. Gates — `@/components/Gate`

```ts
WorkspaceGate(props: { configProblems: string[] })   // SetupRequired if problems, else SignInRequired
SignInRequired(props: { reason?: string })            // explains 3-legged sign-in + hub-membership check; Sign in / Use the demo hub
SetupRequired(props: { problems: string[] })          // .env.local instructions
LiveWriteNotice(props: { workspace?: Workspace /* default "live" */; action?: string; projects?: number; className?: string })
```

```tsx
<LiveWriteNotice workspace={ctx.workspace} action={`Starting ${wave.name}`} projects={wave.projectIds.length} />
```

---

## 5. Client helpers — `@/components/ConfirmAction` (`"use client"`)

```ts
type FormAction = (formData: FormData) => Promise<ActionResult | void>;

ConfirmAction(props: {
  action: FormAction;
  phrase: string;               // exact text to type, e.g. deployment.id
  warning: ReactNode;           // what will happen
  title?: ReactNode;
  submitLabel: ReactNode; pendingLabel?: ReactNode;
  variant?: ButtonVariant;      // default "danger"
  hidden?: Record<string, string | number | undefined>;
  confirmName?: string;         // field carrying the typed text, default "confirm"
  children?: ReactNode;         // extra fields (comment…)
  disabled?: boolean;
  className?: string;
})
ActionForm(props: { action: FormAction; children?: ReactNode; submitLabel: ReactNode; pendingLabel?: ReactNode; variant?; size?; hidden?; className?; inline?: boolean; disabled?: boolean })
SubmitButton(props: { children: ReactNode; pendingLabel?: ReactNode; variant?; size?; disabled?; className?; name?; value?; title? })  // useFormStatus
AutoSubmitSelect(props: select props without onChange)   // requestSubmit() on change
ActionMessage(props: { result: ActionResult | null | undefined })
runAction(action, formData): Promise<ActionResult | null>   // the wrapper the above use
```

The submit button stays disabled until the input equals `phrase` (trimmed). The typed value is
submitted as `confirm`; **the server must re-check it** (`startWave`/`executeRollback` take
`{ confirm }`). After `ok`, the input clears.

```tsx
<LiveWriteNotice workspace={ctx.workspace} action={`Starting ${wave.name}`} projects={wave.projectIds.length} />
<ConfirmAction
  action={startWaveAction}
  phrase={deployment.id}
  title={`Start ${wave.name}`}
  warning={<>Applies {pkg.changes.length} changes to {wave.projectIds.length} projects, one at a time, then verifies each.</>}
  submitLabel={`Start ${wave.name}`}
  pendingLabel="Starting…"
  variant="primary"
  hidden={{ deploymentId: deployment.id, waveIndex: wave.index }}
/>

<ActionForm action={runTestsAction} submitLabel="Run tests" pendingLabel="Running…" variant="primary" hidden={{ sandboxId: sandbox.id }} />
```

---

## 6. Domain components

### DiffList — `@/components/DiffList`

```ts
DiffList(props: {
  changes: Change[];
  selectable?: boolean;      // checkbox per change, name = `name`, value = change.id
  selectedIds?: string[];    // initially checked; omitted ⇒ all checked
  name?: string;             // default "changeIds"
  compact?: boolean;         // one line each, no before/after
  emptyLabel?: string;
  disabledIds?: string[];
  expanded?: boolean;        // open every before/after table
})
ChangeOpIcon(props: { op: Change["op"] })
ChangeFieldTable(props: { change: Change })
```

Groups by `change.group` in input order (diff order), with counts and `+n −n ~n`; each row: op
icon, label, `SupportBadge`, `RiskBadge` (medium/high), "Not reversible", entity · key, and a
before/after table (permission action lists read as levels).

```tsx
<form action={createPackageAction} className="space-y-3">
  <input type="hidden" name="sandboxId" value={sandbox.id} />
  <SupportLegend />
  <DiffList changes={changes} selectable />
  <SubmitButton>Create package from selected changes</SubmitButton>
</form>
```

### PermissionMatrix / EditablePermissionMatrix — `@/components/PermissionMatrix` (`"use client"`)

```ts
type PermissionMatrixProps = {
  folders: FolderNode[];
  permissions: FolderPermission[];         // explicit rows (after)
  before?: FolderPermission[];             // e.g. baseline → "Download → View" cells, derived highlights
  highlight?: Record<string, "added" | "removed" | "changed">; // keyed by permissionKey; overrides derivation
  subjects?: Array<{ type: SubjectType; key: string; name: string }>; // extra columns
  showInherited?: boolean;                 // default true (gray)
  caption?: string; emptyLabel?: string; maxHeight?: string /* default "70vh" */;
};
PermissionMatrix(props: PermissionMatrixProps)
EditablePermissionMatrix(props: PermissionMatrixProps & {
  onSetLevel: (formData: FormData) => Promise<ActionResult | void>;
  hidden?: Record<string, string>;         // e.g. { sandboxId }
  roles?: Array<{ key?: string; name: string }>;      // "Add column" choices (Role[] fits)
  companies?: Array<{ key?: string; name: string }>;  // (Company[] fits)
  groups?: Array<{ key?: string; name: string }>;     // default [{ name: "Everyone" }]
  disabled?: boolean;
})
```

Rows are folders in tree order (siblings by name, numeric), columns roles → companies → groups →
users. Bold = explicit level (`LEVEL_SHORT`), gray = inherited from a parent, `*` = custom action
set. Highlights: teal added, gold changed, red struck-through removed.

`onSetLevel` receives `folderPath`, `subjectType`, `subjectKey`, `subjectName`, `level`
(`PermissionLevel`, `"NONE"` removes the explicit row) + `hidden` — exactly an `Edit` of type
`set_permission`:

```ts
export async function setLevelAction(formData: FormData): Promise<ActionResult> {
  try {
    const ctx = await requireServiceContext();
    const sandboxId = String(formData.get("sandboxId"));
    applySandboxEdits(ctx, sandboxId, [{
      type: "set_permission",
      folderPath: String(formData.get("folderPath")),
      subjectType: String(formData.get("subjectType")) as SubjectType,
      subjectKey: String(formData.get("subjectKey")),
      subjectName: String(formData.get("subjectName")),
      level: String(formData.get("level")) as PermissionLevel,
    }]);
    revalidatePath(`/sandboxes/${sandboxId}`);
    return { ok: true };
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : String(error) };
  }
}
```

```tsx
// read-only diff view: server code may compute highlights from status.ts
import { permissionHighlights } from "@/components/status";
<PermissionMatrix folders={working.folders} permissions={working.permissions} before={baseline.permissions} />
<PermissionMatrix folders={m.folders} permissions={m.permissions} highlight={permissionHighlights(pkg.changes)} />

// editor
<EditablePermissionMatrix folders={sandbox.working.folders} permissions={sandbox.working.permissions}
  before={baseline.model.permissions} onSetLevel={setLevelAction} hidden={{ sandboxId: sandbox.id }}
  roles={sandbox.working.roles} companies={sandbox.working.companies} disabled={sandbox.status !== "active"} />
```

Do not import `buildPermissionMatrix` from this file on the server — import it from `status.ts`.

### AccessTree — `@/components/AccessTree`

```ts
AccessTree(props: {
  files: FileAccess[];          // SimulationResult.files (the "after")
  compareTo?: FileAccess[];     // the "before" (baseline simulation)
  beforeLabel?: string; afterLabel?: string;  // defaults "Before" / "After"
  showGrants?: boolean;         // "via" chips, default true; dashed = inherited
  onlyChanged?: boolean;
  emptyLabel?: string;
})
LevelPill(props: { level: PermissionLevel; actions?: PermissionAction[] })
```

```tsx
const after = simulate(ctx, { personaId, target: { kind: "sandbox", id } });
const before = simulate(ctx, { personaId, target: { kind: "sandbox", id }, baseline: true });
<AccessTree files={after.files} compareTo={before.files} beforeLabel="Baseline" afterLabel="Sandbox" onlyChanged />
```

### WaveTimeline / ProjectResultsTable — `@/components/WaveTimeline`

```ts
type WaveStage = { index?: number; name: string; kind?: Wave["kind"]; status: WaveStatus;
  verified: number; exceptions: number; failed: number; total: number; startedAt?: string; completedAt?: string };
waveStages(deployment: Pick<Deployment, "waves">): WaveStage[]
WaveTimeline(props: {
  deployment?: Pick<Deployment, "waves">;
  stages?: WaveStage[];          // overrides; HomeSummary.activeDeployment.waves fits
  activeIndex?: number;          // default: running → paused → first pending
  waveHref?: (stage: WaveStage, position: number) => string | undefined;
  compact?: boolean;
})
ProjectResultsTable(props: {
  results: ProjectResult[];
  projectHref?: (result: ProjectResult) => string | undefined;
  testRunHref?: (testRunId: string) => string;
  actions?: (result: ProjectResult) => ReactNode;   // per-row controls
  emptyLabel?: string;
})
```

```tsx
<WaveTimeline deployment={deployment} waveHref={(_, i) => `/deployments/${deployment.id}?wave=${i}`} />
<ProjectResultsTable
  results={wave.results}
  testRunHref={(id) => `/tests/runs/${id}`}
  actions={(r) => r.status === "exception" ? (
    <ActionForm action={acceptExceptionAction} submitLabel="Accept" size="xs" hidden={{ deploymentId: deployment.id, waveIndex: wave.index, projectId: r.projectId }} />
  ) : null}
/>
// home page
{summary.activeDeployment && <WaveTimeline stages={summary.activeDeployment.waves} compact />}
```

### TestResultsTable / TestSummaryBar — `@/components/TestResultsTable`

```ts
TestResultsTable(props: { results: TestResult[]; groupBySuite?: boolean /* default true */; hidePassed?: boolean; testHref?: (testId: string) => string; emptyLabel?: string })
TestSummaryBar(props: { summary: TestSummary; label?: string })
```

```tsx
<TestSummaryBar summary={run.summary} label={`Run ${run.id}`} />
<TestResultsTable results={run.results} testHref={(id) => `/tests/regression?test=${id}`} />
```

### LifecycleStepper — `@/components/LifecycleStepper`

```ts
LifecycleStepper(props: {
  current?: LifecycleStage;      // earlier stages ✓, current yellow
  stages?: Array<{ stage: LifecycleStage; count?: number; label?: string; href?: string }>; // HomeSummary.lifecycle fits
  showRollback?: boolean;
  compact?: boolean;
  label?: string;
})
```

```tsx
<LifecycleStepper stages={summary.lifecycle} showRollback />
<LifecycleStepper current="Approve" compact />
```

### ModelSummary — `@/components/ModelSummary`

```ts
ModelSummary(props: { model?: ConfigModel; stats?: ModelStats; domains?: Domain[]; warnings?: string[];
  compact?: boolean; showDomains?: boolean; showMissingDomains?: boolean })
```

Counts whose domain was not captured show "—" (absent is "not captured", never 0).

```tsx
<ModelSummary model={snapshot.model} showMissingDomains />
<ModelSummary stats={snapshot.stats} domains={snapshot.domains} warnings={snapshot.warnings} compact />
```

---

## 7. Shell (for reference — pages don't render these)

- `src/app/layout.tsx`: black header (Autodesk mark, "Forma Change Lab", `internal`), the
  two-segment workspace switch (each segment a POST form to `switchWorkspace`), user + Sign out
  (`signOut` server action: destroys the local session, no Autodesk call, back to demo) or
  "Sign in with Autodesk" (`/api/aps/login`). Ribbons: demo ("Synthetic demo hub — nothing here
  touches Autodesk"), live signed-in (hub + who), live misconfigured (problems), or "Workspace
  unavailable" when the request context failed. Sidebar `<Nav>` (5 groups, 21 links), skip link,
  `<main id="main">`, trademark footer. Page titles: `export const metadata = { title: "…" }`.
- `Nav` accepts `badges?: Partial<Record<href, number | string>>` for count badges.
- `error.tsx` (client) shows the message + digest, "Try again" (re-render, never a write retry),
  sign-in when relevant, home and demo links. `not-found.tsx` explains per-workspace records.
  `loading.tsx` is a skeleton.

### Comparison summaries

`src/components/build/ComparisonSummary.tsx` exports two server-compatible components used by the change explorer and snapshot comparison pages:

- `ChangeSupportSummary({ changes: Change[] })` shows API, needs-validation and manual counts, high risk and irreversibility, plus the support legend. Pass the complete change list so filtering does not hide the overall support mix.
- `ComparisonCoverage({ before: ConfigModel, after: ConfigModel })` shows shared captured domains and warns about domains captured on only one side. Those unmatched domains are excluded from the diff.

`WavePlanner` accepts optional `manualPromotionRequired` (default false). Live pages pass true to keep manual promotion checked and disabled, with a submitted hidden value.

## 8. Testing components

`tests/components.test.ts` renders every component with `react-dom/server` in a child Node
process (the test runner's `react-server` condition has no `react-dom/server`, and Node can't run
JSX), transpiling `.tsx` with the project's TypeScript and stubbing `next/link`,
`next/navigation`, `next/image`. Add a fixture to `SCRIPT` and assert on the markup.
`COMPONENTS_RENDER_DUMP=/path/out.json npm test` writes every rendered fixture for inspection.
