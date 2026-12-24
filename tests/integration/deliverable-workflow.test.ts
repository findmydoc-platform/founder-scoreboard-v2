import { expect, test } from "vitest";
import type { TaskDetailModel } from "@/features/tasks/model/task-detail-read-model";
import type { TaskStatus } from "@/lib/types";
import { importTestModule } from "../helpers/vitest-module.mjs";
import { withPlanningCredentialDatabase } from "./helpers/planning-credential-database";

type Fixture = Parameters<Parameters<typeof withPlanningCredentialDatabase>[0]>[0];

const pullRequestUrl = "https://github.com/example/project/pull/42";
const context = (id: string) => ({ params: Promise.resolve({ id }) });

async function taskApi(fixture: Fixture) {
  const { PATCH } = await importTestModule("src/app/api/tasks/[id]/route.ts", { "server-only": {} });
  const { GET } = await importTestModule("src/app/api/tasks/[id]/detail-data/route.ts", { "server-only": {} });

  async function read(id: string, area: "target" | "timeline" = "target"): Promise<TaskDetailModel> {
    const response = await GET(fixture.request("founder", `/api/tasks/${id}/detail-data?area=${area}`), context(id));
    expect(response.status).toBe(200);
    const { taskDetail, unavailable } = await response.json();
    expect(unavailable).toEqual([]);
    return taskDetail;
  }

  async function revise(
    id: string,
    changes: { status?: TaskStatus; placement?: "backlog" | "board" },
    actor: "founder" | "other" = "founder",
  ) {
    const { item } = await read(id);
    return PATCH(fixture.request(actor, `/api/tasks/${id}`, "PATCH", {
      expectedUpdatedAt: item.updatedAt,
      ...changes,
    }), context(id));
  }
  const setStatus = (id: string, status: TaskStatus, actor?: "founder" | "other") => revise(id, { status }, actor);
  return { read, revise, setStatus };
}

async function completionScenario(fixture: Fixture) {
  const deliverableId = `${fixture.prefix}-deliverable`;
  const subIssueId = `${fixture.prefix}-sub-issue`;
  await fixture.db.query(`insert into public.tasks
    (id, project_id, title, task_type, status, priority, approval_status, parent_task_id, owner, assignee)
    values
    ($1, 'findmydoc-founder-execution', 'Synthetic Deliverable', 'deliverable', 'In Arbeit', 'P2', 'approved', $3, $4, $4),
    ($2, 'findmydoc-founder-execution', 'Synthetic Sub-Issue', 'sub_issue', 'Offen', 'P2', null, $1, $4, $4)`,
  [deliverableId, subIssueId, fixture.initiativeId, fixture.actors.founder.profileId]);
  return { deliverableId, subIssueId, ...await taskApi(fixture) };
}

test("an Owner can move a Deliverable without an Initiative through Backlog and Board while preserving its status, priority and rank", () => withPlanningCredentialDatabase(async fixture => {
  const id = `${fixture.prefix}-unplanned`;
  await fixture.db.query(`insert into public.tasks
    (id, project_id, title, task_type, status, priority, sort_order, owner, assignee)
    values ($1, 'findmydoc-founder-execution', 'Synthetic unplanned Deliverable', 'deliverable', 'Offen', 'P3', 17, $2, $2)`,
  [id, fixture.actors.founder.profileId]);
  const { read, revise, setStatus } = await taskApi(fixture);
  const planningFields = { status: "Offen", priority: "P3", order: 17, parentTaskId: "" };
  expect.soft((await read(id)).item).toMatchObject({ ...planningFields, placement: "backlog" });

  const admitted = await revise(id, { placement: "board" });
  const admission = await admitted.json();
  expect(admitted.status, admission.error).toBe(200);
  expect((await read(id)).item).toMatchObject({ ...planningFields, placement: "board" });

  expect((await setStatus(id, "Blockiert")).status).toBe(200);
  expect((await revise(id, { placement: "backlog" })).status).toBe(200);
  const blockedFields = { ...planningFields, status: "Blockiert" };
  expect((await read(id)).item).toMatchObject({ ...blockedFields, placement: "backlog" });

  expect((await revise(id, { placement: "board" }, "other")).status).toBe(403);
  expect((await read(id)).item).toMatchObject({ ...blockedFields, placement: "backlog" });
  expect((await revise(id, { placement: "board" })).status).toBe(200);
  expect((await read(id)).item).toMatchObject({ ...blockedFields, placement: "board" });
}), 30_000);

test("an Owner can close a Sub-Issue without evidence but cannot close the Deliverable on its status alone", () => withPlanningCredentialDatabase(async fixture => {
  const { deliverableId, subIssueId, read, setStatus } = await completionScenario(fixture);
  const childClosed = await setStatus(subIssueId, "Erledigt");
  expect(childClosed.status).toBe(200);
  expect((await read(subIssueId, "target")).item.status).toBe("Erledigt");

  const before = await read(deliverableId, "timeline");
  const rejected = await setStatus(deliverableId, "Erledigt");
  const error = await rejected.json();
  expect.soft(rejected.status, error.error).toBe(409);
  expect.soft(error.error).toMatch(/Nachweis|Evidence-Link/i);
  expect((await read(deliverableId, "target")).item.status).toBe("In Arbeit");
  expect((await read(deliverableId, "timeline")).activity).toEqual(before.activity);
}), 30_000);

test("an Owner can close a Deliverable with a direct Sub-Issue pull request and reopen it after the link is removed", () => withPlanningCredentialDatabase(async fixture => {
  const { deliverableId, subIssueId, read, setStatus } = await completionScenario(fixture);
  await fixture.db.query(`insert into public.task_links (task_id, type, label, url, metadata)
    values ($1, 'github_pull_request', 'Synthetic merged pull request', $2,
      '{"repository":"example/project","number":42,"status":"merged"}'::jsonb)`, [subIssueId, pullRequestUrl]);

  expect((await setStatus(deliverableId, "Erledigt", "other")).status).toBe(403);
  expect((await read(deliverableId, "target")).item.status).toBe("In Arbeit");
  const closed = await setStatus(deliverableId, "Erledigt");
  const saved = await closed.json();
  expect(closed.status, saved.error).toBe(200);
  expect((await read(deliverableId, "target")).item.status).toBe("Erledigt");

  const completionRecords = async () => (await read(deliverableId, "timeline")).activity
    .filter(activity => activity.afterData?.completionEvidence);
  const completed = await completionRecords();
  expect(completed).toMatchObject([{
    afterData: { completionEvidence: { url: pullRequestUrl, sourceTaskId: subIssueId } },
    createdAt: expect.any(String),
  }]);

  await fixture.db.query("delete from public.task_links where task_id = $1 and url = $2", [subIssueId, pullRequestUrl]);
  expect(await completionRecords()).toEqual(completed);
  expect((await read(deliverableId, "target")).item.status).toBe("Erledigt");

  expect((await setStatus(deliverableId, "Offen", "other")).status).toBe(403);
  expect((await setStatus(deliverableId, "Offen")).status).toBe(200);
  expect((await read(deliverableId, "target")).item.status).toBe("Offen");
  const rejected = await setStatus(deliverableId, "Erledigt");
  expect(rejected.status).toBe(409);
  expect((await read(deliverableId, "target")).item.status).toBe("Offen");
  expect(await completionRecords()).toEqual(completed);
}), 30_000);
