/**
 * Lets plain Node run the app's source directly in tests.
 *
 * Next.js resolves extensionless relative imports (`./db`) and the `@/` alias;
 * Node ESM does neither. This hook retries such specifiers with a `.ts`
 * extension so the tests import the real modules instead of a copy.
 */
import { registerHooks } from "node:module";
import path from "node:path";
import { pathToFileURL } from "node:url";

const SRC = pathToFileURL(path.resolve(import.meta.dirname, "..", "src") + "/").href;

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === "next/headers") {
      return nextResolve("next/headers.js", context);
    }
    let target = specifier;
    if (target.startsWith("@/")) target = SRC + target.slice(2);
    if ((target.startsWith(".") || target.startsWith("file:")) && !/\.[cm]?[jt]sx?$/i.test(target)) {
      for (const ext of [".ts", ".tsx", "/index.ts"]) {
        try {
          return nextResolve(target + ext, context);
        } catch {
          // fall through to the next candidate
        }
      }
    }
    return nextResolve(target, context);
  },
});
