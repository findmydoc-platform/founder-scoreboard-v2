import { expect, it } from "vitest";
import { importTestModule } from "../helpers/vitest-module.mjs";
import { withPlanningCredentialDatabase } from "./helpers/planning-credential-database";

it("ranks only backlog Deliverables and preserves their workflow fields", () => withPlanningCredentialDatabase(async fixture => {
  const sourceId = `${fixture.prefix}-rank-source`;
  const targetId = `${fixture.prefix}-rank-target`;
  const boardId = `${fixture.prefix}-rank-board`;
  const seeded = await fixture.db.query<{ id: string; updated_at: string }>(
    `insert into public.tasks (id, project_id, title, task_type, status, placement, sort_order, priority, assignee)
     values ($1, 'findmydoc-founder-execution', 'Moving backlog item', 'deliverable', 'Blockiert', 'backlog', -20, 'P0', $4),
            ($2, 'findmydoc-founder-execution', 'Backlog neighbor', 'deliverable', 'Offen', 'backlog', -10, 'P2', $4),
            ($3, 'findmydoc-founder-execution', 'Board neighbor', 'deliverable', 'In Arbeit', 'board', -15, 'P1', $4)
     returning id, updated_at::text`,
    [sourceId, targetId, boardId, fixture.actors.founder.profileId],
  );
  const revision = new Map(seeded.rows.map(row => [row.id, row.updated_at]));
  const route = await importTestModule("src/app/api/tasks/backlog-order/route.ts", { "server-only": {} });
  const call = (actor: "founder" | "deputy", targetTaskId: string) => route.PATCH(
    fixture.request(actor, "/api/tasks/backlog-order", "PATCH", {
      taskId: sourceId,
      targetTaskId,
      placement: "after",
      expectedTaskUpdatedAt: revision.get(sourceId),
      expectedTargetUpdatedAt: revision.get(targetTaskId),
    }),
  );

  expect((await call("founder", targetId)).status).toBe(403);
  expect((await call("deputy", boardId)).status).toBe(409);
  const applied = await call("deputy", targetId);
  expect(applied.status).toBe(200);
  expect(await applied.json()).toMatchObject({
    ok: true, completeness: "complete", updates: expect.arrayContaining([{ id: sourceId, sortOrder: 20, updatedAt: expect.any(String) }]),
  });
  const persisted = await fixture.db.query(
    `select id, status, placement, sort_order, priority, updated_at::text
     from public.tasks where id = any($1::text[]) order by sort_order`,
    [[sourceId, targetId, boardId]],
  );
  expect(persisted.rows).toMatchObject([
    { id: boardId, status: "In Arbeit", placement: "board", sort_order: -15, priority: "P1", updated_at: revision.get(boardId) },
    { id: targetId, status: "Offen", placement: "backlog", sort_order: 10, priority: "P2" },
    { id: sourceId, status: "Blockiert", placement: "backlog", sort_order: 20, priority: "P0" },
  ]);
  const stale = await call("deputy", targetId);
  expect(stale.status).toBe(409);
  expect(await stale.json()).toMatchObject({ code: "backlog_order_revision_conflict" });
}), 60_000);
