import pg from "pg";
import { localSupabaseStatus } from "./local-supabase-target.mjs";

// Reset and seed own a validated disposable stack. The application cannot change this row.
export async function openLocalWorkspace(expectedDatabase) {
  const local = await localSupabaseStatus();
  if (!expectedDatabase || local.DB_URL !== expectedDatabase) throw new Error("The local reset target changed.");
  const client = new pg.Client({ connectionString: local.DB_URL });
  await client.connect();
  try {
    await client.query("begin");
    const opened = await client.query(`
      update workspace_private.production_maintenance set active = false
      where singleton returning active
    `);
    const verified = await client.query("select public.production_maintenance_active() as active");
    if (opened.rowCount !== 1 || verified.rows[0]?.active !== false) {
      throw new Error("Unexpected local maintenance state.");
    }
    await client.query("commit");
  } finally {
    await client.end();
  }
}
