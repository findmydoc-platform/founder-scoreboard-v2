import { createHash, randomUUID } from "node:crypto";
import { NextRequest } from "next/server";
import { expect, it } from "vitest";
import { defaultGitHubRepository } from "../../src/lib/github-repositories";
import { importTestModule } from "../helpers/vitest-module.mjs";
import { withPlanningCredentialDatabase } from "./helpers/planning-credential-database";

const api = "/api/team/planning-items/v2";
const digest = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");

// Pre-cutover v3 preview after removing UI diagnostics. Order is part of the stored digest.
const original = [{
  clientId: "planning-items-create-1", itemType: "deliverable", title: "Original contract",
  description: "", parentTaskId: "", ownerId: "", status: "Offen", approvalStatus: "proposed",
  problemStatement: "", intendedOutcome: "", scopeConstraints: "", acceptanceCriteria: "",
  evidenceRequired: "", definitionOfDone: "", githubRepo: defaultGitHubRepository,
  scoreRelevant: false, priority: "P2", workstream: "", hours: 0,
}];

it("replays pre-cutover v3 creation and v2/v3 revisions through the personal API after a Board move", async () => {
  await withPlanningCredentialDatabase(async fixture => {
    const { db, actors, initiativeId } = fixture;
    const profileId = actors.ceo.profileId;
    const { createTeamPlanningItemsToken } = await importTestModule("src/lib/credentials/internal/planning-items/issuance.ts", { "server-only": {} });
    const create = await importTestModule("src/app/api/team/planning-items/v2/items/route.ts", { "server-only": {} });
    const update = await importTestModule("src/app/api/team/planning-items/v2/items/[id]/route.ts", { "server-only": {} });
    const credential = createTeamPlanningItemsToken();
    const tokenId = randomUUID();
    await db.query(`insert into public.team_task_intake_tokens
      (id,profile_id,label,token_hash,token_hint,scopes,expires_at)
      values ($1,$2,'Synthetic receipt continuity',$3,$4,
        array['read:planning-context','write:planning-items:create','write:planning-items:update'],now()+interval '1 day')`,
    [tokenId, profileId, credential.tokenHash, credential.tokenHint]);
    const call = (path: string, method: string, key: string, payload: unknown) => new NextRequest(`https://founderops.example.test${api}${path}`, {
      method,
      headers: { authorization: `Bearer ${credential.token}`, "content-type": "application/json", "idempotency-key": key },
      body: JSON.stringify(payload),
    });
    try {
      const createKey = randomUUID(), parentKey = randomUUID(), editKey = randomUUID();
      const itemId = `${fixture.prefix}-receipted`;
      await db.query(`insert into public.tasks(id,project_id,title,task_type,priority,approval_status,created_by,
        status,placement,parent_task_id) values ($1,'findmydoc-founder-execution','Original contract',
        'deliverable','P2','approved',$2,'In Arbeit','board',$3)`, [itemId, profileId, initiativeId]);

      // Persist the historical wire format separately from the live card, including its obsolete fields.
      const first = {
        id: itemId, project_id: "findmydoc-founder-execution", task_type: "deliverable", title: "Original contract",
        created_by: profileId, priority: "P2", approval_status: "proposed", estimate_hours: 0, sprint_id: null,
        parent_task_id: null, status: "Offen", updated_at: "2026-02-01T10:00:00.000Z",
      };
      const batchId = randomUUID();
      await db.query(`insert into public.team_task_intake_batches
        (id,token_id,profile_id,idempotency_key,request_hash,task_ids,response_tasks,contract_version)
        values ($1,$2,$3,$4,$5,array[$6]::text[],$7,3)`,
      [batchId, tokenId, profileId, createKey, digest(original), itemId, JSON.stringify([{ itemType: "deliverable", item: first }])]);
      const move = { expectedUpdatedAt: first.updated_at, parentTaskId: initiativeId };
      const moved = { ...first, parent_task_id: initiativeId, updated_at: "2026-02-02T10:00:00+00:00" };
      const edit = { expectedUpdatedAt: moved.updated_at, status: "In Arbeit" };
      const edited = { ...moved, status: edit.status, updated_at: "2026-02-03T10:00:00+00:00" };
      const response = { replayed: false, itemType: "deliverable", systemEffects: [] };
      await db.query(`insert into public.team_planning_item_update_requests
        (token_id, profile_id, item_type, item_id, expected_updated_at, idempotency_key, request_hash, response, contract_version)
        values ($1,$2,'deliverable',$3,$4,$5,$6,$7,2), ($1,$2,'deliverable',$3,$8,$9,$10,$11,3)`,
      [tokenId, profileId, itemId, move.expectedUpdatedAt, parentKey,
        digest({ itemId, expectedRevision: first.updated_at, parentId: initiativeId, requestedField: "parentTaskId" }),
        { ...response, commandKind: "changeParent", item: moved, changedFields: ["parentTaskId"] },
        edit.expectedUpdatedAt, editKey, digest({ expectedUpdatedAt: edit.expectedUpdatedAt, itemId, itemType: "deliverable", patch: edit }),
        { ...response, item: edited, changedFields: ["status"] }]);

      const receipts = async () => (await db.query(`select contract_version, request_hash, response_tasks as snapshot
          from public.team_task_intake_batches where token_id=$1
        union all select contract_version, request_hash, response
          from public.team_planning_item_update_requests where token_id=$1 order by 1,2`, [tokenId])).rows;
      const before = await receipts();
      expect(before.map(row => row.contract_version)).toEqual([2, 3, 3]);
      const save = (key: string, body: unknown) => update.PATCH(call(`/items/${itemId}`, "PATCH", key, body), { params: Promise.resolve({ id: itemId }) });
      const submit = (item: unknown) => create.POST(call("/items", "POST", createKey, { items: [item] }));
      const input = { itemType: "deliverable", title: "Original contract" };
      const task = async () => (await db.query("select placement,updated_at::text from public.active_tasks where id=$1", [itemId])).rows[0];
      const current = await task();
      expect(current.placement).toBe("board");
      const parkKey = randomUUID();
      const park = { expectedUpdatedAt: current.updated_at, placement: "backlog", evidenceLinks: ["https://example.test/today"] };
      const parked = await save(parkKey, park);
      expect(parked.status).toBe(200);
      const currentReceipt = await parked.json();
      expect(currentReceipt).toMatchObject({ replayed: false, item: { id: itemId, placement: "backlog", evidenceLinks: park.evidenceLinks } });
      const currentReplay = await save(parkKey, park);
      expect(currentReplay.status).toBe(200);
      expect(await currentReplay.json()).toMatchObject({ replayed: true, item: currentReceipt.item });
      const afterMove = await task();
      expect(afterMove.placement).toBe("backlog");
      const effects = async () => (await db.query(`select
        (select count(*) from public.tasks where id=$1) as tasks,
        (select count(*) from public.audit_log where entity_id=$1) as audit,
        (select count(*) from public.task_activity where task_id=$1) as activity,
        (select count(*) from public.planning_github_projection_outbox where task_id=$1) as projections`, [itemId])).rows[0];
      const priorEffects = await effects();

      const retry = await submit(input);
      expect.soft(retry.status).toBe(200);
      const batchResult = await retry.json();
      expect.soft(batchResult).toMatchObject({ replayed: true, batchId,
        items: [{ item: { id: itemId, updatedAt: first.updated_at, placement: "backlog", status: "Offen" } }] });
      expect((await submit({ ...input, title: "Different" })).status).toBe(409);
      expect((await submit({ ...input, evidenceLinks: ["https://example.test/other"] })).status).toBe(409);
      expect((await submit({ ...input, evidenceLinks: [] })).status).toBe(409);
      expect((await submit({ ...input, ownerId: profileId })).status).toBe(409);
      expect((await submit({ ...input, hours: 0 })).status).toBe(400);

      for (const [key, body, snapshot, placement] of [
        [parentKey, move, moved, "backlog"], [editKey, edit, edited, "board"],
      ] as const) {
        const response = await save(key, body);
        expect.soft(response.status).toBe(200);
        const result = await response.json();
        expect.soft(result).toMatchObject({ replayed: true, item: {
          id: itemId, placement, status: snapshot.status, updatedAt: snapshot.updated_at, evidenceLinks: [],
        } });
        for (const field of ["sprintId", "approvalStatus", "hours", "definitionOfDone", "evidenceRequired", "reviewStatus", "scorePoints"]) {
          expect(result.item || {}).not.toHaveProperty(field);
          expect(batchResult.items?.[0].item || {}).not.toHaveProperty(field);
        }
      }
      expect((await save(editKey, { ...edit, status: "Blockiert" })).status).toBe(409);
      expect((await task())).toEqual(afterMove);
      expect(await effects()).toEqual(priorEffects);
      expect((await receipts()).filter(row => before.some(saved => saved.request_hash === row.request_hash))).toEqual(before);
      const changed = await save(randomUUID(), { expectedUpdatedAt: afterMove.updated_at, placement: "board" });
      expect(changed.status).toBe(200);
      expect((await save(parkKey, park)).status).toBe(409);
      await db.query("update public.profiles set platform_role='founder' where id=$1", [profileId]);
      expect((await save(parentKey, move)).status).toBe(403);
      await db.query("update public.team_task_intake_tokens set revoked_at=now() where id=$1", [tokenId]);
      expect((await save(editKey, edit)).status).toBe(401);
      expect((await submit(input)).status).toBe(401);
    } finally {
      await db.query("delete from public.team_task_intake_batches where token_id=$1", [tokenId]);
      await db.query("delete from public.team_planning_item_update_requests where token_id=$1", [tokenId]);
      await db.query("delete from public.team_task_intake_tokens where id=$1", [tokenId]);
    }
  });
}, 30_000);
