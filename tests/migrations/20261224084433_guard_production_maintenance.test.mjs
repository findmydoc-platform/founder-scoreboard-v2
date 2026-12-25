import { resolve } from "node:path";
import { expect, it } from "vitest";
import { applyMigration, resetLocalDatabaseTo, withLocalDatabase } from "./helpers/migration-test-harness.mjs";

const migration = resolve("supabase/migrations/20261224084433_guard_production_maintenance.sql");

it("starts frozen and permits only operators to change the durable production gate", { timeout: 120000 }, async () => {
  await resetLocalDatabaseTo("20261224083818");
  await withLocalDatabase(async db => {
    await applyMigration(db, migration);
    const asRole = async (role, query) => {
      await db.query("begin");
      try {
        await db.query(`set local role ${role}`);
        return (await db.query(query)).rows;
      } finally {
        await db.query("rollback");
      }
    };
    const read = role => asRole(role, "select public.production_maintenance_active() as frozen");
    for (const role of ["anon", "authenticated", "service_role"]) {
      for (const statement of ["select * from", "insert into", "update", "delete from", "truncate"]) {
        const suffix = statement === "update" ? " set active=false" : statement === "insert into" ? " default values" : "";
        await expect(asRole(role, `${statement} workspace_private.production_maintenance${suffix}`)).rejects.toMatchObject({ code: "42501" });
      }
      if (role !== "service_role") await expect(read(role)).rejects.toMatchObject({ code: "42501" });
    }
    const rows = async () => (await db.query("select * from workspace_private.production_maintenance")).rows;
    expect(await rows()).toEqual([{ singleton: true, active: true }]);
    expect(await read("service_role")).toEqual([{ frozen: true }]);
    await expect(db.query("insert into workspace_private.production_maintenance default values")).rejects.toMatchObject({ code: "23505" });
    await expect(db.query("insert into workspace_private.production_maintenance(singleton) values(false)")).rejects.toMatchObject({ code: "23514" });
    await expect(db.query("update workspace_private.production_maintenance set active=null")).rejects.toMatchObject({ code: "23502" });
    await db.query("update workspace_private.production_maintenance set active=false where singleton");
    expect(await read("service_role")).toEqual([{ frozen: false }]);
    expect(await rows()).toEqual([{ singleton: true, active: false }]);
    await db.query("delete from workspace_private.production_maintenance where singleton");
    expect(await read("service_role")).toEqual([{ frozen: true }]);
    expect(await rows()).toEqual([]);
  });
});
