import { randomUUID } from "node:crypto";
import { NextRequest } from "next/server";
import { expect, it } from "vitest";
import { importTestModule } from "../helpers/vitest-module.mjs";
import { withPlanningCredentialDatabase } from "./helpers/planning-credential-database";

it("the personal Planning API creates open backlog Deliverables and Sub-Issues with all evidence", () => withPlanningCredentialDatabase(async fixture => {
  const tokens = await importTestModule("src/app/api/team/planning-items/v2/tokens/route.ts", { "server-only": {} });
  const create = await importTestModule("src/app/api/team/planning-items/v2/items/route.ts", { "server-only": {} });
  const preview = await importTestModule("src/app/api/team/planning-items/v2/items/preview/route.ts", { "server-only": {} });
  const context = await importTestModule("src/app/api/team/planning-items/v2/context/route.ts", { "server-only": {} });
  const api = "/api/team/planning-items/v2";
  const ownerId = fixture.actors.founder.profileId;
  const issued = await tokens.POST(fixture.request("founder", `${api}/tokens`, "POST", { label: "Synthetic create contract" }));
  expect(issued.status).toBe(200);
  const credential = await issued.json();
  if (typeof credential.token !== "string") throw new Error("Expected a personal Planning credential");
  const call = (path: string, method: string, body?: unknown, key?: string) => new NextRequest(`https://founderops.example.test${api}${path}`, {
    method,
    headers: { authorization: `Bearer ${credential.token}`, "content-type": "application/json", ...(key ? { "idempotency-key": key } : {}) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });

  try {
    await fixture.db.query("update public.tasks set approval_status='proposed' where id=$1", [fixture.initiativeId]);
    const brief = {
      title: "Synthetic Deliverable for a pending Initiative",
      description: "Free text with [supporting notes](https://example.test/notes).",
      problemStatement: "The current process omits supporting files.",
      intendedOutcome: "The owner can find every source.",
      scopeConstraints: "Synthetic workspace only.",
      acceptanceCriteria: "Every link is available in its stored order.",
      fixedDate: "2027-01-15",
      evidenceLinks: ["https://example.test/second", "https://example.test/first"],
    };
    const payload = { items: [
      { itemType: "deliverable", parentTaskId: fixture.initiativeId, ...brief },
      { itemType: "deliverable", title: "Synthetic independent Deliverable" },
    ] };
    const previews = await preview.POST(call("/items/preview", "POST", payload));
    expect(previews.status).toBe(200);
    expect(await previews.json()).toMatchObject({ ok: true, valid: true, items: [
      { itemType: "deliverable", ownerId, parentTaskId: fixture.initiativeId, placement: "backlog", status: "Offen", ...brief },
      { itemType: "deliverable", ownerId, parentTaskId: "", placement: "backlog", status: "Offen", evidenceLinks: [] },
    ] });
    const key = randomUUID();
    for (const obsolete of [{ approveNow: false }, { hours: 0 }, { definitionOfDone: "" }, { evidenceRequired: null }, { sprintId: "" }]) {
      const stale = { items: [payload.items[0], { ...payload.items[1], ...obsolete }] };
      expect((await preview.POST(call("/items/preview", "POST", stale))).status).toBe(400);
      expect((await create.POST(call("/items", "POST", stale, key))).status).toBe(400);
    }
    expect((await fixture.db.query("select id from public.tasks where title=any($1) and owner=$2", [payload.items.map(item => item.title), ownerId])).rows).toEqual([]);
    const response = await create.POST(call("/items", "POST", payload, key));
    const body = await response.json();
    expect(response.status, body.error).toBe(200);
    const [parent, independent] = body.items.map((entry: { item: Record<string, unknown> }) => entry.item);
    expect(parent).toMatchObject({ ...brief, ownerId, parentTaskId: fixture.initiativeId, placement: "backlog", status: "Offen", evidenceLink: brief.evidenceLinks[0] });
    expect(independent).toMatchObject({ ownerId, parentTaskId: "", placement: "backlog", status: "Offen", evidenceLinks: [] });
    for (const field of ["approvalStatus", "hours", "definitionOfDone", "evidenceRequired", "sprintId", "evidence_required", "estimate_hours"]) {
      expect(parent).not.toHaveProperty(field);
    }
    const replay = await create.POST(call("/items", "POST", payload, key));
    expect(replay.status).toBe(200);
    expect(await replay.json()).toMatchObject({ replayed: true, items: body.items });

    const childPayload = { items: [{ itemType: "sub_issue", title: "Synthetic implementation step", parentTaskId: parent.id, evidenceLinks: ["https://example.test/child"] }] };
    const childResponse = await create.POST(call("/items", "POST", childPayload, randomUUID()));
    const childBody = await childResponse.json();
    expect(childResponse.status, childBody.error).toBe(200);
    const child = childBody.items[0].item;
    expect(child).toMatchObject({ itemType: "sub_issue", parentTaskId: parent.id, status: "Offen", ownerId, evidenceLinks: childPayload.items[0].evidenceLinks });
    expect(child).not.toHaveProperty("placement");

    const read = await context.GET(call("/context", "GET"));
    expect(read.status).toBe(200);
    const current = (await read.json()).context;
    expect(current).not.toHaveProperty("sprints");
    expect(current.tasks.find((item: { id: string }) => item.id === parent.id)).toMatchObject({ ...brief, placement: "backlog", evidenceLink: brief.evidenceLinks[0] });
    expect(current.tasks.find((item: { id: string }) => item.id === child.id)).toMatchObject({ parentTaskId: parent.id, evidenceLinks: childPayload.items[0].evidenceLinks });
  } finally {
    await fixture.db.query("delete from public.team_task_intake_batches where token_id=$1", [credential.tokenRecord.id]);
    await fixture.db.query("delete from public.team_task_intake_tokens where id=$1", [credential.tokenRecord.id]);
  }
}), 60_000);
