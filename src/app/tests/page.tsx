import { redirect } from "next/navigation";

/** /tests has no page of its own; the regression suite is the entry point. */
export default function TestsIndexPage() {
  redirect("/tests/regression");
}
