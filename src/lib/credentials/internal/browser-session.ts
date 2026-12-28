"use client";

import type { ServerSessionView } from "../session-types";
export type BrowserSessionSnapshot = ServerSessionView;
export type BrowserSessionRecovery =
  | { kind: "refreshed"; session: BrowserSessionSnapshot }
  | { kind: "superseded" | "temporarily_unavailable" | "unavailable" };
export type BrowserSessionPort = {
  current(): Promise<BrowserSessionSnapshot | null>;
  recover(expected: BrowserSessionSnapshot): Promise<BrowserSessionRecovery>;
  clearIfCurrent(expected: BrowserSessionSnapshot): Promise<void>;
  isCurrent?(expected: BrowserSessionSnapshot): boolean;
};
let known: BrowserSessionSnapshot | null | undefined;
let epoch = 0;
let reading: PromiseWithResolvers<BrowserSessionSnapshot | null> | undefined;
let logoutPending: Promise<boolean> | undefined;
let loginStarting: Promise<boolean | "unsupported"> | undefined;
const recoveries = new Map<string, Promise<BrowserSessionRecovery>>();
const listeners = new Set<(session: BrowserSessionSnapshot | null) => void>();
let channel: BroadcastChannel | undefined;
let focusInstalled = false;
const same = (a: BrowserSessionSnapshot | null | undefined, b: BrowserSessionSnapshot) => a?.userId === b.userId && a.revision === b.revision;
function publish(session: BrowserSessionSnapshot | null) {
  known = session;
  reading?.resolve(session);
  reading = undefined;
  listeners.forEach(listener => listener(session));
}
function changed(kind = "changed") { channel?.postMessage({ kind }); }
function replaceSession(session: BrowserSessionSnapshot | null) { epoch++; publish(session); }
async function post(path: string, expected: BrowserSessionSnapshot) {
  const response = await fetch(`/api/auth/session/${path}`, { method: "POST", credentials: "same-origin", cache: "no-store",
    headers: { "content-type": "application/json" }, body: JSON.stringify({ expected: { userId: expected.userId, revision: expected.revision } }) });
  return { response, body: await response.json() };
}
async function readSession(): Promise<BrowserSessionSnapshot | null> {
  const response = await fetch("/api/auth/session", { credentials: "same-origin", cache: "no-store" });
  if (response.status >= 500) throw new Error("Sitzung konnte vorübergehend nicht geprüft werden.");
  const body = await response.json();
  return body.session || null;
}
function startRead() {
  // Focus needs a new cookie check. Existing callers wait for that check instead of observing a provisional sign-out.
  const pending = reading ??= Promise.withResolvers<BrowserSessionSnapshot | null>();
  const started = epoch;
  void readSession().then(session => {
    if (started !== epoch) return;
    if (known && (!session || !same(known, session))) replaceSession(session);
    else publish(session);
  }).catch(error => {
    if (started !== epoch) return;
    reading = undefined;
    pending.reject(error);
  });
  return pending.promise;
}
function refresh() {
  if (logoutPending || loginStarting) return Promise.resolve(null);
  return reading?.promise ?? startRead();
}
async function recover(expected: BrowserSessionSnapshot): Promise<BrowserSessionRecovery> {
  if (logoutPending || known === null) return { kind: "superseded" };
  if (known && known.userId !== expected.userId) return { kind: "superseded" };
  if (known && !same(known, expected)) return { kind: "refreshed", session: known };
  const key = `${epoch}:${expected.userId}:${expected.revision}`;
  const pending = recoveries.get(key); if (pending) return pending;
  const started = epoch;
  const operation = (async (): Promise<BrowserSessionRecovery> => {
    try {
      const { response, body } = await post("recover", expected);
      if (started !== epoch) return { kind: "superseded" };
      if (response.status >= 500 || body.outcome === "temporarily_unavailable") return { kind: "temporarily_unavailable" };
      if (body.session?.userId === expected.userId && ["refreshed", "superseded"].includes(body.outcome)) {
        replaceSession(body.session); return { kind: "refreshed", session: body.session };
      }
      if (body.outcome === "superseded") { replaceSession(null); return { kind: "superseded" }; }
      await clearIfCurrent(expected); return { kind: "unavailable" };
    } catch { return { kind: "temporarily_unavailable" }; }
  })();
  recoveries.set(key, operation);
  try { return await operation; } finally { recoveries.delete(key); }
}
async function clearIfCurrent(expected: BrowserSessionSnapshot) {
  if (logoutPending || known === null) return;
  if (known && !same(known, expected)) return;
  const started = epoch;
  try {
    const { response, body } = await post("clear", expected);
    if (started !== epoch || !response.ok) return;
    if (body.outcome === "cleared") { replaceSession(null); changed(); }
    else if (body.session?.userId === expected.userId) replaceSession(body.session);
  } catch { /* A transport failure cannot prove that the current server session was cleared. */ }
}
function ensureChannel() {
  if (typeof window !== "undefined" && !focusInstalled) {
    focusInstalled = true;
    window.addEventListener("focus", () => { if (logoutPending || loginStarting) return; epoch++; startRead().catch(() => undefined); });
  }
  if (typeof window !== "undefined" && !channel && typeof BroadcastChannel !== "undefined") {
    channel = new BroadcastChannel("founderops-session");
    channel.onmessage = event => { replaceSession(null); if (event.data?.kind === "changed") refresh().catch(() => undefined); };
  }
}
function subscribe(listener: (session: BrowserSessionSnapshot | null) => void) {
  listeners.add(listener);
  ensureChannel();
  return () => { listeners.delete(listener); };
}
function logout() {
  if (logoutPending) return logoutPending;
  const observed = known, started = epoch + 1;
  // Install the read barrier before invalidation notifies subscribers that can request a fresh view.
  const operation = Promise.resolve().then(async () => {
    try {
      const expected = observed === undefined ? await readSession() : observed;
      if (started !== epoch) return false;
      if (!expected) return true;
      const { response, body } = await post("logout", expected);
      if (started !== epoch) return false;
      if (response.ok && body.outcome === "cleared") { changed(); return true; }
      return false;
    } catch { return false; }
  });
  logoutPending = operation;
  replaceSession(null); changed("changing");
  void operation.finally(() => { if (logoutPending === operation) logoutPending = undefined; });
  return operation;
}
async function performLogin(query: string, local: boolean) {
  if (typeof navigator === "undefined" || !navigator.locks) return "unsupported" as const;
  const requested = epoch;
  try {
    return await navigator.locks.request("founderops-session-login", { ifAvailable: true }, async lock => {
      if (!lock || requested !== epoch || logoutPending) return false;
      replaceSession(null); changed("changing"); const started = epoch;
      const response = await fetch(local ? "/api/auth/local-login" : `/api/auth/session/login${query}`, {
        method: "POST", credentials: "same-origin", cache: "no-store", headers: { "content-type": "application/json" }, body: "{}",
      });
      const body = await response.json();
      if (started !== epoch || !response.ok) return false;
      changed();
      if (local) window.location.reload();
      else if (typeof body.redirectTo === "string") window.location.assign(body.redirectTo);
      else return false;
      return true;
    });
  } catch { return false; }
}
function beginLogin(query: string, local: boolean) {
  if (logoutPending) return Promise.resolve(false);
  if (loginStarting) return loginStarting;
  const pending = performLogin(query, local); loginStarting = pending;
  pending.finally(() => { if (loginStarting === pending) loginStarting = undefined; });
  return pending;
}
const adapter = { current: () => known === undefined ? refresh() : Promise.resolve(known), recover, clearIfCurrent,
  isCurrent: (expected: BrowserSessionSnapshot) => same(known, expected), refresh, subscribe, logout, startLogin: (query: string) => beginLogin(query, false), startLocalLogin: async () => (await beginLogin("", true)) === true };
export function createBrowserSessionAdapter() { ensureChannel(); return adapter; }
