import { expect, it } from "vitest";
import { captureDatabaseError, withIsolatedLocalDatabase } from "./helpers/local-database";

it("accepts direct active Sub-Issue evidence for parent completion without copying links", async () => {
  await withIsolatedLocalDatabase(async (client) => {
    await client.query("select set_config('app.planning_hierarchy_backfill', 'true', true)");
    await client.query(`insert into public.projects (id, name) values ('findmydoc-founder-execution', 'Evidence project') on conflict (id) do nothing`);
    await client.query(`with synthetic as (insert into auth.users(id) values (gen_random_uuid()) returning id)
      insert into public.profiles (id, name, platform_role, auth_user_id) select 'evidence-actor','Evidence actor','ceo',id from synthetic`);
    await client.query(`insert into public.tasks
      (id, project_id, title, task_type, status, priority, parent_task_id)
      values
      ('evidence-parent', 'findmydoc-founder-execution', 'Parent', 'deliverable', 'Offen', 'P2', null),
      ('evidence-child', 'findmydoc-founder-execution', 'Child', 'sub_issue', 'Offen', 'P2', 'evidence-parent'),
      ('evidence-other', 'findmydoc-founder-execution', 'Other', 'deliverable', 'Offen', 'P2', null),
      ('evidence-unrelated', 'findmydoc-founder-execution', 'Unrelated', 'sub_issue', 'Offen', 'P2', 'evidence-other')`);
    await client.query(`insert into public.tasks
      (id, project_id, title, task_type, status, priority, parent_task_id, sort_order)
      select 'evidence-extra-' || index, 'findmydoc-founder-execution', 'Empty child ' || index, 'sub_issue',
        'Offen', 'P2', 'evidence-parent', index from generate_series(1, 200) as index`);
    await client.query(`update public.tasks set sort_order = 201 where id = 'evidence-child'`);
    const complete = () => client.query(`select public.update_browser_planning_task_transaction_v2('evidence-parent',
      (select updated_at from public.tasks where id='evidence-parent'), '{"status":"Erledigt","placement":"board"}'::jsonb,
      false,null,false,null,'{}','[]','evidence-actor') as result`);
    const evidencePresent = async () => (await client.query(
      "select (public.preview_planning_delivery_evidence('evidence-parent')->>'hasEvidence')::boolean as present",
    )).rows[0].present;

    await client.query(`insert into public.task_links (task_id, type, label, url)
      values ('evidence-unrelated', 'evidence', 'Unrelated proof', 'https://example.com/unrelated')`);
    expect(await evidencePresent()).toBe(false);
    expect(await captureDatabaseError(client, complete)).toMatchObject({ code: "P0017" });
    await client.query(`insert into public.task_links (task_id, type, label, url, metadata)
      values ('evidence-child', 'github_pull_request', 'Form PR', 'https://github.com/example/web/pull/42', '{}'::jsonb)`);
    expect(await evidencePresent()).toBe(false);
    await client.query(`update public.task_links
      set metadata = '{"repository":"example/web","number":42,"status":"merged"}'::jsonb
      where task_id = 'evidence-child'`);
    expect(await evidencePresent()).toBe(true);
    await client.query("savepoint completed");
    const result = await complete();
    expect(result.rows[0].result.task.status).toBe("Erledigt");
    const parent = await client.query(`select evidence_link, review_evidence_exception_note
      from public.tasks where id = 'evidence-parent'`);
    expect(parent.rows).toEqual([{ evidence_link: null, review_evidence_exception_note: null }]);
    const parentLinks = await client.query("select id from public.task_links where task_id = 'evidence-parent'");
    expect(parentLinks.rowCount).toBe(0);

    await client.query("rollback to savepoint completed");
    await client.query(`update public.tasks set parent_task_id = 'evidence-other' where id = 'evidence-child'`);
    expect(await evidencePresent()).toBe(false);
    await client.query(`update public.tasks set parent_task_id = 'evidence-parent' where id = 'evidence-child'`);
    await client.query(`delete from public.task_links where task_id = 'evidence-child'`);
    await client.query(`update public.tasks set evidence_link = 'https://example.com/legacy' where id = 'evidence-child'`);
    expect(await evidencePresent()).toBe(true);
    await client.query(`update public.tasks set evidence_link = null where id = 'evidence-child'`);
    await client.query(`insert into public.task_links (task_id, type, label, url)
      values ('evidence-child', 'evidence', 'Test report', 'https://example.com/report')`);
    expect(await evidencePresent()).toBe(true);
    await client.query("select set_config('founderops.trash_lifecycle_write', 'on', true)");
    await client.query(`update public.tasks set trashed_at = now(), trashed_by = 'evidence-actor',
      trash_reason = 'Withdrawn work', trash_cause = 'withdrawn', purge_after = now() + interval '90 days',
      trash_root_type = 'deliverable', trash_root_id = 'evidence-parent', trash_revision = 1
      where id = 'evidence-child'`);
    await client.query("select set_config('founderops.trash_lifecycle_write', 'off', true)");
    expect(await evidencePresent()).toBe(false);
    expect(await captureDatabaseError(client, complete)).toMatchObject({ code: "P0017" });
    await client.query(`update public.tasks set review_evidence_exception_note = 'Accepted in meeting',
      review_evidence_exception_confirmed_at = now()
      where id = 'evidence-parent'`);
    const exception = await client.query(`select review_evidence_exception_note,
      review_evidence_exception_confirmed_at is not null as confirmed from public.tasks where id = 'evidence-parent'`);
    expect(exception.rows).toEqual([{ review_evidence_exception_note: "Accepted in meeting", confirmed: true }]);
    expect(await evidencePresent()).toBe(false);
    expect(await captureDatabaseError(client, complete)).toMatchObject({ code: "P0017" });
    const privileges = await client.query(`select
      has_function_privilege('service_role', 'public.has_valid_planning_review_evidence(text)', 'EXECUTE') as service,
      has_function_privilege('service_role', 'public.preview_planning_delivery_evidence(text,jsonb)', 'EXECUTE') as admitted,
      has_function_privilege('authenticated', 'public.preview_planning_delivery_evidence(text,jsonb)', 'EXECUTE') as user_preview,
      has_function_privilege('anon', 'public.preview_planning_delivery_evidence(text,jsonb)', 'EXECUTE') as anonymous_preview,
      has_function_privilege('authenticated', 'public.has_valid_planning_review_evidence(text)', 'EXECUTE') as authenticated,
      has_function_privilege('anon', 'public.has_valid_planning_review_evidence(text)', 'EXECUTE') as anonymous`);
    expect(privileges.rows).toEqual([{ service: false, authenticated: false, anonymous: false, admitted: true, user_preview: false, anonymous_preview: false }]);
  });
}, 30_000);
