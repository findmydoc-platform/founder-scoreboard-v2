import { openLocalWorkspace } from "../../scripts/lib/local-maintenance.mjs";
import { localSupabaseStatus } from "../../scripts/lib/local-supabase-target.mjs";
import {
  isLocalSupabaseRunning,
  resetCurrentLocalDatabase,
  runLocalSupabase,
} from "./local-supabase";

export default async function setupIntegrationEnvironment() {
  const wasRunning = await isLocalSupabaseRunning();
  if (!wasRunning) await runLocalSupabase(["start", "--yes"]);
  const target = await localSupabaseStatus();
  await resetCurrentLocalDatabase();
  await openLocalWorkspace(target.DB_URL);

  return async () => {
    if (!wasRunning) await runLocalSupabase(["stop", "--yes"]);
  };
}
