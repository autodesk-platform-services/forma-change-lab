"use client";

import { useActionState, useId, useState, type ComponentPropsWithoutRef, type ReactNode } from "react";
import { useFormStatus } from "react-dom";
import type { ActionResult } from "@/app/actions";
import { Callout, buttonClass, inputClass, labelClass, type ButtonSize, type ButtonVariant } from "./ui";

/**
 * Client-side form helpers for server actions.
 *
 * Every action these take has the shape (formData) => Promise<ActionResult |
 * void>, where ActionResult is { ok, message? } (src/app/actions.ts). They are
 * wrapped here, so the same action also works in a plain <form action>
 * only if it returns void — see docs/COMPONENTS.md › Server actions.
 *
 * The typed confirmation is a speed bump, not a control: the server action
 * must re-check the phrase itself (startWave and executeRollback do).
 */

export type { ActionResult } from "@/app/actions";

export type FormAction = (formData: FormData) => Promise<ActionResult | void>;

function describe(error: unknown): string {
  return error instanceof Error && error.message ? error.message : "The action failed. Nothing was changed by this form.";
}

/**
 * Calls the action, turning a throw into { ok: false } so a failed write never
 * blanks the page. Next's redirect()/notFound() signals are re-thrown.
 */
export async function runAction(action: FormAction, formData: FormData): Promise<ActionResult | null> {
  try {
    return (await action(formData)) ?? null;
  } catch (error) {
    // redirect() and notFound() inside an action surface as throws with a
    // digest; let Next handle those rather than reporting them as failures.
    if (error && typeof error === "object" && "digest" in error && typeof (error as { digest?: unknown }).digest === "string") {
      const digest = (error as { digest: string }).digest;
      if (digest.startsWith("NEXT_REDIRECT") || digest.startsWith("NEXT_HTTP_ERROR_FALLBACK") || digest === "NEXT_NOT_FOUND") {
        throw error;
      }
    }
    return { ok: false, message: describe(error) };
  }
}

/** The result line under a form: teal for ok, red for failure. */
export function ActionMessage({ result }: { result: ActionResult | null | undefined }) {
  if (!result || !result.message) return null;
  return (
    <Callout tone={result.ok ? "success" : "danger"} role={result.ok ? "status" : "alert"} className="mt-3">
      {result.message}
    </Callout>
  );
}

/**
 * Submit button that shows the form's pending state (useFormStatus). Use it
 * inside any <form>, including server-rendered ones.
 */
export function SubmitButton({
  children,
  pendingLabel = "Working…",
  variant = "primary",
  size = "md",
  disabled = false,
  className = "",
  name,
  value,
  title,
}: {
  children: ReactNode;
  pendingLabel?: ReactNode;
  variant?: ButtonVariant;
  size?: ButtonSize;
  disabled?: boolean;
  className?: string;
  name?: string;
  value?: string;
  title?: string;
}) {
  const { pending } = useFormStatus();
  return (
    <button
      type="submit"
      name={name}
      value={value}
      title={title}
      disabled={disabled || pending}
      aria-busy={pending || undefined}
      className={buttonClass(variant, size, className)}
    >
      {pending && (
        <span aria-hidden="true" className="inline-block h-3 w-3 animate-spin rounded-full border-2 border-current border-r-transparent" />
      )}
      {pending ? pendingLabel : children}
    </button>
  );
}

function HiddenFields({ hidden }: { hidden?: Record<string, string | number | undefined> }) {
  return (
    <>
      {Object.entries(hidden ?? {}).map(([name, value]) =>
        value === undefined ? null : <input key={name} type="hidden" name={name} value={String(value)} />,
      )}
    </>
  );
}

/**
 * Form for a server action that returns { ok, message }: pending button and
 * the result inline (like Hub Lens ActionForm).
 */
export function ActionForm({
  action,
  children,
  submitLabel,
  pendingLabel,
  variant = "secondary",
  size = "md",
  hidden,
  className = "",
  inline = false,
  disabled = false,
}: {
  action: FormAction;
  children?: ReactNode;
  submitLabel: ReactNode;
  pendingLabel?: ReactNode;
  variant?: ButtonVariant;
  size?: ButtonSize;
  /** Hidden inputs, e.g. { sandboxId }. */
  hidden?: Record<string, string | number | undefined>;
  className?: string;
  /** Fields and button on one line (filters, row actions). */
  inline?: boolean;
  disabled?: boolean;
}) {
  const [state, formAction] = useActionState<ActionResult | null, FormData>((_previous, formData) => runAction(action, formData), null);
  return (
    <form action={formAction} className={className}>
      <HiddenFields hidden={hidden} />
      <div className={inline ? "flex flex-wrap items-end gap-2" : "space-y-3"}>
        {children}
        <div>
          <SubmitButton variant={variant} size={size} pendingLabel={pendingLabel} disabled={disabled}>
            {submitLabel}
          </SubmitButton>
        </div>
      </div>
      <ActionMessage result={state} />
    </form>
  );
}

/**
 * Type-to-confirm wrapper for writes: the submit button enables only when the
 * typed text equals `phrase` exactly (e.g. "DEP-0007"). The typed value is
 * submitted as `confirmName` (default "confirm") so the action can check it.
 */
export function ConfirmAction({
  action,
  phrase,
  warning,
  title,
  submitLabel,
  pendingLabel = "Working…",
  variant = "danger",
  hidden,
  confirmName = "confirm",
  children,
  disabled = false,
  className = "",
}: {
  action: FormAction;
  /** Exact text to type. */
  phrase: string;
  /** What will happen, in plain words. Shown above the input. */
  warning: ReactNode;
  title?: ReactNode;
  submitLabel: ReactNode;
  pendingLabel?: ReactNode;
  variant?: ButtonVariant;
  hidden?: Record<string, string | number | undefined>;
  confirmName?: string;
  /** Extra fields (e.g. a comment) rendered between the warning and the confirmation input. */
  children?: ReactNode;
  /** Disable regardless of the typed text (e.g. the package hash no longer matches). */
  disabled?: boolean;
  className?: string;
}) {
  const id = useId();
  const [typed, setTyped] = useState("");
  const [state, formAction] = useActionState<ActionResult | null, FormData>(async (_previous, formData) => {
    const result = await runAction(action, formData);
    // Clear the phrase after a successful write so a second click can't repeat it.
    if (result?.ok) setTyped("");
    return result;
  }, null);
  const matches = typed.trim() === phrase;

  return (
    <form action={formAction} className={className}>
      <HiddenFields hidden={hidden} />
      <Callout tone={variant === "danger" ? "danger" : "warn"} title={title}>
        {warning}
      </Callout>
      {children && <div className="mt-3 space-y-3">{children}</div>}
      <div className="mt-3 flex flex-wrap items-end gap-3">
        <div className="w-64 max-w-full">
          <label htmlFor={`${id}-confirm`} className={labelClass}>
            Type <span className="font-mono normal-case text-adsk-black">{phrase}</span> to confirm
          </label>
          <input
            id={`${id}-confirm`}
            name={confirmName}
            value={typed}
            onChange={(event) => setTyped(event.target.value)}
            autoComplete="off"
            spellCheck={false}
            aria-describedby={`${id}-hint`}
            className={`${inputClass} font-mono`}
          />
        </div>
        <SubmitButton variant={variant} pendingLabel={pendingLabel} disabled={disabled || !matches}>
          {submitLabel}
        </SubmitButton>
      </div>
      <p id={`${id}-hint`} className="mt-1 text-[10px] text-adsk-gray">
        {matches ? "Confirmed. The button is enabled." : `The button enables when the text matches ${phrase} exactly.`}
      </p>
      <ActionMessage result={state} />
    </form>
  );
}

/**
 * A <select> that submits its form on change (filters, matrix cells). Renders
 * a small "Apply" button inside <noscript> so it still works without JS.
 */
export function AutoSubmitSelect({
  children,
  className,
  ...props
}: Omit<ComponentPropsWithoutRef<"select">, "onChange"> & { children: ReactNode }) {
  return (
    <>
      <select
        {...props}
        className={className ?? inputClass}
        onChange={(event) => event.currentTarget.form?.requestSubmit()}
      >
        {children}
      </select>
      <noscript>
        <button type="submit" className={buttonClass("secondary", "xs")}>
          Apply
        </button>
      </noscript>
    </>
  );
}
