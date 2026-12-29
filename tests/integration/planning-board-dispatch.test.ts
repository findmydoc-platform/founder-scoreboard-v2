import { NextRequest } from "next/server";
import { expect, it, vi } from "vitest";
import { importTestModule } from "../helpers/vitest-module.mjs";
import { createCalendarLiveFixture } from "./helpers/calendar-live-fixture";

it("real Auth and PostgREST retain Planning board roles, JWTs and live checks within the grouped dispatch budget", async () => {
  const fixture = await createCalendarLiveFixture();
  const nativeFetch = globalThis.fetch;
  let token = "";
  let createdProject = false;
  let jar: NextRequest["cookies"];
  let attempts: string[] = [];
  let tamperNextProfile = false, successfulLiveChecks = 0, successfulSnapshots = 0;
  let rejectedProfileStatus: number | undefined;
  try {
    const reads = await fixture.database.query(`select proname, pronargs, provolatile, prosecdef,
      has_function_privilege('authenticated', oid, 'EXECUTE') as mapped,
      has_function_privilege('anon', oid, 'EXECUTE') as anonymous
      from pg_proc where pronamespace='public'::regnamespace
        and proname in ('current_authenticated_profile','planning_board_publication_context')
      order by proname`);
    expect(reads.rows).toEqual(["current_authenticated_profile", "planning_board_publication_context"].map(proname =>
      ({ proname, pronargs: 0, provolatile: "s", prosecdef: true, mapped: true, anonymous: false })));
    await fixture.mode("linking");
    const project = await fixture.database.query("insert into public.projects(id,name) values('findmydoc-founder-execution','Synthetic Planning') on conflict(id) do nothing returning id");
    createdProject = project.rowCount === 1;
    for (const [name, value] of Object.entries({ NEXT_PUBLIC_SUPABASE_URL: fixture.local.API_URL,
      NEXT_PUBLIC_SUPABASE_ANON_KEY: fixture.local.ANON_KEY, SUPABASE_SERVICE_ROLE_KEY: fixture.local.SERVICE_ROLE_KEY,
      REQUIRE_SUPABASE_AUTH: "true", GOOGLE_WORKLOAD_IDENTITY_AUDIENCE: "synthetic-planning-audience",
      GOOGLE_WORKSPACE_SERVICE_ACCOUNT: "synthetic-planning@example.test",
      GOOGLE_AUTHORIZED_GROUP: "internal-tool-founder-ops-access@findmydoc.eu", VERCEL_OIDC_TOKEN: "synthetic-oidc" })) vi.stubEnv(name, value);
    vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
      const request = new Request(input, init), url = new URL(request.url);
      if (url.hostname === "sts.googleapis.com") return Response.json({ access_token: "synthetic-sts" });
      if (url.hostname === "iamcredentials.googleapis.com") return Response.json({ accessToken: "synthetic-directory", expireTime: new Date(Date.now() + 3600000).toISOString() });
      if (url.hostname === "admin.googleapis.com") return Response.json({ isMember: true });
      if (url.origin !== new URL(fixture.local.API_URL).origin) throw new Error("Unexpected external provider");
      attempts.push(url.pathname);
      const tamperProfile = url.pathname === "/rest/v1/rpc/current_authenticated_profile" && tamperNextProfile;
      if (url.pathname === "/rest/v1/rpc/current_authenticated_profile" || url.pathname === "/rest/v1/rpc/planning_board_publication_context"
        || url.pathname === "/rest/v1/rpc/administrator_access_snapshot") {
        expect(request.method).toBe("POST");
        expect(url.search).toBe("");
        // Compare in memory so failure diagnostics never contain a credential.
        expect(request.headers.get("authorization") === `Bearer ${token}`).toBe(true);
        expect(request.headers.has("x-founderops-workspace-permit")).toBe(true);
        if (tamperProfile) {
          tamperNextProfile = false;
          request.headers.set("authorization", `Bearer ${token.slice(0, token.lastIndexOf(".") + 1)}${Buffer.alloc(64).toString("base64url")}`);
        }
      }
      const response = await nativeFetch(request);
      if (response.ok && ["/rest/v1/rpc/current_authenticated_profile", "/rest/v1/rpc/planning_board_publication_context"].includes(url.pathname)) {
        // The pre-request hook consumes the permit only in a writable transaction.
        const permit = request.headers.get("x-founderops-workspace-permit");
        const remaining = await fixture.database.query(`select count(*)::integer as remaining
          from workspace_private.request_permits
          where permit_hash=encode(extensions.digest($1::text,'sha256'),'hex')`, [permit]);
        expect(remaining.rows[0].remaining).toBe(1);
      }
      if (url.pathname === "/auth/v1/user" && response.ok) successfulLiveChecks++;
      if (url.pathname === "/rest/v1/rpc/administrator_access_snapshot" && response.ok) successfulSnapshots++;
      if (tamperProfile) rejectedProfileStatus = response.status;
      return response;
    });
    const { authorizeCredentialAction } = await importTestModule("src/lib/credentials/index.ts", { "server-only": {}, "next/headers": { cookies: async () => jar, headers: async () => new Headers() }, "next/cache": { unstable_cache: (read: () => Promise<unknown>) => read } });
    const { GET } = await importTestModule("src/app/api/planning-board-data/route.ts", { "server-only": {} });
    const { GET: headerGET } = await importTestModule("src/app/api/planning-header-data/route.ts", { "server-only": {} });
    const authorize = () => authorizeCredentialAction({ credential: { kind: "session-request", request: new NextRequest("https://application.example.test/api/planning-board-data", { headers: { authorization: `Bearer ${token}` } }) }, action: "planning.board.read" });
    for (const role of ["ceo", "founder", "deputy", "viewer"]) {
      const actor = await fixture.actor(role);
      token = actor.session.access_token;
      vi.stubEnv("VERCEL_OIDC_TOKEN", token);
      const authorized = await authorize();
      expect(authorized).toMatchObject({ ok: true, profile: { id: actor.profileId, platformRole: role } });
      if (!authorized.ok) throw new Error("Expected mapped Planning reader");
      expect(authorized.readAuthority?.userId).toBe(actor.userId);
      expect(authorized.readAuthority?.deadline).toBeGreaterThan(Date.now());
      expect(authorized.readAuthority?.deadline).toBeLessThanOrEqual(actor.session.expires_at! * 1000);
      expect((await authorized.planning.loadBoard()).status).toBe("ready");
      attempts = [];
      const base = `sb-${new URL(fixture.local.API_URL).hostname.split(".")[0]}-auth-token`;
      const request = new NextRequest("https://application.example.test/api/planning-board-data", { headers: { cookie: `${base}=base64-${Buffer.from(JSON.stringify(actor.session)).toString("base64url")}` } });
      expect((await authorizeCredentialAction({ credential: { kind: "http-request", request }, action: "session.proxy" })).ok).toBe(true);
      jar = request.cookies;
      const response = await GET(request);
      expect(response.status).toBe(200);
      expect(await response.json()).toMatchObject({ readAuthority: authorized.readAuthority, model: { project: { id: "findmydoc-founder-execution" } }, currentProfile: { id: actor.profileId, platformRole: role } });
      // Count maintenance checks separately. The admitted page has one bounded
      // selection, two publication checks and no whole-workspace fallback.
      const count = (path: string) => attempts.filter(entry => entry === path).length;
      expect(count("/rest/v1/rpc/production_maintenance_active")).toBe(18);
      expect(attempts.filter(path => path !== "/rest/v1/rpc/production_maintenance_active")).toHaveLength(34);
      expect(count("/auth/v1/user")).toBe(9);
      expect(count("/rest/v1/rpc/workspace_dispatch_prepare")).toBe(7);
      expect(count("/rest/v1/rpc/workspace_release_permit")).toBe(7);
      expect(count("/rest/v1/rpc/current_authenticated_profile")).toBe(5);
      expect(count("/rest/v1/rpc/planning_board_publication_context")).toBe(2);
      expect(count("/rest/v1/rpc/planning_deliverable_selection")).toBe(1);
      expect(count("/rest/v1/profile_ui_preferences")).toBe(1);
      expect(count("/rest/v1/rpc/workspace_access_contexts")).toBe(1);
      expect(count("/rest/v1/active_tasks")).toBe(0);
      expect(count("/rest/v1/rpc/planning_workspace_snapshot")).toBe(0);
      expect(count("/rest/v1/rpc/workspace_access_context")).toBe(0);
      expect(count("/rest/v1/rpc/workspace_calendar_entry")).toBe(1);
      expect(attempts).not.toContain("/rest/v1/fmd_tools");
      expect(attempts).not.toContain("/rest/v1/founder_events");
      expect((await fixture.database.query("select count(*)::integer as remaining from workspace_private.request_permits where user_id=$1", [actor.userId])).rows[0].remaining).toBe(0);
      attempts = [];
      const pageSession = () => authorizeCredentialAction({ credential: { kind: "server-cookies" }, action: "session.kanban" });
      const page = await pageSession();
      if (!page.ok) throw new Error("Expected an independently admitted Kanban page");
      expect(page.profile).toMatchObject({ id: actor.profileId, platformRole: role });
      expect(count("/rest/v1/rpc/administrator_access_snapshot")).toBe(0);
      const beforeSnapshots = successfulSnapshots;
      expect(await page.loadAdministratorAccess()).toMatchObject({ active: false });
      expect(successfulSnapshots - beforeSnapshots).toBe(1);
      expect(count("/rest/v1/rpc/administrator_access_snapshot")).toBe(1);
      expect(count("/rest/v1/rpc/workspace_calendar_entry")).toBe(1);
      expect(count("/rest/v1/rpc/workspace_dispatch_prepare")).toBe(2);
      expect(count("/rest/v1/rpc/workspace_release_permit")).toBe(2);
      expect((await fixture.database.query("select count(*)::integer as remaining from workspace_private.request_permits where user_id=$1", [actor.userId])).rows[0].remaining).toBe(0);
      const serverBoard = await authorizeCredentialAction({ credential: { kind: "server-cookies" }, action: "planning.board.read" });
      if (!serverBoard.ok) throw new Error("Expected an independently admitted server Board");
      for (const query of [{}, { filters: { query: actor.userId } }]) {
        attempts = [];
        const result = await serverBoard.planning.startBoardQuery(query);
        expect(result.status).toBe("ready");
        if (result.status !== "ready") throw new Error("Expected server Board selection");
        result.delivery?.abort();
        const plan = attempts.indexOf("/rest/v1/rpc/planning_deliverable_query_plan");
        expect(plan).toBeGreaterThan(0);
        const beforePlan = attempts.slice(0, plan);
        const liveChecks = query.filters ? 1 : 3;
        for (const path of ["/auth/v1/user", "/rest/v1/rpc/workspace_dispatch_prepare", "/rest/v1/rpc/workspace_release_permit"]) {
          expect(beforePlan.filter(entry => entry === path)).toHaveLength(liveChecks);
        }
        expect(count("/rest/v1/rpc/planning_board_publication_context")).toBe(query.filters ? 1 : 2);
      }
      // Header admission has its own original deadline. It cannot borrow the Board clock.
      const headerRequest = new NextRequest("https://application.example.test/api/planning-header-data?slots=quickLinks", { headers: { authorization: `Bearer ${token}` } });
      const headerAuthority = await authorizeCredentialAction({ credential: { kind: "session-request", request: headerRequest }, action: "planning.header.read" });
      if (!headerAuthority.ok) throw new Error("Expected mapped Header reader");
      expect(headerAuthority.readAuthority?.userId).toBe(actor.userId);
      expect(headerAuthority.readAuthority?.deadline).toBeGreaterThan(Date.now());
      const headerResponse = await headerGET(headerRequest);
      expect(headerResponse.status).toBe(200);
      expect(await headerResponse.json()).toMatchObject({ readAuthority: headerAuthority.readAuthority, headerData: { quickLinks: { state: "ready" } } });
      expect(attempts).toContain("/rest/v1/fmd_tools");
      expect((await fixture.database.query("select count(*)::integer as remaining from workspace_private.request_permits where user_id=$1", [actor.userId])).rows[0].remaining).toBe(0);
      attempts = [];
      if (role === "founder") {
        await fixture.database.query("update workspace_private.production_maintenance set active=true where singleton");
        try {
          expect((await authorized.planning.loadBoard()).status).not.toBe("ready");
          expect(attempts).toContain("/rest/v1/rpc/production_maintenance_active");
          expect(attempts).not.toContain("/rest/v1/rpc/workspace_dispatch_prepare");
          expect(attempts).not.toContain("/rest/v1/rpc/planning_deliverable_selection");
        } finally {
          await fixture.database.query("update workspace_private.production_maintenance set active=false where singleton");
        }
        attempts = [];
      }
      const beforeLiveChecks = successfulLiveChecks;
      tamperNextProfile = true;
      expect(await authorize()).toMatchObject({ ok: false, status: 403 });
      expect(successfulLiveChecks - beforeLiveChecks).toBe(2);
      expect(rejectedProfileStatus).toBe(401);
      expect(attempts.filter(path => path === "/rest/v1/rpc/planning_workspace_snapshot" || path === "/rest/v1/active_tasks")).toHaveLength(0);
      expect((await fixture.database.query("select count(*)::integer as remaining from workspace_private.request_permits where user_id=$1", [actor.userId])).rows[0].remaining).toBe(0);
      await fixture.mode("google");
      attempts = [];
      expect((await authorized.planning.loadBoard()).status).toBe("forbidden");
      expect(attempts.filter(path => path === "/rest/v1/rpc/planning_workspace_snapshot" || path === "/rest/v1/rpc/planning_deliverable_selection")).toHaveLength(0);
      await fixture.mode("linking");
      await fixture.database.query("update public.profiles set auth_user_id=null where id=$1", [actor.profileId]);
      attempts = [];
      expect(await pageSession()).toMatchObject({ ok: false, status: 403 });
      expect(await page.loadAdministratorAccess()).toEqual({ eligible: false, active: false, expiresAt: null });
      expect(count("/rest/v1/rpc/administrator_access_snapshot")).toBe(0);
      expect(await serverBoard.planning.startBoardQuery({})).toEqual({ status: "forbidden" });
      expect(count("/rest/v1/profile_ui_preferences")).toBe(0);
      expect(count("/rest/v1/rpc/planning_deliverable_query_plan")).toBe(0);
      expect((await authorized.planning.loadBoard()).status).toBe("forbidden");
      expect(attempts.filter(path => path === "/rest/v1/rpc/planning_workspace_snapshot" || path === "/rest/v1/rpc/planning_deliverable_selection")).toHaveLength(0);
      await fixture.database.query("update public.profiles set auth_user_id=$1 where id=$2", [actor.userId, actor.profileId]);
      await fixture.database.query("delete from auth.sessions where id=$1", [actor.sessionId]);
      attempts = [];
      expect(await serverBoard.planning.startBoardQuery({ filters: {} })).toEqual({ status: "forbidden" });
      expect(count("/rest/v1/rpc/planning_deliverable_query_plan")).toBe(0);
      expect((await authorized.planning.loadBoard()).status).toBe("forbidden");
      expect(attempts.filter(path => path === "/rest/v1/active_tasks" || path === "/rest/v1/rpc/planning_deliverable_selection")).toHaveLength(0);
    }
  } finally {
    vi.unstubAllGlobals(); vi.unstubAllEnvs();
    if (createdProject) await fixture.database.query("delete from public.projects where id='findmydoc-founder-execution'");
    await fixture.close();
  }
}, 60_000);


it("real Board entry rejects profile, mode and session changes before the first protected read", async () => {
  const fixture = await createCalendarLiveFixture();
  const nativeFetch = globalThis.fetch;
  let afterEntry: (() => Promise<unknown>) | undefined;
  let paths: string[] = [];
  try {
    await fixture.mode("linking");
    for (const [name, value] of Object.entries({ NEXT_PUBLIC_SUPABASE_URL: fixture.local.API_URL,
      NEXT_PUBLIC_SUPABASE_ANON_KEY: fixture.local.ANON_KEY, SUPABASE_SERVICE_ROLE_KEY: fixture.local.SERVICE_ROLE_KEY,
      REQUIRE_SUPABASE_AUTH: "true", GOOGLE_WORKLOAD_IDENTITY_AUDIENCE: "synthetic-planning-audience",
      GOOGLE_WORKSPACE_SERVICE_ACCOUNT: "synthetic-planning@example.test",
      GOOGLE_AUTHORIZED_GROUP: "internal-tool-founder-ops-access@findmydoc.eu", VERCEL_OIDC_TOKEN: "synthetic-oidc" })) vi.stubEnv(name, value);
    vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
      const request = new Request(input, init), url = new URL(request.url);
      if (url.hostname === "sts.googleapis.com") return Response.json({ access_token: "synthetic-sts" });
      if (url.hostname === "iamcredentials.googleapis.com") return Response.json({ accessToken: "synthetic-directory", expireTime: new Date(Date.now() + 3600000).toISOString() });
      if (url.hostname === "admin.googleapis.com") return Response.json({ isMember: true });
      if (url.origin !== new URL(fixture.local.API_URL).origin) throw new Error("Unexpected external provider");
      paths.push(url.pathname);
      const response = await nativeFetch(request);
      if (url.pathname === "/rest/v1/rpc/workspace_calendar_entry" && afterEntry) {
        const change = afterEntry;
        afterEntry = undefined;
        // Commit after the entry snapshot, before the first bound profile dispatch.
        await change();
      }
      return response;
    });
    const { authorizeCredentialAction } = await importTestModule("src/lib/credentials/index.ts", { "server-only": {} });
    for (const role of ["ceo", "founder", "deputy", "viewer"]) {
      for (const change of ["binding", "mode", "session", "session-expiry", "google-identity"] as const) {
        await fixture.mode("linking");
        const actor = await fixture.actor(role);
        paths = [];
        const invalidate = {
          binding: () => fixture.database.query("update public.profiles set auth_user_id=null where id=$1", [actor.profileId]),
          mode: () => fixture.mode("google"),
          session: () => fixture.database.query("delete from auth.sessions where id=$1", [actor.sessionId]),
          "session-expiry": () => fixture.database.query("update auth.sessions set not_after=clock_timestamp()-interval '1 second' where id=$1", [actor.sessionId]),
          "google-identity": () => fixture.database.query("update auth.identities set identity_data=jsonb_set(identity_data,'{email}','\"changed@findmydoc.eu\"') where user_id=$1 and provider='google'", [actor.userId]),
        };
        afterEntry = invalidate[change];
        const result = await authorizeCredentialAction({ credential: { kind: "session-request", request: new NextRequest("https://application.example.test/api/planning-board-data", { headers: { authorization: `Bearer ${actor.session.access_token}` } }) }, action: "planning.board.read" });
        expect(afterEntry).toBeUndefined();
        expect(result.ok).toBe(false);
        expect(paths.filter(path => path === "/rest/v1/rpc/workspace_calendar_entry")).toHaveLength(1);
        for (const path of ["/rest/v1/rpc/current_authenticated_profile", "/rest/v1/rpc/planning_workspace_snapshot", "/rest/v1/active_tasks"]) expect(paths).not.toContain(path);
        expect((await fixture.database.query("select count(*)::integer as remaining from workspace_private.request_permits where user_id=$1", [actor.userId])).rows[0].remaining).toBe(0);
      }
    }
    await fixture.mode("linking");
    const entryPrivileges = await fixture.database.query(`select
      has_function_privilege('anon', 'public.workspace_calendar_entry(uuid,uuid)', 'EXECUTE') as anon,
      has_function_privilege('authenticated', 'public.workspace_calendar_entry(uuid,uuid)', 'EXECUTE') as authenticated,
      has_function_privilege('service_role', 'public.workspace_calendar_entry(uuid,uuid)', 'EXECUTE') as service_role`);
    expect(entryPrivileges.rows).toEqual([{ anon: false, authenticated: false, service_role: true }]);
    const actor = await fixture.actor();
    for (const credential of [fixture.local.ANON_KEY, actor.session.access_token]) {
      const response = await nativeFetch(`${fixture.local.API_URL}/rest/v1/rpc/workspace_calendar_entry`, {
        method: "POST", headers: { apikey: fixture.local.ANON_KEY, authorization: `Bearer ${credential}`, "content-type": "application/json" },
        body: JSON.stringify({ p_user_id: actor.userId, p_session_id: actor.sessionId }),
      });
      expect([401, 403, 404]).toContain(response.status);
      const body = await response.json();
      expect(["42501", "PGRST202"]).toContain(body.code);
    }
  } finally {
    vi.unstubAllGlobals(); vi.unstubAllEnvs();
    await fixture.close();
  }
}, 60_000);
