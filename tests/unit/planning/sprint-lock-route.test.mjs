import { afterEach, expect, test, vi } from "vitest";
import { importTestModule } from "../../helpers/vitest-module.mjs";
import { planningRouteProtocol } from "../../helpers/planning-route-protocol.mjs";
const {GET}=await importTestModule("src/app/api/sprints/[id]/lock/route.ts",{"server-only":{}});
afterEach(()=>{vi.unstubAllGlobals();vi.unstubAllEnvs();});
const sprint={id:"lock",project_id:"findmydoc-founder-execution",name:"Sprint 1",status:"review",start_date:"2020-01-01",end_date:"2020-01-14",review_due_at:"2020-01-16T22:59:59Z",score_locked:false,updated_at:"2020-01-17T08:30:00Z",lock_result:null};
const receipt={sprint:{id:"lock",status:"closed",scoreLocked:true},carryover:{created:0,evaluated:0},scoring:{scores:0,strikeEvents:0}};
const context={params:Promise.resolve({id:"lock"})};
function protocol(options = {}) {
  const tables = options.tables || {};
  const tasks = Array.isArray(tables.active_tasks) ? tables.active_tasks.map(task => ({ ...task, sprint_id: "lock", project_id: sprint.project_id })) : [];
  const supplied = { sprints: (request, url) => url.searchParams.get("id") === "eq.lock" ? sprint : null, active_tasks: [], ...tables };
  return planningRouteProtocol({
    role:"ceo", ...options,
    responses: {
      planning_sprint_completion_snapshot: () => Response.json({
        status:"ready", source_revision:"49", evaluated_at:new Date(Date.now()-100).toISOString(),
        valid_until:new Date(Date.now()+30_000).toISOString(), review_due_at:sprint.review_due_at,
        open_objections:0, next_sprint_id:null, sprint, tasks, accepted_adjustments:[], blocker_task_ids:[],
        profiles:[{ id:"synthetic-profile", name:"Synthetic CEO", platform_role:"ceo", weekly_capacity:0 }],
        commitments:[], meetings:[], attendance:[], strike_states:[],
        ...options.snapshotFields,
      }),
      planning_sprint_completion_publication_context: { status:"ready", profile_id:"synthetic-profile", platform_role:"ceo", source_revision:"49" },
      ...options.responses,
    },
    tables:Object.fromEntries(Object.entries(supplied).map(([key,value]) => [
      key, Array.isArray(value) ? () => Response.json(value,{headers:{"content-range":value.length ? `0-${value.length-1}/${value.length}` : "*/0"}}) : value,
    ])),
  });
}
test("a lock receipt check is an authorized GET and performs no lock or planning mutation",async()=>{const p=protocol({tables:{sprints:{...sprint,status:"closed",score_locked:true,lock_result:receipt}}});const response=await GET(p.request("/api/sprints/lock/lock"),context);expect(response.status).toBe(200);expect(await response.json()).toMatchObject({receipt,basis:{sprint:{id:"lock",updatedAt:"2020-01-17T08:30:00Z"}}});expect(p.calls.some(call=>call.name === "commit_sprint_completion_basis"||call.name.includes("sprint_plan"))).toBe(false);});
test("older schema still supports receipt reads when completion details are unavailable", async () => {
  const p = protocol({ responses: {
    planning_sprint_completion_snapshot: () => Response.json({ code:"PGRST202", message:"Missing function" }, { status:404 }),
  } });
  const previous = await GET(p.request("/api/sprints/lock/lock"),context);
  expect(previous.status).toBe(200);
  expect((await previous.json()).tasksComplete).toBe(true);
  const blocked = await GET(p.request("/api/sprints/lock/lock?area=completion"),context);
  expect(blocked.status).toBe(503);
  expect(await blocked.json()).toMatchObject({ code:"sprint_lock_incomplete" });
  expect(p.calls.some(call=>call.name==="commit_sprint_completion_basis")).toBe(false);
});

test.each([
  [{ role: "founder" }, 403],
  [{ role: "deputy" }, 403],
  [{ role: "administrator", snapshot: { eligible: true, active: true, expiresAt: new Date(Date.now() + 60_000).toISOString() } }, 403],
  [{ authError: 401 }, 401],
])("only a mapped CEO can inspect a stored Sprint lock receipt: %j", async (options, status) => {
  const p = protocol({ ...options, tables: { sprints: { ...sprint, status: "closed", score_locked: true, lock_result: receipt } } });
  const response = await GET(p.request("/api/sprints/lock/lock"), context);
  expect(response.status).toBe(status);
  expect(await response.json()).not.toHaveProperty("receipt");
});
