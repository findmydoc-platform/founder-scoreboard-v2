import type { BacklogItem, BacklogSort, BacklogTableFilters } from "@/features/backlog/model/backlog-view-model";
import type { BacklogModel } from "@/features/backlog/model/backlog-read-model";
import { normalizeStatus } from "@/lib/status";
import type { Task } from "@/lib/types";

// Independent full-collection reference for verifying scoped database membership and ordering.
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

function filterBacklogItemsByQuery(items: BacklogItem[], query: string) {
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

function sortBacklogItems(items: BacklogItem[], sort: BacklogSort, direction: "asc" | "desc" = "asc") {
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

function filterBacklogItems(items: BacklogItem[], filters: BacklogTableFilters) {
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

function buildBacklogViewModel(model: BacklogModel) {
  const initiativeById = new Map(model.items.filter((item) => item.taskType === "initiative").map((initiative) => [initiative.id, initiative]));
  const orderedTasks = model.items
    .filter((task) => task.taskType === "deliverable" && task.placement === "backlog")
    .sort((left, right) => Number(taskIsDone(left)) - Number(taskIsDone(right)) || byBacklogOrder(left, right));
  const allItems = orderedTasks.map((task, index) => buildBacklogItem(task, initiativeById, taskIsDone(task) ? 0 : index + 1));
  return { allItems, orderedTasks: orderedTasks.filter(task => !taskIsDone(task)), visibleItems: allItems };
}

export function referenceLevelTasks(model: BacklogModel, filters: BacklogTableFilters) {
  const levelTasks = model.items.filter(task => task.taskType === filters.level);
  return levelTasks.filter((task) => {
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
}
