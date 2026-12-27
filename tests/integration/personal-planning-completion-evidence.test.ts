import { randomUUID } from "node:crypto";
import { NextRequest } from "next/server";
import { expect, it } from "vitest";
import { importTestModule } from "../helpers/vitest-module.mjs";
import { withPlanningCredentialDatabase } from "./helpers/planning-credential-database";

type Fixture = Parameters<Parameters<typeof withPlanningCredentialDatabase>[0]>[0];

async function withPersonalPlanningDatabase(run: (fixture: Fixture) => Promise<void>) {
  await withPlanningCredentialDatabase(async fixture => {
    try { await run(fixture); } finally {
      const profiles = Object.values(fixture.actors).map(actor => actor.profileId);
      await fixture.db.query("delete from public.planning_github_projection_outbox where actor_profile_id=any($1)", [profiles]);
      await fixture.db.query("delete from public.team_planning_item_update_requests where profile_id=any($1)", [profiles]);
      await fixture.db.query("delete from public.team_task_intake_tokens where profile_id=any($1)", [profiles]);
    }
  });
}

async function personalApi(fixture: Fixture, actor: "deputy" | "founder" | "other" = "deputy") {
  const tokens = await importTestModule("src/app/api/team/planning-items/v2/tokens/route.ts", { "server-only": {} });
  const updates = await importTestModule("src/app/api/team/planning-items/v2/items/[id]/route.ts", { "server-only": {} });
  const previews = await importTestModule("src/app/api/team/planning-items/v2/items/[id]/preview/route.ts", { "server-only": {} });
  const context = await importTestModule("src/app/api/team/planning-items/v2/context/route.ts", { "server-only": {} });
  const issued = await tokens.POST(fixture.request(actor, "/api/team/planning-items/v2/tokens", "POST", {
    label: "Synthetic completion evidence", allowUpdates: true, allowGitHubSync: true,
  }));
  expect(issued.status).toBe(200);
  const credential = await issued.json();
  if (typeof credential.token !== "string") throw new Error("Expected a personal Planning credential");
  const request = (path: string, method: string, body?: unknown, idempotencyKey?: string) => new NextRequest(`http://localhost:3000${path}`, {
    method,
    headers: { authorization: `Bearer ${credential.token}`, "content-type": "application/json", ...(idempotencyKey ? { "idempotency-key": idempotencyKey } : {}) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const preview = (id: string, body: unknown) => previews.POST(request(`/api/team/planning-items/v2/items/${id}/preview`, "POST", body), { params: Promise.resolve({ id }) });
  return {
    tokenId: credential.tokenRecord.id as string,
    preview,
    save: (id: string, body: unknown, key = randomUUID()) => updates.PATCH(request(`/api/team/planning-items/v2/items/${id}`, "PATCH", body, key), { params: Promise.resolve({ id }) }),
    async read(id: string) {
      const response = await context.GET(request("/api/team/planning-items/v2/context", "GET"));
      expect(response.status).toBe(200);
      const body = await response.json();
      const item = body.context.items.find((candidate: { id: string }) => candidate.id === id);
      if (!item) throw new Error("Expected the synthetic Deliverable in Planning context");
      const inspected = await preview(id, { expectedUpdatedAt: item.updatedAt, status: item.status });
      expect(inspected.status).toBe(200);
      return (await inspected.json()).currentItem;
    },
    async createTask(suffix: string) {
      const id = `${fixture.prefix}-${suffix}`;
      await fixture.db.query(`insert into public.tasks
        (id,project_id,title,task_type,status,priority,placement,approval_status,owner,assignee)
        values($1,'findmydoc-founder-execution','Synthetic cost plan','deliverable','Offen','P2','backlog','proposed',$2,$2)`,
      [id, fixture.actors.founder.profileId]);
      return id;
    },
  };
}

it("personal preview and update retain ordered manual links and reject concurrent overwrites", async () => {
  await withPersonalPlanningDatabase(async fixture => {
    const api = await personalApi(fixture, "founder");
    const id = await api.createTask("completion-manual-links");
    const before = await api.read(id);
    const first = ["https://example.test/first", "https://example.test/second"];
    const saved = await api.save(id, { expectedUpdatedAt: before.updatedAt, evidenceLinks: first });
    expect(saved.status).toBe(200);
    expect((await saved.json()).item).toMatchObject({ evidenceLinks: first });
    const current = await api.read(id);
    const next = ["https://example.test/third", ...first];
    const append = { expectedUpdatedAt: current.updatedAt, evidenceLink: next[0], placement: "board", status: "In Arbeit" };
    const preview = await api.preview(id, append);
    expect(preview.status).toBe(200);
    expect((await preview.json()).resultingItem).toMatchObject({ evidenceLinks: next, placement: "board", status: "In Arbeit" });
    const appended = await api.save(id, append);
    expect(appended.status).toBe(200);
    expect((await appended.json()).item).toMatchObject({ evidenceLinks: next, placement: "board", status: "In Arbeit" });
    const stale = { expectedUpdatedAt: current.updatedAt, evidenceLinks: ["https://example.test/stale"] };
    expect((await api.preview(id, stale)).status).toBe(409);
    expect((await api.save(id, stale)).status).toBe(409);
    const actual = await api.read(id);
    expect(actual.evidenceLinks).toEqual(next);
    for (const patch of [
      { evidenceLink: null },
      { evidenceLinks: [], evidenceLink: next[0] },
      { evidenceLinks: ["javascript:alert(1)"] },
      { placement: "backlog", evidenceExceptionNote: "Legacy exception" },
      { placement: "backlog", status: "Review" },
    ]) {
      const attempt = { expectedUpdatedAt: actual.updatedAt, ...patch };
      expect((await api.preview(id, attempt)).status).toBe(400);
      expect((await api.save(id, attempt)).status).toBe(400);
    }
    expect(await api.read(id)).toEqual(actual);
  });
}, 60_000);

it("clearing the final manual link and closing fails atomically", async () => {
  await withPersonalPlanningDatabase(async fixture => {
    const api = await personalApi(fixture, "founder");
    const id = await api.createTask("completion-rollback");
    const initial = await api.read(id);
    expect((await api.save(id, { expectedUpdatedAt: initial.updatedAt, evidenceLinks: ["https://example.test/retained"] })).status).toBe(200);
    const before = await api.read(id);
    const patch = { expectedUpdatedAt: before.updatedAt, evidenceLinks: [], status: "Erledigt", placement: "board" };
    for (const result of [await api.preview(id, patch), await api.save(id, patch)]) {
      expect(result.status).toBe(409);
      expect(await result.json()).toMatchObject({ code: "COMPLETION_EVIDENCE_REQUIRED" });
    }
    expect(await api.read(id)).toEqual(before);
    const rejected = await fixture.rpc("update_team_planning_item_with_projection_transaction", {
      p_token_id: api.tokenId, p_profile_id: fixture.actors.founder.profileId, p_item_type: "deliverable", p_item_id: id,
      p_expected_updated_at: before.updatedAt, p_idempotency_key: randomUUID(), p_request_hash: "b".repeat(64),
      p_patch: { evidence_links: [], status: "Erledigt", placement: "board" }, p_changed_fields: ["evidenceLinks", "status", "placement"],
    });
    expect(await rejected.json()).toMatchObject({ code: "P0017" });
    expect(await api.read(id)).toEqual(before);
  });
}, 60_000);

it("a direct Sub-Issue pull request qualifies, and replay checks current revision and ownership", async () => {
  await withPersonalPlanningDatabase(async fixture => {
    const api = await personalApi(fixture, "founder");
    const other = await personalApi(fixture, "other");
    const lead = await personalApi(fixture);
    const id = await api.createTask("completion-child-proof");
    const childId = `${id}-child`;
    await fixture.db.query(`insert into public.tasks(id,project_id,title,task_type,status,priority,parent_task_id,owner,assignee)
      values($1,'findmydoc-founder-execution','Synthetic Sub-Issue','sub_issue','Offen','P2',$2,$3,$3)`,
    [childId, id, fixture.actors.founder.profileId]);
    const before = await api.read(id);
    const patch = { expectedUpdatedAt: before.updatedAt, placement: "board", status: "Erledigt" };
    expect((await other.preview(id, patch)).status).toBe(403);
    expect((await other.save(id, patch)).status).toBe(403);
    expect((await api.preview(id, patch)).status).toBe(409);
    await fixture.db.query(`insert into public.task_links(task_id,type,label,url,metadata)
      values($1,'github_pull_request','Synthetic merged PR','https://github.com/example/project/pull/42',
        '{"repository":"example/project","number":42,"status":"merged"}'::jsonb)`, [childId]);
    const key = randomUUID();
    const close = await api.save(id, patch, key);
    expect(close.status).toBe(200);
    const closed = (await close.json()).item;
    expect(closed).toMatchObject({ status: "Erledigt", placement: "board", evidenceLinks: [] });
    const replay = await api.save(id, patch, key);
    expect(replay.status).toBe(200);
    expect(await replay.json()).toMatchObject({ replayed: true, item: closed });
    expect((await api.save(id, { ...patch, placement: "backlog" }, key)).status).toBe(409);
    expect((await api.save(id, { expectedUpdatedAt: closed.updatedAt, status: "Offen", placement: "backlog" })).status).toBe(409);
    const reopened = await api.save(id, { expectedUpdatedAt: closed.updatedAt, status: "Offen" });
    expect(reopened.status).toBe(200);
    expect((await api.save(id, patch, key)).status).toBe(409);
    const open = (await reopened.json()).item;
    await fixture.db.query("delete from public.task_links where task_id=$1 and type='github_pull_request'", [childId]);
    expect((await api.save(id, { expectedUpdatedAt: open.updatedAt, status: "Erledigt" })).status).toBe(409);
    const moved = await lead.save(id, { expectedUpdatedAt: open.updatedAt, ownerId: fixture.actors.other.profileId });
    expect(moved.status).toBe(200);
    const reassigned = (await moved.json()).item;
    expect((await api.save(id, { expectedUpdatedAt: reassigned.updatedAt, placement: "backlog" })).status).toBe(403);
    expect((await other.save(id, { expectedUpdatedAt: reassigned.updatedAt, placement: "backlog" })).status).toBe(200);
  });
}, 60_000);

it("personal transaction keeps one projection per replay and exposes neither RPC to user credentials", async () => {
  await withPersonalPlanningDatabase(async fixture => {
    const api = await personalApi(fixture);
    const id = await api.createTask("completion-projection");
    const before = await api.read(id);
    const key = randomUUID();
    const evidence = "https://example.test/projected";
    const patch = {
      p_token_id: api.tokenId, p_profile_id: fixture.actors.deputy.profileId, p_item_type: "deliverable", p_item_id: id,
      p_expected_updated_at: before.updatedAt, p_idempotency_key: key, p_request_hash: "a".repeat(64),
      p_patch: { evidence_links: [evidence], placement: "board", status: "Erledigt" },
      p_changed_fields: ["evidenceLinks", "placement", "status"], p_projection_command: { createIfMissing: true },
    };
    const operation = "update_team_planning_item_with_projection_transaction";
    for (const [actor, status] of [["anonymous", 401], ["founder", 403]] as const) {
      expect((await fixture.rpc(operation, patch, actor)).status).toBe(status);
      expect((await fixture.rpc("preview_planning_delivery_evidence", { p_task_id: id, p_patch: {} }, actor)).status).toBe(status);
    }
    const first = await fixture.rpc(operation, patch);
    expect(first.status).toBe(200);
    const committed = await first.json();
    expect(committed.item).toMatchObject({ status: "Erledigt", placement: "board", evidence_links: [evidence] });
    expect(committed.projectionOperationId).toBe(`team-update:${api.tokenId}:${key}`);
    const replay = await fixture.rpc(operation, { ...patch, p_patch: {}, p_changed_fields: [] });
    expect(replay.status).toBe(200);
    expect(await replay.json()).toMatchObject({ replayed: true, projectionOperationId: committed.projectionOperationId });
    expect((await fixture.db.query("select count(*)::int as count from public.planning_github_projection_outbox where task_id=$1", [id])).rows).toEqual([{ count: 1 }]);
    expect((await fixture.db.query("select count(*)::int as count from public.audit_log where entity_id=$1 and action='planning_item.completed'", [id])).rows).toEqual([{ count: 1 }]);
  });
}, 60_000);
