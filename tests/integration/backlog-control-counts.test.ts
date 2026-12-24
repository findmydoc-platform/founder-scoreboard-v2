import { expect, test } from "vitest";
import { importTestModule } from "../helpers/vitest-module.mjs";
import { withPlanningCredentialDatabase } from "./helpers/planning-credential-database";

test("Backlog control counts use the complete Backlog placement independently of pages and filters", () => withPlanningCredentialDatabase(async f => {
  const sprintId = `${f.prefix}-counts-sprint`;
  await f.db.query("insert into public.sprints(id,project_id,name,status) values($1,'findmydoc-founder-execution','Synthetic counts Sprint','active')", [sprintId]);
  await f.db.query(`insert into public.tasks(id,project_id,title,task_type,parent_task_id,status,priority,sort_order,approval_status,owner,assignee,sprint_id,score_relevant)
    select $1||'-count-item-'||n,'findmydoc-founder-execution','Count item '||n,'deliverable',$2,'Offen','P2',n,
      case when n%3=1 then 'proposed' else 'approved' end,$3,$3,case when n%3=2 then $4 else null end,n%3=2 from generate_series(1,1008)n`,
    [f.prefix, f.initiativeId, f.actors.founder.profileId, sprintId]);
  await f.db.query(`insert into public.tasks(id,project_id,title,task_type,parent_task_id,status,priority,approval_status,owner,placement)
    values($1,'findmydoc-founder-execution','Completed card on the Board','deliverable',$2,'Erledigt','P2','approved',$3,'board'),
      ($4,'findmydoc-founder-execution','Completed parked card','deliverable',$2,'Erledigt','P2','approved',$3,'backlog')`,
    [`${f.prefix}-completed-count`, f.initiativeId, f.actors.founder.profileId, `${f.prefix}-parked-completed-count`]);
  const literal = { all: 1009, proposals: 0, ready: 0, unscheduled: 1009 };
  const { GET } = await importTestModule("src/app/api/backlog-data/route.ts", { "server-only": {} });
  for (const filters of [undefined, { query: "No page matches", scope: "proposals", assignee: "Nobody" }]) {
    const scope = { view: "backlog-support", area: "controls", day: "2026-11-17", filters };
    const response = await GET(f.request("founder", `/api/backlog-data?scope=${encodeURIComponent(JSON.stringify(scope))}`));
    expect(response.status).toBe(200); const body = await response.json();
    expect(body.model.controls.scopeCounts).toEqual(literal);
    expect(body.model).not.toHaveProperty("buckets");
    expect(body.model).not.toHaveProperty("sprints");
    expect(body.model.items).toEqual([]); expect(body.model.coverage.items).toBe("partial");
  }
}), 120_000);
