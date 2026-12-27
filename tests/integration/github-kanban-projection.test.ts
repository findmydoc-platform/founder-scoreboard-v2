import { randomInt, randomUUID } from "node:crypto";
import { NextRequest } from "next/server";
import { expect, test, vi } from "vitest";
import { importTestModule } from "../helpers/vitest-module.mjs";
import { syntheticGitHubProjection } from "./helpers/github-projection";
import { withPlanningCredentialDatabase } from "./helpers/planning-credential-database";

const repository = "findmydoc-platform/management";

test.each(["async", "wait"] as const)("personal %s projection returns the actual CAS result and replays without another provider mutation", mode => withPlanningCredentialDatabase(async fixture => {
  const taskId = `${fixture.prefix}-project-${mode}`;
  const actor = fixture.actors.founder.profileId;
  const number = randomInt(1_000_000_000, 2_000_000_000);
  const url = `https://github.com/${repository}/issues/${number}`;
  const { providerWrites, handle } = syntheticGitHubProjection(taskId, repository, number);
  const databaseOrigin = new URL(fixture.local.API_URL).origin;
  const after: Array<() => Promise<void>> = [];
  let lostResponse = false;
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const request = new Request(input, init);
    const target = new URL(request.url);
    if (target.origin === databaseOrigin && target.pathname.endsWith("/rpc/finalize_claimed_github_issue_sync_v1") && mode === "async" && !lostResponse) {
      const response = await handle(request);
      if (response.ok) {
        lostResponse = true;
        await response.arrayBuffer();
        throw new Error("Synthetic lost CAS response after commit");
      }
      return response;
    }
    return handle(request);
  });
  const next = await import("next/server");
  const mocks = { "server-only": {}, "next/server": { ...next, after: (callback: () => Promise<void>) => after.push(callback) } };
  const updates = await importTestModule("src/app/api/team/planning-items/v2/items/[id]/route.ts", mocks);
  const tokens = await importTestModule("src/app/api/team/planning-items/v2/tokens/route.ts", mocks);
  const project = (await fixture.db.query("select github_project_owner,github_project_number from public.projects where id='findmydoc-founder-execution'")).rows[0];
  await fixture.db.query("update public.projects set github_project_owner='findmydoc-platform',github_project_number=21 where id='findmydoc-founder-execution'");
  try {
    const issued = await tokens.POST(fixture.request("founder", "/api/team/planning-items/v2/tokens", "POST", {
      label: "Synthetic GitHub projection", allowUpdates: true, allowGitHubSync: true,
    }));
    expect(issued.status).toBe(200);
    const credential = await issued.json();
    expect(typeof credential.token).toBe("string");
    const before = (await fixture.db.query(`insert into public.tasks
      (id,project_id,title,task_type,status,priority,placement,owner,assignee,github_repo,github_issue_number,github_issue_url)
      values ($1,'findmydoc-founder-execution','Synthetic projection','deliverable','Offen','P2','backlog',$2,$2,$3,$4,$5)
      returning to_jsonb(updated_at) as revision`, [taskId, actor, repository, number, url])).rows[0].revision;
    const key = randomUUID();
    const patch = { expectedUpdatedAt: before, placement: "board", status: "In Arbeit", githubSync: { createIfMissing: false }, githubSyncMode: mode };
    const save = (body: unknown, idempotencyKey = key) => updates.PATCH(new NextRequest(`http://localhost:3000/api/team/planning-items/v2/items/${taskId}`, {
      method: "PATCH", body: JSON.stringify(body), headers: {
        "content-type": "application/json", authorization: `Bearer ${credential.token}`, "idempotency-key": idempotencyKey,
      },
    }), { params: Promise.resolve({ id: taskId }) });
    const first = await save(patch);
    const accepted = await first.json();
    expect(first.status, accepted.error).toBe(200);
    expect(accepted).toMatchObject({ replayed: false, item: { status: "In Arbeit", placement: "board" }, githubSync: { status: mode === "async" ? "accepted" : "synced" } });
    if (mode === "async") {
      expect(after).toHaveLength(1);
      expect(providerWrites).toEqual([]);
      expect(await (await save(patch)).json()).toMatchObject({ replayed: true, githubSync: { status: "accepted" } });
      expect(after).toHaveLength(1);
      await after.shift()!();
      expect(lostResponse).toBe(true);
    }
    const replay = await save(patch);
    const replayed = await replay.json();
    expect(replay.status).toBe(200);
    expect(replayed).toMatchObject({ replayed: true, projectionOperationId: accepted.projectionOperationId,
      githubSync: { status: "synced", issue: { repository, number, url } },
    });
    expect(Object.keys(replayed.githubSync).sort()).toEqual(["code", "issue", "status", "warnings"]);
    expect(replayed).not.toHaveProperty("projectionTaskRevision");
    expect(providerWrites).toEqual(["issue", "status"]);
    expect((await fixture.db.query("select status,result from public.planning_github_projection_outbox where task_id=$1", [taskId])).rows).toEqual([
      { status: "completed", result: replayed.githubSync },
    ]);
    const afterProjection = (await fixture.db.query("select to_jsonb(updated_at) as revision from public.tasks where id=$1", [taskId])).rows[0].revision;
    expect(afterProjection).not.toBe(replayed.item.updatedAt);
    expect((await save({ expectedUpdatedAt: afterProjection, title: "Updated after projection" }, randomUUID())).status).toBe(200);
    expect((await save(patch)).status).toBe(409);
  } finally {
    await fixture.db.query("delete from public.planning_github_projection_outbox where task_id=$1", [taskId]);
    await fixture.db.query("delete from public.team_planning_item_update_requests where profile_id=$1", [actor]);
    await fixture.db.query("delete from public.team_task_intake_tokens where profile_id=$1", [actor]);
    await fixture.db.query("update public.projects set github_project_owner=$1,github_project_number=$2 where id='findmydoc-founder-execution'", [project.github_project_owner, project.github_project_number]);
  }
}), 60_000);
