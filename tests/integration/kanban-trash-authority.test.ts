import { randomUUID } from "node:crypto";
import { expect, test } from "vitest";
import { asAuthenticated, captureDatabaseError, withIsolatedLocalDatabase } from "./helpers/local-database";

test("only Initiative proposals can be withdrawn, including through the service RPC", () =>
  withIsolatedLocalDatabase(async db => {
    const founder = randomUUID();
    const deputy = randomUUID();
    const viewer = randomUUID();
    await db.query("insert into auth.users(id) values ($1), ($2), ($3)", [founder, deputy, viewer]);
    await db.query(`insert into public.profiles(id,name,platform_role,auth_user_id) values
      ('author','Author','founder',$1),('lead','Deputy','deputy',$2),('reader','Reader','viewer',$3)`,
      [founder, deputy, viewer]);
    await db.query(`insert into public.projects(id,name) values ('findmydoc-founder-execution','Synthetic planning')
      on conflict (id) do nothing`);
    await db.query(`insert into public.tasks(id,project_id,title,task_type,status,priority,parent_task_id,
        approval_status,approval_revision,proposed_by,owner)
      values ('proposal','findmydoc-founder-execution','Proposal','initiative','Offen','P2',null,'proposed',1,'author','author'),
        ('work','findmydoc-founder-execution','Work','deliverable','Offen','P2','proposal','proposed',1,'author','author')`);

    const withdraw = (id: string, type: string, actor: string) => db.query(
      "select public.mutate_planning_trash_command_transaction('withdraw',$1,$2,1,$3,'Synthetic withdrawal') as result",
      [type, id, actor],
    );
    for (const user of [founder, deputy, viewer, randomUUID()]) {
      await asAuthenticated(db, user, async () => {
        expect(await captureDatabaseError(db, () => withdraw("proposal", "initiative", "author")))
          .toMatchObject({ code: "42501" });
      });
    }
    await db.query("set local role service_role");
    for (const actor of ["author", "lead"]) {
      expect(await captureDatabaseError(db, () => withdraw("work", "deliverable", actor)))
        .toMatchObject({ code: "P0003" });
    }
    for (const actor of ["reader", "unmapped"]) {
      expect(await captureDatabaseError(db, () => withdraw("proposal", "initiative", actor)))
        .toMatchObject({ code: "P0006" });
    }

    const prepared = (await db.query("select public.prepare_planning_trash_command('work','deliverable','author') as state")).rows[0].state;
    expect(prepared.task.id).toBe("work");
    for (const field of ["review_status", "score_final", "sprint_id", "approval_status", "approval_revision"]) {
      expect(prepared.task).not.toHaveProperty(field);
    }
    const result = (await withdraw("proposal", "initiative", "author")).rows[0].result;
    expect(result).toMatchObject({ rootType: "initiative", affectedTaskIds: ["proposal", "work"], trashRevision: 1 });
    expect((await db.query("select id,trash_root_id from public.tasks where id in ('proposal','work') order by id")).rows)
      .toEqual([{ id: "proposal", trash_root_id: "proposal" }, { id: "work", trash_root_id: "proposal" }]);

    const restore = (who: string, revision: number) => db.query(
      "select public.mutate_planning_trash_command_transaction('restore','initiative','proposal',$1,$2) as result",
      [revision, who],
    );
    expect(await captureDatabaseError(db, () => restore("author", 1))).toMatchObject({ code: "P0006" });
    expect(await captureDatabaseError(db, () => restore("lead", 2))).toMatchObject({ code: "P0001" });
    const restored = (await restore("lead", 1)).rows[0].result;
    expect(restored.item).toMatchObject({ id: "proposal", trashed_at: null, approval_status: "proposed", proposed_by: "lead" });
    expect((await db.query("select id,placement,parent_task_id,trashed_at from public.tasks where id='work'")).rows[0])
      .toEqual({ id: "work", placement: "backlog", parent_task_id: "proposal", trashed_at: null });
  }));
