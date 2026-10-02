import type { Metadata } from "next";
import type { SearchParams } from "@/components/test/params";
import { SuitePage } from "../_suite/SuitePage";

export const metadata: Metadata = { title: "Regression tests" };

export default async function RegressionTestsPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  return (
    <SuitePage
      searchParams={await searchParams}
      config={{
        path: "/tests/regression",
        title: "Regression tests",
        subtitle:
          "The permission, folder-structure and governance rules every project must keep. Run them against a sandbox before anyone approves a change, and after every deployment wave.",
        suites: ["permissions", "structure", "governance"],
        examples: [
          "Owner Viewer must never see /Commercial",
          "Subcontractor must be able to upload into its own folder",
          "Every project requires /01 Shared, /02 WIP, /03 Published",
          "No user-level folder permissions",
        ],
      }}
    />
  );
}
