import { createHash, generateKeyPairSync, sign } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { runProductionRelease } from "../../scripts/lib/production-release.mjs";

const baseline = "20260827064853";
const legacy = "20261122143658";
const guard = "20261224084433";
const applied = [baseline, legacy];
const migration = (version: string) => ({
  version, file: `${version}_change.sql`, sql: "select 1;\n",
  sha256: createHash("sha256").update("select 1;\n").digest("hex"),
});
const migrations = [...applied, guard].map(migration);
const versions = migrations.map(({ version }) => version);

const env = {
  GITHUB_SHA: "a".repeat(40),
  GITHUB_RUN_ID: "100",
  GITHUB_RUN_ATTEMPT: "1",
  NEXT_PUBLIC_SUPABASE_URL: "https://abcdefghijklmnopqrst.supabase.co",
};
const connection = { user: "postgres.abcdefghijklmnopqrst", database: "postgres" };
const evidence = {
  version: 1,
  intent: "apply",
  projectRef: "abcdefghijklmnopqrst",
  releaseSha: env.GITHUB_SHA,
  runId: "100",
  attempt: "1",
  ledger: applied,
  pending: [{ file: migrations[2].file, sha256: migrations[2].sha256 }],
  freeze: {
    startedAt: "2026-12-24T05:00:00Z", checkedAt: "2026-12-24T07:15:00Z", expiresAt: "2026-12-24T09:00:00Z",
    legacyRuntime: true, browser: true, apiAndSkill: true, jobs: true, inFlightDrained: true,
    directDatabase: true, dataApi: true, serviceWriters: true, githubPaused: true, googlePaused: true,
    journalOnly: true,
  },
  snapshot: {
    id: "archive-1", capturedAt: "2026-12-24T05:15:00Z",
    sha256: "1".repeat(64), storageSha256: "2".repeat(64), githubProjectSha256: "3".repeat(64),
  },
  restore: {
    snapshotId: "archive-1", archiveSha256: "1".repeat(64), reportSha256: "4".repeat(64),
    verifiedAt: "2026-12-24T07:00:00Z",
    isolated: true, decrypted: true, roles: true, schema: true, policies: true, sequences: true,
    rowCounts: true, dataChecksums: true, authBindings: true, encryptedConnections: true,
    privateTables: true, ledger: true, storage: true, githubProject: true, noDiscrepancies: true,
  },
};

const operator = generateKeyPairSync("ed25519");
function attest(receipt: unknown = evidence, reviewer = operator) {
  const json = JSON.stringify(receipt);
  return {
    ...env, PRODUCTION_RECOVERY_MANIFEST: json,
    PRODUCTION_RECOVERY_SIGNATURE: sign(null, Buffer.from(json), reviewer.privateKey).toString("base64"),
    PRODUCTION_RECOVERY_PUBLIC_KEY: operator.publicKey.export({ type: "spki", format: "der" }).toString("base64"),
  };
}

function deployment() {
  let ledger = applied;
  let maintenance: boolean | null = null;
  const writes: string[][] = [];
  const runCli = vi.fn(async (flags: string[]) => {
    if (flags.includes("--dry-run")) return migrations.filter(({ version }) => !ledger.includes(version)).map(({ file }) => file).join("\n");
    writes.push(flags);
    ledger = versions;
    maintenance = true;
    return "";
  });
  const readState = async () => ({ ledger, maintenance });
  return {
    writes, runCli, readState, migrations, plan: null, env, connection,
    now: () => Date.parse("2026-12-24T07:20:00Z"),
  };
}

describe("production deployment", () => {
  it("stops an ordinary push before applying SQL without recovery evidence", async () => {
    const target = deployment();
    await expect(runProductionRelease(target)).rejects.toThrow("recovery");
    expect(target.writes).toEqual([]);
  });

  it("applies a verified initial release once and keeps deliveries paused", async () => {
    const target = deployment();
    await expect(runProductionRelease({ ...target, env: attest() })).resolves.toBe("maintenance");
    expect(target.writes).toEqual([["--yes"]]);
  });

  it.each([
    ["untrusted operator", attest(evidence, generateKeyPairSync("ed25519"))],
    ["changed manifest bytes", { ...attest(), PRODUCTION_RECOVERY_MANIFEST: JSON.stringify(evidence) + " " }],
    ["missing operator key", { ...attest(), PRODUCTION_RECOVERY_PUBLIC_KEY: "" }],
    ["omitted signature", { ...attest(), PRODUCTION_RECOVERY_SIGNATURE: "" }],
    ["corrupt JSON", { ...attest(), PRODUCTION_RECOVERY_MANIFEST: "not-json" }],
    ["other database", attest({ ...evidence, projectRef: "abcdefghijklmnopqrsa" })],
    ["other checkout", attest({ ...evidence, releaseSha: "b".repeat(40) })],
    ["other attempt", attest({ ...evidence, attempt: "2" })],
    ["wrong starting state", attest({ ...evidence, ledger: [baseline] })],
    ["different SQL", attest({ ...evidence, pending: [] })],
    ["different snapshot ID", attest({ ...evidence, restore: { ...evidence.restore, snapshotId: "other" } })],
    ["different archive", attest({ ...evidence, restore: { ...evidence.restore, archiveSha256: "6".repeat(64) } })],
    ["incomplete comparison", attest({ ...evidence, restore: { ...evidence.restore, rowCounts: false } })],
    ["storage omitted", attest({ ...evidence, snapshot: { ...evidence.snapshot, storageSha256: undefined } })],
    ["project comparison omitted", attest({ ...evidence, restore: { ...evidence.restore, githubProject: undefined } })],
    ["direct access", attest({ ...evidence, freeze: { ...evidence.freeze, directDatabase: false } })],
    ["legacy runtime", attest({ ...evidence, freeze: { ...evidence.freeze, legacyRuntime: false } })],
    ["pending calls", attest({ ...evidence, freeze: { ...evidence.freeze, inFlightDrained: false } })],
    ["pre-freeze snapshot", attest({ ...evidence, snapshot: { ...evidence.snapshot, capturedAt: evidence.freeze.startedAt } })],
    ["expired window", attest({ ...evidence, freeze: { ...evidence.freeze, expiresAt: "2026-12-24T07:20:00Z" } })],
    ["stale snapshot", attest({ ...evidence, freeze: { ...evidence.freeze, startedAt: "2026-12-22T05:00:00Z" } })],
    ["future restore", attest({ ...evidence, restore: { ...evidence.restore, verifiedAt: "2026-12-24T08:00:00Z" } })],
  ])("blocks %s before the first production write", async (_, provided) => {
    const target = deployment();
    await expect(runProductionRelease({ ...target, env: provided })).rejects.toThrow("recovery");
    expect(target.writes).toEqual([]);
  });

  it("blocks an expired restore between dry run and apply", async () => {
    const target = deployment();
    const now = vi.fn().mockReturnValueOnce(target.now()).mockReturnValue(Date.parse(evidence.freeze.expiresAt));
    await expect(runProductionRelease({ ...target, env: attest(), now })).rejects.toThrow("maintenance window");
    expect(target.writes).toEqual([]);
  });

  it("checks restore evidence even for an explicitly approved out-of-order push", async () => {
    const target = deployment();
    const earlier = migration("20261224080000");
    const plan = { ledger: versions, pending: [{ file: earlier.file, sha256: earlier.sha256 }] };
    const approved = {
      ...target, runCli: async (flags: string[]) => flags.includes("--dry-run") ? earlier.file : target.runCli(flags),
      migrations: [migrations[0], migrations[1], earlier, migrations[2]], plan,
      readState: async () => ({ ledger: versions, maintenance: true }),
    };
    await expect(runProductionRelease(approved)).rejects.toThrow("recovery");
    expect(target.writes).toEqual([]);
    const receipt = attest({ ...evidence, ledger: versions, pending: plan.pending });
    const guarded = { ...approved, env: receipt, readState: vi.fn().mockResolvedValueOnce(await approved.readState())
      .mockResolvedValueOnce(await approved.readState()).mockResolvedValue({ ledger: versions, maintenance: false }) };
    await expect(runProductionRelease(guarded)).rejects.toThrow("maintenance");
    expect(target.writes).toEqual([]);
  });

  it("refuses a partial initial install and a missing post-apply fence", async () => {
    const target = deployment();
    const early = migration("20261224060000");
    const checkout = [migrations[0], migrations[1], early, migrations[2]];
    const ledger = [...applied, early.version];
    const partial = { ...target, migrations: checkout, env: attest({ ...evidence, ledger }), readState: async () => ({ ledger, maintenance: null }) };
    await expect(runProductionRelease(partial)).rejects.toThrow("maintenance");
    expect(target.writes).toEqual([]);
    const result = { ...target, env: attest(), readState: async () => ({ ...await target.readState(), maintenance: null }) };
    await expect(runProductionRelease(result)).rejects.toThrow("durable maintenance");
    expect(target.writes).toHaveLength(1);
  });

  it("keeps a failed release frozen on retries, even when every migration is already recorded", async () => {
    const target = deployment();
    await expect(runProductionRelease({ ...target, env: attest() })).resolves.toBe("maintenance");
    const retry = { ...env, GITHUB_RUN_ATTEMPT: "2" };
    await expect(runProductionRelease({ ...target, env: retry })).rejects.toThrow("recovery");
    await expect(runProductionRelease({ ...target, env: { ...attest(), ...retry } })).rejects.toThrow("attempt");
    await expect(runProductionRelease({ ...target, env: attest() })).rejects.toThrow("ledger");
    const refreshed = { ...evidence, intent: "resume", attempt: "2" };
    const resumed = { ...target, env: { ...attest(refreshed), ...retry } };
    await expect(runProductionRelease(resumed)).resolves.toBe("maintenance");
    expect(target.writes).toHaveLength(1);
  });

  it("permits automatic delivery only for a healthy app-only deployment", async () => {
    const target = deployment();
    const healthy = { ...target, readState: async () => ({ ledger: versions, maintenance: false }) };
    await expect(runProductionRelease(healthy)).resolves.toBe("serving");
    await expect(runProductionRelease({ ...healthy, phase: "publish", expectedMode: "serving" })).resolves.toBe("serving");
    await expect(runProductionRelease({ ...healthy, phase: "reconcile", expectedMode: "serving" })).resolves.toBe("serving");
    const stale = { ...healthy, env: attest() };
    await expect(runProductionRelease(stale)).rejects.toThrow("open");
    expect(target.runCli).not.toHaveBeenCalled();
  });

  it("rechecks the live gate before publication and never sends even if the fence is later opened", async () => {
    const target = { ...deployment(), env: attest(), expectedMode: "maintenance" };
    await expect(runProductionRelease({ ...target, phase: "publish" })).rejects.toThrow("incomplete");
    expect(target.writes).toEqual([]);
    await runProductionRelease(target);
    await expect(runProductionRelease({ ...target, phase: "publish" })).resolves.toBe("maintenance");
    await expect(runProductionRelease({ ...target, phase: "reconcile" })).rejects.toThrow("delivery");
    const readState = async () => ({ ledger: versions, maintenance: false });
    await expect(runProductionRelease({ ...target, readState, phase: "reconcile" })).rejects.toThrow();
    await expect(runProductionRelease({ ...target, readState, phase: "publish" })).rejects.toThrow();
    expect(target.writes).toHaveLength(1);
  });

  it("can finish an approved release after SQL without renewing permission to apply", async () => {
    const earlier = migration("20261224080000");
    const plan = { ledger: versions, pending: [{ file: earlier.file, sha256: earlier.sha256 }] };
    const checkout = [migrations[0], migrations[1], earlier, migrations[2]];
    const ledger = checkout.map(({ version }) => version);
    const target = {
      ...deployment(), migrations: checkout, plan,
      readState: async () => ({ ledger, maintenance: true }),
      env: attest({ ...evidence, ...plan, intent: "resume" }),
    };
    await expect(runProductionRelease(target)).resolves.toBe("maintenance");
    await expect(runProductionRelease({ ...target, env: attest({ ...evidence, ...plan }) })).rejects.toThrow("ledger");
    expect(target.runCli).not.toHaveBeenCalled();
  });

  it("blocks a changed ledger after dry run", async () => {
    const target = deployment();
    const readState = vi.fn().mockResolvedValueOnce(await target.readState())
      .mockResolvedValue({ ledger: versions, maintenance: true });
    await expect(runProductionRelease({ ...target, env: attest(), readState })).rejects.toThrow("ledger");
    expect(target.writes).toEqual([]);
  });

  it("blocks a missing RPC on a current ledger and a project mismatch on an app release", async () => {
    const target = deployment();
    const readState = async () => ({ ledger: versions, maintenance: null });
    await expect(runProductionRelease({ ...target, readState })).rejects.toThrow("maintenance");
    const wrong = { ...connection, user: "postgres.abcdefghijklmnopqrsa" };
    await expect(runProductionRelease({ ...target, readState, connection: wrong })).rejects.toThrow("project");
    expect(target.writes).toEqual([]);
  });

  it("does not accept an unrelated recovery manifest at the publish boundary", async () => {
    const target = deployment();
    const env = attest({ ...evidence, ledger: versions, pending: [] });
    const readState = async () => ({ ledger: versions, maintenance: true });
    await expect(runProductionRelease({ ...target, phase: "publish", expectedMode: "maintenance", readState, env })).rejects.toThrow("ledger");
    expect(target.runCli).not.toHaveBeenCalled();
  });

  it("applies only the approved SQL under a verified maintenance fence", async () => {
    const earlier = migration("20261224080000");
    const plan = { ledger: versions, pending: [{ file: earlier.file, sha256: earlier.sha256 }] };
    const checkout = [migrations[0], migrations[1], earlier, migrations[2]];
    let ledger = versions;
    const runCli = vi.fn(async (flags: string[]) => {
      if (flags.includes("--dry-run")) return earlier.file;
      ledger = checkout.map(({ version }) => version);
      return "";
    });
    const target = {
      ...deployment(), migrations: checkout, plan, runCli,
      readState: async () => ({ ledger, maintenance: true }),
      env: attest({ ...evidence, ...plan }),
    };
    await expect(runProductionRelease(target)).resolves.toBe("maintenance");
    expect(ledger).toEqual([...applied, earlier.version, guard]);
    expect(runCli).toHaveBeenCalledTimes(2);
  });
});
