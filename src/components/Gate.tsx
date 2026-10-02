import type { Workspace } from "@/lib/model/types";
import { Callout, Card, Code, LinkButton } from "./ui";

/**
 * Gates for the live workspace. A page renders one of these instead of data
 * when getRequestContext() returns no ServiceContext:
 *
 *   const { ctx, configProblems } = await getRequestContext();
 *   if (!ctx) return <WorkspaceGate configProblems={configProblems} />;
 *
 * Server-compatible and free of server-only imports, so client components can
 * show them too.
 */

/** Live workspace with an incomplete .env.local. */
export function SetupRequired({ problems }: { problems: string[] }) {
  return (
    <Card title="Live hub not configured" subtitle="The demo hub works without any of this.">
      <p className="max-w-prose text-xs text-adsk-black">
        Copy <Code>.env.example</Code> to <Code>.env.local</Code>, fill in the values below, then restart{" "}
        <Code>npm run dev</Code>. The APS app&apos;s callback must be registered as the bare origin,{" "}
        <Code>http://localhost:8080/</Code>.
      </p>
      <ul className="mt-3 space-y-1 text-xs text-status-fail">
        {problems.map((problem) => (
          <li key={problem}>• {problem}</li>
        ))}
      </ul>
      <div className="mt-4 flex flex-wrap gap-2">
        <LinkButton href="?workspace=demo" variant="primary" native>
          Use the demo hub instead
        </LinkButton>
        <LinkButton href="/settings">Settings &amp; connection</LinkButton>
      </div>
    </Card>
  );
}

/** Live workspace, configured, nobody signed in. */
export function SignInRequired({ reason }: { reason?: string }) {
  return (
    <Card title="Sign in to the live hub">
      {reason && (
        <Callout tone="warn" className="mb-3">
          {reason}
        </Callout>
      )}
      <div className="max-w-prose space-y-2 text-xs text-adsk-black">
        <p>
          The live workspace reads and writes the configured Forma hub <strong>as you</strong>. Change Lab uses
          Autodesk&apos;s three-legged sign-in, so every capture and every deployment runs with your own Forma
          permissions — Autodesk scopes what Change Lab can see and change to what your account can see and change.
          No Autodesk account is ever impersonated.
        </p>
        <p>
          <strong>Hub membership is checked, not assumed.</strong> After Autodesk signs you in, Change Lab confirms
          the account is a member of the configured hub before it creates a session, and re-checks periodically, so
          someone removed from the hub loses access here too.
        </p>
        <p className="text-adsk-gray">
          Nothing is written to Forma by signing in. Writes happen only from a deployment wave, a rollback or
          sandbox-project creation, each after a typed confirmation.
        </p>
      </div>
      <div className="mt-4 flex flex-wrap gap-2">
        <LinkButton href="/api/aps/login" variant="primary" native>
          Sign in with Autodesk
        </LinkButton>
        <LinkButton href="?workspace=demo" native>
          Use the demo hub instead
        </LinkButton>
      </div>
    </Card>
  );
}

/** Picks the right gate for a request with no ServiceContext. */
export function WorkspaceGate({ configProblems }: { configProblems: string[] }) {
  return configProblems.length > 0 ? <SetupRequired problems={configProblems} /> : <SignInRequired />;
}

/**
 * Put above any control that writes to Forma (start wave, retry project,
 * execute rollback, create sandbox project). In the demo workspace it says
 * the opposite: only synthetic projects change.
 */
export function LiveWriteNotice({
  workspace = "live",
  action = "This action",
  projects,
  className = "",
}: {
  workspace?: Workspace;
  /** "Starting Wave 1", "This rollback"… */
  action?: string;
  /** Number of projects that will be written to. */
  projects?: number;
  className?: string;
}) {
  const scope = projects === undefined ? "" : ` across ${projects} project${projects === 1 ? "" : "s"}`;
  if (workspace === "demo") {
    return (
      <Callout tone="info" title="Demo hub" className={className}>
        <p>
          {action} changes synthetic demo projects{scope} only. Nothing is sent to Autodesk.
        </p>
      </Callout>
    );
  }
  return (
    <Callout tone="warn" title="This writes to Forma" className={className}>
      <p>
        {action} writes to the live hub{scope} as the signed-in user. Writes run one project at a time, are never
        retried automatically, and are audited with every request made. Change Lab never deletes projects or
        folders; anything without a write API is listed as a manual step.
      </p>
    </Callout>
  );
}
