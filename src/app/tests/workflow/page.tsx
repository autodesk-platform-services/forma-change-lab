import type { Metadata } from "next";
import type { SearchParams } from "@/components/test/params";
import { SuitePage } from "../_suite/SuitePage";

export const metadata: Metadata = { title: "Workflow tests" };

export default async function WorkflowTestsPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  return (
    <SuitePage
      searchParams={await searchParams}
      config={{
        path: "/tests/workflow",
        title: "Workflow tests",
        subtitle:
          "Who can start which review, who sits on which step, who manages Submittals and which tools each persona gets. Review workflows have no edit API, so these tests are how a change to them is caught.",
        suites: ["workflow"],
        examples: [
          "Architect must be able to initiate Drawing Approval",
          "Design Review keeps its Owner Approval step",
          "Only Project Managers can administer Submittals",
          "Subcontractor PM can respond to Submittals",
        ],
      }}
    />
  );
}
