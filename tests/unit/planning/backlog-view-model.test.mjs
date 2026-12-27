import assert from "node:assert/strict";
import { test } from "vitest";
import { DEFAULT_BACKLOG_FILTERS } from "@/features/backlog/model/backlog-view-model";
import { buildBacklogTableViewModel } from "../../helpers/backlog-reference";

function backlogModel() {
  return {
    items: [
      {
        id: "initiative-1",
        order: 1,
        title: "Ärzte gewinnen",
        description: "",
        status: "Geplant",
        priority: "P1",
        assignee: "CEO",
        owner: "CEO",
        parentTaskId: "initiative-1",
        taskType: "initiative",
      },
      {
        id: "late-p0",
        order: 30,
        title: "P0 später im Backlog",
        description: "",
        status: "Offen",
        priority: "P0",
        assignee: "CEO",
        owner: "CEO",
        parentTaskId: "initiative-1",
        taskType: "deliverable", placement: "backlog",
      },
      {
        id: "first-p2",
        order: 10,
        title: "P2 erster Rang",
        description: "",
        status: "Offen",
        priority: "P2",
        assignee: "Deputy",
        owner: "Deputy",
        parentTaskId: "initiative-1",
        taskType: "deliverable", placement: "backlog",
      },
      {
        id: "planned",
        order: 20,
        title: "Geplant",
        description: "",
        status: "Offen",
        priority: "P1",
        assignee: "CEO",
        owner: "CEO",
        parentTaskId: "initiative-1",
        taskType: "deliverable", placement: "backlog",
      },
      {
        id: "sub",
        order: 1,
        title: "Sub-Issue",
        description: "",
        status: "Offen",
        priority: "P0",
        assignee: "CEO",
        owner: "CEO",
        parentTaskId: "initiative-1",
        taskType: "sub_issue",
      },
    ],
  };
}

test("backlog order stays independent from priority and respects placement", () => {
  const model = backlogModel();
  const byRank = buildBacklogTableViewModel(model, DEFAULT_BACKLOG_FILTERS);
  const byPriority = buildBacklogTableViewModel(model, { ...DEFAULT_BACKLOG_FILTERS, sort: "priority" });
  const filtered = buildBacklogTableViewModel(model, { ...DEFAULT_BACKLOG_FILTERS, priority: "P0", assignee: "CEO", query: "später" });

  assert.deepEqual(byRank.visibleItems.map(item => [item.task.id, item.rank]), [["first-p2", 1], ["planned", 2], ["late-p0", 3]]);
  assert.deepEqual(byPriority.visibleItems.map(item => [item.task.id, item.rank]), [["late-p0", 3], ["planned", 2], ["first-p2", 1]]);
  assert.deepEqual(filtered.visibleItems.map(item => item.task.id), ["late-p0"]);
});
