import type { Metadata } from "next";
import type { ReactNode } from "react";
import Image from "next/image";
import Link from "next/link";
import { unstable_rethrow } from "next/navigation";
import "./globals.css";
import { Nav } from "@/components/Nav";
import { getRequestContext } from "@/lib/context";

export const metadata: Metadata = {
  title: { default: "Forma Change Lab Demo", template: "%s · Forma Change Lab Demo" },
  description: "Explore the Forma Change Lab workflow in a local synthetic hub without Autodesk credentials",
};

// Every page reads the local demo database. Prevent build-time prerender workers
// from racing to seed the same SQLite file.
export const dynamic = "force-dynamic";

function AutodeskMark() {
  return (
    <Image
      src="/autodesk-logo.png"
      alt="Autodesk"
      width={1619}
      height={1109}
      preload
      className="h-5 w-auto shrink-0"
    />
  );
}

type Shell = {
  hubLabel: string | null;
  error: string | null;
};

async function loadShell(): Promise<Shell> {
  try {
    const request = await getRequestContext();
    return { hubLabel: request.ctx.source.label, error: null };
  } catch (error) {
    unstable_rethrow(error);
    return {
      hubLabel: null,
      error: error instanceof Error ? error.message : String(error),
    };
  }
}

function Ribbon({ shell }: { shell: Shell }) {
  if (shell.error) {
    return (
      <div role="alert" className="border-b border-status-fail bg-status-fail/10">
        <p className="px-4 py-1.5 text-[11px] text-adsk-black">
          <strong className="font-legend text-status-fail">Demo workspace unavailable.</strong> {shell.error}
        </p>
      </div>
    );
  }

  return (
    <div className="border-b border-adsk-lightgray bg-adsk-white">
      <p className="flex flex-wrap items-center gap-x-2 gap-y-1 px-4 py-1.5 text-[11px] text-adsk-black">
        <span className="rounded border border-adsk-lightgray bg-adsk-yellow px-1.5 font-legend text-[10px] uppercase tracking-wider">
          Demo
        </span>
        <strong className="font-legend">Synthetic demo hub — no Autodesk sign-in or API calls.</strong>
        <span className="text-adsk-gray">
          {shell.hubLabel ? `${shell.hubLabel}: ` : ""}fictional projects, people and companies. Deployments change only
          the local demo data, so verification and rollback can be explored end to end.
        </span>
      </p>
    </div>
  );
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
              <span className="font-legend text-sm tracking-tight text-adsk-white">Forma Change Lab Demo</span>
            </Link>
            <span className="rounded-sm border border-adsk-lightgray bg-adsk-yellow px-2.5 py-1 font-legend text-xs text-adsk-black">
              Demo hub
            </span>
            <span className="ml-auto text-xs text-adsk-lightgray">No sign-in required</span>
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

            <main
              id="main"
              tabIndex={-1}
              className="mx-auto w-full max-w-[1500px] flex-1 px-6 py-6 outline-none focus-visible:shadow-none"
            >
              {children}
            </main>

            <footer className="mx-auto w-full max-w-[1500px] px-6 pb-4 text-right">
              <p className="text-[8px] text-adsk-gray">
                Autodesk and Forma are registered trademarks of Autodesk, Inc. Synthetic demonstration data only.
              </p>
            </footer>
          </div>
        </div>
      </body>
    </html>
  );
}
