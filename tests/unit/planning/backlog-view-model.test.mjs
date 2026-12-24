import assert from "node:assert/strict";
import { test } from "vitest";
import { importTestModule } from "../../helpers/vitest-module.mjs";

const statusMock = {
  normalizeStatus: (status) => status,
};

function basePlanningShellState() {
  return {
    project: { id: "findmydoc-founder-execution", name: "findmydoc Planning", range: "" },
    people: [
      { id: "ceo", name: "CEO", weeklyCapacity: 20 },
      { id: "deputy", name: "Deputy", weeklyCapacity: 22 },
    ],
    packages: [
      { id: "initiative-1", title: "Ärzte gewinnen", goal: "", priority: "P1", sortOrder: 10 },
    ],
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
        approvalStatus: "approved",
        sprintId: "",
        hours: 0,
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
        approvalStatus: "approved",
        sprintId: "",
        hours: 8,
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
        approvalStatus: "proposed",
        sprintId: "",
        hours: 5,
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
        approvalStatus: "approved",
        sprintId: "sprint-4",
        hours: 13,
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
        approvalStatus: null,
        sprintId: "",
        hours: 1,
      },
    ],
    sprints: [
      { id: "sprint-4", name: "Sprint 4", status: "active", startDate: "2026-07-06", endDate: "2026-07-19", reviewDueAt: "2026-07-17T12:00", scoreLocked: false },
      { id: "sprint-5", name: "Sprint 5", status: "planning", startDate: "2026-07-20", endDate: "2026-08-02", reviewDueAt: "2026-07-31T12:00", scoreLocked: false },
    ],
    commitments: [
      { id: 1, sprintId: "sprint-4", profileId: "ceo", commitmentLevel: "Standard", weeklyHours: 20, note: "" },
      { id: 2, sprintId: "sprint-4", profileId: "deputy", commitmentLevel: "Standard", weeklyHours: 22, note: "" },
    ],
    founderSprintScores: [],
    founderStrikeStates: [],
    strikeEvents: [],
    scoreObjections: [],
    taskComments: [],
    taskExternalComments: [],
    taskBlockers: [],
    taskRelations: [],
    taskActivity: [],
    taskFocusItems: [],
    notificationEvents: [],
    notificationDeliveries: [],
    notificationPreferences: [],
    profileUiPreferences: [],
    profileFeatureTourAcknowledgements: [],
    fmdTools: [],
    events: [],
    meetings: [],
    meetingAttendance: [],
    audit: [],
  };
}

test("backlog order stays independent from priority and respects placement", async () => {
  const { buildBacklogTableViewModel, DEFAULT_BACKLOG_FILTERS } = await importTestModule("src/features/backlog/model/backlog-view-model.ts", {
    "@/lib/status": statusMock,
  });
  const model = basePlanningShellState();
  const byRank = buildBacklogTableViewModel(model, DEFAULT_BACKLOG_FILTERS);
  const byPriority = buildBacklogTableViewModel(model, { ...DEFAULT_BACKLOG_FILTERS, sort: "priority" });
  const filtered = buildBacklogTableViewModel(model, { ...DEFAULT_BACKLOG_FILTERS, priority: "P0", assignee: "CEO", query: "später" });

  assert.deepEqual(byRank.visibleItems.map(item => [item.task.id, item.rank]), [["first-p2", 1], ["planned", 2], ["late-p0", 3]]);
  assert.deepEqual(byPriority.visibleItems.map(item => [item.task.id, item.rank]), [["late-p0", 3], ["planned", 2], ["first-p2", 1]]);
  assert.deepEqual(filtered.visibleItems.map(item => item.task.id), ["late-p0"]);
});
