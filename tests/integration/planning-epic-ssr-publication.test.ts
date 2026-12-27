import { expect, test, vi } from "vitest";
import { importTestModule } from "../helpers/vitest-module.mjs";
import { withPlanningCredentialDatabase } from "./helpers/planning-credential-database";

test("Kanban accepts only its issued cards and summaries and publishes each independently once", async () => {
  await withPlanningCredentialDatabase(async ({ db, prefix, initiativeId, actors, request, observed }) => {
    const cardId = `${prefix}-kanban-card`, childId = `${prefix}-kanban-child`;
    await db.query(`insert into public.tasks(id,project_id,title,task_type,placement,parent_task_id,status,priority,owner)
      values($1,'findmydoc-founder-execution',$1,'deliverable','board',$2,'Offen','P2',$3)`, [cardId, initiativeId, actors.founder.profileId]);
    await db.query(`insert into public.tasks(id,project_id,title,task_type,parent_task_id,status,priority,owner)
      values($1,'findmydoc-founder-execution',$1,'sub_issue',$2,'Offen','P2',$3)`, [childId, cardId, actors.founder.profileId]);
    const { authorizeCredentialAction } = await importTestModule("src/lib/credentials/index.ts", { "server-only": {} });
    const permission = await authorizeCredentialAction({ credential: { kind: "session-request", request: request("founder", "/api/planning-board-data") }, action: "planning.board.read" });
    expect(permission.ok).toBe(true);
    if (!permission.ok) throw new Error("Synthetic Kanban admission unavailable");
    const controller = new AbortController();
    const result = await permission.planning.startBoardQuery({ view: "board", level: "deliverable", filters: { query: cardId } }, { signal: controller.signal });
    expect(result.status).toBe("ready");
    if (result.status !== "ready" || !result.delivery) throw new Error("Synthetic Kanban delivery unavailable");
    const delivery = result.delivery;
    try {
      const [column, summary] = await Promise.all([delivery.columns.Offen!, delivery.summaries!]);
      expect(column.kind).toBe("column"); expect(summary.kind).toBe("summaries");
      if (column.kind !== "column" || summary.kind !== "summaries") throw new Error("Synthetic Kanban content unavailable");
      expect(column.cardIds).toEqual([cardId]);
      expect(summary.childProgressById[cardId]).toEqual({ completed: 0, total: 1, unfinished: 1, percentage: 0 });
      const before = observed.filter(entry => entry.path.endsWith("/rpc/planning_board_publication_context")).length;
      const copied = await delivery.checkPublication({ ...column });
      expect(copied.kind).toBe("failure");
      expect(copied).not.toHaveProperty("items");
      const forged = { ...summary, childProgressById: { ...summary.childProgressById,
        [cardId]: { completed: 0, total: 999, unfinished: 999, percentage: 0 } } };
      const rejected = await delivery.checkPublication(forged);
      expect(rejected.kind).toBe("failure");
      expect(rejected).not.toHaveProperty("items");
      expect(rejected).not.toHaveProperty("childProgressById");
      expect(observed.filter(entry => entry.path.endsWith("/rpc/planning_board_publication_context"))).toHaveLength(before);

      const foreign = await delivery.checkPublication({ ...summary, readId: "unrelated-query" });
      expect(foreign.kind).toBe("failure"); expect(foreign).not.toHaveProperty("items"); expect(foreign).not.toHaveProperty("childProgressById");
      const forgedColumn = await delivery.checkPublication({ ...column, items: [{ ...column.items[0], title: "Unissued payload" }] });
      expect(forgedColumn.kind).toBe("failure"); expect(forgedColumn).not.toHaveProperty("items");
      const originalProgress = summary.childProgressById[cardId];
      try {
        summary.childProgressById[cardId] = { completed: 0, total: 999, unfinished: 999, percentage: 0 };
        const mutated = await delivery.checkPublication(summary);
        expect(mutated.kind).toBe("failure"); expect(mutated).not.toHaveProperty("items"); expect(mutated).not.toHaveProperty("childProgressById");
      } finally { summary.childProgressById[cardId] = originalProgress; }
      const transport = globalThis.fetch;
      let reached!: () => void, release!: () => void;
      const entered = new Promise<void>(resolve => { reached = resolve; }), gate = new Promise<void>(resolve => { release = resolve; });
      let holdFirst = true;
      vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
        const next = new Request(input, init), response = await transport(next);
        if (holdFirst && new URL(next.url).pathname.endsWith("/rpc/planning_board_publication_context")) {
          holdFirst = false;
          expect(response.status).toBe(200); reached(); await gate;
        }
        return response;
      });
      const publishing = delivery.checkPublication(column);
      try {
        await Promise.race([entered, publishing.then(() => { throw new Error("Card publication did not reach its held live check"); })]);
        const competing = await delivery.checkPublication(column);
        expect(competing.kind).toBe("failure"); expect(competing).not.toHaveProperty("items");
        release();
        const published = await publishing;
        expect(published).toMatchObject({ kind: "column", cardIds: [cardId] });
      } finally { release(); await publishing; vi.stubGlobal("fetch", transport); }
      const duplicate = await delivery.checkPublication(column);
      expect(duplicate.kind).toBe("failure"); expect(duplicate).not.toHaveProperty("items");
      expect(observed.filter(entry => entry.path.endsWith("/rpc/planning_board_publication_context"))).toHaveLength(before + 1);
      const publishedSummary = await delivery.checkPublication(summary);
      expect(publishedSummary).toMatchObject({ kind: "summaries", cardIds: [cardId], childProgressById: { [cardId]: originalProgress } });
      const duplicateSummary = await delivery.checkPublication(summary);
      expect(duplicateSummary.kind).toBe("failure"); expect(duplicateSummary).not.toHaveProperty("childProgressById");
      expect(observed.filter(entry => entry.path.endsWith("/rpc/planning_board_publication_context"))).toHaveLength(before + 2);
    } finally { controller.abort(); delivery.abort(); }
    expect((await db.query("select count(*)::integer as remaining from workspace_private.request_permits where user_id=$1", [actors.founder.userId])).rows[0].remaining).toBe(0);
  }, "linking");
}, 120_000);

test("ready Kanban SSR rejects role, source and original-deadline loss before publishing the first column", async () => {
  await withPlanningCredentialDatabase(async ({ db, prefix, initiativeId, actors, request }) => {
    const cardId = `${prefix}-publication-fence`;
    await db.query(`insert into public.tasks(id,project_id,title,task_type,placement,parent_task_id,status,priority,owner)
      values($1,'findmydoc-founder-execution',$1,'deliverable','board',$2,'Offen','P2',$3)`, [cardId, initiativeId, actors.founder.profileId]);
    const { authorizeCredentialAction } = await importTestModule("src/lib/credentials/index.ts", { "server-only": {} });
    const { preparePlanningServerBoardColumns } = await importTestModule("src/features/planning/server/planning-server-board-columns.tsx", { "server-only": {} });
    for (const boundary of ["role", "source", "deadline"] as const) {
      const permission = await authorizeCredentialAction({ credential: { kind: "session-request", request: request("founder", "/api/planning-board-data") }, action: "planning.board.read" });
      expect(permission.ok).toBe(true);
      if (!permission.ok || !permission.readAuthority) throw new Error("Synthetic original Kanban authority unavailable");
      const controller = new AbortController();
      const result = await permission.planning.startBoardQuery({ view: "board", level: "deliverable", filters: { query: cardId } }, { signal: controller.signal });
      expect(result.status).toBe("ready");
      if (result.status !== "ready" || !result.delivery) throw new Error("Synthetic prepared Kanban unavailable");
      let restoreClock: (() => void) | undefined;
      try {
        const [column, summary] = await Promise.all([result.delivery.columns.Offen!, result.delivery.summaries!]);
        expect(column.kind).toBe("column"); expect(summary.kind).toBe("summaries");
        if (boundary === "role") await db.query("update public.profiles set platform_role='viewer' where id=$1", [actors.founder.profileId]);
        if (boundary === "source") await db.query("update public.tasks set description='Changed after native preparation' where id=$1", [cardId]);
        if (boundary === "deadline") { const clock = vi.spyOn(Date, "now").mockReturnValue(permission.readAuthority.deadline); restoreClock = () => { clock.mockRestore(); }; }
        const prepared = await preparePlanningServerBoardColumns(result);
        expect(prepared.status, boundary).toBe("unavailable");
        for (const field of ["model", "delivery"]) expect(prepared, boundary).not.toHaveProperty(field);
      } finally {
        restoreClock?.(); controller.abort(); result.delivery.abort();
        if (boundary === "role") await db.query("update public.profiles set platform_role='founder' where id=$1", [actors.founder.profileId]);
      }
      expect((await db.query("select count(*)::integer as remaining from workspace_private.request_permits where user_id=$1", [actors.founder.userId])).rows[0].remaining).toBe(0);
    }
  }, "linking");
}, 120_000);
