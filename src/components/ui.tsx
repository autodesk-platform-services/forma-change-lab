import Link from "next/link";
import type { ComponentPropsWithoutRef, ReactNode } from "react";
import { ALL_DOMAINS, DOMAIN_LABELS } from "@/lib/model/model";
import type { Change, ChangeSupport, Domain } from "@/lib/model/types";
import {
  STATUS,
  formatCount,
  formatDate,
  formatDateTime,
  relativeTime,
  statusMeta,
  type DateInput,
  type StatusKind,
  type StatusValues,
  type Tone,
} from "./status";

/**
 * Shared UI primitives in the Autodesk theme (see src/app/globals.css).
 *
 * Server-compatible: no hooks, no "use client". Client components may import
 * from here too. Interactive pieces (type-to-confirm, pending buttons) live in
 * ./ConfirmAction.
 */

export type { Tone } from "./status";
export {
  formatCount,
  formatDate,
  formatDateTime,
  formatDuration,
  durationBetween,
  humanize,
  percent,
  plural,
  relativeTime,
  statusLabel,
  statusMeta,
  statusTone,
} from "./status";

function cx(...classes: Array<string | false | null | undefined>): string {
  return classes.filter(Boolean).join(" ");
}

// ---------------------------------------------------------------------------
// Tone classes
// ---------------------------------------------------------------------------

/** Pill / badge classes per tone. Yellow fills carry the #D5D5CB border, per the brand rule. */
export const TONE_PILL: Record<Tone, string> = {
  default: "border-adsk-lightgray bg-adsk-lightgray/70 text-adsk-black",
  good: "border-status-pass/60 bg-status-pass/15 text-adsk-black",
  warn: "border-status-warn bg-status-warn/10 text-adsk-black",
  bad: "border-status-fail bg-status-fail/10 text-status-fail",
  info: "border-status-info/50 bg-status-info/10 text-adsk-link",
  accent: "border-adsk-lightgray bg-adsk-yellow text-adsk-black",
};

/** Solid fills for bars, dots and meter segments. */
export const TONE_FILL: Record<Tone, string> = {
  default: "bg-adsk-lightgray",
  good: "bg-status-pass",
  warn: "bg-status-warn",
  bad: "bg-status-fail",
  info: "bg-adsk-blue",
  accent: "bg-adsk-yellow",
};

/** Tinted row / cell backgrounds (diff highlights, failing rows). */
export const TONE_TINT: Record<Tone, string> = {
  default: "bg-adsk-offwhite",
  good: "bg-status-pass/10",
  warn: "bg-status-warn/10",
  bad: "bg-status-fail/10",
  info: "bg-status-info/10",
  accent: "bg-adsk-yellow/40",
};

export const TONE_TEXT: Record<Tone, string> = {
  default: "text-adsk-black",
  good: "text-adsk-black",
  warn: "text-adsk-black",
  bad: "text-status-fail",
  info: "text-adsk-link",
  accent: "text-adsk-black",
};

// ---------------------------------------------------------------------------
// Containers
// ---------------------------------------------------------------------------

export function Card({
  title,
  subtitle,
  action,
  children,
  footer,
  className = "",
  bodyClassName,
  flush = false,
  id,
}: {
  title?: ReactNode;
  subtitle?: ReactNode;
  /** Right-aligned header content: a LinkButton, a filter, a count. */
  action?: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
  className?: string;
  /** Overrides the body padding. */
  bodyClassName?: string;
  /** No body padding — for tables and lists that run edge to edge. */
  flush?: boolean;
  id?: string;
}) {
  return (
    <section id={id} className={cx("rounded-lg border border-adsk-lightgray bg-adsk-white", className)}>
      {(title || action) && (
        <header className="flex items-start justify-between gap-4 border-b border-adsk-lightgray px-4 py-3">
          <div className="min-w-0">
            {title && <h2 className="text-sm font-semibold text-adsk-black">{title}</h2>}
            {subtitle && <p className="mt-0.5 text-xs text-adsk-gray">{subtitle}</p>}
          </div>
          {action && <div className="flex shrink-0 flex-wrap items-center gap-2">{action}</div>}
        </header>
      )}
      <div className={bodyClassName ?? (flush ? "" : "p-4")}>{children}</div>
      {footer && <footer className="border-t border-adsk-lightgray px-4 py-2.5 text-xs text-adsk-gray">{footer}</footer>}
    </section>
  );
}

/** A titled block without a card frame — for grouping cards or long forms. */
export function Section({
  title,
  description,
  actions,
  children,
  id,
  className = "",
}: {
  title: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
  id?: string;
  className?: string;
}) {
  return (
    <section id={id} className={cx("space-y-3", className)} aria-labelledby={id ? `${id}-title` : undefined}>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0">
          <h2 id={id ? `${id}-title` : undefined} className="text-sm text-adsk-black">
            {title}
          </h2>
          {description && <p className="mt-0.5 max-w-3xl text-xs text-adsk-gray">{description}</p>}
        </div>
        {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
      </div>
      {children}
    </section>
  );
}

export type Crumb = { label: string; href?: string };

/** Page title block: breadcrumbs, h1, subtitle, meta pills and right-aligned actions. */
export function PageHeader({
  title,
  subtitle,
  actions,
  breadcrumbs,
  meta,
}: {
  title: ReactNode;
  subtitle?: ReactNode;
  actions?: ReactNode;
  breadcrumbs?: Crumb[];
  /** Pills under the title: status, workspace, ids. */
  meta?: ReactNode;
}) {
  return (
    <header className="mb-5 flex flex-wrap items-end justify-between gap-x-6 gap-y-3 border-b border-adsk-lightgray pb-4">
      <div className="min-w-0">
        {breadcrumbs && breadcrumbs.length > 0 && (
          <nav aria-label="Breadcrumb" className="mb-1.5">
            <ol className="flex flex-wrap items-center gap-1 text-[11px] text-adsk-gray">
              {breadcrumbs.map((crumb, index) => (
                <li key={`${crumb.label}-${index}`} className="flex items-center gap-1">
                  {index > 0 && <span aria-hidden="true">/</span>}
                  {crumb.href && index < breadcrumbs.length - 1 ? (
                    <Link href={crumb.href} className="hover:text-adsk-black hover:underline">
                      {crumb.label}
                    </Link>
                  ) : (
                    <span aria-current={index === breadcrumbs.length - 1 ? "page" : undefined}>{crumb.label}</span>
                  )}
                </li>
              ))}
            </ol>
          </nav>
        )}
        <h1 className="text-xl leading-tight text-adsk-black">{title}</h1>
        {subtitle && <p className="mt-1 max-w-3xl text-xs text-adsk-gray">{subtitle}</p>}
        {meta && <div className="mt-2 flex flex-wrap items-center gap-1.5">{meta}</div>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </header>
  );
}

export function EmptyState({
  title,
  children,
  action,
}: {
  title: string;
  children?: ReactNode;
  /** A LinkButton or form that gets the user out of the empty state. */
  action?: ReactNode;
}) {
  return (
    <div className="rounded-lg border border-dashed border-adsk-lightgray px-6 py-10 text-center">
      <p className="text-sm font-medium text-adsk-black">{title}</p>
      {children && <div className="mx-auto mt-2 max-w-prose text-xs text-adsk-gray">{children}</div>}
      {action && <div className="mt-4 flex justify-center gap-2">{action}</div>}
    </div>
  );
}

export type CalloutTone = "info" | "warn" | "danger" | "success";

const CALLOUT: Record<CalloutTone, { box: string; title: string }> = {
  info: { box: "border-adsk-lightgray border-l-status-info bg-adsk-offwhite", title: "text-adsk-black" },
  warn: { box: "border-status-warn border-l-status-warn bg-status-warn/10", title: "text-adsk-black" },
  danger: { box: "border-status-fail border-l-status-fail bg-status-fail/10", title: "text-status-fail" },
  success: { box: "border-status-pass/60 border-l-status-pass bg-status-pass/10", title: "text-adsk-black" },
};

/** Boxed note. Pass role="alert" only for messages that appear in response to an action. */
export function Callout({
  tone = "info",
  title,
  children,
  className = "",
  role,
}: {
  tone?: CalloutTone;
  title?: ReactNode;
  children?: ReactNode;
  className?: string;
  role?: "alert" | "status" | "note";
}) {
  const style = CALLOUT[tone];
  return (
    <div role={role} className={cx("rounded border border-l-4 px-3 py-2 text-xs text-adsk-black", style.box, className)}>
      {title && <p className={cx("font-legend text-xs", style.title, children ? "mb-0.5" : "")}>{title}</p>}
      {children && <div className="space-y-1">{children}</div>}
    </div>
  );
}

/** <details> with a chevron; children render when open. Works without client JS. */
export function Disclosure({
  summary,
  children,
  defaultOpen = false,
  className = "",
}: {
  summary: ReactNode;
  children: ReactNode;
  defaultOpen?: boolean;
  className?: string;
}) {
  return (
    <details className={cx("group", className)} open={defaultOpen || undefined}>
      <summary className="inline-flex items-center gap-1 rounded text-[11px] text-adsk-link hover:underline">
        <span aria-hidden="true" className="inline-block transition-transform group-open:rotate-90">
          ›
        </span>
        {summary}
      </summary>
      <div className="mt-1.5">{children}</div>
    </details>
  );
}

// ---------------------------------------------------------------------------
// Numbers and status
// ---------------------------------------------------------------------------

export function Stat({
  label,
  value,
  hint,
  tone = "default",
  href,
}: {
  label: string;
  value: ReactNode;
  hint?: ReactNode;
  tone?: "default" | "good" | "warn" | "bad";
  /** Makes the whole tile a link to the list behind the number. */
  href?: string;
}) {
  const valueClass = tone === "bad" ? "text-status-fail" : "text-adsk-black";
  const marker =
    tone === "good" ? "border-t-status-pass" : tone === "warn" ? "border-t-status-warn" : tone === "bad" ? "border-t-status-fail" : "";
  const body = (
    <>
      <div className="text-[11px] font-medium uppercase tracking-wide text-adsk-gray">{label}</div>
      <div className={cx("tnum mt-1 text-2xl font-semibold", valueClass)}>
        {typeof value === "number" ? formatCount(value) : value}
      </div>
      {hint && <div className="mt-0.5 text-xs text-adsk-gray">{hint}</div>}
    </>
  );
  const frame = cx(
    "block rounded-lg border border-adsk-lightgray bg-adsk-white px-4 py-3",
    marker && `border-t-2 ${marker}`,
  );
  return href ? (
    <Link href={href} className={cx(frame, "hover:border-adsk-gray")}>
      {body}
    </Link>
  ) : (
    <div className={frame}>{body}</div>
  );
}

export function Pill({
  children,
  tone = "default",
  title,
  className = "",
}: {
  children: ReactNode;
  tone?: Tone;
  title?: string;
  className?: string;
}) {
  return (
    <span
      title={title}
      className={cx(
        "inline-flex items-center gap-1 whitespace-nowrap rounded-full border px-2 py-0.5 text-[11px] font-medium leading-4",
        TONE_PILL[tone],
        className,
      )}
    >
      {children}
    </span>
  );
}

/** Small filled circle. Decorative unless `label` is given. */
export function StatusDot({ tone = "default", label }: { tone?: Tone; label?: string }) {
  return (
    <span
      role={label ? "img" : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
      className={cx(
        "inline-block h-2 w-2 shrink-0 rounded-full",
        TONE_FILL[tone],
        tone === "accent" || tone === "default" ? "border border-adsk-gray/40" : "",
      )}
    />
  );
}

const ICON_GLYPH: Record<Tone, string> = { good: "✓", bad: "✕", warn: "!", info: "•", default: "–", accent: "★" };

const ICON_CLASS: Record<Tone, string> = {
  good: "border-status-pass bg-status-pass/25 text-adsk-black",
  bad: "border-status-fail bg-status-fail text-adsk-white",
  warn: "border-status-warn bg-status-warn/25 text-adsk-black",
  info: "border-status-info bg-status-info/15 text-adsk-link",
  default: "border-adsk-lightgray bg-adsk-offwhite text-adsk-gray",
  accent: "border-adsk-lightgray bg-adsk-yellow text-adsk-black",
};

/** Round status glyph (✓ ✕ ! – •) with an accessible label. */
export function StatusIcon({ tone, label, size = "sm" }: { tone: Tone; label: string; size?: "sm" | "md" }) {
  return (
    <span
      role="img"
      aria-label={label}
      title={label}
      className={cx(
        "inline-flex shrink-0 items-center justify-center rounded-full border font-legend leading-none",
        size === "md" ? "h-5 w-5 text-[11px]" : "h-4 w-4 text-[9px]",
        ICON_CLASS[tone],
      )}
    >
      {ICON_GLYPH[tone]}
    </span>
  );
}

/**
 * The pill for any Change Lab status union, e.g.
 * <StatusPill kind="deployment" value={deployment.status} />. Labels, tones
 * and tooltips come from STATUS in ./status.
 */
export function StatusPill<K extends StatusKind>({
  kind,
  value,
  title,
  dot = false,
  className,
}: {
  kind: K;
  value: StatusValues[K];
  /** Overrides the default tooltip (the status hint). */
  title?: string;
  dot?: boolean;
  className?: string;
}) {
  const meta = statusMeta(kind, value);
  return (
    <Pill tone={meta.tone} title={title ?? meta.hint} className={className}>
      {dot && <StatusDot tone={meta.tone} />}
      {meta.label}
    </Pill>
  );
}

/** Honest support level: API / Needs validation / Manual, with the meaning as a tooltip. */
export function SupportBadge({ support, className }: { support: ChangeSupport; className?: string }) {
  const meta = statusMeta("support", support);
  const glyph = support === "api" ? "⇄" : support === "needs_validation" ? "?" : "✎";
  return (
    <Pill tone={meta.tone} title={meta.hint} className={className}>
      <span aria-hidden="true">{glyph}</span>
      {meta.label}
    </Pill>
  );
}

/** The three support levels and what they mean — put it above change lists. */
export function SupportLegend({ className = "" }: { className?: string }) {
  const levels: ChangeSupport[] = ["api", "needs_validation", "manual"];
  return (
    <dl className={cx("flex flex-wrap gap-x-5 gap-y-1.5 text-[11px] text-adsk-gray", className)}>
      {levels.map((level) => (
        <div key={level} className="flex max-w-sm items-start gap-1.5">
          <dt className="shrink-0">
            <SupportBadge support={level} />
          </dt>
          <dd className="pt-0.5">{STATUS.support[level].hint}</dd>
        </div>
      ))}
    </dl>
  );
}

export function RiskBadge({ risk, hideLow = false }: { risk: Change["risk"]; hideLow?: boolean }) {
  if (hideLow && risk === "low") return null;
  return <StatusPill kind="risk" value={risk} />;
}

/** Captured domains as chips in display order; `showMissing` adds the rest as muted "not captured" chips. */
export function DomainChips({
  domains,
  showMissing = false,
  className = "",
}: {
  domains: Domain[];
  showMissing?: boolean;
  className?: string;
}) {
  const captured = new Set(domains);
  const shown = showMissing ? ALL_DOMAINS : ALL_DOMAINS.filter((domain) => captured.has(domain));
  if (shown.length === 0) return <span className="text-[11px] text-adsk-gray">No domains</span>;
  return (
    <ul className={cx("flex flex-wrap gap-1", className)} aria-label="Captured domains">
      {shown.map((domain) => {
        const isCaptured = captured.has(domain);
        return (
          <li
            key={domain}
            title={isCaptured ? undefined : "Not captured"}
            className={cx(
              "inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-[10px] leading-4",
              isCaptured
                ? "border-adsk-lightgray bg-adsk-white text-adsk-black"
                : "border-dashed border-adsk-lightgray text-adsk-gray",
            )}
          >
            <StatusDot tone={isCaptured ? "good" : "default"} />
            {DOMAIN_LABELS[domain]}
            {!isCaptured && <span className="sr-only">(not captured)</span>}
          </li>
        );
      })}
    </ul>
  );
}

/** Horizontal bar list — one categorical dimension, sorted by magnitude (from Hub Lens). */
export function BarList({
  items,
  emptyLabel = "No data",
  tone = "info",
}: {
  items: Array<{ key: string; label: string; count: number; href?: string }>;
  emptyLabel?: string;
  tone?: Tone;
}) {
  if (items.length === 0) {
    return <p className="text-xs text-adsk-gray">{emptyLabel}</p>;
  }
  const max = Math.max(...items.map((item) => item.count), 1);
  return (
    <ul className="space-y-1.5">
      {items.map((item) => (
        <li key={item.key}>
          <div className="flex items-baseline justify-between gap-3 text-xs">
            {item.href ? (
              <Link href={item.href} className="truncate text-adsk-black hover:underline" title={item.label}>
                {item.label}
              </Link>
            ) : (
              <span className="truncate text-adsk-black" title={item.label}>
                {item.label}
              </span>
            )}
            <span className="tnum shrink-0 text-adsk-gray">{formatCount(item.count)}</span>
          </div>
          <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-adsk-lightgray">
            <div
              className={cx("h-full rounded-full", TONE_FILL[tone])}
              style={{ width: `${Math.max((item.count / max) * 100, 1.5)}%` }}
            />
          </div>
        </li>
      ))}
    </ul>
  );
}

/** Single-value bar with role="progressbar". */
export function ProgressBar({
  value,
  max = 100,
  tone = "info",
  label,
  showValue = false,
  className = "",
}: {
  value: number;
  max?: number;
  tone?: Tone;
  /** Accessible name, and the caption when showValue is set. */
  label?: string;
  showValue?: boolean;
  className?: string;
}) {
  const safeMax = max > 0 ? max : 1;
  const clamped = Math.min(Math.max(value, 0), safeMax);
  const width = (clamped / safeMax) * 100;
  return (
    <div className={className}>
      {showValue && (
        <div className="mb-1 flex items-baseline justify-between text-[11px] text-adsk-gray">
          <span>{label}</span>
          <span className="tnum">
            {formatCount(clamped)} / {formatCount(max)}
          </span>
        </div>
      )}
      <div
        role="progressbar"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={max}
        aria-valuenow={clamped}
        className="h-1.5 overflow-hidden rounded-full bg-adsk-lightgray"
      >
        <div className={cx("h-full rounded-full", TONE_FILL[tone])} style={{ width: `${width}%` }} />
      </div>
    </div>
  );
}

export type MeterSegment = { value: number; tone: Tone; label: string };

/** Stacked bar (verified / exceptions / failed / pending…). The remainder up to `total` is empty track. */
export function Meter({
  segments,
  total,
  label,
  height = "sm",
  className = "",
}: {
  segments: MeterSegment[];
  total?: number;
  /** Accessible name; the segment counts are appended automatically. */
  label?: string;
  height?: "xs" | "sm" | "md";
  className?: string;
}) {
  const sum = segments.reduce((acc, segment) => acc + Math.max(segment.value, 0), 0);
  const denominator = Math.max(total ?? sum, sum, 1);
  const description = [label, ...segments.filter((s) => s.value > 0).map((s) => `${s.value} ${s.label}`)]
    .filter(Boolean)
    .join(", ");
  const heightClass = height === "xs" ? "h-1" : height === "md" ? "h-2.5" : "h-1.5";
  return (
    <div
      role="img"
      aria-label={description || "No data"}
      className={cx("flex overflow-hidden rounded-full bg-adsk-offwhite ring-1 ring-adsk-lightgray ring-inset", heightClass, className)}
    >
      {segments.map((segment, index) =>
        segment.value > 0 ? (
          <div
            key={`${segment.label}-${index}`}
            className={cx("h-full", TONE_FILL[segment.tone])}
            style={{ width: `${(segment.value / denominator) * 100}%` }}
            title={`${segment.value} ${segment.label}`}
          />
        ) : null,
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Buttons and links
// ---------------------------------------------------------------------------

export type ButtonVariant = "primary" | "secondary" | "danger" | "ghost" | "dark";
export type ButtonSize = "xs" | "sm" | "md";

const BUTTON_VARIANT: Record<ButtonVariant, string> = {
  // Yellow is the action accent: black text, and the fill carries the #D5D5CB border.
  primary: "border-adsk-lightgray bg-adsk-yellow text-adsk-black hover:opacity-90",
  secondary: "border-adsk-lightgray bg-adsk-white text-adsk-black hover:border-adsk-gray",
  danger: "border-status-fail bg-adsk-white text-status-fail hover:bg-status-fail hover:text-adsk-white",
  ghost: "border-transparent text-adsk-link hover:bg-adsk-offwhite",
  // For the black header and other dark surfaces.
  dark: "border-adsk-gray text-adsk-lightgray hover:border-adsk-white hover:text-adsk-white",
};

const BUTTON_SIZE: Record<ButtonSize, string> = {
  xs: "px-2 py-0.5 text-[11px]",
  sm: "px-2.5 py-1 text-xs",
  md: "px-3 py-1.5 text-xs",
};

/** Class string for anything that should look like a button (e.g. a <summary> or <label>). */
export function buttonClass(variant: ButtonVariant = "secondary", size: ButtonSize = "md", extra = ""): string {
  return cx(
    "inline-flex items-center justify-center gap-1.5 whitespace-nowrap rounded border font-legend transition-colors",
    "disabled:cursor-not-allowed disabled:opacity-50 aria-disabled:pointer-events-none aria-disabled:opacity-50",
    BUTTON_VARIANT[variant],
    BUTTON_SIZE[size],
    extra,
  );
}

/** Plain <button>. HTML default type is "submit" inside a form; pass type="button" otherwise. */
export function Button({
  variant = "secondary",
  size = "md",
  className = "",
  ...props
}: ComponentPropsWithoutRef<"button"> & { variant?: ButtonVariant; size?: ButtonSize }) {
  return <button {...props} className={buttonClass(variant, size, className)} />;
}

/**
 * A link styled as a button. Uses next/link for app pages, and a plain <a>
 * (never prefetched) for route handlers, `?workspace=` switches and external
 * URLs — a prefetch of those would sign in, or switch workspace, on hover.
 */
export function LinkButton({
  href,
  variant = "secondary",
  size = "md",
  children,
  className = "",
  native,
  title,
  disabled = false,
  "aria-label": ariaLabel,
}: {
  href: string;
  variant?: ButtonVariant;
  size?: ButtonSize;
  children: ReactNode;
  className?: string;
  /** Force a plain <a>. Auto for /api/*, ?workspace= and http(s) URLs. */
  native?: boolean;
  title?: string;
  disabled?: boolean;
  "aria-label"?: string;
}) {
  const classes = buttonClass(variant, size, className);
  if (disabled) {
    return (
      <span role="link" aria-disabled="true" title={title} aria-label={ariaLabel} className={classes}>
        {children}
      </span>
    );
  }
  if (native ?? isNativeHref(href)) {
    return (
      <a href={href} className={classes} title={title} aria-label={ariaLabel}>
        {children}
      </a>
    );
  }
  return (
    <Link href={href} className={classes} title={title} aria-label={ariaLabel}>
      {children}
    </Link>
  );
}

/** True for hrefs that must not go through next/link (see LinkButton). */
export function isNativeHref(href: string): boolean {
  return href.startsWith("/api/") || /[?&]workspace=/.test(href) || /^[a-z][a-z0-9+.-]*:/i.test(href);
}

/** Inline text link in the brand link colour. */
export function TextLink({ href, children, className = "" }: { href: string; children: ReactNode; className?: string }) {
  const classes = cx("text-adsk-link hover:underline", className);
  return isNativeHref(href) ? (
    <a href={href} className={classes}>
      {children}
    </a>
  ) : (
    <Link href={href} className={classes}>
      {children}
    </Link>
  );
}

// ---------------------------------------------------------------------------
// Tabs
// ---------------------------------------------------------------------------

export type TabItem = { id: string; label: string; count?: number; href?: string };

/**
 * Link-based tabs: each tab is `?tab=<id>` on the current page (merged with
 * `query`), so the page reads `searchParams.tab` and renders the panel on the
 * server. Pass `basePath` when the tabs live on a different path.
 */
export function Tabs({
  tabs,
  active,
  param = "tab",
  basePath = "",
  query,
  label = "Sections",
}: {
  tabs: TabItem[];
  active: string;
  param?: string;
  basePath?: string;
  /** Other search params to keep on every tab link. */
  query?: Record<string, string | undefined>;
  label?: string;
}) {
  return (
    <nav aria-label={label} className="mb-4 border-b border-adsk-lightgray">
      <ul className="-mb-px flex flex-wrap gap-1">
        {tabs.map((tab) => {
          const isActive = tab.id === active;
          const params = new URLSearchParams();
          for (const [key, value] of Object.entries(query ?? {})) if (value !== undefined && key !== param) params.set(key, value);
          params.set(param, tab.id);
          const href = tab.href ?? `${basePath}?${params.toString()}`;
          return (
            <li key={tab.id}>
              <Link
                href={href}
                scroll={false}
                aria-current={isActive ? "page" : undefined}
                className={cx(
                  "inline-flex items-center gap-1.5 border-b-2 px-3 py-2 font-legend text-xs",
                  isActive ? "border-adsk-yellow text-adsk-black" : "border-transparent text-adsk-gray hover:text-adsk-black",
                )}
              >
                {tab.label}
                {tab.count !== undefined && (
                  <span className="tnum rounded-full bg-adsk-offwhite px-1.5 text-[10px] text-adsk-gray">{formatCount(tab.count)}</span>
                )}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

// ---------------------------------------------------------------------------
// Tables (dense)
// ---------------------------------------------------------------------------

/** Horizontally scrollable, dense table. Put THead / TBody inside. */
export function Table({
  children,
  caption,
  className = "",
  minWidth,
}: {
  children: ReactNode;
  /** Screen-reader caption. */
  caption?: string;
  className?: string;
  /** e.g. "48rem" — keeps columns readable and scrolls instead of squashing. */
  minWidth?: string;
}) {
  return (
    <div className={cx("overflow-x-auto", className)}>
      <table className="w-full border-collapse text-left text-xs" style={minWidth ? { minWidth } : undefined}>
        {caption && <caption className="sr-only">{caption}</caption>}
        {children}
      </table>
    </div>
  );
}

/** <thead> with one header row: <THead><TH>Name</TH>…</THead>. */
export function THead({ children, sticky = false }: { children: ReactNode; sticky?: boolean }) {
  return (
    <thead className={cx("text-[11px] uppercase tracking-wide text-adsk-gray", sticky && "sticky top-0 z-10 bg-adsk-white")}>
      <tr className="border-b border-adsk-lightgray">{children}</tr>
    </thead>
  );
}

export function TBody({ children }: { children: ReactNode }) {
  return <tbody className="tnum">{children}</tbody>;
}

export function TR({
  children,
  tone,
  className = "",
  id,
}: {
  children: ReactNode;
  /** Tints the row (e.g. "bad" for a failing project). */
  tone?: Tone;
  className?: string;
  id?: string;
}) {
  return (
    <tr id={id} className={cx("border-b border-adsk-offwhite align-top hover:bg-adsk-offwhite", tone && TONE_TINT[tone], className)}>
      {children}
    </tr>
  );
}

type Align = "left" | "right" | "center";
const ALIGN: Record<Align, string> = { left: "text-left", right: "text-right", center: "text-center" };

export function TH({
  children,
  align = "left",
  className = "",
  title,
  scope = "col",
}: {
  children?: ReactNode;
  align?: Align;
  className?: string;
  title?: string;
  scope?: "col" | "row";
}) {
  return (
    <th scope={scope} title={title} className={cx("whitespace-nowrap py-2 pr-3 font-medium first:pl-3", ALIGN[align], className)}>
      {children}
    </th>
  );
}

export function TD({
  children,
  align = "left",
  mono = false,
  muted = false,
  nowrap = false,
  className = "",
  colSpan,
  title,
}: {
  children?: ReactNode;
  align?: Align;
  mono?: boolean;
  muted?: boolean;
  nowrap?: boolean;
  className?: string;
  colSpan?: number;
  title?: string;
}) {
  return (
    <td
      colSpan={colSpan}
      title={title}
      className={cx(
        "py-1.5 pr-3 first:pl-3",
        ALIGN[align],
        mono && "font-mono text-[11px]",
        muted ? "text-adsk-gray" : "text-adsk-black",
        nowrap && "whitespace-nowrap",
        className,
      )}
    >
      {children}
    </td>
  );
}

// ---------------------------------------------------------------------------
// Text
// ---------------------------------------------------------------------------

/** Label / value grid (<dl>). */
export function KeyValue({
  items,
  columns = 2,
  className = "",
}: {
  items: Array<{ label: string; value: ReactNode; hint?: string }>;
  columns?: 1 | 2 | 3 | 4;
  className?: string;
}) {
  const grid =
    columns === 1 ? "" : columns === 2 ? "sm:grid-cols-2" : columns === 3 ? "sm:grid-cols-2 lg:grid-cols-3" : "sm:grid-cols-2 lg:grid-cols-4";
  return (
    <dl className={cx("grid gap-x-6 gap-y-3", grid, className)}>
      {items.map((item) => (
        <div key={item.label} className="min-w-0">
          <dt className="font-legend text-[10px] uppercase tracking-wide text-adsk-gray" title={item.hint}>
            {item.label}
          </dt>
          <dd className="mt-0.5 break-words text-xs text-adsk-black">{item.value ?? "—"}</dd>
        </div>
      ))}
    </dl>
  );
}

/** Inline code: ids, field names, env vars. */
export function Code({ children, className = "" }: { children: ReactNode; className?: string }) {
  return <code className={cx("rounded bg-adsk-offwhite px-1 font-mono text-[11px] text-adsk-black", className)}>{children}</code>;
}

/** Monospaced text without the code background: hashes, request lines. */
export function Mono({ children, muted = false, className = "" }: { children: ReactNode; muted?: boolean; className?: string }) {
  return <span className={cx("font-mono text-[11px]", muted ? "text-adsk-gray" : "text-adsk-black", className)}>{children}</span>;
}

/** Preformatted block (JSON, evidence, request lists). */
export function CodeBlock({ children, maxHeight = "16rem", className = "" }: { children: ReactNode; maxHeight?: string; className?: string }) {
  return (
    <pre
      className={cx("overflow-auto rounded border border-adsk-lightgray bg-adsk-offwhite p-2 font-mono text-[10px] leading-relaxed text-adsk-black", className)}
      style={{ maxHeight }}
    >
      {children}
    </pre>
  );
}

/** Small rectangular tag (grants, keys). Lighter than a Pill. */
export function Chip({ children, title, className = "" }: { children: ReactNode; title?: string; className?: string }) {
  return (
    <span
      title={title}
      className={cx("inline-flex items-center gap-1 rounded border border-adsk-lightgray bg-adsk-white px-1.5 py-0.5 text-[10px] leading-4 text-adsk-black", className)}
    >
      {children}
    </span>
  );
}

/**
 * <time> with the full UTC timestamp as tooltip. mode "relative" reads the
 * clock — server components only (a client render would disagree).
 */
export function Time({ value, mode = "datetime" }: { value: DateInput; mode?: "relative" | "date" | "datetime" }) {
  if (value === null || value === undefined || value === "") return <span className="text-adsk-gray">—</span>;
  const ms = value instanceof Date ? value.getTime() : typeof value === "number" ? value : Date.parse(value);
  if (!Number.isFinite(ms)) return <span>{String(value)}</span>;
  const iso = new Date(ms).toISOString();
  const text = mode === "relative" ? relativeTime(ms) : mode === "date" ? formatDate(ms) : formatDateTime(ms);
  return (
    <time dateTime={iso} title={formatDateTime(ms)} className="tnum whitespace-nowrap">
      {text}
    </time>
  );
}

// ---------------------------------------------------------------------------
// Form controls (plain elements, so they work in server-rendered forms)
// ---------------------------------------------------------------------------

export const labelClass = "block font-legend text-[10px] uppercase tracking-wide text-adsk-gray";
export const inputClass =
  "mt-1 w-full rounded border border-adsk-lightgray bg-adsk-white px-2.5 py-1.5 text-xs text-adsk-black placeholder:text-adsk-gray/70 focus:border-adsk-black disabled:bg-adsk-offwhite disabled:text-adsk-gray";

/** Label + control + hint/error. Pass the control's id as htmlFor. */
export function Field({
  label,
  htmlFor,
  hint,
  error,
  children,
  className = "",
}: {
  label: ReactNode;
  htmlFor?: string;
  hint?: ReactNode;
  error?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <div className={className}>
      <label htmlFor={htmlFor} className={labelClass}>
        {label}
      </label>
      {children}
      {hint && !error && <p className="mt-1 text-[10px] text-adsk-gray">{hint}</p>}
      {error && <p className="mt-1 text-[10px] text-status-fail">{error}</p>}
    </div>
  );
}

export function Input({ className = "", ...props }: ComponentPropsWithoutRef<"input">) {
  return <input {...props} className={cx(inputClass, className)} />;
}

export function Select({ className = "", children, ...props }: ComponentPropsWithoutRef<"select">) {
  return (
    <select {...props} className={cx(inputClass, className)}>
      {children}
    </select>
  );
}

export function Textarea({ className = "", ...props }: ComponentPropsWithoutRef<"textarea">) {
  return <textarea {...props} className={cx(inputClass, "font-mono", className)} />;
}

/** Checkbox with its label; the whole row is clickable. */
export function Checkbox({
  label,
  hint,
  className = "",
  ...props
}: Omit<ComponentPropsWithoutRef<"input">, "type"> & { label: ReactNode; hint?: ReactNode }) {
  return (
    <label className={cx("flex cursor-pointer items-start gap-2 text-xs text-adsk-black", className)}>
      <input type="checkbox" {...props} className="mt-0.5 accent-adsk-yellow" />
      <span>
        {label}
        {hint && <span className="block text-[10px] text-adsk-gray">{hint}</span>}
      </span>
    </label>
  );
}
