import { createPublicKey, verify } from "node:crypto";

const sha256 = /^[a-f0-9]{64}$/;
const hour = 60 * 60 * 1000;

function requireEvidence(condition, check) {
  if (!condition) throw new Error(`Refusing production recovery evidence: ${check}.`);
}

function time(value) {
  requireEvidence(typeof value === "string" && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/.test(value)
    && Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === value.replace("Z", ".000Z"), "invalid UTC timestamp");
  return Date.parse(value);
}

function requirePassed(record, fields) {
  for (const field of fields) requireEvidence(record[field] === true, `missing or failed ${field} check`);
}

export function productionProject(connection, env) {
  const match = /^https:\/\/([a-z0-9]{20})\.supabase\.co\/?$/.exec(env.NEXT_PUBLIC_SUPABASE_URL);
  requireEvidence(match && connection.database === "postgres" && connection.user === `postgres.${match[1]}`, "database and app project differ");
  return match[1];
}

function approvedManifest(raw, env) {
  try {
    const key = createPublicKey({
      key: Buffer.from(env.PRODUCTION_RECOVERY_PUBLIC_KEY, "base64"), type: "spki", format: "der",
    });
    const signature = Buffer.from(env.PRODUCTION_RECOVERY_SIGNATURE, "base64");
    return key.asymmetricKeyType === "ed25519"
      && key.export({ type: "spki", format: "der" }).toString("base64") === env.PRODUCTION_RECOVERY_PUBLIC_KEY
      && signature.toString("base64") === env.PRODUCTION_RECOVERY_SIGNATURE
      && verify(null, Buffer.from(raw, "utf8"), key, signature);
  } catch {
    return false;
  }
}

export function verifyProductionRecovery({ env, project, ledger, migrations, now, approvedLedger }) {
  const raw = env.PRODUCTION_RECOVERY_MANIFEST;
  requireEvidence(typeof raw === "string" && raw.length > 0, "missing operator manifest");
  requireEvidence(approvedManifest(raw, env), "independent operator signature missing or invalid");
  let evidence;
  try {
    evidence = JSON.parse(raw);
  } catch {
    throw new Error("Refusing production recovery evidence: invalid manifest JSON.");
  }
  requireEvidence(evidence?.version === 1 && evidence.projectRef === project, "invalid version or target project");
  requireEvidence(evidence.releaseSha === env.GITHUB_SHA && /^[a-f0-9]{40}$/.test(env.GITHUB_SHA)
    && evidence.runId === env.GITHUB_RUN_ID && /^[1-9]\d*$/.test(env.GITHUB_RUN_ID)
    && evidence.attempt === env.GITHUB_RUN_ATTEMPT && /^[1-9]\d*$/.test(env.GITHUB_RUN_ATTEMPT), "release or attempt differs");
  const source = evidence.ledger;
  requireEvidence(Array.isArray(source) && source.length > 0 && source.length < migrations.length
    && source.every((value, index) => migrations.some(({ version }) => version === value) && (!index || value > source[index - 1]))
    && (evidence.intent === "apply" || evidence.intent === "resume"), "invalid ledger or intent");
  if (approvedLedger) requireEvidence(JSON.stringify(approvedLedger) === JSON.stringify(source), "approved ledger differs");
  if (ledger) {
    const expected = evidence.intent === "resume" ? migrations.map(({ version }) => version) : source;
    requireEvidence(JSON.stringify(expected) === JSON.stringify(ledger), "live ledger differs");
  }
  const applied = new Set(source);
  const pending = migrations.filter(({ version }) => !applied.has(version));
  requireEvidence(Array.isArray(evidence.pending) && evidence.pending.length === pending.length
    && pending.every(({ file, sha256: hash }, i) => evidence.pending[i]?.file === file && evidence.pending[i]?.sha256 === hash),
    "pending SQL differs");

  const { freeze, snapshot, restore } = evidence;
  requireEvidence(freeze && snapshot && restore, "missing freeze, snapshot or restore result");
  const started = time(freeze.startedAt);
  const captured = time(snapshot.capturedAt);
  const restored = time(restore.verifiedAt);
  const checked = time(freeze.checkedAt);
  const expires = time(freeze.expiresAt);
  requireEvidence(started < captured && captured < restored && restored <= checked && checked <= now
    && now < expires && expires - started <= 8 * hour && now - checked <= hour, "stale or inconsistent maintenance window");
  requirePassed(freeze, [
    "legacyRuntime", "browser", "apiAndSkill", "jobs", "inFlightDrained", "directDatabase",
    "dataApi", "serviceWriters", "githubPaused", "googlePaused", "journalOnly",
  ]);
  requireEvidence(typeof snapshot.id === "string" && /^[a-zA-Z0-9_.-]{1,128}$/.test(snapshot.id)
    && restore.snapshotId === snapshot.id && restore.archiveSha256 === snapshot.sha256
    && [snapshot.sha256, snapshot.storageSha256, snapshot.githubProjectSha256, restore.reportSha256]
      .every((digest) => typeof digest === "string" && sha256.test(digest)), "unbound archive or verification report");
  requirePassed(restore, [
    "isolated", "decrypted", "roles", "schema", "policies", "sequences", "rowCounts", "dataChecksums",
    "authBindings", "encryptedConnections", "privateTables", "ledger", "storage", "githubProject", "noDiscrepancies",
  ]);
}
