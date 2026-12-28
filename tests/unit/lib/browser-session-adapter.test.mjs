import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { importTestModule } from "../../helpers/vitest-module.mjs";
const view = (revision = "revision-a", userId = "user-a") => ({ revision, userId, user: { id: userId, email: "member@example.test" }, expiresAt: 2000000000 });
beforeEach(() => vi.resetModules());
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });
async function adapter() { return (await importTestModule("src/lib/credentials/browser.ts")).createBrowserSessionAdapter(); }

test("browser consumers receive a safe server session view without SDK credentials", async () => {
  const fetch = vi.fn(async () => Response.json({ session: view() })); vi.stubGlobal("fetch", fetch);
  const session = await adapter();
  expect(await session.current()).toEqual(view());
  expect(String(fetch.mock.calls[0][0])).toBe("/api/auth/session");
  expect(JSON.stringify(await session.current())).not.toMatch(/accessToken|access_token|refresh_token/);
  expect(fetch).toHaveBeenCalledTimes(1);
});

test("equivalent concurrent recoveries share one server request and retain the expected identity", async () => {
  const fetch = vi.fn(async input => Response.json(String(input).endsWith("recover") ? { outcome: "refreshed", session: view("revision-b") } : { session: view() }));
  vi.stubGlobal("fetch", fetch); const session = await adapter(); const original = await session.current();
  expect(await Promise.all([session.recover(original), session.recover(original)])).toEqual([
    { kind: "refreshed", session: view("revision-b") }, { kind: "refreshed", session: view("revision-b") },
  ]);
  expect(fetch.mock.calls.filter(([url]) => String(url).endsWith("recover"))).toHaveLength(1);
  expect(JSON.parse(fetch.mock.calls[1][1].body).expected).toMatchObject({ userId: "user-a", revision: "revision-a" });
});

test("a temporary recovery failure preserves the current session and never clears it", async () => {
  const fetch = vi.fn(async input => String(input).endsWith("recover") ? Response.json({ outcome: "temporarily_unavailable" }, { status: 503 }) : Response.json({ session: view() }));
  vi.stubGlobal("fetch", fetch); const session = await adapter(); const original = await session.current();
  expect(await session.recover(original)).toEqual({ kind: "temporarily_unavailable" });
  expect(await session.current()).toEqual(original);
  expect(fetch.mock.calls.map(([url]) => String(url))).not.toContain("/api/auth/session/clear");
});

test("same-user newer revisions are reusable but another user cannot replay the old operation", async () => {
  let current = view();
  vi.stubGlobal("fetch", async input => Response.json(String(input).endsWith("recover") ? { outcome: "superseded", session: current } : { session: current }));
  const session = await adapter(); const original = await session.current(); current = view("newer");
  expect(await session.recover(original)).toEqual({ kind: "refreshed", session: current });
  current = view("different", "user-b"); await session.refresh();
  expect(await session.recover(original)).toEqual({ kind: "superseded" });
});

test("global logout clears subscribers immediately and a delayed recovery cannot restore protected identity", async () => {
  let release;
  vi.stubGlobal("fetch", async input => {
    if (String(input).endsWith("recover")) { await new Promise(resolve => { release = resolve; }); return Response.json({ outcome: "refreshed", session: view("late") }); }
    if (String(input).endsWith("logout")) return Response.json({ outcome: "cleared", session: null });
    return Response.json({ session: view() });
  });
  const session = await adapter(); const original = await session.current(); const changes = [];
  const unsubscribe = session.subscribe(value => changes.push(value));
  const recovering = session.recover(original);
  for (let attempt=0; attempt<50 && !release; attempt++) await Promise.resolve();
  expect(await session.logout()).toBe(true);
  expect(changes.at(-1)).toBeNull();
  release(); expect(await recovering).toEqual({ kind: "superseded" });
  expect(await session.current()).toBeNull(); unsubscribe();
});

test("login fails closed when browser locking is unavailable", async () => {
  vi.stubGlobal("navigator", {}); const fetch = vi.fn(); vi.stubGlobal("fetch", fetch);
  expect(await (await adapter()).startLogin("?next=/planning")).toBe("unsupported");
  expect(fetch).not.toHaveBeenCalled();
});

test("late protected API data is discarded after logout without replaying the operation", async () => {
  let release, entered;
  const ready = new Promise(resolve => { entered = resolve; });
  vi.stubGlobal("fetch", async input => {
    if (String(input) === "/api/tasks") { entered(); await new Promise(resolve => { release = resolve; }); return Response.json({ privateTask: "old protected data" }); }
    return Response.json(String(input).endsWith("logout") ? { outcome: "cleared", session: null } : { session: view() });
  });
  const session = await adapter(); await session.current();
  const { createBrowserApiClient } = await importTestModule("src/lib/browser-api-client.ts");
  const pending = createBrowserApiClient({ sessionPort: session }).requestJson("/api/tasks"); await ready;
  expect(await session.logout()).toBe(true); release();
  const result = await pending;
  expect(result.response.status).toBe(409);
  expect(result.body).toMatchObject({ code: "session_superseded" });
  expect(JSON.stringify(result.body)).not.toContain("old protected data");
});

test("reads started by new subscribers during a held global logout cannot restore the still-valid server cookie", async () => {
  let releaseLogout, enteredLogout;
  const entered = new Promise(resolve => { enteredLogout = resolve; });
  const fetch = vi.fn(async input => {
    if (String(input).endsWith("logout")) { enteredLogout(); await new Promise(resolve => { releaseLogout = resolve; }); return Response.json({ outcome: "cleared", session: null }); }
    return Response.json({ session: view() });
  });
  vi.stubGlobal("fetch", fetch); const session = await adapter(); await session.current();
  const changes = [], subscriberChecks = [];
  const unsubscribe = session.subscribe(value => { changes.push(value); if (!value) subscriberChecks.push(session.refresh()); });
  const pending = session.logout(); await entered;
  expect(await Promise.all(subscriberChecks)).toEqual([null]);
  expect(await session.refresh()).toBeNull(); expect(await session.current()).toBeNull();
  expect(changes.some(Boolean)).toBe(false); expect(fetch.mock.calls.filter(([url]) => String(url) === "/api/auth/session")).toHaveLength(1);
  releaseLogout(); expect(await pending).toBe(true); expect(await session.current()).toBeNull(); unsubscribe();
});

test.each(["response", "transport"])("a failed logout (%s) keeps identity withheld during the attempt and permits a fresh check after settlement", async failure => {
  let releaseLogout, enteredLogout;
  const entered = new Promise(resolve => { enteredLogout = resolve; });
  vi.stubGlobal("fetch", async input => {
    if (String(input).endsWith("logout")) { enteredLogout(); await new Promise(resolve => { releaseLogout = resolve; }); if (failure === "transport") throw new Error("Lost logout response"); return Response.json({ outcome: "temporarily_unavailable" }, { status: 503 }); }
    return Response.json({ session: view() });
  });
  const session = await adapter(); await session.current(); const pending = session.logout(); await entered;
  expect(await session.refresh()).toBeNull(); releaseLogout(); expect(await pending).toBe(false);
  expect(await session.current()).toBeNull(); expect(await session.refresh()).toEqual(view());
});

test("a focus notification and newly requested recovery cannot reopen identity during a held logout", async () => {
  let focus, releaseLogout, enteredLogout;
  const entered = new Promise(resolve => { enteredLogout = resolve; });
  vi.stubGlobal("window", { addEventListener: (type, callback) => { if (type === "focus") focus = callback; } });
  vi.stubGlobal("BroadcastChannel", undefined);
  const fetch = vi.fn(async input => {
    if (String(input).endsWith("logout")) { enteredLogout(); await new Promise(resolve => { releaseLogout = resolve; }); return Response.json({ outcome: "cleared", session: null }); }
    return Response.json({ session: view() });
  });
  vi.stubGlobal("fetch", fetch); const session = await adapter(); const original = await session.current();
  const pending = session.logout(); await entered; focus();
  expect(await session.recover(original)).toEqual({ kind: "superseded" });
  expect(await session.current()).toBeNull(); releaseLogout(); expect(await pending).toBe(true);
  expect(fetch.mock.calls.filter(([url]) => String(url).endsWith("recover"))).toHaveLength(0);
});

test("concurrent global logout calls share one bound request and an unknown initial view never publishes identity", async () => {
  let releaseLogout, enteredLogout;
  const entered = new Promise(resolve => { enteredLogout = resolve; });
  const fetch = vi.fn(async input => {
    if (String(input).endsWith("logout")) { enteredLogout(); await new Promise(resolve => { releaseLogout = resolve; }); return Response.json({ outcome: "cleared", session: null }); }
    return Response.json({ session: view() });
  });
  vi.stubGlobal("fetch", fetch); const session = await adapter(), changes = []; const unsubscribe = session.subscribe(value => changes.push(value));
  const first = session.logout(), second = session.logout(); await entered;
  expect(await session.refresh()).toBeNull(); expect(changes.some(Boolean)).toBe(false);
  expect(fetch.mock.calls.filter(([url]) => String(url).endsWith("logout"))).toHaveLength(1);
  releaseLogout(); expect(await Promise.all([first, second])).toEqual([true, true]); expect(await session.current()).toBeNull(); unsubscribe();
});

async function focusedAdapter(fetch) {
  vi.stubGlobal("window", new EventTarget());
  vi.stubGlobal("BroadcastChannel", undefined);
  vi.stubGlobal("fetch", fetch);
  const session = await adapter();
  const changes = [];
  session.subscribe(next => changes.push(next));
  return { session, changes, focus: () => window.dispatchEvent(new Event("focus")) };
}

test.each(["local", "provider"])("focus and a concurrent refresh cannot interrupt a pending %s login", async flow => {
  const held = Promise.withResolvers();
  const fetch = vi.fn().mockReturnValueOnce(held.promise).mockImplementation(async () => Response.json({ session: view("old") }));
  const { session, changes, focus } = await focusedAdapter(fetch);
  const location = { reload: vi.fn(), assign: vi.fn() };
  Object.assign(window, { location });
  vi.stubGlobal("navigator", { locks: { request: async (_name, _options, run) => run({}) } });
  const start = () => flow === "local" ? session.startLocalLogin() : session.startLogin("?next=/planning");
  const first = start(), second = start();
  focus();
  const refreshing = session.refresh();
  held.resolve(Response.json({ redirectTo: "/auth/continue" }));
  expect(await Promise.all([first, second, refreshing])).toEqual([true, true, null]);
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(changes).toEqual([null]);
  expect(location.reload).toHaveBeenCalledTimes(flow === "local" ? 1 : 0);
  expect(location.assign).toHaveBeenCalledTimes(flow === "provider" ? 1 : 0);
});

test("a login cannot start a second cookie change while logout is still pending", async () => {
  const held = Promise.withResolvers();
  const fetch = vi.fn().mockResolvedValueOnce(Response.json({ session: view() }))
    .mockReturnValueOnce(held.promise).mockResolvedValueOnce(Response.json({}));
  const { session } = await focusedAdapter(fetch);
  vi.stubGlobal("navigator", { locks: { request: async (_name, _options, run) => run({}) } });
  await session.current();
  const leaving = session.logout();
  await Promise.resolve();
  const login = session.startLocalLogin();
  held.resolve(Response.json({ outcome: "cleared" }));
  expect(await Promise.all([leaving, login])).toEqual([true, false]);
  expect(fetch).toHaveBeenCalledTimes(2);
});

test("a login waiting for its lock cannot change the cookies after a newer logout", async () => {
  const lock = Promise.withResolvers();
  const fetch = vi.fn().mockResolvedValueOnce(Response.json({ session: view() }))
    .mockResolvedValueOnce(Response.json({ outcome: "cleared" }));
  const { session } = await focusedAdapter(fetch);
  vi.stubGlobal("navigator", { locks: { request: async (_name, _options, run) => run(await lock.promise) } });
  await session.current();
  const login = session.startLocalLogin();
  expect(await session.logout()).toBe(true);
  lock.resolve({});
  expect(await login).toBe(false);
  expect(fetch).toHaveBeenCalledTimes(2);
});

test("a failed login releases the next focus check", async () => {
  const fetch = vi.fn().mockResolvedValueOnce(Response.json({}, { status: 503 }))
    .mockResolvedValueOnce(Response.json({ session: view("confirmed") }));
  const { session, focus } = await focusedAdapter(fetch);
  vi.stubGlobal("navigator", { locks: { request: async (_name, _options, run) => run({}) } });
  expect(await session.startLocalLogin()).toBe(false);
  focus();
  expect(await session.refresh()).toEqual(view("confirmed"));
  expect(fetch).toHaveBeenCalledTimes(2);
});

test.each(["response", "transport"])("a superseded first session %s cannot briefly sign out a returning tab", async outcome => {
  const initial = Promise.withResolvers(), latest = Promise.withResolvers();
  const fetch = vi.fn().mockReturnValueOnce(initial.promise).mockReturnValueOnce(latest.promise);
  const { session, changes, focus } = await focusedAdapter(fetch);
  const current = session.current();
  focus();
  const joined = session.refresh();
  const results = Promise.allSettled([current, joined]);

  if (outcome === "response") initial.resolve(Response.json({ session: view() }));
  else initial.reject(new Error("Obsolete read"));
  await new Promise(resolve => setImmediate(resolve));
  expect(changes).toEqual([]);
  latest.resolve(Response.json({ session: view("latest") }));
  expect(await results).toEqual(Array(2).fill({ status: "fulfilled", value: view("latest") }));
  expect(changes).toEqual([view("latest")]);
  expect(fetch).toHaveBeenCalledTimes(2);
});

test.each(["recover", "clearIfCurrent"])("a delayed focus read cannot roll back the verified revision from %s", async action => {
  const delayed = Promise.withResolvers();
  const fetch = vi.fn()
    .mockResolvedValueOnce(Response.json({ session: view() }))
    .mockReturnValueOnce(delayed.promise)
    .mockResolvedValueOnce(Response.json({ outcome: action === "recover" ? "refreshed" : "superseded", session: view("new") }));
  const { session, changes, focus } = await focusedAdapter(fetch);
  const original = await session.current();
  focus();
  const returning = session.refresh();
  await session[action](original);
  delayed.resolve(Response.json({ session: original }));
  expect(await returning).toEqual(view("new"));
  expect(await session.current()).toEqual(view("new"));
  expect(changes).toEqual([original, view("new")]);
});

test.each([null, view("different"), view("changed", "user-b")])("a confirmed session change to %j takes priority over an older recovery", async replacement => {
  const delayed = Promise.withResolvers();
  const fetch = vi.fn()
    .mockResolvedValueOnce(Response.json({ session: view() }))
    .mockReturnValueOnce(delayed.promise)
    .mockResolvedValueOnce(Response.json({ session: replacement }));
  const { session, changes } = await focusedAdapter(fetch);
  const original = await session.current();
  const recovering = session.recover(original);
  await session.refresh();
  delayed.resolve(Response.json({ outcome: "refreshed", session: view("late") }));
  expect(await recovering).toEqual({ kind: "superseded" });
  expect(await session.current()).toEqual(replacement);
  expect(changes).toEqual([original, replacement]);
});

test("a late rejection after confirmed sign-out cannot start a recovery or clear another session", async () => {
  const fetch = vi.fn()
    .mockResolvedValueOnce(Response.json({ session: view() }))
    .mockResolvedValueOnce(Response.json({ session: null }));
  const { session } = await focusedAdapter(fetch);
  const old = await session.current();
  expect(await session.refresh()).toBeNull();
  expect(await session.recover(old)).toEqual({ kind: "superseded" });
  await session.clearIfCurrent(old);
  expect(fetch).toHaveBeenCalledTimes(2);
});

test("logout settles both cold reads immediately even if neither response has arrived", async () => {
  const initial = Promise.withResolvers(), returning = Promise.withResolvers();
  const fetch = vi.fn().mockReturnValueOnce(initial.promise).mockReturnValueOnce(returning.promise)
    .mockResolvedValueOnce(Response.json({ session: view() }))
    .mockResolvedValueOnce(Response.json({ outcome: "cleared", session: null }));
  const { session, focus, changes } = await focusedAdapter(fetch);
  const first = session.current();
  focus();
  const second = session.refresh();
  expect(await session.logout()).toBe(true);
  const result = await Promise.race([Promise.all([first, second]), new Promise(resolve => setImmediate(() => resolve("pending")))]);
  initial.resolve(Response.json({ session: view() }));
  returning.resolve(Response.json({ session: view() }));
  await new Promise(resolve => setImmediate(resolve));
  expect(result).toEqual([null, null]);
  expect(changes).toEqual([null]);
  expect(await session.current()).toBeNull();
});
