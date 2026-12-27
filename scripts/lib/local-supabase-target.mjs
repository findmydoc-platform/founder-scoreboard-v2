import { execFile } from "node:child_process";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);
const targetFields = new Set([".project_id", "api.port", "db.port"]);
const loopbackHosts = new Set(["localhost", "127.0.0.1", "[::1]"]);

function rejectTarget() {
  throw new Error("Expected the configured local Supabase target.");
}

/** Validate the current project's CLI result before a caller connects. */
export function validateLocalSupabaseTarget(status, configuration, expectedDatabase) {
  const fields = new Map();
  let section = "";
  for (const raw of configuration.split(/\r?\n/)) {
    const line = raw.replace(/\s+#.*$/, "").trim();
    const heading = /^\[([^\]]+)\]$/.exec(line);
    if (heading) {
      section = heading[1];
      continue;
    }
    const field = /^(project_id|port)\s*=\s*(.+)$/.exec(line);
    if (!field) continue;
    const key = `${section}.${field[1]}`;
    if (!targetFields.has(key)) continue;
    if (fields.has(key)) rejectTarget();
    fields.set(key, field[2]);
  }
  const apiPort = fields.get("api.port");
  const databasePort = fields.get("db.port");
  if (!/^"[^"\r\n]+"$/.test(fields.get(".project_id") || "")
    || ![apiPort, databasePort].every((port) => /^\d+$/.test(port || "") && Number(port) > 0 && Number(port) <= 65535)) {
    rejectTarget();
  }

  let api;
  let database;
  try {
    api = new URL(status.API_URL);
    database = new URL(status.DB_URL);
  } catch {
    rejectTarget();
  }
  if (!loopbackHosts.has(api.hostname) || !loopbackHosts.has(database.hostname)
    || !["http:", "https:"].includes(api.protocol) || !["postgres:", "postgresql:"].includes(database.protocol)
    || api.port !== apiPort || database.port !== databasePort) {
    rejectTarget();
  }

  // node-postgres treats query parameters as connection overrides and fills missing fields from the environment.
  if (database.search || database.hash || !database.username || !database.password || database.pathname.length < 2) {
    rejectTarget();
  }
  if (expectedDatabase !== undefined && expectedDatabase !== status.DB_URL) rejectTarget();
  return status;
}

/** Scope status and configuration to the same checkout. */
export async function localSupabaseStatus(root = process.cwd()) {
  const configuration = await readFile(resolve(root, "supabase/config.toml"), "utf8");
  let status;
  try {
    const cli = resolve(root, "node_modules/.bin/supabase");
    const { stdout } = await execFileAsync(cli, ["status", "-o", "json"], { cwd: root });
    status = JSON.parse(stdout);
  } catch {
    throw new Error("Could not read local Supabase status from `supabase status -o json`.");
  }
  return validateLocalSupabaseTarget(status, configuration, process.env.DISPOSABLE_DB_URL);
}
