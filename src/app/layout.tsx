import type { Metadata } from "next";
import type { ReactNode } from "react";
import { cookies } from "next/headers";
import Image from "next/image";
import Link from "next/link";
import { unstable_rethrow } from "next/navigation";
import "./globals.css";
import { Nav } from "@/components/Nav";
import { WORKSPACE_COOKIE, getRequestContext } from "@/lib/context";
import { configProblems as readConfigProblems } from "@/lib/env";
import type { Workspace } from "@/lib/model/types";
import { signOut, switchWorkspace } from "./actions";

export const metadata: Metadata = {
  title: { default: "Forma Change Lab", template: "%s · Forma Change Lab" },
  description:
    "Capture, sandbox, test, approve, release and verify configuration changes across an Autodesk Forma hub",
};

/**
 * Autodesk mark, top-left on every screen.
 *
 * public/autodesk-logo.png is the white-on-transparent ("dark background")
 * variant, so it only reads on the black header — don't reuse it on the light
 * surfaces. Height 20px; width follows the asset's 1619:1109 aspect.
 */
function AutodeskMark() {
  return (
    <Image src="/autodesk-logo.png" alt="Autodesk" width={1619} height={1109} preload className="h-5 w-auto shrink-0" />
  );
}

type Shell = {
  workspace: Workspace;
  userName: string | null;
  userEmail: string | null;
  hubName: string | null;
  /** HubSource.label: "Northwind Builders (Demo)" or the live hub. */
  hubLabel: string | null;
  configProblems: string[];
  /** Set when the request context could not be built; the page shows the error itself. */
  error: string | null;
};

/**
 * The shell must render even when the workspace can't be loaded (a seed or
 * source failure), so the header, workspace switch and navigation stay usable
 * and the page's own error boundary explains what broke.
 */
async function loadShell(): Promise<Shell> {
  try {
    const request = await getRequestContext();
    return {
      workspace: request.workspace,
      userName: request.session ? request.session.userName || request.session.userEmail || "Signed in" : null,
      userEmail: request.session?.userEmail ?? null,
      hubName: request.session?.hubName ?? null,
      hubLabel: request.ctx?.source.label ?? null,
      configProblems: request.configProblems,
      error: null,
    };
  } catch (error) {
    // Next's dynamic-rendering and redirect signals are not failures.
    unstable_rethrow(error);
    const chosen = (await cookies()).get(WORKSPACE_COOKIE)?.value;
    return {
      workspace: chosen === "live" ? "live" : "demo",
      userName: null,
      userEmail: null,
      hubName: null,
      hubLabel: null,
      configProblems: readConfigProblems(),
      error: error instanceof Error ? error.message : String(error),
    };
  }
}

const WORKSPACES: Array<{ value: Workspace; label: string; hint: string }> = [
  { value: "demo", label: "Demo hub", hint: "Synthetic hub. No Autodesk calls." },
  { value: "live", label: "Live hub", hint: "The configured Forma hub, as the signed-in user." },
];

/** Two-segment switch. Each segment is its own POST form, so a prefetch or a stray link can never flip it. */
function WorkspaceSwitch({ workspace, hubName }: { workspace: Workspace; hubName: string | null }) {
  return (
    <div role="group" aria-label="Workspace" className="flex items-center rounded border border-adsk-gray p-0.5">
      {WORKSPACES.map((option) =>
        option.value === workspace ? (
          <span
            key={option.value}
            aria-current="true"
            title={option.value === "live" && hubName ? `${option.hint} ${hubName}.` : option.hint}
            className="rounded-sm border border-adsk-lightgray bg-adsk-yellow px-2.5 py-1 font-legend text-xs text-adsk-black"
          >
            {option.label}
            <span className="sr-only"> (current workspace)</span>
          </span>
        ) : (
          <form key={option.value} action={switchWorkspace}>
            <input type="hidden" name="workspace" value={option.value} />
            <button
              type="submit"
              title={`Switch to the ${option.label.toLowerCase()}. ${option.hint}`}
              className="rounded-sm border border-transparent px-2.5 py-1 font-legend text-xs text-adsk-lightgray hover:text-adsk-white"
            >
              {option.label}
            </button>
          </form>
        ),
      )}
    </div>
  );
}

function UserArea({ shell }: { shell: Shell }) {
  if (shell.userName) {
    return (
      <>
        <span className="max-w-[16rem] truncate text-adsk-lightgray" title={shell.userEmail ?? undefined}>
          {shell.userName}
        </span>
        <form action={signOut}>
          <button
            type="submit"
            className="rounded border border-adsk-gray px-2.5 py-1.5 font-legend text-xs text-adsk-lightgray hover:border-adsk-white hover:text-adsk-white"
          >
            Sign out
          </button>
        </form>
      </>
    );
  }
  if (shell.configProblems.length > 0) {
    return (
      <Link href="/settings" className="text-adsk-lightgray hover:text-adsk-white hover:underline">
        Live hub not configured
      </Link>
    );
  }
  // A plain <a>: /api/aps/login starts an OAuth flow and must never be prefetched.
  return (
    <a
      href="/api/aps/login"
      className="rounded border border-adsk-lightgray bg-adsk-yellow px-3 py-1.5 font-legend text-xs text-adsk-black hover:opacity-90"
    >
      Sign in with Autodesk
    </a>
  );
}

function Ribbon({ shell }: { shell: Shell }) {
  if (shell.error) {
    return (
      <div role="alert" className="border-b border-status-fail bg-status-fail/10">
        <p className="px-4 py-1.5 text-[11px] text-adsk-black">
          <strong className="font-legend text-status-fail">Workspace unavailable.</strong> {shell.error}{" "}
          {shell.workspace === "live" && (
            <a href="?workspace=demo" className="text-adsk-link hover:underline">
              Switch to the demo hub
            </a>
          )}
        </p>
      </div>
    );
  }
  if (shell.workspace === "demo") {
    return (
      <div className="border-b border-adsk-lightgray bg-adsk-white">
        <p className="flex flex-wrap items-center gap-x-2 gap-y-1 px-4 py-1.5 text-[11px] text-adsk-black">
          <span className="rounded border border-adsk-lightgray bg-adsk-yellow px-1.5 font-legend text-[10px] uppercase tracking-wider">
            Demo
          </span>
          <strong className="font-legend">Synthetic demo hub — nothing here touches Autodesk.</strong>
          <span className="text-adsk-gray">
            {shell.hubLabel ? `${shell.hubLabel}: ` : ""}fictional projects, people and companies. Deployments really
            change the demo projects, so verify and rollback work end to end.
          </span>
        </p>
      </div>
    );
  }
  if (shell.configProblems.length > 0) {
    return (
      <div role="status" className="border-b border-status-warn bg-status-warn/15">
        <p className="px-4 py-1.5 text-[11px] text-adsk-black">
          <strong className="font-legend">Live hub not configured:</strong> {shell.configProblems.join(" · ")}.{" "}
          <Link href="/settings" className="text-adsk-link hover:underline">
            Settings &amp; connection
          </Link>{" "}
          ·{" "}
          <a href="?workspace=demo" className="text-adsk-link hover:underline">
            Use the demo hub
          </a>
        </p>
      </div>
    );
  }
  if (shell.userName) {
    return (
      <div className="border-b border-adsk-lightgray bg-adsk-white">
        <p className="flex flex-wrap items-center gap-x-2 gap-y-1 px-4 py-1.5 text-[11px] text-adsk-black">
          <span className="rounded border border-status-warn bg-status-warn/15 px-1.5 font-legend text-[10px] uppercase tracking-wider">
            Live
          </span>
          <strong className="font-legend">{shell.hubName ?? shell.hubLabel ?? "Live hub"}</strong>
          <span className="text-adsk-gray">
            Reads come from Forma as {shell.userName}. Writes happen only from deployment waves, rollbacks and
            sandbox-project creation, each after a typed confirmation.
          </span>
        </p>
      </div>
    );
  }
  return null;
}

export default async function RootLayout({ children }: { children: ReactNode }) {
  const shell = await loadShell();

  return (
    <html lang="en">
      <body className="flex min-h-screen flex-col antialiased">
        <a
          href="#main"
          className="sr-only focus:not-sr-only focus:fixed focus:left-2 focus:top-2 focus:z-50 focus:rounded focus:border focus:border-adsk-lightgray focus:bg-adsk-yellow focus:px-3 focus:py-1.5 focus:text-xs focus:text-adsk-black"
        >
          Skip to content
        </a>

        <header className="surface-dark">
          <div className="flex flex-wrap items-center gap-x-5 gap-y-2 px-4 py-2.5">
            <Link href="/" className="flex items-center gap-2.5">
              <AutodeskMark />
              <span className="font-legend text-sm tracking-tight text-adsk-white">Forma Change Lab</span>
            </Link>

            <WorkspaceSwitch workspace={shell.workspace} hubName={shell.hubName} />

            <div className="ml-auto flex items-center gap-3 text-xs">
              <UserArea shell={shell} />
            </div>
          </div>
        </header>

        <Ribbon shell={shell} />

        <div className="flex flex-1">
          <aside className="hidden w-56 shrink-0 border-r border-adsk-lightgray bg-adsk-white md:block">
            <div className="sticky top-0 max-h-screen overflow-y-auto px-2 py-4">
              <Nav label="Change Lab" />
            </div>
          </aside>

          <div className="flex min-w-0 flex-1 flex-col">
            <details className="border-b border-adsk-lightgray bg-adsk-white md:hidden">
              <summary className="px-4 py-2 font-legend text-xs text-adsk-black">Menu</summary>
              <div className="px-2 pb-3">
                <Nav label="Change Lab menu" />
              </div>
            </details>

            <main id="main" tabIndex={-1} className="mx-auto w-full max-w-[1500px] flex-1 px-6 py-6 outline-none focus-visible:shadow-none">
              {children}
            </main>

            <footer className="mx-auto w-full max-w-[1500px] px-6 pb-4 text-right">
              <p className="text-[8px] text-adsk-gray">
                Autodesk and Forma are registered trademarks of Autodesk, Inc. Internal use only.
              </p>
            </footer>
          </div>
        </div>
      </body>
    </html>
  );
}
