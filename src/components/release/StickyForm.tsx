"use client";

import { useState, useTransition, type FormEvent, type ReactNode } from "react";
import { ActionMessage, runAction, type ActionResult, type FormAction } from "@/components/ConfirmAction";
import { buttonClass, type ButtonSize, type ButtonVariant } from "@/components/ui";

/**
 * A form for long server-rendered forms (create package, edit draft, settings,
 * approval decisions) that keeps what the admin typed when the action refuses.
 *
 * React resets uncontrolled fields after a <form action={fn}> completes, which
 * would throw away a package description because, say, no change was ticked.
 * This form submits through onSubmit + a transition instead, so the fields
 * stay as they were and the action's message shows underneath. A redirect()
 * from the action still navigates.
 *
 * Several submit buttons may carry name/value (Approve / Reject / Request
 * changes); the clicked one is submitted, like a native form.
 */

export type StickyButton = {
  label: ReactNode;
  pendingLabel?: ReactNode;
  name?: string;
  value?: string;
  variant?: ButtonVariant;
  disabled?: boolean;
  title?: string;
};

export function StickyForm({
  action,
  children,
  buttons,
  hidden,
  className = "",
  size = "md",
  footer,
  id,
}: {
  action: FormAction;
  children?: ReactNode;
  buttons: StickyButton[];
  hidden?: Record<string, string | number | undefined>;
  className?: string;
  size?: ButtonSize;
  /** Text next to the buttons (e.g. what happens next). */
  footer?: ReactNode;
  id?: string;
}) {
  const [result, setResult] = useState<ActionResult | null>(null);
  const [pending, startTransition] = useTransition();
  const [clicked, setClicked] = useState<number | null>(null);

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    const form = event.currentTarget;
    const submitter = (event.nativeEvent as SubmitEvent).submitter as HTMLButtonElement | null;
    const formData = new FormData(form, submitter ?? undefined);
    const index = submitter?.dataset.index !== undefined ? Number(submitter.dataset.index) : 0;
    setClicked(index);
    startTransition(async () => {
      const next = await runAction(action, formData);
      setResult(next);
    });
  }

  return (
    <form id={id} onSubmit={onSubmit} className={className} aria-busy={pending || undefined}>
      {Object.entries(hidden ?? {}).map(([name, value]) =>
        value === undefined ? null : <input key={name} type="hidden" name={name} value={String(value)} />,
      )}
      {children}
      <div className="mt-4 flex flex-wrap items-center gap-2">
        {buttons.map((button, index) => {
          const isPending = pending && clicked === index;
          return (
            <button
              key={index}
              type="submit"
              data-index={index}
              name={button.name}
              value={button.value}
              title={button.title}
              disabled={button.disabled || pending}
              aria-busy={isPending || undefined}
              className={buttonClass(button.variant ?? (index === 0 ? "primary" : "secondary"), size)}
            >
              {isPending && (
                <span
                  aria-hidden="true"
                  className="inline-block h-3 w-3 animate-spin rounded-full border-2 border-current border-r-transparent"
                />
              )}
              {isPending ? (button.pendingLabel ?? "Working…") : button.label}
            </button>
          );
        })}
        {footer && <span className="text-[11px] text-adsk-gray">{footer}</span>}
      </div>
      <ActionMessage result={result} />
    </form>
  );
}
