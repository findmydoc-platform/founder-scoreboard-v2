import assert from "node:assert/strict";
import { test } from "vitest";
import { importTestModule } from "../../helpers/vitest-module.mjs";

test("the Kanban creation action opens a Deliverable for the Backlog", async () => {
  const { usePlanningHeaderActions } = await importTestModule(
    "src/features/planning/hooks/use-planning-header-actions.ts",
  );
  const opened = [];
  const baseOptions = {
    setTaskDialogDefaults: (defaults) => opened.push(defaults),
    workspace: "planning",
  };

  const actions = usePlanningHeaderActions(baseOptions);
  assert.equal(actions.length, 1);
  assert.equal(actions[0].label, "Neue Aufgabe fürs Backlog");
  actions[0].onClick();
  assert.deepEqual(opened, [{ taskType: "deliverable" }]);
});
