import { NextRequest } from "next/server";
import { afterEach, expect, test, vi } from "vitest";
import { importTestModule } from "../../helpers/vitest-module.mjs";

vi.unmock("@/lib/credentials/internal/maintenance-rpc");

const origin = "https://workspace.example.test";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.resetModules();
});

async function application() {
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", origin);
  vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "synthetic-service");
  return importTestModule("src/proxy.ts", { "server-only": {} });
}

test.each([
  ["PATCH", "/api/tasks/deliverable"],
  ["POST", "/api/team/planning-items/v2/items"],
  ["GET", "/api/maintenance/github-webhooks"],
  ["GET", "/api/auth/session"],
  ["POST", "/api/notifications/generate-digest"],
  ["GET", "/api/github-app/connect"],
  ["GET", "/api/google-workspace/connect"],
  ["POST", "/api/team/planning-items/v2/items/test/github-sync"],
  ["DELETE", "/api/team/planning-items/v2/items/test"],
  ["GET", "/api/github-comments/reconcile"],
  ["GET", "/auth/callback"],
  ["GET", "/api/github-app/callback"],
  ["GET", "/api/google-workspace/callback"],
  ["GET", "/auth/google-link/start"],
  ["GET", "/auth/signout"],
  ["POST", "/api/auth/session/login"],
  ["POST", "/api/notifications/deliver"],
  ["POST", "/api/team-workweek/publish"],
  ["GET", "/api/github/webhooks"],
  ["POST", "/api/github/webhooks/invalid"],
])("maintenance refuses %s %s before session or dispatch", async (method, path) => {
  const { proxy } = await application();
  const requests: string[] = [];
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init: RequestInit) => {
    const request = new Request(input, init);
    requests.push(request.url);
    return Response.json(true);
  });
  const result = await proxy(new NextRequest("https://app.example.test" + path, { method }));
  expect(result.status).toBe(503);
  expect(result.headers.get("cache-control")).toContain("no-store");
  expect(await result.json()).toMatchObject({ code: "maintenance_active" });
  expect(requests).toEqual([origin + "/rest/v1/rpc/production_maintenance_active"]);
});

test.each([true, null, {}, [false], "false", 0, "missing", "denied", "timeout"])("only scalar false opens writes after %j", async result => {
  const { proxy } = await application();
  const request = new NextRequest("https://app.example.test/planning", { headers: { accept: "text/html" } });
  let active: unknown = result;
  vi.stubGlobal("fetch", async (_input: RequestInfo | URL, init: RequestInit) => {
    expect(init.cache).toBe("no-store");
    expect(init.redirect).toBe("error");
    if (active === "timeout") throw new DOMException("Timeout", "TimeoutError");
    if (active === "missing") return new Response("?");
    if (active === "denied") return Response.json(false, { status: 403 });
    return Response.json(active);
  });
  const denied = await proxy(request);
  expect(denied.status).toBe(503);
  expect(await denied.text()).toContain("gewartet");
  active = false;
  expect((await proxy(request)).status).toBe(200);
  active = true;
  expect((await proxy(request)).status).toBe(503);
});

test("missing operator credentials fail closed, health bypasses cookie renewal", async () => {
  const { proxy } = await application();
  vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "");
  vi.stubEnv("SUPABASE_SECRET_KEY", "");
  const network = vi.fn();
  vi.stubGlobal("fetch", network);
  expect((await proxy(new NextRequest("https://app.example.test/planning"))).status).toBe(503);
  expect((await proxy(new NextRequest("https://app.example.test/api/health"))).status).toBe(200);
  expect((await proxy(new NextRequest("https://app.example.test/api/health", { method: "POST" }))).status).toBe(503);
  expect(network).not.toHaveBeenCalled();
});

test("a previously admitted delivery cannot send after a freeze", async () => {
  await application();
  vi.stubEnv("GOOGLE_CHAT_WEBHOOK_URL", "https://chat.googleapis.com/v1/spaces/fixture/messages");
  vi.stubEnv("GOOGLE_CHAT_DELIVERY_ENABLED", "true");
  let active = true;
  const deliveries: string[] = [];
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init: RequestInit) => {
    const request = new Request(input, init);
    if (new URL(request.url).pathname === "/rest/v1/rpc/production_maintenance_active") return Response.json(active);
    deliveries.push(request.url);
    return Response.json({});
  });
  const { authorizeCredentialAction } = await importTestModule("src/lib/credentials/index.ts", { "server-only": {} });
  const permission = await authorizeCredentialAction({ credential: { kind: "google-chat-webhook" }, action: "google-chat.webhook.deliver" });
  await expect(permission.chat.send({ text: "Pausiert" })).rejects.toThrow();
  expect(deliveries).toEqual([]);
  active = false;
  await permission.chat.send({ text: "Freigegeben" });
  expect(deliveries).toEqual(["https://chat.googleapis.com/v1/spaces/fixture/messages"]);
  active = true;
  await expect(permission.chat.send({ text: "Pausiert" })).rejects.toThrow();
  expect(deliveries).toHaveLength(1);
});

test("a callback invoked at the lifecycle boundary cannot consume an OAuth code while frozen", async () => {
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", origin);
  vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "synthetic-service");
  const calls: string[] = [];
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init: RequestInit) => {
    const target = new URL(new Request(input, init).url);
    calls.push(target.pathname);
    return Response.json(true);
  });
  const { GET } = await importTestModule("src/app/auth/callback/route.ts", { "server-only": {} });
  const response = await GET(new NextRequest("https://app.example.test/auth/callback?code=synthetic-code"));
  expect(response.status).toBe(503);
  expect(calls).toEqual(["/rest/v1/rpc/production_maintenance_active"]);
});

test("rotated credentials invalidate an in-flight open state", async () => {
  const { proxy } = await application();
  vi.stubGlobal("fetch", async () => {
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "rotated-service");
    return Response.json(false);
  });
  const response = await proxy(new NextRequest("https://app.example.test/auth/login"));
  expect(response.status).toBe(503);
});

test("a stale Chat capability loses dispatch authority when the database check completes", async () => {
  await application();
  vi.stubEnv("GOOGLE_CHAT_WEBHOOK_URL", "https://chat.googleapis.com/v1/spaces/fixture/messages");
  vi.stubEnv("GOOGLE_CHAT_DELIVERY_ENABLED", "true");
  let sent = false;
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init: RequestInit) => {
    const path = new URL(new Request(input, init).url).pathname;
    if (path === "/rest/v1/rpc/production_maintenance_active") {
      vi.stubEnv("GOOGLE_CHAT_WEBHOOK_URL", "https://chat.googleapis.com/v1/spaces/new/messages");
      return Response.json(false);
    }
    sent = true;
    return Response.json({});
  });
  const { authorizeCredentialAction } = await importTestModule("src/lib/credentials/index.ts", { "server-only": {} });
  const permission = await authorizeCredentialAction({ credential: { kind: "google-chat-webhook" }, action: "google-chat.webhook.deliver" });
  await expect(permission.chat.send({ text: "Pausiert" })).rejects.toThrow();
  expect(sent).toBe(false);
});

test.each([
  ["NEXT_PUBLIC_SUPABASE_URL", "https://workspace.example.test/rest/v1"],
  ["NEXT_PUBLIC_SUPABASE_URL", "https://workspace.example.test?profile=other"],
  ["NEXT_PUBLIC_SUPABASE_URL", "https://workspace.example.test#other"],
  ["NEXT_PUBLIC_SUPABASE_URL", "https://workspace.example.test "],
  ["SUPABASE_SERVICE_ROLE_KEY", "synthetic service"],
])("a malformed %s never reaches the operator endpoint", async (name, value) => {
  const { proxy } = await application();
  vi.stubEnv(name, value);
  let attempts = 0;
  vi.stubGlobal("fetch", async () => { attempts++; return Response.json(false); });
  expect((await proxy(new NextRequest("https://app.example.test/planning"))).status).toBe(503);
  expect(attempts).toBe(0);
});

test("a non-JSON maintenance media type cannot open a write", async () => {
  const { proxy } = await application();
  vi.stubGlobal("fetch", async () => new Response("false", { headers: { "content-type": "application/jsonp" } }));
  expect((await proxy(new NextRequest("https://app.example.test/api/tasks", { method: "POST" }))).status).toBe(503);
});
