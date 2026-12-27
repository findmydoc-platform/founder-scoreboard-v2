import { expect, it } from "vitest";
import { applyMigration, resetLocalDatabaseTo, withLocalDatabase } from "./helpers/migration-test-harness.mjs";

it("keeps historical completions closed and restricts digest generation to the server", async () => {
  await resetLocalDatabaseTo("20261227145707");
  await withLocalDatabase(async db => {
    const before = await db.query(`insert into public.founder_events(title, starts_at, reminder_generated_at)
      values ('Already generated',now()+interval '1 hour',now()), ('Not yet generated',now()+interval '2 hours',null)
      returning id,title,starts_at,reminder_generated_at`);
    await applyMigration(db, "supabase/migrations/20261227150114_count_new_digest_recipients_atomically.sql");
    const after = await db.query(`select id,title,starts_at,reminder_generated_at,reminder_revision::int
      from public.founder_events order by id`);
    expect(after.rows).toEqual(before.rows.map(row => ({ ...row, reminder_revision: 1 })));
    const execute = await db.query(`select role,has_function_privilege(role,
      'public.generate_notification_digest(jsonb,integer,boolean)','EXECUTE') as allowed
      from unnest(array['anon','authenticated','service_role']) role`);
    expect(execute.rows).toEqual([
      { role: "anon", allowed: false }, { role: "authenticated", allowed: false }, { role: "service_role", allowed: true },
    ]);
    const result = await db.query(`update public.founder_events set reminder_generated_at=null,
      reminder_revision=28, title='New label' where id=$1 returning reminder_generated_at,reminder_revision::int`, [before.rows[0].id]);
    expect(result.rows).toEqual([{ reminder_generated_at: before.rows[0].reminder_generated_at, reminder_revision: 1 }]);
  });
}, 120_000);
