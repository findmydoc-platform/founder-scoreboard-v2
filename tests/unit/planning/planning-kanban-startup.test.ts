import { afterEach, expect, test, vi } from "vitest";
import { administratorProtocol } from "../../helpers/administrator-protocol.mjs";
import { emptyBoardSelection } from "../../helpers/empty-board-selection.mjs";

const context = vi.hoisted(() => ({
  jar: { getAll: () => [] as Array<{ name: string; value: string }>, set() {} },
  afterCallbacks: [] as Array<() => void>,
}));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase-configuration", () => ({ getServerSupabase: () => ({}), requiresSupabaseAuth: () => true }));
vi.mock("next/headers", () => ({ cookies: async () => context.jar, headers: async () => new Headers({ host: "localhost", "sec-fetch-dest": "document", "sec-fetch-mode": "navigate" }) }));
vi.mock("next/cache", () => ({ unstable_cache: (load: () => unknown) => load }));
vi.mock("next/server", async importOriginal => ({ ...await importOriginal<typeof import("next/server")>(), after: (callback: () => void) => context.afterCallbacks.push(callback) }));
vi.mock("@/features/planning/PlanningApp", () => ({ PlanningApp: () => null }));

import { renderWorkspacePage } from "@/app/(workspaces)/workspace-page";

afterEach(() => {
  for (const callback of context.afterCallbacks.splice(0)) callback();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

test.each(["current", "role changed", "session revoked", "snapshot denied"])("Kanban overlaps selection with the optional administrator snapshot and checks publication afterwards (%s)", async scenario => {
  const protocol = administratorProtocol({ role: "viewer", origin: "https://kanban-access.example.test" });
  context.jar = protocol.cookieJar();
  const authenticatedFetch = globalThis.fetch;
  const hold = Promise.withResolvers<void>();
  const snapshotStarted = vi.fn(), selected = vi.fn(), publication = vi.fn();
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const request = new Request(input, init), { pathname } = new URL(request.url);
    if (pathname === "/rest/v1/rpc/administrator_access_snapshot") {
      snapshotStarted();
      await hold.promise;
      if (scenario === "snapshot denied") return Response.json({ code: "42501", message: "Denied" }, { status: 403 });
    }
    if (pathname === "/rest/v1/rpc/planning_deliverable_query_plan") {
      selected();
      return Response.json({ ...emptyBoardSelection(),
        columns: Object.fromEntries(["Offen", "In Arbeit", "Blockiert", "Erledigt"].map(status => [status, { total: 0, ids: [] }])),
      });
    }
    if (pathname === "/rest/v1/rpc/planning_board_publication_context") {
      publication();
      if (scenario === "session revoked") return Response.json({ code: "42501", message: "Denied" }, { status: 403 });
      return Response.json({ profile_id: "synthetic-profile", platform_role: protocol.state.role, source_revision: "42" });
    }
    if (pathname.startsWith("/rest/v1/") && !pathname.includes("/rpc/")) return Response.json([]);
    return authenticatedFetch(request);
  });
  let published = false;
  const rendering = renderWorkspacePage("planning", { filters: {} }).then(page => { published = true; return page; });
  try {
    await vi.waitFor(() => {
      expect(snapshotStarted).toHaveBeenCalledOnce();
      expect(selected).toHaveBeenCalledOnce();
    });
    expect(published).toBe(false);
    expect(publication).not.toHaveBeenCalled();
    if (scenario === "role changed") protocol.state.role = "founder";
  } finally {
    hold.resolve();
    await rendering;
  }
  const page = await rendering;
  expect(publication).toHaveBeenCalledOnce();
  if (scenario === "role changed" || scenario === "session revoked") {
    expect(page.props).not.toHaveProperty("initialData");
    expect(page.props).not.toHaveProperty("initialWorkspaceRead");
    expect(page.props).not.toHaveProperty("initialAdministratorAccess");
    return;
  }
  expect(page.props.initialAdministratorAccess).toEqual(scenario === "snapshot denied"
    ? { eligible: false, active: false, expiresAt: null } : protocol.state.snapshot);
  expect(page.props.initialCurrentProfile.platformRole).toBe("viewer");
  expect(page.props.initialProtectedDataLoaded).toBe(true);
});

test("saved Gantt entry opens Kanban with supported filters and no alternate reads", async () => {
  const protocol = administratorProtocol({ role: "founder", origin: "https://kanban-startup.example.test" });
  context.jar = protocol.cookieJar();
  const authenticatedFetch = globalThis.fetch;
  const preference = {
    profile_id: "synthetic-profile", default_workspace: "planning", default_task_view: "gantt",
    planning_filters: { query: "Retained search", review: "requested", quick: ["week", "mine"] }, expanded_item_ids: [], created_at: "2026-11-01T12:00:00Z", updated_at: "2026-11-01T12:00:00Z",
  };
  const preferenceReads: string[] = [], completeReads: string[] = [];
  const boardQueries: unknown[] = [];
  const completeTables = new Set(["active_tasks", "profiles", "planning_item_strategy", "planning_item_raci_assignments", "task_links", "task_relationship_edges", "task_blockers"]);
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const request = new Request(input, init), url = new URL(request.url);
    if (url.pathname === "/rest/v1/rpc/planning_source_version") return Response.json("42");
    if (url.pathname === "/rest/v1/rpc/planning_board_publication_context") {
      const identity = await authenticatedFetch(new Request(new URL("/rest/v1/rpc/current_authenticated_profile", url), {
        method: "POST", headers: request.headers, body: "{}", signal: request.signal,
      }));
      if (!identity.ok) return identity;
      const profile: { id: string; platform_role: string } | null = await identity.json();
      return Response.json(profile ? { profile_id: profile.id, platform_role: profile.platform_role, source_revision: "42" } : null);
    }
    if (url.pathname === "/rest/v1/profile_ui_preferences") {
      preferenceReads.push(url.searchParams.get("profile_id") || "");
      return Response.json([preference], { headers: { "content-range": "0-0/1" } });
    }
    if (url.pathname === "/rest/v1/rpc/planning_deliverable_query_plan") {
      const { p_query } = await request.json();
      boardQueries.push(p_query);
      return Response.json({
        status: "ready", source_revision: "42", evaluated_at: new Date().toISOString(), temporal_key: "steady", valid_until: null,
        project: { id: "findmydoc-founder-execution", name: "Planning" }, profiles: [], preferences: [preference],
        workstreams: [], initiative_options: [], columns: Object.fromEntries(["Offen", "In Arbeit", "Blockiert", "Erledigt"].map(status => [status, { total: 0, ids: [] }])),
        metrics: { total: 0, open: 0, done: 0, blocked: 0 }, level_totals: { epic: 0, initiative: 0, deliverable: 0 },
        workspace_revision: { activeTaskCount: 0, latestUpdatedAt: "" }, personal_children: {},
      });
    }
    if (url.pathname === "/rest/v1/rpc/planning_workspace_snapshot") {
      completeReads.push("planning_workspace_snapshot");
      return Response.json({ id: "findmydoc-founder-execution", name: "Planning", range_label: null, scope_revision: "42", active_task_count: 0, latest_updated_at: null });
    }
    const table = url.pathname.startsWith("/rest/v1/") && !url.pathname.includes("/rpc/") ? url.pathname.split("/").at(-1) : undefined;
    if (table && completeTables.has(table)) {
      completeReads.push(table);
      return Response.json([], { headers: { "content-range": "*/0" } });
    }
    if (url.pathname.startsWith("/rest/v1/") && !url.pathname.includes("/rpc/")) return Response.json([], { headers: { "content-range": "*/0" } });
    return authenticatedFetch(request);
  });

  const page = await renderWorkspacePage("planning");
  expect(page.props.initialWorkspace).toBe("planning");
  expect(page.props.initialProtectedDataLoaded).toBe(true);
  expect(page.props.initialCurrentProfile).toMatchObject({ id: "synthetic-profile", platformRole: "founder" });
  expect(preferenceReads.length).toBeGreaterThan(0);
  expect(preferenceReads.every(binding => binding === "eq.synthetic-profile")).toBe(true);
  expect(page.props.initialData.profileUiPreferences).toEqual([
    expect.objectContaining({ profileId: "synthetic-profile", defaultWorkspace: "planning", persistenceBasis: expect.objectContaining({ default_task_view: "gantt", expanded_item_ids: [] }) }),
  ]);
  expect(completeReads).toEqual([]);
  expect(page.props.initialWorkspaceRead?.board?.query).toMatchObject({
    view: "board", level: "deliverable",
    filters: { query: "retained search", quick: ["mine"] },
  });
  expect(page.props.initialWorkspaceRead?.board?.query.filters).not.toHaveProperty("sprintId");
  expect(page.props.initialWorkspaceRead?.board?.query.filters).not.toHaveProperty("review");
  expect(boardQueries).toEqual([page.props.initialWorkspaceRead?.board?.query]);
});
