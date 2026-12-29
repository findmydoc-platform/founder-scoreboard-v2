import { createHash } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { runProductionRelease } from "../../scripts/lib/production-release.mjs";
import { productionBaseline } from "../../scripts/lib/supabase-migrations.mjs";

const baseline = productionBaseline.version;
const previous = "20270101000000";
const next = "20270103000000";
const applied = [baseline, previous];
const migration = (version: string) => ({
  version, file: `${version}_change.sql`, sql: "select 1;\n",
  sha256: createHash("sha256").update("select 1;\n").digest("hex"),
});
const migrations = [...applied, next].map(migration);
const versions = migrations.map(({ version }) => version);

const env = {
  GITHUB_SHA: "a".repeat(40),
  GITHUB_RUN_ID: "100",
  GITHUB_RUN_ATTEMPT: "1",
  NEXT_PUBLIC_SUPABASE_URL: "https://abcdefghijklmnopqrst.supabase.co",
};
const connection = { user: "postgres.abcdefghijklmnopqrst", database: "postgres" };
const evidence = {
  version: 2,
  approved: true,
  intent: "apply",
  projectRef: "abcdefghijklmnopqrst",
  releaseSha: env.GITHUB_SHA,
  runId: "100",
  attempt: "1",
  ledger: applied,
  pending: [{ file: migrations[2].file, sha256: migrations[2].sha256 }],
  freeze: {
    startedAt: "2026-12-24T05:00:00Z", checkedAt: "2026-12-24T07:15:00Z", expiresAt: "2026-12-24T09:00:00Z",
    teamNotified: true, jobs: true, inFlightDrained: true, externalWritersPaused: true,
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

function approve(receipt: unknown = evidence) {
  return { ...env, PRODUCTION_RECOVERY_MANIFEST: JSON.stringify(receipt) };
}

function deployment() {
  let ledger = applied;
  const maintenance = true;
  const writes: string[][] = [];
  const runCli = vi.fn(async (flags: string[]) => {
    if (flags.includes("--dry-run")) return migrations.filter(({ version }) => !ledger.includes(version)).map(({ file }) => file).join("\n");
    writes.push(flags);
    ledger = versions;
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

  it("applies a manually approved schema release once and keeps deliveries paused", async () => {
    const target = deployment();
    await expect(runProductionRelease({ ...target, env: approve() })).resolves.toBe("maintenance");
    expect(target.writes).toEqual([["--yes"]]);
  });

  it.each([
    ["unapproved restore", approve({ ...evidence, approved: false })],
    ["legacy evidence", approve({ ...evidence, version: 1 })],
    ["corrupt JSON", { ...approve(), PRODUCTION_RECOVERY_MANIFEST: "not-json" }],
    ["other database", approve({ ...evidence, projectRef: "abcdefghijklmnopqrsa" })],
    ["other checkout", approve({ ...evidence, releaseSha: "b".repeat(40) })],
    ["other attempt", approve({ ...evidence, attempt: "2" })],
    ["wrong starting state", approve({ ...evidence, ledger: [baseline] })],
    ["different SQL", approve({ ...evidence, pending: [] })],
    ["different snapshot ID", approve({ ...evidence, restore: { ...evidence.restore, snapshotId: "other" } })],
    ["different archive", approve({ ...evidence, restore: { ...evidence.restore, archiveSha256: "6".repeat(64) } })],
    ["incomplete comparison", approve({ ...evidence, restore: { ...evidence.restore, rowCounts: false } })],
    ["storage omitted", approve({ ...evidence, snapshot: { ...evidence.snapshot, storageSha256: undefined } })],
    ["project comparison omitted", approve({ ...evidence, restore: { ...evidence.restore, githubProject: undefined } })],
    ["active external writers", approve({ ...evidence, freeze: { ...evidence.freeze, externalWritersPaused: false } })],
    ["running jobs", approve({ ...evidence, freeze: { ...evidence.freeze, jobs: false } })],
    ["pending calls", approve({ ...evidence, freeze: { ...evidence.freeze, inFlightDrained: false } })],
    ["pre-freeze snapshot", approve({ ...evidence, snapshot: { ...evidence.snapshot, capturedAt: evidence.freeze.startedAt } })],
    ["expired window", approve({ ...evidence, freeze: { ...evidence.freeze, expiresAt: "2026-12-24T07:20:00Z" } })],
    ["stale snapshot", approve({ ...evidence, freeze: { ...evidence.freeze, startedAt: "2026-12-22T05:00:00Z" } })],
    ["future restore", approve({ ...evidence, restore: { ...evidence.restore, verifiedAt: "2026-12-24T08:00:00Z" } })],
  ])("blocks %s before the first production write", async (_, provided) => {
    const target = deployment();
    await expect(runProductionRelease({ ...target, env: provided })).rejects.toThrow("recovery");
    expect(target.writes).toEqual([]);
  });

  it("blocks an expired restore between dry run and apply", async () => {
    const target = deployment();
    const now = vi.fn().mockReturnValueOnce(target.now()).mockReturnValue(Date.parse(evidence.freeze.expiresAt));
    await expect(runProductionRelease({ ...target, env: approve(), now })).rejects.toThrow("maintenance window");
    expect(target.writes).toEqual([]);
  });

  it("checks restore evidence even for an explicitly approved out-of-order push", async () => {
    const target = deployment();
    const earlier = migration("20270102000000");
    const plan = { ledger: versions, pending: [{ file: earlier.file, sha256: earlier.sha256 }] };
    const approved = {
      ...target, runCli: async (flags: string[]) => flags.includes("--dry-run") ? earlier.file : target.runCli(flags),
      migrations: [migrations[0], migrations[1], earlier, migrations[2]], plan,
      readState: async () => ({ ledger: versions, maintenance: true }),
    };
    await expect(runProductionRelease(approved)).rejects.toThrow("recovery");
    expect(target.writes).toEqual([]);
    const receipt = approve({ ...evidence, ledger: versions, pending: plan.pending });
    const guarded = { ...approved, env: receipt, readState: vi.fn().mockResolvedValueOnce(await approved.readState())
      .mockResolvedValueOnce(await approved.readState()).mockResolvedValue({ ledger: versions, maintenance: false }) };
    await expect(runProductionRelease(guarded)).rejects.toThrow("maintenance");
    expect(target.writes).toEqual([]);
  });

  it("serves a database with only the recorded baseline without replaying SQL", async () => {
    const target = deployment();
    const readState = async () => ({ ledger: [baseline], maintenance: false });
    await expect(runProductionRelease({ ...target, migrations: [migrations[0]], readState })).resolves.toBe("serving");
    expect(target.runCli).not.toHaveBeenCalled();
  });

  it.each([null, false])("blocks schema writes when maintenance is %s", async maintenance => {
    const target = deployment();
    const readState = async () => ({ ledger: applied, maintenance });
    await expect(runProductionRelease({ ...target, env: approve(), readState })).rejects.toThrow("maintenance");
    expect(target.runCli).not.toHaveBeenCalled();
  });

  it("refuses publication when the fence disappears after apply", async () => {
    const target = deployment();
    const readState = async () => {
      const state = await target.readState();
      return { ...state, maintenance: state.ledger === versions ? null : true };
    };
    await expect(runProductionRelease({ ...target, env: approve(), readState })).rejects.toThrow("durable maintenance");
    expect(target.writes).toHaveLength(1);
  });

  it("keeps a failed release frozen on retries, even when every migration is already recorded", async () => {
    const target = deployment();
    await expect(runProductionRelease({ ...target, env: approve() })).resolves.toBe("maintenance");
    const retry = { ...env, GITHUB_RUN_ATTEMPT: "2" };
    await expect(runProductionRelease({ ...target, env: retry })).rejects.toThrow("recovery");
    await expect(runProductionRelease({ ...target, env: { ...approve(), ...retry } })).rejects.toThrow("attempt");
    await expect(runProductionRelease({ ...target, env: approve() })).rejects.toThrow("ledger");
    const refreshed = { ...evidence, intent: "resume", attempt: "2" };
    const resumed = { ...target, env: { ...approve(refreshed), ...retry } };
    await expect(runProductionRelease(resumed)).resolves.toBe("maintenance");
    expect(target.writes).toHaveLength(1);
  });

  it("permits automatic delivery only for a healthy app-only deployment", async () => {
    const target = deployment();
    const healthy = { ...target, readState: async () => ({ ledger: versions, maintenance: false }) };
    await expect(runProductionRelease(healthy)).resolves.toBe("serving");
    await expect(runProductionRelease({ ...healthy, phase: "publish", expectedMode: "serving" })).resolves.toBe("serving");
    await expect(runProductionRelease({ ...healthy, phase: "reconcile", expectedMode: "serving" })).resolves.toBe("serving");
    const stale = { ...healthy, env: approve() };
    await expect(runProductionRelease(stale)).rejects.toThrow("open");
    expect(target.runCli).not.toHaveBeenCalled();
  });

  it("rechecks the live gate before publication and never sends even if the fence is later opened", async () => {
    const target = { ...deployment(), env: approve(), expectedMode: "maintenance" };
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
    const earlier = migration("20270102000000");
    const plan = { ledger: versions, pending: [{ file: earlier.file, sha256: earlier.sha256 }] };
    const checkout = [migrations[0], migrations[1], earlier, migrations[2]];
    const ledger = checkout.map(({ version }) => version);
    const target = {
      ...deployment(), migrations: checkout, plan,
      readState: async () => ({ ledger, maintenance: true }),
      env: approve({ ...evidence, ...plan, intent: "resume" }),
    };
    await expect(runProductionRelease(target)).resolves.toBe("maintenance");
    await expect(runProductionRelease({ ...target, env: approve({ ...evidence, ...plan }) })).rejects.toThrow("ledger");
    expect(target.runCli).not.toHaveBeenCalled();
  });

  it("blocks a changed ledger after dry run", async () => {
    const target = deployment();
    const readState = vi.fn().mockResolvedValueOnce(await target.readState())
      .mockResolvedValue({ ledger: versions, maintenance: true });
    await expect(runProductionRelease({ ...target, env: approve(), readState })).rejects.toThrow("ledger");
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
    const env = approve({ ...evidence, ledger: versions, pending: [] });
    const readState = async () => ({ ledger: versions, maintenance: true });
    await expect(runProductionRelease({ ...target, phase: "publish", expectedMode: "maintenance", readState, env })).rejects.toThrow("ledger");
    expect(target.runCli).not.toHaveBeenCalled();
  });

  it("applies only the approved SQL under a verified maintenance fence", async () => {
    const earlier = migration("20270102000000");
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
      env: approve({ ...evidence, ...plan }),
    };
    await expect(runProductionRelease(target)).resolves.toBe("maintenance");
    expect(ledger).toEqual([...applied, earlier.version, next]);
    expect(runCli).toHaveBeenCalledTimes(2);
  });
});

it("requires a separate decision for each destructive migration in the exact recovery manifest", async () => {
  const target = deployment();
  const sql = "drop table public.retired_fixture;";
  const sha256 = createHash("sha256").update(sql).digest("hex");
  const pending = { file: migrations[2].file, sha256 };
  const batch = [...migrations.slice(0, 2), { ...migrations[2], sql, sha256 }];
  const release = (approvedDestructive?: boolean) => runProductionRelease({
    ...target, migrations: batch, env: approve({ ...evidence, pending: [{ ...pending, approvedDestructive }] }),
  });
  await expect(release()).rejects.toThrow("destructive");
  await expect(release(false)).rejects.toThrow("destructive");
  expect(target.runCli).not.toHaveBeenCalled();
  await expect(release(true)).resolves.toBe("maintenance");
  expect(target.writes).toHaveLength(1);
});
