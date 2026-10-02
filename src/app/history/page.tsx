import type { Metadata } from "next";
import Link from "next/link";
import { AutoSubmitSelect } from "@/components/ConfirmAction";
import { WorkspaceGate } from "@/components/Gate";
import { FilterChips } from "@/components/operate/Notices";
import { firstParam, type SearchParams } from "@/components/operate/format";
import { HISTORY_KIND_LABELS, formatDate, formatDateTime, historyTone, plural } from "@/components/status";
import {
  Card,
  Code,
  CodeBlock,
  Disclosure,
  EmptyState,
  Field,
  LinkButton,
  PageHeader,
  Pill,
  StatusIcon,
  TBody,
  TD,
  TH,
  THead,
  TR,
  Table,
  Tabs,
  TextLink,
  Time,
} from "@/components/ui";
import { getRequestContext } from "@/lib/context";
import type { HistoryKind, ReleaseHistoryEntry } from "@/lib/model/types";
import type { ServiceContext } from "@/lib/services/context";
import { hrefFor, releaseHistory } from "@/lib/services/history";
import { AUDIT_LIMITS, auditEntityTypes, auditLog } from "./audit";

export const metadata: Metadata = { title: "Release history" };

const KIND_ORDER: HistoryKind[] = ["package", "approval", "deployment", "wave", "validation", "rollback", "test", "sandbox", "snapshot", "settings"];

const TONE_LABEL: Record<NonNullable<ReleaseHistoryEntry["tone"]>, string> = {
  default: "Recorded",
  good: "Success",
  warn: "Needs attention",
  bad: "Failure or cancellation",
};

function historyHref(params: Record<string, string | undefined>): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) if (value) search.set(key, value);
  const text = search.toString();
  return text ? `/history?${text}` : "/history";
}

function isKind(value: string | undefined): value is HistoryKind {
  return Boolean(value && value in HISTORY_KIND_LABELS);
}

export default async function HistoryPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const { ctx, configProblems } = await getRequestContext();
  if (!ctx) return <WorkspaceGate configProblems={configProblems} />;
  const query = await searchParams;
  const tab = firstParam(query.tab) === "audit" ? "audit" : "timeline";

  return (
    <>
      <PageHeader
        title="Release history"
        subtitle="Every capture, sandbox, test run, package, approval, wave, validation and rollback in this workspace — read from the append-only audit log."
        actions={
          <LinkButton href={`/history/export${tab === "audit" && firstParam(query.entity) ? `?entity=${encodeURIComponent(firstParam(query.entity) ?? "")}` : ""}`} native>
            Export audit log (CSV)
          </LinkButton>
        }
      />
      <Tabs
        active={tab}
        label="History views"
        tabs={[
          { id: "timeline", label: "Release timeline", href: "/history" },
          { id: "audit", label: "Audit log", href: "/history?tab=audit" },
        ]}
      />
      {tab === "timeline" ? <Timeline ctx={ctx} query={query} /> : <AuditLog ctx={ctx} query={query} />}
    </>
  );
}

function Timeline({ ctx, query }: { ctx: ServiceContext; query: SearchParams }) {
  const kindParam = firstParam(query.kind);
  const kind = isKind(kindParam) ? kindParam : undefined;
  const evidence = firstParam(query.evidence) === "1";
  const limit = firstParam(query.limit) === "all" ? 5000 : 300;

  const all = releaseHistory(ctx, { includeEvidence: evidence, limit: 5000 });
  const counts = new Map<HistoryKind, number>();
  for (const entry of all) counts.set(entry.kind, (counts.get(entry.kind) ?? 0) + 1);
  const filtered = kind ? all.filter((entry) => entry.kind === kind) : all;
  const shown = filtered.slice(0, limit);

  const days: Array<{ day: string; entries: ReleaseHistoryEntry[] }> = [];
  for (const entry of shown) {
    const day = formatDate(entry.at);
    const last = days[days.length - 1];
    if (last && last.day === day) last.entries.push(entry);
    else days.push({ day, entries: [entry] });
  }

  const keep = { evidence: evidence ? "1" : undefined };
  const chips = [
    { id: "all", label: "All", count: all.length, href: historyHref(keep) },
    ...KIND_ORDER.filter((item) => (counts.get(item) ?? 0) > 0 || item === kind).map((item) => ({
      id: item,
      label: HISTORY_KIND_LABELS[item],
      count: counts.get(item) ?? 0,
      href: historyHref({ ...keep, kind: item }),
    })),
  ];

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <FilterChips chips={chips} active={kind ?? "all"} label="Filter by kind" />
        <Link
          href={historyHref({ kind, evidence: evidence ? undefined : "1" })}
          scroll={false}
          className="text-[11px] text-adsk-link hover:underline"
        >
          {evidence ? "Hide per-project evidence" : "Show per-project evidence (deployment captures and test runs)"}
        </Link>
      </div>

      {shown.length === 0 ? (
        <EmptyState
          title={kind ? `No ${HISTORY_KIND_LABELS[kind].toLowerCase()} entries yet.` : "Nothing has happened in this workspace yet."}
          action={<LinkButton href="/snapshots">Capture a baseline</LinkButton>}
        >
          The history fills in as you capture snapshots, build sandboxes, run tests, approve packages and deploy them.
        </EmptyState>
      ) : (
        <Card flush>
          <ol aria-label="Release timeline">
            {days.map((group) => (
              <li key={group.day} className="border-b border-adsk-lightgray last:border-b-0">
                <h2 className="sticky top-0 bg-adsk-offwhite px-4 py-1.5 font-legend text-[11px] text-adsk-black">
                  <time dateTime={group.day}>{group.day}</time>
                  <span className="ml-2 font-normal text-adsk-gray">{plural(group.entries.length, "event")}</span>
                </h2>
                <ul>
                  {group.entries.map((entry, index) => {
                    const tone = historyTone(entry.tone);
                    return (
                      <li key={`${entry.at}-${index}`} className="flex items-start gap-3 border-t border-adsk-offwhite px-4 py-2 first:border-t-0">
                        <span className="tnum w-12 shrink-0 pt-0.5 text-[11px] text-adsk-gray" title={formatDateTime(entry.at)}>
                          {formatDateTime(entry.at).slice(11)}
                        </span>
                        <span className="pt-0.5">
                          <StatusIcon tone={tone} label={TONE_LABEL[entry.tone ?? "default"]} />
                        </span>
                        <div className="min-w-0 flex-1">
                          <p className="text-xs text-adsk-black">
                            {entry.href ? (
                              <TextLink href={entry.href} className="text-adsk-black hover:text-adsk-link">
                                {entry.title}
                              </TextLink>
                            ) : (
                              entry.title
                            )}
                          </p>
                          <p className="mt-0.5 text-[11px] text-adsk-gray">
                            {entry.detail}
                            {entry.actor && <> · {entry.actor}</>}
                          </p>
                        </div>
                        <Pill className="shrink-0">{HISTORY_KIND_LABELS[entry.kind]}</Pill>
                      </li>
                    );
                  })}
                </ul>
              </li>
            ))}
          </ol>
          {filtered.length > shown.length && (
            <div className="border-t border-adsk-lightgray px-4 py-2.5 text-xs text-adsk-gray">
              Showing the latest {shown.length} of {filtered.length}.{" "}
              <Link href={historyHref({ kind, evidence: evidence ? "1" : undefined, limit: "all" })} scroll={false} className="text-adsk-link hover:underline">
                Show all
              </Link>
            </div>
          )}
        </Card>
      )}
    </div>
  );
}

function AuditLog({ ctx, query }: { ctx: ServiceContext; query: SearchParams }) {
  const types = auditEntityTypes(ctx);
  const entityParam = firstParam(query.entity);
  const entity = types.some((item) => item.type === entityParam) ? entityParam : undefined;
  const limitParam = Number(firstParam(query.limit));
  const limit = (AUDIT_LIMITS as readonly number[]).includes(limitParam) ? limitParam : AUDIT_LIMITS[0];
  const entries = auditLog(ctx, { entityType: entity, limit });
  const total = entity ? (types.find((item) => item.type === entity)?.count ?? 0) : types.reduce((sum, item) => sum + item.count, 0);

  return (
    <div className="space-y-4">
      <form method="get" className="flex flex-wrap items-end gap-3">
        <input type="hidden" name="tab" value="audit" />
        <Field label="Entity" htmlFor="audit-entity" className="w-56">
          <AutoSubmitSelect id="audit-entity" name="entity" defaultValue={entity ?? ""}>
            <option value="">All entities ({types.reduce((sum, item) => sum + item.count, 0)})</option>
            {types.map((item) => (
              <option key={item.type} value={item.type}>
                {item.type} ({item.count})
              </option>
            ))}
          </AutoSubmitSelect>
        </Field>
        <Field label="Show" htmlFor="audit-limit" className="w-40">
          <AutoSubmitSelect id="audit-limit" name="limit" defaultValue={String(limit)}>
            {AUDIT_LIMITS.map((value) => (
              <option key={value} value={value}>
                Latest {value}
              </option>
            ))}
          </AutoSubmitSelect>
        </Field>
        <p className="pb-2 text-[11px] text-adsk-gray">
          {entries.length < total ? `Showing the latest ${entries.length} of ${total}.` : `${plural(total, "entry", "entries")}.`} Append-only:
          entries are never edited or removed.
        </p>
      </form>

      <Card flush>
        {entries.length === 0 ? (
          <div className="p-4">
            <EmptyState title="The audit log is empty.">Every state change Change Lab makes is recorded here, with who made it.</EmptyState>
          </div>
        ) : (
          <Table caption="Audit log" minWidth="64rem" className="relative">
            <THead sticky>
              <TH align="right">#</TH>
              <TH>When</TH>
              <TH>Actor</TH>
              <TH>Action</TH>
              <TH>Entity</TH>
              <TH>Summary</TH>
            </THead>
            <TBody>
              {entries.map((entry) => {
                const href = hrefFor(entry.entityType, entry.entityId);
                return (
                  <TR key={entry.seq}>
                    <TD align="right" muted mono>
                      {entry.seq}
                    </TD>
                    <TD nowrap muted>
                      <Time value={entry.at} />
                    </TD>
                    <TD nowrap>{entry.actorName ?? <span className="text-adsk-gray">system</span>}</TD>
                    <TD nowrap>
                      <Code>{entry.action}</Code>
                    </TD>
                    <TD nowrap>
                      <span className="text-adsk-gray">{entry.entityType}</span>{" "}
                      {entry.entityId ? (
                        href ? (
                          <TextLink href={href}>{entry.entityId}</TextLink>
                        ) : (
                          <span className="font-mono text-[11px]">{entry.entityId}</span>
                        )
                      ) : null}
                    </TD>
                    <TD className="min-w-[24rem]">
                      <span className="text-adsk-black">{entry.summary}</span>
                      {entry.detail !== undefined && entry.detail !== null && (
                        <Disclosure summary="Detail" className="mt-0.5">
                          <CodeBlock maxHeight="14rem">{JSON.stringify(entry.detail, null, 2)}</CodeBlock>
                        </Disclosure>
                      )}
                    </TD>
                  </TR>
                );
              })}
            </TBody>
          </Table>
        )}
      </Card>
    </div>
  );
}
