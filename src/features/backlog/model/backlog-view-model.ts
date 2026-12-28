import { effectivePlanningOwnerId } from "@/features/planning-items/model/planning-item-domain";
import type { BacklogModel } from "@/features/backlog/model/backlog-read-model";
import { normalizeStatus } from "@/lib/status";
import type { Task } from "@/lib/types";

export type BacklogScope = "all" | "proposals" | "ready" | "unscheduled";
export type BacklogSort = "rank" | "priority" | "title" | "approval" | "initiative" | "assignee" | "readiness" | "status";
export type BacklogReadinessFilter = "all" | "ready" | "incomplete";

export type BacklogTableFilters = {
  level: "epic" | "initiative" | "deliverable";
  query: string;
  scope: BacklogScope;
  status: string;
  readiness: BacklogReadinessFilter;
  priority: string;
  epic: string;
  initiative: string;
  assignee: string;
  sort: BacklogSort;
  direction: "asc" | "desc";
};

export const DEFAULT_BACKLOG_FILTERS: BacklogTableFilters = {
  level: "deliverable",
  query: "",
  scope: "all",
  status: "Alle",
  readiness: "all",
  priority: "Alle",
  epic: "Alle",
  initiative: "Alle",
  assignee: "Alle",
  sort: "rank",
  direction: "asc",
};

export type BacklogItem = {
  initiative?: Task;
  rank: number;
  task: Task;
};

export function backlogAssigneeLabel(task: Pick<Task, "assigneeId" | "assignee" | "ownerId" | "owner">, profileNames: ReadonlyMap<string, string>) {
  const ownerId = effectivePlanningOwnerId(task.assigneeId, task.ownerId);
  if (!ownerId) return "Nicht zugeordnet";
  const name = profileNames.get(ownerId) || (task.assigneeId?.trim() ? task.assignee : task.owner || task.assignee);
  return name?.trim() && name.trim() !== ownerId ? name : "Zuständigkeit nicht verfügbar";
}

function taskIsDone(task: Task) {
  return normalizeStatus(task.status) === "Erledigt";
}

function byBacklogOrder(a: Task, b: Task) {
  if (a.order !== b.order) return a.order - b.order;
  return a.id.localeCompare(b.id, "de");
}

function buildBacklogItem(task: Task, initiativeById: Map<string, Task>, rank: number): BacklogItem {
  return { initiative: initiativeById.get(task.parentTaskId), rank, task };
}

export type BacklogOverviewActiveFilter = {
  id: string;
  label: string;
  reset: Partial<BacklogTableFilters>;
};

export function backlogUsesGlobalRank(filters: BacklogTableFilters) {
  return filters.level === "deliverable"
    && filters.sort === "rank"
    && filters.direction === "asc"
    && filters.scope === "all"
    && !filters.query.trim()
    && filters.status === "Alle"
    && filters.readiness === "all"
    && filters.priority === "Alle"
    && filters.epic === "Alle"
    && filters.initiative === "Alle"
    && filters.assignee === "Alle";
}

function buildBacklogFilterView(
  filters: BacklogTableFilters,
  referenceLabel: (reference: "epic" | "initiative" | "assignee", value: string) => string,
) {
  const activeFilters: BacklogOverviewActiveFilter[] = [
    ...(filters.status !== "Alle" ? [{ id: "status", label: `Status: ${filters.status}`, reset: { status: "Alle" } }] : []),
    ...(filters.priority !== "Alle" ? [{ id: "priority", label: `Priorität: ${filters.priority}`, reset: { priority: "Alle" } }] : []),
    ...(filters.level === "initiative" && filters.epic !== "Alle" ? [{
      id: "epic",
      label: `Epic: ${referenceLabel("epic", filters.epic)}`,
      reset: { epic: "Alle" },
    }] : []),
    ...(filters.level === "deliverable" && filters.initiative !== "Alle" ? [{
      id: "initiative",
      label: `Initiative: ${referenceLabel("initiative", filters.initiative)}`,
      reset: { initiative: "Alle" },
    }] : []),
    ...(filters.assignee !== "Alle" ? [{
      id: "assignee",
      label: `Zuständig: ${referenceLabel("assignee", filters.assignee)}`,
      reset: { assignee: "Alle" },
    }] : []),
  ];

  return {
    activeFilters,
    filterOptions: {
      priorities: ["Alle", "P0", "P1", "P2", "P3", "P4"].map((priority) => ({ value: priority, label: priority === "Alle" ? "Alle Prioritäten" : priority })),
    },
    filterStateIsDirty: filters.query !== ""
      || filters.scope !== "all"
      || filters.status !== "Alle"
      || filters.readiness !== "all"
      || filters.priority !== "Alle"
      || filters.epic !== "Alle"
      || filters.initiative !== "Alle"
      || filters.assignee !== "Alle"
      || filters.sort !== "rank"
      || filters.direction !== "asc",
  };
}

export function buildSelectedBacklogOverviewViewModel(model: BacklogModel, filters: BacklogTableFilters, canManageBacklog: boolean, retainedSelection?: BacklogModel["selection"]) {
  const selection = model.selection;
  const displayed = selection || retainedSelection;
  const selectionCurrent = Boolean(selection && (Object.keys(DEFAULT_BACKLOG_FILTERS) as Array<keyof BacklogTableFilters>).every(key =>
    selection.query.filters[key] === (key === "query" ? filters.query.trim().toLowerCase() : filters[key])));
  const byId = new Map(model.items.map(task => [task.id, task]));
  const ids = displayed?.itemIds || [];
  const parents = new Map(model.items.filter(task => task.taskType === "initiative").map(task => [task.id, task]));
  const records = ids.flatMap(id => {
    const task = byId.get(id);
    if (!task || task.taskType !== filters.level || task.taskType === "deliverable" && task.placement !== "backlog") return [];
    return [buildBacklogItem(task, parents, taskIsDone(task) ? 0 : displayed?.rankById[id] || 0)];
  });
  const controls = model.controls;
  const options = (label: string, values: readonly { value: string; label: string }[] | undefined, selected: string) => {
    const result = [{ value: "Alle", label }, ...(values || [])];
    if (selected !== "Alle" && !result.some(option => option.value === selected)) result.push({ value: selected, label: controls ? "Nicht verfügbar" : "Kontext wird geladen" });
    return result;
  };
  const references = {
    epic: controls?.epics,
    initiative: controls?.initiatives,
    assignee: controls?.assignees,
  };
  const filterView = buildBacklogFilterView(filters, (reference, value) =>
    references[reference]?.find(option => option.value === value)?.label || (controls ? "Nicht verfügbar" : "Kontext wird geladen"));
  const levelTasks = records.map(item => item.task);
  return { ...filterView, selectionCurrent, displayed: selectionCurrent || records.length ? displayed : undefined, allItems: records, visibleItems: records,
    orderedTasks: levelTasks.filter(task => !taskIsDone(task)).sort(byBacklogOrder), levelTasks, visibleLevelTasks: levelTasks, visibleTaskIds: new Set(levelTasks.map(task => task.id)),
    rankEditingEnabled: canManageBacklog && backlogUsesGlobalRank(filters) && selectionCurrent,
    filterOptions: { ...filterView.filterOptions,
      assignees: options("Alle Zuständigen", controls?.assignees, filters.assignee), epics: options("Alle Epics", controls?.epics, filters.epic),
      initiatives: options("Alle Initiativen", controls?.initiatives, filters.initiative),
      statuses: [{ value: "Alle", label: "Alle Status" }, ...(controls?.statuses[filters.level] || []).map(status => ({ value: status, label: status }))],
    },
  };
}
