import assert from "node:assert/strict";
import { test } from "vitest";
import { importTestModule } from "../../helpers/vitest-module.mjs";

const trashPolicy = await importTestModule(
  "src/features/planning/model/planning-trash-contract.ts",
);

test("planning trash policy requires a bounded reason and positive revisions", () => {
  assert.equal(trashPolicy.validatePlanningTrashReason("x".repeat(2000)).ok, true);
  assert.deepEqual(trashPolicy.validatePlanningTrashReason("  Nicht mehr relevant.  "), {
    ok: true,
    reason: "Nicht mehr relevant.",
  });
  assert.deepEqual(trashPolicy.validatePlanningTrashReason("   "), { ok: false, reason: "required" });
  assert.deepEqual(trashPolicy.validatePlanningTrashReason("x".repeat(2001)), { ok: false, reason: "too_long" });
  assert.equal(trashPolicy.validatePlanningTrashRevision(1), true);
  assert.equal(trashPolicy.validatePlanningTrashRevision(0), false);
  assert.equal(trashPolicy.validatePlanningTrashRevision(1.5), false);
});
