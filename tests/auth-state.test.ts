import assert from "node:assert/strict";
import test, { after } from "node:test";
import { registerHooks } from "node:module";

process.env.CHANGE_LAB_DB_FILE = ":memory:";
process.env.APS_CLIENT_ID = "test-client-id";
process.env.APS_CALLBACK_URL = "http://localhost:8080/";
const localCookies = { sessionId: "" };
(globalThis as unknown as { authTestCookies: typeof localCookies }).authTestCookies = localCookies;
const cookieHook = registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === "next/headers" && context.parentURL?.endsWith("/src/lib/aps/auth.ts")) {
      const stub = 'export async function cookies() { return { get(name) { return name === "change_lab_session" && globalThis.authTestCookies.sessionId ? { value: globalThis.authTestCookies.sessionId } : undefined; } }; }';
      return { url: `data:text/javascript,${encodeURIComponent(stub)}`, shortCircuit: true };
    }
    return nextResolve(specifier, context);
  },
});
const { buildAuthorizeUrl, consumeState, getSession, getStoredSession } = await import("../src/lib/aps/auth");
cookieHook.deregister();
const { getDb, closeDb } = await import("../src/lib/db");
after(() => closeDb());

test("OAuth state is bound to the browser that initiated sign-in, then consumed once", () => {
  const alice = buildAuthorizeUrl();
  const bob = buildAuthorizeUrl();
  assert.equal(consumeState(alice.state, undefined), false);
  assert.equal(consumeState(alice.state, bob.state), false, "another browser's pending sign-in is not enough");
  assert.equal(consumeState(alice.state, alice.state), true, "a rejected mismatch must not consume the valid state");
  assert.equal(consumeState(alice.state, alice.state), false, "a callback cannot be replayed");
  assert.equal(consumeState(bob.state, bob.state), true);
});

test("OAuth state expires after fifteen minutes even with the matching browser cookie", () => {
  const { state } = buildAuthorizeUrl();
  getDb().prepare("UPDATE oauth_states SET created_at = ? WHERE state = ?").run(Date.now() - 16 * 60_000, state);
  assert.equal(consumeState(state, state), false);
});

test("a legacy session without stable Autodesk identity is rejected by live but stays readable locally for demo", async () => {
  localCookies.sessionId = "legacy-no-identity";
  getDb().prepare("INSERT INTO sessions (id, access_token, expires_at, created_at, hub_verified_at) VALUES (?, ?, ?, ?, ?)").run(
    localCookies.sessionId, "synthetic-token", Date.now() + 3_600_000, Date.now(), Date.now(),
  );
  assert.equal((await getStoredSession())?.id, localCookies.sessionId);
  assert.equal(await getSession(), null, "a session UUID cannot become an approval identity in live");
});
