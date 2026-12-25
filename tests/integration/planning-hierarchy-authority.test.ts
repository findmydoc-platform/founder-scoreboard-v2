import { expect, test, vi } from "vitest";
import { importTestModule } from "../helpers/vitest-module.mjs";
import { withPlanningCredentialDatabase } from "./helpers/planning-credential-database";

const boardPath = (scope: unknown) => `/api/planning-board-data?scope=${encodeURIComponent(JSON.stringify(scope))}`;

test("retired layouts, hierarchy levels and parent scopes cannot fall back to a Kanban read", async () => {
  await withPlanningCredentialDatabase(async ({ prefix, initiativeId, request, observed }) => {
    const { GET } = await importTestModule("src/app/api/planning-board-data/route.ts", { "server-only": {} });
    const retired = [
      { view: "board", level: "epic", parentId: "all", column: "Offen" },
      { view: "board", level: "initiative", parentId: `${prefix}-epic`, column: "Offen" },
      { view: "board", level: "deliverable", parentId: initiativeId, column: "Offen" },
      { view: "table", level: "epic", parentId: "all" },
      { view: "structure" }, { view: "gantt" }, { view: "complete" },
    ];
    for (const scope of retired) {
      const response = await GET(request("founder", boardPath(scope)));
      expect(response.status, JSON.stringify(scope)).toBe(400);
      expect(Object.keys(await response.json())).toEqual(["error"]);
    }
    expect(observed.some(entry => /\/(planning_deliverable_selection|planning_deliverable_query_plan|active_tasks|tasks|planning_workspace_snapshot)$/.test(entry.path))).toBe(false);
  }, "linking");
}, 120_000);

const boundaries = [
  { change: "original deadline", status: 403 },
  { change: "admitted role", status: 403 },
  { change: "session", status: 403 },
  { change: "source", status: 409 },
] as const;

test.each(boundaries)("a settled Kanban continuation cannot publish after loss of its $change", async ({ change, status }) => {
  await withPlanningCredentialDatabase(async ({ db, prefix, initiativeId, actors, request, observed }) => {
    const key = `${prefix}-authority`, firstId = `${key}-0`, laterId = `${key}-1`, outsideId = `${prefix}-outside-scope`;
    for (const [id, title, order] of [[firstId, `${key} A`, 0], [laterId, `${key} B`, 1], [outsideId, "Synthetic unrelated Item", 2]] as const) {
      await db.query(`insert into public.tasks(id,project_id,title,task_type,placement,parent_task_id,approval_status,status,priority,sort_order,owner)
        values($1,'findmydoc-founder-execution',$2,'deliverable','board',$3,'approved','Offen','P2',$4,$5)`,
        [id, title, initiativeId, order, actors.founder.profileId]);
    }
    const scope = { view: "board", level: "deliverable", parentId: "all", column: "Offen", filters: { query: key }, limit: 1 };
    const { GET } = await importTestModule("src/app/api/planning-board-data/route.ts", { "server-only": {} });
    const initial = await GET(request("founder", boardPath(scope)));
    expect(initial.status).toBe(200);
    const original = await initial.json();
    const page = original.model.board.columns.Offen;
    expect(original.model.board.cardIds).toEqual([firstId]);
    expect(page).toMatchObject({ total: 2, loaded: 1, completeness: "partial", continuation: expect.any(String) });
    expect(original.model.coverage.items).toBe("partial");
    expect(original.model.items.some((item: { id: string }) => item.id === outsideId || item.id === laterId)).toBe(false);

    const transport = globalThis.fetch;
    let reached!: () => void, release!: () => void;
    const held = new Promise<void>(resolve => { reached = resolve; });
    const gate = new Promise<void>(resolve => { release = resolve; });
    vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
      const next = new Request(input, init), response = await transport(next);
      if (new URL(next.url).pathname.endsWith("/rpc/planning_deliverable_selection")) {
        // Hold a real successful continuation after admission and SQL hydration.
        // No protected row from this response has reached the API consumer yet.
        expect(response.status).toBe(200);
        expect(await response.clone().json()).toMatchObject({ status: "ready", card_ids: [laterId] });
        reached(); await gate;
      }
      return response;
    });
    const jwt = JSON.parse(Buffer.from(actors.founder.token.split(".")[1], "base64url").toString("utf8"));
    if (change === "original deadline") {
      expect(original.readAuthority.deadline).toBeLessThan(jwt.exp * 1000);
      vi.useFakeTimers({ toFake: ["Date"] });
      vi.setSystemTime(original.readAuthority.deadline - 1000);
    }
    const before = observed.length;
    const pending = GET(request("founder", boardPath({ ...scope, continuation: page.continuation })));
    try {
      await Promise.race([held, pending.then(() => { throw new Error("Continuation completed before its held SQL response"); })]);
      if (change === "admitted role") await db.query("update public.profiles set platform_role='viewer' where id=$1", [actors.founder.profileId]);
      if (change === "session") await db.query("delete from auth.sessions where id=$1", [actors.founder.sessionId]);
      if (change === "source") await db.query("update public.tasks set sort_order=44 where id=$1", [laterId]);
      if (change === "original deadline") {
        vi.setSystemTime(original.readAuthority.deadline);
        expect(Date.now()).toBeLessThan(jwt.exp * 1000);
      }
      release();
      const denied = await pending;
      expect(denied.status).toBe(status);
      const body = await denied.json();
      for (const field of ["model", "summaries", "readAuthority", "currentProfile", "headerData"]) expect(body).not.toHaveProperty(field);
      if (change === "source") expect(body.code).toBe("stale_continuation");
      const dispatches = observed.slice(before);
      expect(dispatches.filter(entry => entry.path.endsWith("/rpc/planning_deliverable_selection"))).toHaveLength(1);
      expect(dispatches.some(entry => /\/(active_tasks|tasks|planning_workspace_snapshot|planning_deliverable_query_plan)$/.test(entry.path))).toBe(false);
    } finally {
      release(); await pending; vi.useRealTimers();
    }
    expect((await db.query("select count(*)::integer as remaining from workspace_private.request_permits where user_id=$1", [actors.founder.userId])).rows[0].remaining).toBe(0);
  }, "linking");
}, 120_000);
