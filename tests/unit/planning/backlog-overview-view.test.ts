import { describe, expect, it } from "vitest";
import {
  DEFAULT_BACKLOG_FILTERS,
  backlogAssigneeLabel,
  buildSelectedBacklogOverviewViewModel,
} from "@/features/backlog/model/backlog-view-model";
import { readBacklogUrlFilters } from "@/features/backlog/model/backlog-url-filters";
import type { BacklogModel } from "@/features/backlog/model/backlog-read-model";
import type { Profile, Task } from "@/lib/types";

function task(overrides: Partial<Task>): Task {
  return {
    id: overrides.id || "task",
    order: 0,
    title: "Task",
    description: "",
    status: "Offen",
    priority: "P2",
    assignee: "",
    owner: "",
    workstream: "",
    fixedDate: "",
    dependsOn: "",
    evidenceLink: "",
    evidenceLinks: [],
    linkedPullRequests: [],
    issueNumber: "",
    issueUrl: "",
    note: "",
    watched: false,
    githubRepo: "management",
    githubIssueNumber: null,
    githubIssueUrl: "",
    githubIssueSyncStatus: "not_synced",
    githubIssueLastSyncedAt: "",
    githubIssueSyncError: "",
    taskType: "deliverable",
    placement: "backlog",
    parentTaskId: "",
    approvalStatus: "approved",
    approvalRevision: 1,
    parentApprovalStatus: "approved",
    ...overrides,
  };
}

const owner = {
  id: "founder-1",
  name: "Sebastian",
} as Profile;

const model: BacklogModel = {
  revision: "revision-1",
  items: [
    task({ id: "epic-1", title: "Growth", taskType: "epic" }),
    task({ id: "initiative-1", title: "Clinic growth", taskType: "initiative", parentTaskId: "epic-1", assigneeId: owner.id }),
    task({ id: "initiative-2", title: "Operations", taskType: "initiative", parentTaskId: "", priority: "P1" }),
    task({ id: "deliverable-1", title: "Onboarding", taskType: "deliverable", parentTaskId: "initiative-1" }),
  ],
  people: [owner],
};

const receipt = { sourceRevision: "revision-1", scopeRevision: "scope-1", observedAt: "2026-11-18T09:00:00Z", validUntil: "2026-11-19T00:00:00Z" };
const deliverableSelection: NonNullable<BacklogModel["selection"]> = {
  ...receipt,
  query: { view: "backlog", filters: DEFAULT_BACKLOG_FILTERS, limit: 20 },
  itemIds: ["deliverable-1"],
  contextIds: ["initiative-1", "epic-1"],
  rankById: { "deliverable-1": 7 },
  total: 1,
  coverage: "complete",
  continuation: null,
};

describe("backlog overview view", () => {
  it("keeps supported filters when opening a legacy Backlog link", () => {
    const filters = readBacklogUrlFilters(new URLSearchParams({
      "backlog.scope": "proposals", "backlog.readiness": "incomplete", "backlog.status": "Review",
      "backlog.sort": "readiness", "backlog.direction": "desc", "backlog.priority": "P1", "backlog.query": "aktuell",
    }));

    expect(filters).toEqual({ ...DEFAULT_BACKLOG_FILTERS, priority: "P1", query: "aktuell" });
  });

  it("uses the effective person and does not substitute the owner's name for an unknown assigned person", () => {
    const people = new Map([["p1", "Mara Weber"], ["p2", "Noah Fischer"]]);
    const item = { ownerId: "p1", owner: "Mara Weber", assignee: "" };

    expect(backlogAssigneeLabel({ ...item, assigneeId: " " }, people)).toBe("Mara Weber");
    expect(backlogAssigneeLabel({ ...item, assigneeId: "p2" }, people)).toBe("Noah Fischer");
    expect(backlogAssigneeLabel({ ...item, assigneeId: "unlisted", assignee: "unlisted" }, people)).toBe("Zuständigkeit nicht verfügbar");
  });

  it("keeps parked completed items visible while excluding them from manual ranking", () => {
    const parked = task({ id: "parked", placement: "backlog", status: "Erledigt", order: 10 });
    const queued = task({ id: "queued", placement: "backlog", status: "Blockiert", order: 20 });
    const selected = {
      ...model,
      items: [...model.items, parked, queued],
      selection: { ...deliverableSelection, itemIds: [queued.id, parked.id], rankById: { [queued.id]: 1 }, total: 2 },
    };

    const view = buildSelectedBacklogOverviewViewModel(selected, DEFAULT_BACKLOG_FILTERS, true);

    expect(view.visibleLevelTasks.map(({ id }) => id)).toEqual([queued.id, parked.id]);
    expect(view.orderedTasks.map(({ id }) => id)).toEqual([queued.id]);
  });

  it("displays server-matched rows in their selected order, with exact independent controls", () => {
    const filters = {
      ...DEFAULT_BACKLOG_FILTERS,
      query: "  IN STORED DESCRIPTIONS  ",
      status: "Offen",
      initiative: "initiative-1",
      assignee: owner.id,
      sort: "title" as const,
    };
    const scopedModel: BacklogModel = {
      ...model,
      items: [...model.items, task({ id: "deliverable-2", title: "Earlier title", order: 3, parentTaskId: "initiative-1" })],
      selection: {
        ...deliverableSelection,
        query: { ...deliverableSelection.query, limit: 2, filters: { ...filters, query: "in stored descriptions" } },
        itemIds: ["deliverable-2", "deliverable-1"],
        rankById: { "deliverable-1": 7, "deliverable-2": 11 },
        total: 38,
        coverage: "partial",
        continuation: "next-page",
      },
      controls: {
        ...receipt,
        coverage: "complete",
        levelTotals: { epic: 2, initiative: 5, deliverable: 40 },
        scopeCounts: { all: 40, proposals: 2, ready: 32, unscheduled: 33 },
        statuses: { epic: [], initiative: [], deliverable: ["Offen", "In Arbeit"] },
        assignees: [{ value: owner.id, label: "Authoritative name" }],
        epics: [],
        initiatives: [],
      },
    };
    const view = buildSelectedBacklogOverviewViewModel(scopedModel, filters, true);

    expect(view.selectionCurrent).toBe(true);
    expect(view.visibleItems.map(({ task, rank }) => [task.id, rank])).toEqual([["deliverable-2", 11], ["deliverable-1", 7]]);
    expect(view.orderedTasks.map(({ id }) => id)).toEqual(["deliverable-1", "deliverable-2"]);
    expect(view.activeFilters.map(({ label }) => label)).toEqual(["Status: Offen", "Initiative: Nicht verfügbar", "Zuständig: Authoritative name"]);
    expect(view.filterOptions.statuses.map(({ value }) => value)).toEqual(["Alle", "Offen", "In Arbeit"]);
    expect(view.filterStateIsDirty).toBe(true);
    expect(view.rankEditingEnabled).toBe(false);
  });

  it("distinguishes waiting for a query from a confirmed empty result", () => {
    const filters = { ...DEFAULT_BACKLOG_FILTERS, initiative: "initiative-1" };
    const waiting = buildSelectedBacklogOverviewViewModel({ ...model, selection: deliverableSelection }, filters, true);
    const empty = buildSelectedBacklogOverviewViewModel({
      ...model,
      selection: {
        ...deliverableSelection,
        query: { ...deliverableSelection.query, filters },
        itemIds: [],
        contextIds: [],
        rankById: {},
        total: 0,
      },
    }, filters, true);

    expect(waiting.selectionCurrent).toBe(false);
    expect(waiting.visibleLevelTasks.map(({ id }) => id)).toEqual(["deliverable-1"]);
    expect(waiting.activeFilters.map(({ label }) => label)).toEqual(["Initiative: Kontext wird geladen"]);
    expect(empty.selectionCurrent).toBe(true);
    expect(empty.visibleLevelTasks).toEqual([]);
  });

  it("filters strategic levels with their applicable parent and people fields", () => {
    const filters = {
      ...DEFAULT_BACKLOG_FILTERS,
      level: "initiative" as const,
      query: "clinic",
      epic: "epic-1",
      assignee: owner.id,
    };
    const view = buildSelectedBacklogOverviewViewModel({
      ...model,
      selection: { ...deliverableSelection, query: { ...deliverableSelection.query, filters }, itemIds: ["initiative-1"], contextIds: ["epic-1"] },
      controls: {
        ...receipt, coverage: "complete", levelTotals: { epic: 1, initiative: 1, deliverable: 1 },
        scopeCounts: { all: 1, proposals: 0, ready: 0, unscheduled: 1 },
        statuses: { epic: [], initiative: ["Offen"], deliverable: [] },
        epics: [{ value: "epic-1", label: "Growth" }], initiatives: [], assignees: [{ value: owner.id, label: owner.name }],
      },
    }, filters, true);

    expect(view.visibleLevelTasks.map((item) => item.id)).toEqual(["initiative-1"]);
    expect(view.activeFilters).toEqual([
      { id: "epic", label: "Epic: Growth", reset: { epic: "Alle" } },
      { id: "assignee", label: "Zuständig: Sebastian", reset: { assignee: "Alle" } },
    ]);
    expect(view.filterOptions.epics).toContainEqual({ value: "epic-1", label: "Growth" });
  });

  it("enables rank editing only for the unfiltered ascending deliverable rank", () => {
    expect(buildSelectedBacklogOverviewViewModel({ ...model, selection: deliverableSelection }, DEFAULT_BACKLOG_FILTERS, true).rankEditingEnabled).toBe(true);
    expect(buildSelectedBacklogOverviewViewModel({ ...model, selection: deliverableSelection }, {
      ...DEFAULT_BACKLOG_FILTERS,
      query: "onboarding",
    }, true).rankEditingEnabled).toBe(false);
    expect(buildSelectedBacklogOverviewViewModel({ ...model, selection: deliverableSelection }, DEFAULT_BACKLOG_FILTERS, false).rankEditingEnabled).toBe(false);
  });
});
