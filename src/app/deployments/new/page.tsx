import { redirect } from "next/navigation";
import { firstParam, type SearchParams } from "@/components/operate/format";

/**
 * Deployments are planned on Release waves (sandbox → pilot projects → wave 1
 * → enterprise rollout). This keeps "/deployments/new?package=CP-0024" links
 * working by sending them there with the package preselected.
 */
export default async function NewDeploymentPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const pkg = firstParam((await searchParams).package);
  redirect(pkg ? `/waves?package=${encodeURIComponent(pkg)}` : "/waves");
}
