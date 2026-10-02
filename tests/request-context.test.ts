import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test from "node:test";

// Replace only the request context's boundary dependencies. This exercises
// its real workspace-selection code without a Next request or Autodesk calls.
const state = { chosen: "demo", validated: 0, stored: 0, liveSources: 0, seeded: 0 };
(globalThis as unknown as { contextTestState: typeof state }).contextTestState = state;
const session = `{ id: "local-session", userId: "autodesk-user", userName: "Test User", userEmail: "test@example.invalid" }`;
const stubs: Record<string, string> = {
  "server-only": "export {};",
  "next/headers": 'export async function cookies() { return { get(name) { return name === "change_lab_workspace" ? { value: globalThis.contextTestState.chosen } : undefined; } }; }',
  "react": "export const cache = (fn) => fn;",
  "./aps/auth": `export async function getSession() { globalThis.contextTestState.validated++; return ${session}; } export async function getStoredSession() { globalThis.contextTestState.stored++; return ${session}; }`,
  "./env": 'export const configProblems = () => []; export const env = { hubId: "test-hub", region: "US" };',
  "./services/seed": "export async function ensureDemoSeeded() { globalThis.contextTestState.seeded++; }",
  "./sources/demo": 'export const createDemoSource = () => ({ workspace: "demo" });',
  "./sources/live": 'export function createLiveSource() { globalThis.contextTestState.liveSources++; return { workspace: "live" }; }',
};
const hook = registerHooks({
  resolve(specifier, context, nextResolve) {
    if (context.parentURL?.includes("/src/lib/context.ts") && stubs[specifier]) {
      return { url: `data:text/javascript,${encodeURIComponent(stubs[specifier])}`, shortCircuit: true };
    }
    return nextResolve(specifier, context);
  },
});
const modulePath = "../src/lib/context.ts?request-context-test";
const { getRequestContext } = await import(modulePath);
hook.deregister();

test("explicit demo uses local identity without refreshing or verifying Autodesk; live still validates", async () => {
  const demo = await getRequestContext();
  assert.equal(demo.workspace, "demo");
  assert.equal(demo.ctx.actor.id, "autodesk-user");
  assert.equal(state.stored, 1);
  assert.equal(state.validated, 0);
  assert.equal(state.liveSources, 0);
  assert.equal(state.seeded, 1);
  state.chosen = "live";
  const live = await getRequestContext();
  assert.equal(live.workspace, "live");
  assert.equal(state.validated, 1, "live must still refresh tokens and re-check membership through getSession");
  assert.equal(state.liveSources, 1);
});
