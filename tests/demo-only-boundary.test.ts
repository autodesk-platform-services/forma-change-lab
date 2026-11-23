import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (relative: string) => readFileSync(path.join(ROOT, relative), "utf8");

test("demo publication exposes no Autodesk OAuth route", () => {
  for (const route of [
    "src/app/api/aps/login/route.ts",
    "src/app/api/aps/callback/route.ts",
    "src/app/api/aps/logout/route.ts",
  ]) {
    assert.equal(existsSync(path.join(ROOT, route)), false, `${route} must not exist`);
  }
});

test("request, proxy and shell boundaries cannot select a live workspace", () => {
  const context = read("src/lib/context.ts");
  assert.doesNotMatch(context, /next\/headers|\.\/aps\/auth|\.\/env|\.\/sources\/live|process\.env/);
  assert.match(context, /workspace:\s*"demo"/);
  assert.match(context, /createDemoSource\(\)/);

  const proxy = read("src/proxy.ts");
  assert.doesNotMatch(proxy, /workspace|callback|OAuth|cookies\.set/);

  for (const file of ["src/app/layout.tsx", "src/app/error.tsx", "src/app/settings/page.tsx"]) {
    const source = read(file);
    assert.doesNotMatch(source, /\/api\/aps\/login|workspace=live|Sign in with Autodesk/);
  }
});

test("health response identifies the demo workspace without live configuration state", () => {
  const health = read("src/app/api/health/route.ts");
  assert.match(health, /workspace:\s*"demo"/);
  assert.doesNotMatch(health, /configProblems|liveConfigured/);
});
