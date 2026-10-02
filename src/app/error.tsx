"use client";

import { useEffect } from "react";
import { Callout, Card, Code, LinkButton, buttonClass } from "@/components/ui";

/**
 * Route error boundary. In production Next replaces server error messages
 * with a digest, so the digest is shown for matching against the server log.
 *
 * Nothing here retries a write: "Try again" re-renders the page (a read).
 * Deployment and rollback actions are never retried automatically.
 */
export default function RouteError({
  error,
  reset,
  retry,
}: {
  error: unknown;
  reset: () => void;
  /** Next 16: re-fetches the server components and re-renders. */
  retry?: () => void;
}) {
  useEffect(() => {
    console.error(error);
  }, [error]);

  const message = error instanceof Error && error.message ? error.message : "An unexpected error occurred.";
  const digest =
    error && typeof error === "object" && "digest" in error && typeof (error as { digest?: unknown }).digest === "string"
      ? (error as { digest: string }).digest
      : null;
  const needsSignIn =
    (error instanceof Error && (error.name === "LiveSignInRequiredError" || error.name === "UnauthorizedError")) ||
    /sign[- ]?in/i.test(message);

  return (
    <div className="mx-auto max-w-2xl py-6">
      <Card title="This page could not be loaded">
        <div className="space-y-3">
          <Callout tone="danger">
            <p>{message}</p>
            {digest && (
              <p className="text-adsk-gray">
                Reference <Code>{digest}</Code> — the full error is in the server log.
              </p>
            )}
          </Callout>
          <p className="text-xs text-adsk-gray">
            Nothing was written by loading this page. If a deployment or rollback was running, its progress is kept and
            shown on the deployment monitor.
          </p>
          <div className="flex flex-wrap gap-2">
            <button type="button" onClick={() => (retry ?? reset)()} className={buttonClass("primary")}>
              Try again
            </button>
            {needsSignIn && (
              <LinkButton href="/api/aps/login" native>
                Sign in with Autodesk
              </LinkButton>
            )}
            <LinkButton href="/">Change Lab home</LinkButton>
            <LinkButton href="?workspace=demo" variant="ghost" native>
              Switch to the demo hub
            </LinkButton>
          </div>
        </div>
      </Card>
    </div>
  );
}
