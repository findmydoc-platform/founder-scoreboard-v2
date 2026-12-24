import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { administratorProtocol } from "../../helpers/administrator-protocol.mjs";
import { emptyBoardSelection } from "../../helpers/empty-board-selection.mjs";
import { importTestModule } from "../../helpers/vitest-module.mjs";

vi.unmock("@/lib/credentials/internal/maintenance-rpc");

let protocol, calls, active, onRequest;
beforeEach(() => {
  vi.resetModules();
  protocol = administratorProtocol();
  calls = [];
  active = false;
  const provider = globalThis.fetch;
  vi.stubGlobal("fetch", async (input, init) => {
    const request = new Request(input, init);
    const { pathname } = new URL(request.url);
    const name = pathname.split("/").at(-1);
    calls.push(name);
    onRequest?.(name);
    if (name === "production_maintenance_active") return Response.json(active);
    if (name === "planning_board_publication_context") return Response.json({
      profile_id: "synthetic-profile", platform_role: "founder", source_revision: "42",
    });
    if (name === "planning_deliverable_selection") return Response.json(emptyBoardSelection());
    if (pathname.startsWith("/rest/v1/") && !pathname.includes("/rpc/")) return Response.json([], { headers: { "content-range": "*/0" } });
    return provider(request);
  });
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  onRequest = undefined;
});

async function authorize() {
  const { authorizeCredentialAction } = await importTestModule("src/lib/credentials/index.ts", { "server-only": {} });
  return authorizeCredentialAction({ credential: { kind: "session-request", request: protocol.request() }, action: "planning.board.read" });
}

test("Board admission and publication keep each permit operation guarded without probing again for the user snapshot", async () => {
  const permission = await authorize();
  expect(permission.ok).toBe(true);
  const result = await permission.planning.loadBoard();
  expect(result.status, JSON.stringify(calls)).toBe("ready");
  expect(calls.filter(name => name === "current_authenticated_profile")).toHaveLength(4);
  expect(calls.filter(name => name === "planning_board_publication_context")).toHaveLength(2);
  expect(calls.filter(name => name === "workspace_dispatch_prepare")).toHaveLength(6);
  expect(calls.filter(name => name === "production_maintenance_active")).toHaveLength(8);
});

test("a freeze after entry prevents dispatch preparation and the protected read", async () => {
  onRequest = name => { if (name === "workspace_calendar_entry") active = true; };
  expect((await authorize()).ok).toBe(false);
  expect(calls).not.toContain("workspace_dispatch_prepare");
  expect(calls).not.toContain("current_authenticated_profile");
});

test.each(["NEXT_PUBLIC_SUPABASE_URL", "NEXT_PUBLIC_SUPABASE_ANON_KEY", "SUPABASE_SERVICE_ROLE_KEY"])(
  "a changed %s after preparation makes admission unavailable before the profile dispatch", async name => {
    onRequest = rpc => {
      if (rpc === "workspace_dispatch_prepare") vi.stubEnv(name, name.endsWith("URL") ? "https://replacement.example.test" : "rotated");
    };
    expect(await authorize()).toMatchObject({ ok: false, status: 503 });
    expect(calls).not.toContain("current_authenticated_profile");
  },
);

test("permission preparation cannot borrow a previous open check", async () => {
  const permission = await authorize();
  expect(permission.ok).toBe(true);
  active = true;
  calls = [];
  expect((await permission.planning.loadBoard()).status).not.toBe("ready");
  expect(calls).toContain("production_maintenance_active");
  expect(calls).not.toContain("workspace_dispatch_prepare");
  expect(calls).not.toContain("planning_deliverable_selection");
});

test.each([
  ["current_authenticated_profile?select=id", "{}", "public"],
  ["current_authenticated_profile", '{"profile_id":"other"}', "public"],
  ["current_authenticated_profile", "{}", "private"],
  ["current_authenticated_profile", "{}", undefined],
  ["current_authenticated_profile/", "{}", "public"],
  ["planning_board_publication_context", "[]", "public"],
  ["planning_board_publication_context_alias", "{}", "public"],
  ["workspace_release_permit", "{}", "public"],
  ["workspace_dispatch_prepare", "{}", "public"],
  ["unknown", "{}", "public"],
])("the frozen session transport guards %s with %s in %s", async (name, body, schema) => {
  active = true;
  const { observedPreparedSessionFetch } = await importTestModule("src/lib/credentials/internal/observed-fetch.ts", { "server-only": {} });
  const headers = new Headers({ "content-type": "application/json" });
  if (schema) headers.set("content-profile", schema);
  const request = new Request("https://administrator-auth.example.test/rest/v1/rpc/" + name, { method: "POST", headers, body });
  const response = await observedPreparedSessionFetch(request, () => {});
  expect(response.status).toBe(503);
  expect(calls).toEqual(["production_maintenance_active"]);
});

test("a replacement during the preparation check cannot send the prepared permission or load data", async () => {
  const permission = await authorize();
  expect(permission.ok).toBe(true);
  calls = [];
  onRequest = name => {
    if (name === "production_maintenance_active") vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "rotated");
  };
  expect((await permission.planning.loadBoard()).status).toBe("unavailable");
  expect(calls).toContain("production_maintenance_active");
  expect(calls).not.toContain("workspace_dispatch_prepare");
  expect(calls).not.toContain("current_authenticated_profile");
  expect(calls).not.toContain("planning_deliverable_selection");
});

test.each(["NEXT_PUBLIC_SUPABASE_URL", "NEXT_PUBLIC_SUPABASE_ANON_KEY", "SUPABASE_SERVICE_ROLE_KEY"])(
  "a retained Board grant checks the original %s before the first privileged probe", async name => {
    const permission = await authorize();
    const deadline = permission.readAuthority.deadline;
    calls = [];
    vi.stubEnv(name, name.endsWith("URL") ? "https://replacement.example.test" : "rotated");
    expect(await permission.planning.loadBoard()).toEqual({ status: "unavailable" });
    expect(await permission.planning.loadCandidates({ view: "candidates", kind: "initiative", query: "", limit: 20 }))
      .toEqual({ status: "unavailable" });
    expect(calls).toEqual([]);
    expect(permission.readAuthority.deadline).toBe(deadline);
  },
);
