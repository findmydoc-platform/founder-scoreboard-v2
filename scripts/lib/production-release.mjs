import {
  applyApprovedMigrations,
  verifyApprovedMigrationDryRun,
  verifyApprovedMigrationFiles,
  verifyInOrderPendingMigrations,
} from "./deploy-production-migration-plan.mjs";
import { productionProject, verifyProductionRecovery } from "./production-recovery.mjs";

const lastBeforeMaintenance = "20261122143658";
const guardVersion = "20261224084433";

function requireRelease(condition, reason) {
  if (!condition) throw new Error(`Refusing production release: ${reason}.`);
}

function same(left, right) {
  return JSON.stringify(left) === JSON.stringify(right);
}

export async function runProductionRelease({
  migrations, plan, runCli, readState, env, connection, now = Date.now, phase = "schema", expectedMode = "",
}) {
  const project = productionProject(connection, env);
  const versions = migrations.map(({ version }) => version);
  requireRelease(versions.includes(guardVersion), "maintenance migration missing");
  const { ledger, maintenance } = await readState();
  if (phase !== "schema") {
    requireRelease(phase === "publish" || phase === "reconcile", "unknown deployment phase");
    requireRelease(same(ledger, versions), "incomplete migration ledger");
    if (expectedMode === "maintenance") {
      requireRelease(phase === "publish", "comment delivery is paused");
      requireRelease(maintenance === true, "durable maintenance fence is missing");
      verifyProductionRecovery({ env, project, migrations, now: now() });
      return "maintenance";
    }
    requireRelease(expectedMode === "serving" && maintenance === false, "serving state changed");
  }

  const approvedRetry = plan && same(ledger, versions) && maintenance === true;
  if (approvedRetry) verifyApprovedMigrationFiles(plan, migrations, plan.ledger);
  const pending = plan && !approvedRetry
    ? verifyApprovedMigrationFiles(plan, migrations, ledger)
    : verifyInOrderPendingMigrations(migrations, ledger);

  if (!pending.length && maintenance === false) {
    requireRelease(!env.PRODUCTION_RECOVERY_MANIFEST && !env.PRODUCTION_RECOVERY_SIGNATURE, "active recovery evidence on an open system");
    return "serving";
  }

  const checkBefore = (state) => {
    requireRelease(same(state.ledger, ledger), "live ledger changed before apply");
    const bootstrap = same(ledger, versions.filter((version) => version <= lastBeforeMaintenance));
    requireRelease(bootstrap ? state.maintenance === null : state.maintenance === true, "unverified maintenance state");
    verifyProductionRecovery({ env, project, ledger, migrations, now: now(), approvedLedger: plan?.ledger });
  };
  checkBefore({ ledger, maintenance });

  if (pending.length) {
    if (plan) {
      await applyApprovedMigrations({
        plan, migrations,
        checkLedgerAndLocks: async () => (await readState()).ledger,
        runCli: async (flags) => {
          if (!flags.includes("--dry-run")) checkBefore(await readState());
          return runCli(flags);
        },
      });
    } else {
      const dry = await runCli(["--dry-run", "--yes"]);
      verifyApprovedMigrationDryRun(dry, pending);
      checkBefore(await readState());
      await runCli(["--yes"]);
    }
    const final = await readState();
    requireRelease(same(final.ledger, versions), "final ledger differs from checkout");
    requireRelease(final.maintenance === true, "durable maintenance fence is missing");
  }
  return "maintenance";
}
