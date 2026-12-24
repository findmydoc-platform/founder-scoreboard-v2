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

export function filterBacklogItemsByQuery(items: BacklogItem[], query: string) {
  const queryValue = query.trim().toLowerCase();
  if (!queryValue) return items;
  return items.filter((item) => [
    item.task.title,
    item.task.description,
    item.task.priority,
    item.task.assignee,
    item.initiative?.title || "",
  ].join(" ").toLowerCase().includes(queryValue));
}

export function sortBacklogItems(items: BacklogItem[], sort: BacklogSort, direction: "asc" | "desc" = "asc") {
  const priorityRank: Record<string, number> = { P0: 0, P1: 1, P2: 2, P3: 3, P4: 4 };
  return [...items].sort((left, right) => {
    let comparison = 0;
    if (sort === "priority") comparison = (priorityRank[left.task.priority] ?? 9) - (priorityRank[right.task.priority] ?? 9);
    else if (sort === "title") comparison = left.task.title.localeCompare(right.task.title, "de");
    else if (sort === "initiative") comparison = (left.initiative?.title || "").localeCompare(right.initiative?.title || "", "de");
    else if (sort === "assignee") comparison = (left.task.assignee || "").localeCompare(right.task.assignee || "", "de");
    else if (sort === "status") comparison = normalizeStatus(left.task.status).localeCompare(normalizeStatus(right.task.status), "de");
    else comparison = (left.rank || Infinity) - (right.rank || Infinity);
    return (direction === "desc" ? -comparison : comparison) || byBacklogOrder(left.task, right.task);
  });
}

export function filterBacklogItems(items: BacklogItem[], filters: BacklogTableFilters) {
  return filterBacklogItemsByQuery(items, filters.query).filter((item) => {
    const statusMatches = filters.status === "Alle" || normalizeStatus(item.task.status) === filters.status;
    const priorityMatches = filters.priority === "Alle" || item.task.priority === filters.priority;
    const initiativeMatches = filters.initiative === "Alle" || item.task.parentTaskId === filters.initiative;
    const assigneeMatches = filters.assignee === "Alle" || item.task.assigneeId === filters.assignee || item.task.assignee === filters.assignee;
    return statusMatches && priorityMatches && initiativeMatches && assigneeMatches;
  });
}

export function buildBacklogTableViewModel(model: BacklogModel, filters: BacklogTableFilters) {
  const workspace = buildBacklogViewModel(model);
  const visibleItems = sortBacklogItems(filterBacklogItems(workspace.visibleItems, filters), filters.sort, filters.direction);
  return { ...workspace, visibleItems };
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

export function buildBacklogOverviewViewModel(
  model: BacklogModel,
  filters: BacklogTableFilters,
  canManageBacklog: boolean,
) {
  const table = buildBacklogTableViewModel(model, filters);
  const levelTasks = model.items.filter((task) => task.taskType === filters.level);
  const visibleLevelTasks = filters.level === "deliverable"
    ? table.visibleItems.map((item) => item.task)
    : levelTasks.filter((task) => {
      const query = filters.query.trim().toLocaleLowerCase("de");
      const matchesQuery = !query || [
        task.title,
        task.description,
        task.assignee,
        task.priority,
        task.workstream,
      ].join(" ").toLocaleLowerCase("de").includes(query);
      const matchesStatus = filters.status === "Alle" || normalizeStatus(task.status) === filters.status;
      const matchesPriority = filters.priority === "Alle" || task.priority === filters.priority;
      const matchesAssignee = filters.assignee === "Alle" || task.assigneeId === filters.assignee || task.assignee === filters.assignee;
      const matchesEpic = filters.level !== "initiative" || filters.epic === "Alle" || task.parentTaskId === filters.epic;
      return matchesQuery && matchesStatus && matchesPriority && matchesAssignee && matchesEpic;
    });
  const filterView = buildBacklogFilterView(filters, (reference, value) => reference === "assignee"
    ? model.people.find((profile) => profile.id === value)?.name || value
    : model.items.find((task) => task.id === value)?.title || value);

  return {
    ...table,
    ...filterView,
    filterOptions: {
      ...filterView.filterOptions,
      assignees: [{ value: "Alle", label: "Alle Zuständigen" }, ...model.people.map((profile) => ({ value: profile.id, label: profile.name }))],
      epics: [{ value: "Alle", label: "Alle Epics" }, ...model.items.filter((task) => task.taskType === "epic").map((task) => ({ value: task.id, label: task.title }))],
      initiatives: [{ value: "Alle", label: "Alle Initiativen" }, ...model.items.filter((task) => task.taskType === "initiative").map((task) => ({ value: task.id, label: task.title }))],
      statuses: [{ value: "Alle", label: "Alle Status" }, ...Array.from(new Set(levelTasks.map((task) => normalizeStatus(task.status)))).map((status) => ({ value: status, label: status }))],
    },
    levelTasks,
    rankEditingEnabled: canManageBacklog && backlogUsesGlobalRank(filters),
    visibleLevelTasks,
    visibleTaskIds: new Set(visibleLevelTasks.map((task) => task.id)),
  };
}

export function buildBacklogViewModel(model: BacklogModel) {
  const initiativeById = new Map(model.items.filter((item) => item.taskType === "initiative").map((initiative) => [initiative.id, initiative]));
  const orderedTasks = model.items
    .filter((task) => task.taskType === "deliverable" && task.placement === "backlog")
    .sort((left, right) => Number(taskIsDone(left)) - Number(taskIsDone(right)) || byBacklogOrder(left, right));
  const allItems = orderedTasks.map((task, index) => buildBacklogItem(task, initiativeById, taskIsDone(task) ? 0 : index + 1));
  return { allItems, orderedTasks: orderedTasks.filter(task => !taskIsDone(task)), visibleItems: allItems };
}

export function buildSelectedBacklogOverviewViewModel(model: BacklogModel, filters: BacklogTableFilters, canManageBacklog: boolean) {
  const selection = model.selection;
  const selectionCurrent = Boolean(selection && (Object.keys(DEFAULT_BACKLOG_FILTERS) as Array<keyof BacklogTableFilters>).every(key =>
    selection.query.filters[key] === (key === "query" ? filters.query.trim().toLowerCase() : filters[key])));
  const byId = new Map(model.items.map(task => [task.id, task]));
  const ids = selection?.itemIds || model.items.filter(task => task.taskType === filters.level).map(task => task.id);
  const parents = new Map(model.items.filter(task => task.taskType === "initiative").map(task => [task.id, task]));
  const records = ids.flatMap(id => {
    const task = byId.get(id);
    if (!task || task.taskType !== filters.level || task.taskType === "deliverable" && task.placement !== "backlog") return [];
    return [buildBacklogItem(task, parents, taskIsDone(task) ? 0 : selection?.rankById[id] || 0)];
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
  return { ...filterView, selectionCurrent, allItems: records, visibleItems: records,
    orderedTasks: levelTasks.filter(task => !taskIsDone(task)).sort(byBacklogOrder), levelTasks, visibleLevelTasks: levelTasks, visibleTaskIds: new Set(levelTasks.map(task => task.id)),
    rankEditingEnabled: canManageBacklog && backlogUsesGlobalRank(filters) && selectionCurrent,
    filterOptions: { ...filterView.filterOptions,
      assignees: options("Alle Zuständigen", controls?.assignees, filters.assignee), epics: options("Alle Epics", controls?.epics, filters.epic),
      initiatives: options("Alle Initiativen", controls?.initiatives, filters.initiative),
      statuses: [{ value: "Alle", label: "Alle Status" }, ...(controls?.statuses[filters.level] || []).map(status => ({ value: status, label: status }))],
    },
  };
}
