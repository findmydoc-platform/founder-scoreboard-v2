import { randomUUID } from "node:crypto";
import { resolve } from "node:path";
import { expect, it } from "vitest";
import { applyMigration, resetLocalDatabaseTo, withLocalDatabase } from "./helpers/migration-test-harness.mjs";

const migration = resolve("supabase/migrations/20261224065612_retain_kanban_creation_evidence.sql");
const projectId = "findmydoc-founder-execution";

it("updates only matching version-one prompt seeds and creates delivery tasks with their ordered evidence", { timeout: 120000 }, async () => {
  await resetLocalDatabaseTo("20261224063838");
  await withLocalDatabase(async db => {
    const readPrompts = async () => Object.fromEntries((await db.query("select kind, text, version from public.planning_prompt_templates")).rows
      .map(({ kind, ...prompt }) => [kind, prompt]));
    const originals = await readPrompts();
    const published = { text: `${originals.sub_issue.text}\n\nErgänze die interne Ansprechperson.`, version: 3 };
    await db.query("update public.planning_prompt_templates set text = $1, version = $2 where kind = 'sub_issue'", [published.text, published.version]);
    await applyMigration(db, migration);

    const updated = await readPrompts();
    expect(updated).toEqual({
      ...originals,
      deliverable: {
        text: "Verwende eine passende, nicht abgelehnte Initiative, wenn der Zusammenhang belegt ist. Ein Deliverable kann auch ohne Initiative im Backlog beginnen.\n\nBeschreibe im Problem Statement den aktuellen Zustand, das konkrete Problem und warum es jetzt relevant ist. Formuliere im Intended Outcome das überprüfbare Ergebnis. Nenne unter Scope & Constraints die verbindlichen Randbedingungen. Definiere unter Acceptance Criteria prüfbare Bedingungen, die die zuständige Person beeinflussen kann. Nutze das freie Beschreibungsfeld für zusätzlichen Kontext und vorhandene Quellen.\n\nÜberlasse die Arbeitsschritte und das Prüfverfahren der zuständigen Person, soweit keine belegte Vorgabe sie festlegt. Übernimm bekannte Nachweis-Links separat und erfinde keine Nachweise.",
        version: 2,
      },
      sub_issue: published,
    });

    const customized = { text: `${originals.deliverable.text}\n`, version: 1 };
    await db.query("update public.planning_prompt_templates set text = $1, version = $2 where kind = 'deliverable'", [customized.text, customized.version]);
    await db.query("update public.planning_prompt_templates set text = $1, version = 1 where kind = 'sub_issue'", [originals.sub_issue.text]);
    await applyMigration(db, migration);
    expect(await readPrompts()).toEqual({
      ...originals,
      deliverable: customized,
      sub_issue: {
        text: "Ordne das Sub-Issue einem bestehenden offenen Deliverable zu. Gib dem Arbeitsschritt einen konkreten Titel. Ergänze freien Kontext, eine Problembeschreibung, ein erwartetes Ergebnis, verbindliche Grenzen und Abnahmekriterien, soweit sie für den einzelnen Schritt hilfreich sind.\n\nÜbernimm bekannte Nachweis-Links separat. Sub-Issues können ohne Nachweis abgeschlossen werden.",
        version: 2,
      },
    });

    const uid = randomUUID();
    const token = randomUUID();
    const key = randomUUID();
    await db.query("insert into auth.users(id) values ($1)", [uid]);
    await db.query("insert into public.profiles(id,name,platform_role,auth_user_id) values ('creator','Creator','founder',$1)", [uid]);
    await db.query("insert into public.projects(id,name) values ($1,'FounderOps')", [projectId]);
    await db.query(`insert into public.team_task_intake_tokens(id,profile_id,label,token_hash,token_hint,expires_at,scopes)
      values ($1,'creator','Synthetic create token',$2,'fixture',now()+interval '1 day',array['read:planning-context','write:planning-items:create'])`, [token, "e".repeat(64)]);

    const evidence = ["https://example.test/second", "https://example.test/first"];
    const direct = (id, fields = {}) => db.query(`select public.create_planning_task_transaction($1,p_actor_profile_id=>'creator') as result`, [{
      id, creation_request_id: id, project_id: projectId, title: "Synthetic Browser Deliverable", task_type: "deliverable", owner: "creator", ...fields,
    }]);
    const batch = async (items, hash = "a".repeat(64)) => (await db.query(`select public.create_team_planning_items_with_projection_transaction(
      $1,'creator',$2,$3,$4::jsonb) as result`, [token, key, hash, JSON.stringify(items)])).rows[0].result;
    const firstItem = { clientId: "fixture-one", itemType: "deliverable", title: "Synthetic personal Deliverable", evidenceLinks: evidence };

    for (const role of ["anon", "authenticated"]) {
      await db.query(`set role ${role}`);
      try {
        await expect(direct("denied")).rejects.toMatchObject({ code: "42501" });
        await expect(batch([firstItem])).rejects.toMatchObject({ code: "42501" });
      } finally {
        await db.query("reset role");
      }
    }

    await db.query("set role service_role");
    try {
      const browser = (await direct("browser", { evidence_links: evidence })).rows[0].result;
      expect(browser).toMatchObject({ replayed: false, task: { evidence_links: evidence, evidence_link: evidence[0] } });
      await expect(direct("browser", { evidence_links: [evidence[0], "https://example.test/different"] })).rejects.toMatchObject({ code: "P0003" });
      await expect(direct("scalar", { evidence_link: evidence[0] })).rejects.toMatchObject({ code: "22023" });
      const browserReplay = (await direct("browser", { evidence_links: evidence })).rows[0].result;
      expect(browserReplay).toMatchObject({ replayed: true, task: browser.task });
      for (const badFields of [{ evidenceLinks: null }, { evidenceLinks: ["https://"] }, { evidenceLinks: [evidence[0], evidence[0].toUpperCase()] }, { evidenceRequired: false }]) {
        await expect(batch([firstItem, { ...firstItem, title: "Synthetic invalid batch item", ...badFields }])).rejects.toMatchObject({ code: "22023" });
      }
    } finally {
      await db.query("reset role");
    }
    expect((await db.query("select id from public.tasks where project_id=$1 order by id", [projectId])).rows).toEqual([{ id: "browser" }]);
    expect((await db.query("select * from public.team_task_intake_batches where token_id=$1", [token])).rowCount).toBe(0);

    const created = await batch([firstItem]);
    expect(created).toMatchObject({ replayed: false, items: [{ item: { evidence_links: evidence, evidence_link: evidence[0] } }] });
    await expect(batch([firstItem])).resolves.toEqual({ ...created, replayed: true });
    await expect(batch([{ ...firstItem, evidenceLinks: [...evidence].reverse() }], "b".repeat(64))).rejects.toMatchObject({ code: "P0003" });
    const links = async id => (await db.query("select url, position from public.task_links where task_id=$1 and type='evidence' order by position", [id])).rows;
    for (const id of ["browser", created.items[0].item.id]) {
      expect(await links(id)).toEqual(evidence.map((url, position) => ({ url, position })));
    }
  });
});
