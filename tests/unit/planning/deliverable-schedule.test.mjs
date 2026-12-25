import assert from "node:assert/strict";
import { test } from "vitest";
import { importTestModule } from "../../helpers/vitest-module.mjs";

const schedule = await importTestModule(
  "src/features/planning-items/model/deliverable-schedule.ts",
);

test("Deliverable fixed dates accept only real ISO calendar dates", () => {
  assert.equal(schedule.normalizeFixedDate("2026-02-28"), "2026-02-28");
  assert.equal(schedule.normalizeFixedDate("2026-02-30"), null);
  assert.equal(schedule.normalizeFixedDate("Sprint 8"), null);
  assert.equal(schedule.normalizeFixedDate(""), null);
  assert.equal(schedule.normalizeFixedDate(null), null);
});
