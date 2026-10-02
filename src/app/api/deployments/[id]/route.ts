import { NextResponse } from "next/server";
import { getRequestContext } from "@/lib/context";
import { deploymentGate, getDeployment, isDeploymentRunning, waveCounts } from "@/lib/services/deployments";

/**
 * Deployment status for the monitor's poller. Read-only, scoped to the
 * request's workspace (a demo id is not found in live and vice versa), and
 * never cached: the poller stops once `running` is false.
 */

export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "no-store" };

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  let request: Awaited<ReturnType<typeof getRequestContext>>;
  try {
    request = await getRequestContext();
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : String(error) },
      { status: 503, headers: NO_STORE },
    );
  }
  const { ctx, workspace } = request;
  if (!ctx) {
    return NextResponse.json(
      { error: "The live workspace needs an Autodesk sign-in.", workspace },
      { status: 401, headers: NO_STORE },
    );
  }

  const deployment = getDeployment(ctx, id);
  if (!deployment) {
    return NextResponse.json({ error: `Deployment ${id} not found in the ${workspace} workspace.` }, { status: 404, headers: NO_STORE });
  }

  const gate = deploymentGate(deployment);
  return NextResponse.json(
    {
      id: deployment.id,
      workspace,
      status: deployment.status,
      running: isDeploymentRunning(ctx, deployment.id),
      gate: gate.state,
      nextWaveIndex: gate.nextWaveIndex,
      message: gate.message,
      waves: deployment.waves.map((wave) => ({
        index: wave.index,
        name: wave.name,
        status: wave.status,
        counts: waveCounts(wave),
      })),
    },
    { headers: NO_STORE },
  );
}
