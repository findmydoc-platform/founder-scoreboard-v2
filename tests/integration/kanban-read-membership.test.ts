import { NextRequest } from "next/server";
import { expect, test } from "vitest";
import { importTestModule } from "../helpers/vitest-module.mjs";
import { withPlanningCredentialDatabase } from "./helpers/planning-credential-database";

type Fixture = Parameters<Parameters<typeof withPlanningCredentialDatabase>[0]>[0];

async function planningLists(fixture: Fixture) {
  const { GET: getBoard } = await importTestModule("src/app/api/planning-board-data/route.ts", { "server-only": {} });
  const { GET: getBacklog } = await importTestModule("src/app/api/backlog-data/route.ts", { "server-only": {} });
  const read = async (get: typeof getBoard, path: string, scope: Record<string, unknown>, actor: Parameters<Fixture["request"]>[0] = "founder") => {
    const response = await get(fixture.request(actor, `${path}?scope=${encodeURIComponent(JSON.stringify(scope))}`));
    const body = await response.json();
    expect(response.status, body.error).toBe(200);
    return body.model;
  };
  return {
    board: (query: string, column: string, continuation?: string) =>
      read(getBoard, "/api/planning-board-data", { view: "board", column, filters: { query }, continuation }),
    backlog: (query: string, limit = 20) =>
      read(getBacklog, "/api/backlog-data", { view: "backlog", filters: { query }, limit }),
    controls: () => read(getBacklog, "/api/backlog-data", { view: "backlog-support", area: "controls", day: "2026-12-24" }),
  };
}

test("Board and Backlog reflect the current placement of parked work before limiting and counting", () => withPlanningCredentialDatabase(async fixture => {
  const { db, prefix, initiativeId } = fixture;
  const [unassociated, proposed, parked, child, trashed] = ["unassociated", "proposed", "parked", "child", "trashed"].map(key => `${prefix}-${key}`);
  const ownerId = fixture.actors.founder.profileId;
  await db.query("update public.tasks set approval_status='proposed' where id=$1", [initiativeId]);
  await db.query(`insert into public.tasks
    (id, project_id, title, task_type, status, placement, priority, sort_order, parent_task_id, owner, assignee)
    values ($1,'findmydoc-founder-execution',$1,'deliverable','Offen','board','P2',55,null,$7,$7),
    ($2,'findmydoc-founder-execution',$2,'deliverable','Blockiert','board','P1',40,$6,$7,$7),
    ($3,'findmydoc-founder-execution',$3,'deliverable','Blockiert','backlog','P0',30,$6,$7,$7),
    ($4,'findmydoc-founder-execution',$4,'sub_issue','Offen',null,'P0',2,$2,$7,$7),
    ($5,'findmydoc-founder-execution',$5,'deliverable','Blockiert','board','P0',1,$6,$7,$7)`,
  [unassociated, proposed, parked, child, trashed, initiativeId, ownerId]);
  await db.query("begin");
  try {
    await db.query("select set_config('founderops.trash_lifecycle_write','on',true)");
    await db.query("update public.tasks set trashed_at=now(), trashed_by=$2, trash_reason='Synthetic fixture', trash_cause='withdrawn', purge_after=now()+interval '90 days', trash_root_type='deliverable', trash_root_id=$1, trash_revision=1 where id=$1", [trashed, ownerId]);
    await db.query("commit");
  } catch (error) {
    await db.query("rollback");
    throw error;
  }

  const { board, backlog, controls } = await planningLists(fixture);
  expect((await board(prefix, "Offen")).board.cardIds).toEqual([unassociated]);
  const before = await board(prefix, "Blockiert");
  expect(before.board.cardIds).toEqual([proposed]);
  expect(before.board.metrics).toEqual({ total: 2, open: 2, blocked: 1, done: 0 });
  expect(before.board.columns.Blockiert.total).toBe(1);
  expect(before.board.childProgressById[proposed]).toMatchObject({ total: 1, completed: 0 });
  expect(before.items.find((item: { id: string }) => item.id === proposed)).toMatchObject({ placement: "board" });

  const backlogBefore = await backlog(prefix, 1);
  expect(backlogBefore.selection).toMatchObject({ itemIds: [parked], contextIds: expect.arrayContaining([initiativeId]), total: 1, coverage: "complete" });
  expect(backlogBefore.items.find((item: { id: string }) => item.id === parked)).toMatchObject({ placement: "backlog", status: "Blockiert", priority: "P0", order: 30 });
  const controlBefore = await controls();

  const { PATCH } = await importTestModule("src/app/api/tasks/[id]/route.ts", { "server-only": {} });
  const move = async (id: string, expectedUpdatedAt: string, placement: "board" | "backlog") => {
    const response = await PATCH(fixture.request("founder", `/api/tasks/${id}`, "PATCH", { expectedUpdatedAt, placement }), { params: Promise.resolve({ id }) });
    const body = await response.json();
    expect(response.status, body.error).toBe(200);
  };
  await move(proposed, before.items.find((item: { id: string }) => item.id === proposed).updatedAt, "backlog");
  expect((await board(prefix, "Blockiert")).board).toMatchObject({ cardIds: [], metrics: { total: 1, open: 1, blocked: 0, done: 0 } });
  const backlogAfter = await backlog(prefix);
  expect(backlogAfter.selection).toMatchObject({ itemIds: [parked, proposed], total: 2 });
  expect((await controls()).controls.scopeCounts.all).toBe(controlBefore.controls.scopeCounts.all + 1);
  const parkedProposed = backlogAfter.items.find((item: { id: string }) => item.id === proposed);
  expect(parkedProposed).toMatchObject({ status: "Blockiert", priority: "P1", order: 40, parentTaskId: initiativeId, placement: "backlog" });
  await move(proposed, parkedProposed.updatedAt, "board");
  expect((await backlog(prefix)).selection.itemIds).toEqual([parked]);
  expect((await board(prefix, "Blockiert")).board.cardIds).toEqual([proposed]);

  const finishParked = await PATCH(fixture.request("founder", `/api/tasks/${parked}`, "PATCH", {
    expectedUpdatedAt: backlogAfter.items.find((item: { id: string }) => item.id === parked).updatedAt,
    status: "Erledigt", evidenceLinks: ["https://example.test/parked-proof"],
  }), { params: Promise.resolve({ id: parked }) });
  expect(finishParked.status).toBe(200);
  expect((await board(prefix, "Erledigt")).board.cardIds).toEqual([]);
  const completedBacklog = await backlog(prefix);
  expect(completedBacklog.selection.itemIds).toEqual([parked]);
  expect(completedBacklog.items.find((item: { id: string }) => item.id === parked)).toMatchObject({
    placement: "backlog", status: "Erledigt", priority: "P0", order: 30,
  });
}), 60_000);

test.each([0, 20, 21, 123])("Completed Board traverses %i historical cards exactly once in stable rank and ID order", count => withPlanningCredentialDatabase(async fixture => {
  const { db, prefix } = fixture;
  await db.query(`insert into public.tasks
    (id,project_id,title,task_type,status,placement,priority,sort_order,updated_at)
    select $1||'-done-'||lpad(n::text,3,'0'),'findmydoc-founder-execution',$1||' historical '||n,
      'deliverable','Erledigt','board','P2',0,now()-n*interval '1 day'
    from generate_series(1,$2) n`, [prefix, count]);
  const { board } = await planningLists(fixture);
  const expected = Array.from({ length: count }, (_, index) => `${prefix}-done-${String(index + 1).padStart(3, "0")}`);
  const first = (await board(prefix, "Erledigt")).board;
  const loaded = [...first.cardIds];
  expect(first.columns.Erledigt).toMatchObject({ total: count, loaded: Math.min(20, count) });
  expect(first.metrics).toMatchObject({ total: count, done: count });
  expect(loaded).toEqual(expected.slice(0, 20));
  if (count > 20) {
    const searched = (await board(`${prefix} historical ${count}`, "Erledigt")).board;
    expect(searched.cardIds).toEqual(expected.slice(-1));
    expect(searched.columns.Erledigt).toMatchObject({ total: 1, continuation: null });
  }
  let continuation = first.columns.Erledigt.continuation;
  while (continuation && loaded.length <= count) {
    const next = (await board(prefix, "Erledigt", continuation)).board;
    expect(next.columns.Erledigt.total).toBe(count);
    expect(next.cardIds.length).toBeGreaterThan(0);
    loaded.push(...next.cardIds);
    continuation = next.columns.Erledigt.continuation;
  }
  expect(continuation).toBeNull();
  expect(loaded).toEqual(expected);
}), 60_000);

test("Completed Board ranks persisted completion times ahead of historical fallback and uses rank and ID for ties", () => withPlanningCredentialDatabase(async fixture => {
  const { db, prefix } = fixture;
  const [history, first, second, newest] = ["history", "done-a", "done-b", "done-c"].map(key => `${prefix}-${key}`);
  await db.query(`insert into public.tasks
    (id,project_id,title,task_type,status,placement,priority,sort_order,updated_at)
    select id,'findmydoc-founder-execution',id,'deliverable','Erledigt','board','P2',rank,updated
    from (values ($1::text,0,'2026-03-01'::timestamptz),($2,1,'2026-02-01'),($3,1,'2026-01-01'),($4,2,'2025-01-01')) task(id,rank,updated)`,
  [history, first, second, newest]);
  await db.query(`insert into public.audit_log(entity_type,entity_id,action,after_data,created_at)
    select 'task',id,'planning_item.completed',
      jsonb_build_object('completionEvidence',jsonb_build_object('url','https://example.test/completion','sourceTaskId',id,'sourceKind','deliverable')), time
    from (values ($1::text,'2026-01-01 10:00:00.000100 UTC'::timestamptz),($2,'2026-01-01 10:00:00.000100 UTC'),($3,'2026-01-01 10:00:00.000200 UTC'),
      ($3,'2025-01-01 00:00:00 UTC')) completed(id,time)`, [first, second, newest]);

  const { board } = await planningLists(fixture);
  expect((await board(prefix, "Erledigt")).board.cardIds).toEqual([newest, first, second, history]);
}), 60_000);

test("Detail keeps the latest completion evidence and newest audit activity when the timeline is partial", () => withPlanningCredentialDatabase(async fixture => {
  const { db, prefix } = fixture;
  const id = `${prefix}-timeline`;
  await db.query(`insert into public.tasks(id,project_id,title,task_type,status,placement,priority)
    values ($1,'findmydoc-founder-execution','Synthetic timeline','deliverable','Erledigt','board','P2')`, [id]);
  const receipt = (await db.query(`insert into public.audit_log(entity_type,entity_id,action,after_data,created_at)
    values ('task',$1,'planning_item.completed',jsonb_build_object('completionEvidence',
      jsonb_build_object('url','https://example.test/receipt','sourceTaskId',$1::text,'sourceKind','deliverable')),'2025-01-01')
    returning id`, [id])).rows[0].id;
  await db.query(`insert into public.audit_log(entity_type,entity_id,action,after_data,created_at)
    select 'task',$1,'planning_item.updated',jsonb_build_object('message','Synthetic event '||n),'2025-02-01'
    from generate_series(1,510) n order by n`, [id]);

  const { GET } = await importTestModule("src/app/api/tasks/[id]/detail-data/route.ts", { "server-only": {} });
  const response = await GET(fixture.request("founder", `/api/tasks/${id}/detail-data?area=timeline`), { params: Promise.resolve({ id }) });
  expect(response.status).toBe(200);
  const { unavailable, taskDetail } = await response.json();
  expect(unavailable).toEqual([]);
  expect(taskDetail.coverage.timeline).toBe("partial");
  expect(taskDetail.activity).toHaveLength(500);
  expect(taskDetail.activity.at(-1)).toMatchObject({ message: "Synthetic event 510" });
  expect(taskDetail.activity[0]).toMatchObject({
    id: Number(receipt),
    afterData: { completionEvidence: { url: "https://example.test/receipt", sourceTaskId: id } },
  });
}), 60_000);

test("Discussion and personal Planning counts exclude the same review mirrors before pagination", () => withPlanningCredentialDatabase(async fixture => {
  const { db, prefix } = fixture;
  const id = `${prefix}-discussion`;
  await db.query(`insert into public.tasks
    (id,project_id,title,task_type,status,priority,github_repo,github_issue_number,github_issue_url)
    values ($1,'findmydoc-founder-execution','Synthetic discussion','deliverable','Offen','P2',
      'findmydoc-platform/management',101,'https://github.com/findmydoc-platform/management/issues/101')`, [id]);
  await db.query(`insert into public.task_review_comment_imports
    (task_review_id,task_id,github_issue_number,github_comment_id,github_comment_url)
    values (76000010,$1,101,76000011,'https://github.com/findmydoc-platform/management/issues/101#issuecomment-76000011'),
    (76000020,$1,null,null,null),(76000030,$2,101,null,null)`, [id, fixture.initiativeId]);
  await db.query(`insert into public.task_external_comments(task_id,external_id,author_login,body,html_url,created_at)
    select $1,(76000300+n)::text,'synthetic-review-bot','Legacy mirror <!-- fmd-review-id:76000020 -->',
      'https://github.com/findmydoc-platform/management/issues/101#issuecomment-'||(76000300+n)::text,'2026-03-01'::timestamptz
    from generate_series(1,305) n
    union all
    select $1,external_id,'synthetic-contributor',body,
      'https://github.com/findmydoc-platform/management/issues/101#issuecomment-'||external_id,'2026-02-01'::timestamptz
    from (values ('76000011','Confirmed mirror with no marker'),('76000031','Foreign marker <!-- fmd-review-id:76000030 -->'),
      ('76000032','Ordinary comment'),('76000033','Malformed marker <!-- fmd-review-id:123456789012345678901234567890 -->')) comments(external_id,body)`, [id]);

  const { GET } = await importTestModule("src/app/api/tasks/[id]/detail-data/route.ts", { "server-only": {} });
  const result = await GET(fixture.request("founder", `/api/tasks/${id}/detail-data?area=discussion`), { params: Promise.resolve({ id }) });
  expect(result.status).toBe(200);
  const { unavailable, taskDetail } = await result.json();
  expect(unavailable).toEqual([]);
  expect(taskDetail.coverage.discussion).toBe("complete");
  expect(taskDetail.discussion.externalComments.map((comment: { externalId: string }) => comment.externalId)).toEqual([
    "76000033", "76000032", "76000031",
  ]);
  const tokens = await importTestModule("src/app/api/team/planning-items/v2/tokens/route.ts", { "server-only": {} });
  const context = await importTestModule("src/app/api/team/planning-items/v2/context/route.ts", { "server-only": {} });
  const issued = await tokens.POST(fixture.request("founder", "/api/team/planning-items/v2/tokens", "POST", {
    label: "Synthetic comment reader",
  }));
  expect(issued.status).toBe(200);
  const { token, tokenRecord } = await issued.json();
  try {
    const checkContext = async (count: number) => {
      const response = await context.GET(new NextRequest("http://localhost:3000/api/team/planning-items/v2/context", {
        headers: { authorization: `Bearer ${token}` },
      }));
      expect(response.status).toBe(200);
      const { context: model } = await response.json();
      expect(model.items.find((item: { id: string }) => item.id === id).comments.externalCount).toBe(count);
    };
    await checkContext(3);

    await db.query(`insert into public.task_review_comment_imports
      (task_review_id, task_id, github_issue_number, github_comment_id, github_comment_url)
      values (76000040,$1,101,76000041,null),
             (76000050,$1,101,null,'https://github.com/findmydoc-platform/management/issues/101#issuecomment-76000051'),
             (76000060,$1,102,null,null),
             (76000070,$1,101,null,'  https://github.com/findmydoc-platform/Management/issues/101#issuecomment-76000071  '),
             (9007199254740992,$1,101,null,null)`, [id]);
    await db.query(`insert into public.task_external_comments(task_id,external_id,author_login,body,html_url,created_at)
      select $1,external_id,'synthetic-contributor','Comment <!-- fmd-review-id:'||marker||' -->',
        'https://github.com/'||repo||'/issues/101#issuecomment-'||external_id,'2026-02-01'::timestamptz
      from (values ('76000041','76000040','findmydoc-platform/management'),
                   ('76000042','76000040','findmydoc-platform/management'),
                   ('76000052','76000050','findmydoc-platform/management'),
                   ('76000062','76000060','findmydoc-platform/management'),
                   ('76000071','0076000070','findmydoc-platform/management'),
                   ('76000072','76000020','findmydoc-platform/other'),
                   ('76000073','9007199254740992','findmydoc-platform/management')) comments(external_id,marker,repo)`, [id]);
    const next = await GET(fixture.request("founder", `/api/tasks/${id}/detail-data?area=discussion`), { params: Promise.resolve({ id }) });
    expect(next.status).toBe(200);
    const { taskDetail: refreshed } = await next.json();
    expect(refreshed.discussion.externalComments.map((comment: { externalId: string }) => comment.externalId)).toEqual([
      "76000073", "76000072", "76000062", "76000052", "76000042", "76000033", "76000032", "76000031",
    ]);
    await checkContext(8);
    const raw = await db.query("select count(*)::int as count from public.task_external_comments where task_id=$1", [id]);
    expect(raw.rows[0].count).toBe(316);
  } finally {
    await db.query("delete from public.team_task_intake_tokens where id=$1", [tokenRecord.id]);
  }
  const direct = await fixture.rpc("planning_task_timeline", { p_item_id: id, p_limit: 500 }, "founder");
  expect(direct.status).toBeGreaterThanOrEqual(400);
  const externalView = new URL("/rest/v1/planning_visible_external_comments", fixture.local.API_URL);
  externalView.searchParams.set("task_id", `eq.${id}`);
  const directDiscussion = await fixture.nativeFetch(externalView, {
    headers: { apikey: fixture.local.ANON_KEY, Authorization: `Bearer ${fixture.actors.founder.token}` },
  });
  expect(directDiscussion.status).toBeGreaterThanOrEqual(400);
}), 60_000);
