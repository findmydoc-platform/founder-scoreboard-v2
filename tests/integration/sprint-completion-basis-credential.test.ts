import { expect, test, vi } from "vitest";
import { importTestModule } from "../helpers/vitest-module.mjs";
import { withPlanningCredentialDatabase } from "./helpers/planning-credential-database";

type Fixture = Parameters<Parameters<typeof withPlanningCredentialDatabase>[0]>[0];
const sourceRpc = "planning_sprint_completion_publication_context";
const snapshotRpc = "planning_sprint_completion_snapshot";

async function seed(f: Fixture) {
  const sprint = f.prefix + "-complete";
  const target = f.prefix + "-complete-item";
  const founder = f.actors.founder.profileId;
  await f.db.query(`insert into public.sprints(id,project_id,name,start_date,end_date,review_due_at,status)
    values($1,'findmydoc-founder-execution','Completion','2000-01-01','2000-01-14',now()-interval '1 hour','review')`, [sprint]);
  await f.db.query(`insert into public.tasks(id,project_id,title,task_type,parent_task_id,status,priority,approval_status,
    assignee,owner,sprint_id,definition_of_done,evidence_link,review_status,score_points,score_final)
    values($1,'findmydoc-founder-execution','Completed evidence','deliverable',$2,'Erledigt','P2','approved',$3,$3,$4,
      'Complete evidence','https://example.invalid/proof','accepted',10,true)`, [target,f.initiativeId,founder,sprint]);
  const { rows: [{ id: meeting }] } = await f.db.query(`insert into public.meetings(sprint_id,title,meeting_at,status)
    values($1,'Completion attendance','2000-01-05T09:00:00Z','done') returning id`, [sprint]);
  await f.db.query("insert into public.meeting_attendance(meeting_id,profile_id,status,points) values($1,$2,'present',2)", [meeting,founder]);
  const { GET } = await importTestModule("src/app/api/sprints/[id]/lock/route.ts", { "server-only": {} });
  const url = `/api/sprints/${sprint}/lock`, context = { params: Promise.resolve({ id:sprint }) };
  const get = (actor: keyof Fixture["actors"] = "ceo", area = "completion") =>
    GET(f.request(actor, area ? `${url}?area=${area}` : url), context);
  return { get, sprint, target, founder, meeting };
}

test("Sprint completion reads retain CEO authority and expose stored receipts", () => withPlanningCredentialDatabase(async f => {
  const { get, sprint, target } = await seed(f);
  const response = await get();
  expect(response.status).toBe(200);
  const read = await response.json();
  expect(read).toMatchObject({
    sprintId:sprint, basis:{sprint:{id:sprint,scoreLocked:false},tasks:[{id:target,title:"Completed evidence"}]},
    tasksComplete:true, receipt:null, openObjections:0, decision:{status:"ready",token:expect.any(String)},
    readActor:{ profileId:f.actors.ceo.profileId, platformRole:"ceo" },
    readAuthority:{ userId:f.actors.ceo.userId },
  });
  expect(f.observed.filter(entry => entry.path === `/rest/v1/rpc/${sourceRpc}`).map(entry => entry.actor)).toEqual(["ceo"]);
  expect(f.observed.filter(entry => entry.path === `/rest/v1/rpc/${snapshotRpc}`)).toHaveLength(1);
  const observed = await get("ceo","completion-source");
  expect(await observed.json()).toEqual({
    sprintId:sprint,sourceRevision:read.sourceRevision,readActor:read.readActor,readAuthority:read.readAuthority,
  });
  expect(f.observed.filter(entry => entry.path === `/rest/v1/rpc/${snapshotRpc}`)).toHaveLength(1);
  for (const actor of ["deputy","founder","viewer","unmapped","administrator"] as const) {
    expect((await get(actor)).status).toBe(403);
  }
  const sprintReceipt = { sprint: { id: sprint, status: "closed", scoreLocked: true } };
  await f.db.query("update public.sprints set status='closed', score_locked=true, lock_result=$2 where id=$1", [sprint, sprintReceipt]);
  expect(await (await get("ceo", "")).json()).toMatchObject({ basis: { sprint: { id: sprint, scoreLocked: true }, tasks: [] }, tasksComplete: false, receipt: sprintReceipt });
  expect(await (await get()).json()).toMatchObject({ tasksComplete: false, receipt: sprintReceipt, decision: { status: "blocked", reason: "alreadyLocked" } });
}));

test("Sprint completion reads report conflicts and unavailable support without inventing scope", () => withPlanningCredentialDatabase(async f => {
  const { get, sprint, founder, meeting } = await seed(f);
  const read = await (await get()).json();
  await f.db.query("update public.sprints set review_due_at=now()+interval '20 minutes' where id=$1",[sprint]);
  expect(await (await get()).json()).toMatchObject({ decision:{status:"blocked",reason:"reviewWindow"} });
  await f.db.query("update public.sprints set review_due_at=now()-interval '1 hour' where id=$1",[sprint]);
  await f.db.query("insert into public.score_objections(sprint_id,profile_id,comment) values($1,$2,'Blocking objection')",[sprint,founder]);
  const blocked = await (await get()).json();
  expect(blocked).toMatchObject({ decision:{status:"blocked",reason:"objections"},openObjections:1 });
  await f.db.query("delete from public.score_objections where sprint_id=$1",[sprint]);

  await f.db.query("update public.meeting_attendance set points=1 where meeting_id=$1 and profile_id=$2", [meeting, founder]);
  expect((await (await get()).json()).sourceRevision).not.toBe(read.sourceRevision);

  const realFetch = globalThis.fetch;
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const request = new Request(input,init);
    if (new URL(request.url).pathname.endsWith("/"+snapshotRpc)) {
      return Response.json({ code:"PGRST202", message:"Function missing" },{status:404});
    }
    return realFetch(request);
  });
  expect((await get()).status).toBe(503);
  expect((await get("ceo","")).status).toBe(200);
}));
