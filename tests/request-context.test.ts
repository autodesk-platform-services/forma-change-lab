import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test from "node:test";

process.env.APS_CLIENT_ID = "forged-client";
process.env.APS_CLIENT_SECRET = "forged-secret";
process.env.FORMA_HUB_ID = "forged-hub";

const state = { forbiddenImports: 0, seeded: 0 };
(globalThis as unknown as { demoContextTestState: typeof state }).demoContextTestState = state;

const forbidden = new Set(["next/headers", "./aps/auth", "./env", "./sources/live"]);
const stubs: Record<string, string> = {
  "server-only": "export {};",
  react: "export const cache = (fn) => fn;",
  "./services/seed": "export async function ensureDemoSeeded() { globalThis.demoContextTestState.seeded++; }",
  "./sources/demo": 'export const createDemoSource = () => ({ workspace: "demo", label: "Northwind Builders (Demo)" });',
};

const hook = registerHooks({
  resolve(specifier, context, nextResolve) {
    if (context.parentURL?.includes("/src/lib/context.ts") && forbidden.has(specifier)) {
      state.forbiddenImports++;
      return { url: `data:text/javascript,${encodeURIComponent("export {};")}`, shortCircuit: true };
    }
    if (context.parentURL?.includes("/src/lib/context.ts") && stubs[specifier]) {
      return { url: `data:text/javascript,${encodeURIComponent(stubs[specifier])}`, shortCircuit: true };
    }
    return nextResolve(specifier, context);
  },
});

const { getRequestContext, requireServiceContext } = await import("../src/lib/context.ts");
hook.deregister();

test("request context is permanently locked to the synthetic demo hub", async () => {
  const request = await getRequestContext();
  assert.equal(request.workspace, "demo");
  assert.equal(request.session, null);
  assert.deepEqual(request.configProblems, []);
  assert.equal(request.ctx.workspace, "demo");
  assert.equal(request.ctx.actor.id, "demo-admin");
  assert.equal(request.ctx.source.workspace, "demo");
  assert.equal(state.forbiddenImports, 0, "the demo boundary must not import cookies, auth, env, or the live source");
  assert.equal(state.seeded, 1);
  assert.equal((await requireServiceContext()).workspace, "demo");
});
