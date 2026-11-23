import type { Workspace } from "@/lib/model/types";
import { Callout, Card } from "./ui";

/** Fallback shown only when the local synthetic workspace cannot be created. */
export function WorkspaceGate({ configProblems = [] }: { configProblems?: string[] }) {
  return (
    <Card title="Demo workspace unavailable" subtitle="Forma Change Lab Demo uses only local synthetic data.">
      <p className="max-w-prose text-xs text-adsk-black">
        Reload the page. If the problem continues, check that the process can write to the local data directory.
      </p>
      {configProblems.length > 0 && (
        <ul className="mt-3 space-y-1 text-xs text-status-fail">
          {configProblems.map((problem) => (
            <li key={problem}>• {problem}</li>
          ))}
        </ul>
      )}
    </Card>
  );
}

/** Backward-compatible aliases for pages/components inherited from the full sample. */
export function SetupRequired({ problems }: { problems: string[] }) {
  return <WorkspaceGate configProblems={problems} />;
}

export function SignInRequired({ reason }: { reason?: string }) {
  return <WorkspaceGate configProblems={reason ? [reason] : []} />;
}

/** Every write in this publication targets synthetic demo records only. */
export function LiveWriteNotice({
  workspace: _workspace = "demo",
  action = "This action",
  projects,
  className = "",
}: {
  workspace?: Workspace;
  action?: string;
  projects?: number;
  className?: string;
}) {
  const scope = projects === undefined ? "" : ` across ${projects} project${projects === 1 ? "" : "s"}`;
  return (
    <Callout tone="info" title="Demo hub" className={className}>
      <p>
        {action} changes synthetic demo projects{scope} only. Nothing is sent to Autodesk.
      </p>
    </Callout>
  );
}
