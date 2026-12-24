import { expect, test, vi } from "vitest";
import { importTestModule } from "../helpers/vitest-module.mjs";
import { withPlanningCredentialDatabase } from "./helpers/planning-credential-database";

test("Backlog controls retain complete counts beyond the response page", () => withPlanningCredentialDatabase(async f => {
  await f.db.query(`insert into public.tasks(id,project_id,title,task_type,parent_task_id,status,priority,approval_status,owner,placement)
    select $1||'-bucket-item-'||n,'findmydoc-founder-execution','Bucket scalar '||n,'deliverable',$2,'Offen','P2','not_required',$3,'backlog'
    from generate_series(1,1008)n`, [f.prefix, f.initiativeId, f.actors.founder.profileId]);
  await f.db.query(`insert into public.tasks(id,project_id,title,task_type,parent_task_id,status,priority,approval_status,owner,placement)
    values($1,'findmydoc-founder-execution','Completed Board entry','deliverable',$2,'Erledigt','P2','not_required',$3,'board')`,
    [`${f.prefix}-done-board`, f.initiativeId, f.actors.founder.profileId]);
  const { GET } = await importTestModule("src/app/api/backlog-data/route.ts", { "server-only": {} });
  const read = (area: "controls" | "sprints") => GET(f.request("founder", `/api/backlog-data?scope=${encodeURIComponent(JSON.stringify({ view: "backlog-support", area, day: "2026-01-10" }))}`));
  const controlsResponse = await read("controls"); expect(controlsResponse.status).toBe(200);
  const controls = await controlsResponse.json();
  expect(controls.model.items).toEqual([]);
  expect(controls.model.coverage.items).toBe("partial");
  expect(controls.model.controls.coverage).toBe("complete");
  const counts = (await f.db.query("select task_type,count(*)::int as total from public.active_tasks where project_id='findmydoc-founder-execution' and (task_type <> 'deliverable' or placement='backlog') group by task_type")).rows;
  for (const row of counts) expect(controls.model.controls.levelTotals[row.task_type]).toBe(row.total);
  expect(controls.model.controls.initiatives).toContainEqual({ value: f.initiativeId, label: "Synthetic acceptance Initiative" });
  expect(controls.model.controls.assignees).toContainEqual({ value: f.actors.founder.profileId, label: "Synthetic founder" });
  expect(controls.model.controls.statuses.deliverable).toEqual(expect.arrayContaining(["Offen"]));
  expect((await read("sprints")).status).toBe(400);
  {
    const body = controls;
    expect(body.readActor).toEqual({ profileId: f.actors.founder.profileId, platformRole: "founder" });
    expect(body.readAuthority.deadline).toBeGreaterThan(Date.now());
    const receipt = body.model.controls;
    expect(receipt.sourceRevision).toBeTruthy(); expect(receipt.scopeRevision).toBeTruthy();
    expect(Date.parse(receipt.validUntil)).toBeLessThanOrEqual(body.readAuthority.deadline);
  }
}), 120_000);

test("Backlog metadata preserves mapped read roles and rejects unmapped and direct-user RPC access", () => withPlanningCredentialDatabase(async f => {
  const { GET } = await importTestModule("src/app/api/backlog-data/route.ts", { "server-only": {} });
  {
    const area = "controls";
    const scope = { view: "backlog-support", area, day: "2026-01-10" };
    for (const actor of ["ceo", "deputy", "founder", "viewer", "administrator"] as const) {
      const response = await GET(f.request(actor, `/api/backlog-data?scope=${encodeURIComponent(JSON.stringify(scope))}`));
      expect(response.status).toBe(200);
      const body = await response.json();
      expect(body.readActor).toEqual({ profileId: f.actors[actor].profileId, platformRole: actor === "administrator" ? "founder" : actor });
      expect((body.model.controls).coverage).toBe("complete");
      expect(body.model.items).toEqual([]);
    }
    const denied = await GET(f.request("unmapped", `/api/backlog-data?scope=${encodeURIComponent(JSON.stringify(scope))}`));
    expect(denied.status).toBe(403); expect(await denied.json()).not.toHaveProperty("model");
    for (const actor of ["founder", "unmapped", "anonymous"] as const) {
      const response = await f.rpc("planning_backlog_support", { p_actor_profile_id: f.actors.founder.profileId, p_area: area, p_day: scope.day }, actor);
      expect(response.status).toBe(actor === "anonymous" ? 401 : 403);
    }
  }
}), 120_000);

test("Workspace Backlog controls retain user-bound authority while using grouped dispatch preparation", () => withPlanningCredentialDatabase(async f => {
  const scope={view:"backlog-support",area:"controls",day:"2026-11-17"};
  const reference=(await f.db.query("select public.planning_backlog_support($1,'controls','2026-11-17') value",[f.actors.founder.profileId])).rows[0].value;
  expect(reference.status).toBe("ready");
  const {GET}=await importTestModule("src/app/api/backlog-data/route.ts",{"server-only":{}});
  let founderDispatches:typeof f.observed=[];
  for(const actor of ["ceo","deputy","founder","viewer","administrator"] as const){
    const before=f.observed.length;
    const response=await GET(f.request(actor,`/api/backlog-data?scope=${encodeURIComponent(JSON.stringify(scope))}`));
    expect(response.status).toBe(200);const body=await response.json(),controls=body.model.controls;
    expect(Object.fromEntries(Object.keys(reference.controls).map(key=>[key,controls[key]]))).toEqual(reference.controls);
    expect(body.model.items).toEqual([]);expect(body.model.coverage.items).toBe("partial");expect(controls.coverage).toBe("complete");
    expect(body.readActor).toEqual({profileId:f.actors[actor].profileId,platformRole:actor==="administrator"?"founder":actor});
    expect(body.readAuthority.userId).toBe(f.actors[actor].userId);expect(body.readAuthority.deadline).toBeGreaterThan(Date.now());
    expect(controls.sourceRevision).toBe(reference.source_revision);expect(controls.scopeRevision).toBeTruthy();
    expect(Date.parse(controls.observedAt)).toBeLessThanOrEqual(Date.now());expect(Date.parse(controls.validUntil)).toBeLessThanOrEqual(body.readAuthority.deadline);
    const userBound=f.observed.slice(before).filter(row=>row.actor===actor&&row.path.startsWith("/rest/v1/"));
    expect(userBound.length).toBeGreaterThan(0);expect(userBound.every(row=>row.permit)).toBe(true);
    expect((await f.db.query("select count(*)::int as remaining from workspace_private.request_permits where user_id=$1",[f.actors[actor].userId])).rows[0].remaining).toBe(0);
    if(actor==="founder")founderDispatches=f.observed.slice(before);
  }
  const userBound=founderDispatches.filter(row=>row.actor==="founder"&&row.path.startsWith("/rest/v1/"));
  expect(userBound.filter(row=>row.path==="/rest/v1/rpc/current_authenticated_profile")).toHaveLength(3);
  expect(userBound.filter(row=>row.path==="/rest/v1/rpc/planning_board_publication_context")).toHaveLength(1);
  expect(founderDispatches.filter(row=>row.path==="/rest/v1/rpc/workspace_dispatch_prepare")).toHaveLength(userBound.length);
  expect(founderDispatches.filter(row=>row.path==="/rest/v1/rpc/workspace_issue_permit")).toHaveLength(0);
  expect(founderDispatches.filter(row=>row.path==="/rest/v1/rpc/workspace_access_context")).toHaveLength(1);
},"linking"),120_000);

test("Workspace Backlog grouped reads reject changed source and revoked or unmapped sessions",()=>withPlanningCredentialDatabase(async f=>{
  const {GET}=await importTestModule("src/app/api/backlog-data/route.ts",{"server-only":{}});
  const scope={view:"backlog-support",area:"controls",day:"2026-11-17"} as const,path=`/api/backlog-data?scope=${encodeURIComponent(JSON.stringify(scope))}`;
  const boundFetch=globalThis.fetch;let changed=false;
  vi.stubGlobal("fetch",async(input:RequestInfo|URL,init?:RequestInit)=>{
    const request=new Request(input,init),response=await boundFetch(request);
    if(new URL(request.url).pathname==="/rest/v1/rpc/planning_backlog_support"&&!changed){changed=true;await f.db.query("update public.tasks set title=title||' changed source' where id=$1",[f.initiativeId]);}
    return response;
  });
  const stale=await GET(f.request("founder",path));expect(changed).toBe(true);expect(stale.status).toBe(409);
  const staleBody=await stale.json();expect(staleBody.code).toBe("stale_continuation");expect(staleBody).not.toHaveProperty("model");
  vi.stubGlobal("fetch",boundFetch);
  const {authorizeCredentialAction}=await importTestModule("src/lib/credentials/index.ts",{"server-only":{}});
  const permission=await authorizeCredentialAction({credential:{kind:"session-request",request:f.request("founder",path)},action:"planning.backlog.read"});
  expect(permission.ok).toBe(true);if(!permission.ok)throw Error("Expected mapped Workspace reader before revocation");
  const originalDeadline=permission.readAuthority?.deadline;expect(originalDeadline).toBeGreaterThan(Date.now());
  await f.db.query("delete from auth.sessions where id=$1",[f.actors.founder.sessionId]);
  const before=f.observed.length;expect(await permission.planning.loadBacklog(scope)).toEqual({status:"forbidden"});
  expect(permission.readAuthority?.deadline).toBe(originalDeadline);
  expect(f.observed.slice(before).filter(row=>row.path==="/rest/v1/rpc/planning_backlog_support")).toHaveLength(0);
  const unmapped=await GET(f.request("unmapped",path));expect(unmapped.status).toBe(403);expect(await unmapped.json()).not.toHaveProperty("model");
},"linking"),120_000);
