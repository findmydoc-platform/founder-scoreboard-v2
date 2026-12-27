import { NextRequest } from "next/server";
import { expect, it, vi } from "vitest";
import { importTestModule } from "../helpers/vitest-module.mjs";
import { withPlanningCredentialDatabase } from "./helpers/planning-credential-database";

type Fixture = Parameters<Parameters<typeof withPlanningCredentialDatabase>[0]>[0];

async function withDigest(run: (fixture: Fixture, post: (limit: number, dryRun?: boolean) => Promise<Response>) => Promise<void>) {
  await withPlanningCredentialDatabase(async fixture => {
    const { POST } = await importTestModule("src/app/api/notifications/generate-digest/route.ts", { "server-only": {} });
    vi.stubEnv("FOUNDEROPS_DELIVERY_SECRET", "synthetic-digest");
    const post = (limit: number, dryRun = false) => POST(new NextRequest("http://localhost:3000/api/notifications/generate-digest", {
      method: "POST",
      headers: { "content-type": "application/json", "x-founderops-delivery-secret": "synthetic-digest" },
      body: JSON.stringify({ limit, dryRun }),
    }));
    try {
      await run(fixture, post);
    } finally {
      vi.useRealTimers();
      await fixture.db.query("delete from public.notification_events where entity_id like $1 or (entity_type='founder_event' and entity_id in (select id::text from public.founder_events where title like $1))", [fixture.prefix + "%"]);
      await fixture.db.query("delete from public.founder_events where title like $1", [fixture.prefix + "%"]);
    }
  });
}

async function result(response: Response) {
  const body = await response.json();
  expect(response.status, body.error).toBe(200);
  return body;
}

async function addEvent({ db, prefix, actors }: Fixture, recipients = [actors.founder.profileId, actors.other.profileId]) {
  const inserted = await db.query(`insert into public.founder_events
    (title,starts_at,reminder_days_before,audience_mode,participant_profile_ids)
    values ($1,now()+interval '36 hours',3,'selected',$2) returning id`, [prefix, recipients]);
  const id = inserted.rows[0].id;
  return {
    id,
    async state() {
      const row = await db.query(`select reminder_generated_at is not null as complete,
        array(select recipient_profile_id from public.notification_events where entity_type='founder_event'
          and entity_id=$1::text order by id) as recipients from public.founder_events where id=$1::bigint`, [id]);
      return row.rows[0];
    },
  };
}

it("skips a known prefix and duplicate blockers without spending the fresh-item limit, including previews", () =>
  withDigest(async ({ db, prefix, actors }, post) => {
    const task = prefix + "-due";
    const second = prefix + "-later";
    const owner = actors.founder.profileId;
    await db.query(`insert into public.tasks (id,project_id,title,task_type,status,priority,owner,fixed_date)
      values ($1,'findmydoc-founder-execution',$1,'deliverable','Offen','P2',$3,'2020-01-10'),
             ($2,'findmydoc-founder-execution',$2,'deliverable','Offen','P2',$3,null)`, [task, second, owner]);
    await db.query(`insert into public.task_blockers(task_id,profile_id,reason,status,created_at)
      values ($1,$3,'Newest','open','2026-03-03'), ($1,$3,'Older','open','2026-03-02'), ($2,$3,'Other','open','2026-03-01')`,
    [task, second, owner]);
    expect(await result(await post(1))).toMatchObject({ checked: 4, considered: 1, created: 1, skippedDedupe: 0 });
    const preview = await result(await post(2, true));
    expect(preview).toMatchObject({ checked: 4, considered: 4, created: 0, skippedDedupe: 2 });
    expect(preview.candidates.map((item: { entityId: string }) => item.entityId)).toEqual([task, second]);
    expect(await result(await post(1))).toMatchObject({ checked: 4, considered: 2, created: 1, skippedDedupe: 1 });
    expect(await result(await post(1))).toMatchObject({ checked: 4, considered: 4, created: 1, skippedDedupe: 3 });
    expect(await result(await post(1))).toMatchObject({ checked: 4, considered: 4, created: 0, skippedDedupe: 4 });
    expect((await db.query("select body from public.notification_events where entity_id=$1 and type='task.blocker_reported'", [task])).rows)
      .toEqual([{ body: "Newest" }]);
  }), 60_000);

it("finishes an event only after the last recipient, across midnight, then reopens it for a changed schedule", () =>
  withDigest(async (fixture, post) => {
    const { db, actors } = fixture;
    const event = await addEvent(fixture);
    const first = actors.founder.profileId;
    const second = actors.other.profileId;
    const preview = await result(await post(1, true));
    expect(preview).toMatchObject({ considered: 1, checked: 2, created: 0 });
    expect(await event.state()).toEqual({ complete: false, recipients: [] });
    expect(await result(await post(1))).toMatchObject({ considered: 1, created: 1 });
    expect(await event.state()).toEqual({ complete: false, recipients: [first] });
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(Date.now() + 86_400_000));
    const next = await result(await post(1));
    expect(next.dateKey).not.toBe(preview.dateKey);
    expect(next).toMatchObject({ considered: 2, skippedDedupe: 1, created: 1 });
    expect(await event.state()).toEqual({ complete: true, recipients: [first, second] });
    await db.query("update public.founder_events set description='Editorial change' where id=$1", [event.id]);
    expect((await result(await post(2))).created).toBe(0);
    await db.query("update public.founder_events set starts_at=starts_at+interval '1 hour' where id=$1", [event.id]);
    expect((await result(await post(2))).created).toBe(2);
    expect(await event.state()).toEqual({ complete: true, recipients: [first, second, first, second] });
  }), 60_000);

it("serializes concurrent runs and only charges each recipient once", () =>
  withDigest(async (fixture, post) => {
    const { founder, other } = fixture.actors;
    const event = await addEvent(fixture, [founder.profileId, founder.profileId, other.profileId]);
    const responses = await Promise.all([post(1), post(1), post(1)]);
    const counts = await Promise.all(responses.map(result));
    expect(counts.map(row => row.created).sort()).toEqual([0, 1, 1]);
    expect(await event.state()).toEqual({ complete: true, recipients: [founder.profileId, other.profileId] });
  }), 60_000);

it("rejects a stale audience, rolls back a failed completion and admits no browser caller directly", () =>
  withDigest(async (fixture, post) => {
    const { db, actors } = fixture;
    const event = await addEvent(fixture);
    const entries = [{
      type: "event.upcoming", entity_type: "founder_event", entity_id: event.id,
      title: "Synthetic reminder", body: "Synthetic body", reminder_revision: 1,
    }];
    const input = { p_entries: entries, p_limit: 2, p_dry_run: false };
    for (const actor of ["anonymous", "unmapped", "ceo", "founder", "deputy", "administrator", "viewer"] as const) {
      expect((await fixture.rpc("generate_notification_digest", input, actor)).status).toBeGreaterThanOrEqual(400);
    }
    await db.query("update public.founder_events set participant_profile_ids=$2, reminder_revision=99 where id=$1",
      [event.id, [actors.ceo.profileId]]);
    expect((await result(await fixture.rpc("generate_notification_digest", input))).created).toBe(0);
    expect(await event.state()).toEqual({ complete: false, recipients: [] });

    // Fail the last write in the transaction, after a pending outbox row would exist.
    await db.query(`alter table public.founder_events add constraint synthetic_reminder_failure
      check (id <> ${Number(event.id)} or reminder_generated_at is null)`);
    try {
      expect((await post(2)).status).toBe(500);
      expect(await event.state()).toEqual({ complete: false, recipients: [] });
    } finally {
      await db.query("alter table public.founder_events drop constraint synthetic_reminder_failure");
    }
    const preview = await result(await post(2, true));
    expect(preview.candidates[0].dedupeKey).toBe(`event.upcoming:founder_event:${event.id}:revision:2:${actors.ceo.profileId}`);
    expect((await result(await post(2))).created).toBe(1);
    expect(await event.state()).toEqual({ complete: true, recipients: [actors.ceo.profileId] });
  }), 60_000);

it("uses the current non-viewer team, keeps the Berlin daily key, and bounds the caller's limit", () =>
  withDigest(async (fixture, post) => {
    const { db, actors, prefix } = fixture;
    const event = await addEvent(fixture);
    await db.query("update public.founder_events set audience_mode='all',participant_profile_ids='{}' where id=$1", [event.id]);
    const team = (await db.query("select id from public.profiles where platform_role <> 'viewer' order by id limit 100"))
      .rows.map(row => row.id);
    expect(team).not.toContain(actors.viewer.profileId);
    expect((await result(await post(500))).created).toBe(team.length);
    expect(await event.state()).toEqual({ complete: true, recipients: team });

    await db.query(`insert into public.tasks (id,project_id,title,task_type,status,priority,owner,fixed_date)
      select $1||n::text,'findmydoc-founder-execution','Deadline','deliverable','Offen','P2',$2,'2020-01-01'
      from generate_series(1,201) n`, [prefix, actors.founder.profileId]);
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-27T22:59:59Z"));
    const first = await result(await post(500));
    expect(first).toMatchObject({ dateKey: "2026-12-27", checked: 200, considered: 50, created: 50 });
    expect(await result(await post(1))).toMatchObject({ checked: 200, considered: 51, created: 1, skippedDedupe: 50 });
    vi.setSystemTime(new Date("2026-12-27T23:00:00Z"));
    expect(await result(await post(1))).toMatchObject({ dateKey: "2026-12-28", considered: 1, created: 1, skippedDedupe: 0 });
  }), 60_000);
