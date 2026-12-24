import assert from "node:assert/strict";
import { test } from "vitest";
import { importTestModule } from "../../helpers/vitest-module.mjs";

test("the Kanban creation action opens a Deliverable for the Backlog", async () => {
  const { usePlanningHeaderActions } = await importTestModule(
    "src/features/planning/hooks/use-planning-header-actions.ts",
    {
      "@/features/planning/model/planning-app-model": {
        epicPlanningItems: (tasks) => tasks.filter((item) => item.taskType === "epic"),
      },
      "@/features/projects/model/epic-policy": {
        canManageEpics: () => false,
      },
    },
  );
  const opened = [];
  const baseOptions = {
    currentProfile: null,
    data: { tasks: [] },
    setInitiativeDialogDefaults: () => {},
    setEpicDialogDefaults: () => {},
    setTaskDialogDefaults: (defaults) => opened.push(defaults),
    workspace: "planning",
  };

  const actions = usePlanningHeaderActions(baseOptions);
  assert.equal(actions.length, 1);
  assert.equal(actions[0].label, "Neue Aufgabe fürs Backlog");
  actions[0].onClick();
  assert.deepEqual(opened, [{ taskType: "deliverable" }]);
});
