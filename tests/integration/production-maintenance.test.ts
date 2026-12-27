import { expect, test } from "vitest";
import { captureDatabaseError, withIsolatedLocalDatabase } from "./helpers/local-database";

test("only operators change maintenance and a missing gate keeps the workspace closed", () =>
  withIsolatedLocalDatabase(async db => {
    const read = async () => {
      await db.query("set local role service_role");
      const result = await db.query("select public.production_maintenance_active() as frozen");
      await db.query("reset role");
      return result.rows[0].frozen;
    };
    for (const role of ["anon", "authenticated", "service_role"]) {
      await db.query(`set local role ${role}`);
      for (const statement of [
        "select * from workspace_private.production_maintenance",
        "insert into workspace_private.production_maintenance default values",
        "update workspace_private.production_maintenance set active=false",
        "delete from workspace_private.production_maintenance",
        "truncate workspace_private.production_maintenance",
        ...(role === "service_role" ? [] : ["select public.production_maintenance_active()"]),
      ]) {
        expect(await captureDatabaseError(db, () => db.query(statement)), role).toMatchObject({ code: "42501" });
      }
      await db.query("reset role");
    }
    for (const [statement, code] of [
      ["insert into workspace_private.production_maintenance default values", "23505"],
      ["insert into workspace_private.production_maintenance(singleton) values(false)", "23514"],
      ["update workspace_private.production_maintenance set active=null", "23502"],
    ]) {
      expect(await captureDatabaseError(db, () => db.query(statement))).toMatchObject({ code });
    }
    await db.query("update workspace_private.production_maintenance set active=true where singleton");
    expect(await read()).toBe(true);
    await db.query("update workspace_private.production_maintenance set active=false where singleton");
    expect(await read()).toBe(false);
    await db.query("delete from workspace_private.production_maintenance where singleton");
    expect(await read()).toBe(true);
  }));
