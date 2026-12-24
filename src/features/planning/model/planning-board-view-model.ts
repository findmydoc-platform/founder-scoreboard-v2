import { sortTasks, taskText } from "@/features/planning/model/planning-app-model";
import { taskHasCriticalAttention } from "@/features/tasks/model/task-attention-signals";
import { hasGitHubIssue, hasOpenWaitingRelation, taskBelongsToProfile } from "@/lib/platform";
import { normalizeDeliveryStatus } from "@/lib/status";
import type { PlanningShellState, PlanningFilterPreferences, Profile } from "@/lib/types";

export function buildPlanningBoardViewModel({
  currentProfile,
  data,
  filters,
}: {
  currentProfile: Profile | null;
  data: PlanningShellState;
  filters: PlanningFilterPreferences;
}) {
  const normalizedQuery = filters.query.trim().toLocaleLowerCase("de");
  const taskById = new Map(data.tasks.map((task) => [task.id, task]));
  const viewerOpenSubIssueIdsByDeliverableId = currentProfile
    ? data.tasks.reduce<Record<string, string[]>>((subIssueIds, task) => {
        const isViewerOpenSubIssue = task.taskType === "sub_issue"
          && normalizeDeliveryStatus(task.status) !== "Erledigt"
          && taskBelongsToProfile(task, currentProfile);
        if (!isViewerOpenSubIssue) return subIssueIds;

        const parent = taskById.get(task.parentTaskId);
        const isForeignDeliverable = parent?.taskType === "deliverable" && parent.placement === "board"
          && !taskBelongsToProfile(parent, currentProfile);
        if (!parent || !isForeignDeliverable) return subIssueIds;

        (subIssueIds[parent.id] ??= []).push(task.id);
        return subIssueIds;
      }, {})
    : {};
  const visibleTasks = sortTasks(data.tasks.filter((task) => {
    if (task.taskType !== "deliverable" || task.placement !== "board") return false;
    const normalized = normalizeDeliveryStatus(task.status);
    let matchesQuery = true;
    if (normalizedQuery) {
      const parent = task.parentTaskId ? taskById.get(task.parentTaskId) : undefined;
      const initiative = parent?.taskType === "initiative" ? parent : null;
      matchesQuery = [
        taskText(task),
        normalized,
        initiative?.title || "",
        initiative?.strategy?.goal || "",
      ].join(" ").toLocaleLowerCase("de").includes(normalizedQuery);
    }
    const matchesAssignee = filters.assignee === "Alle" || task.assignee === filters.assignee || task.assigneeId === filters.assignee;
    const matchesStatus = filters.status === "Alle" || normalized === filters.status;
    const matchesPriority = filters.priority === "Alle" || task.priority === filters.priority;
    const matchesInitiative = filters.initiativeId === "Alle" || task.parentTaskId === filters.initiativeId;
    const matchesWorkstream = filters.workstream === "Alle" || task.workstream === filters.workstream;
    const targetDate = task.targetDate || task.fixedDate || "";
    const matchesTargetFrom = !filters.targetFrom || targetDate >= filters.targetFrom;
    const matchesTargetTo = !filters.targetTo || targetDate <= filters.targetTo;
    const matchesRisk = filters.risk === "Alle"
      || filters.risk === "critical" && taskHasCriticalAttention(task, data)
      || filters.risk === "blocked" && (normalized === "Blockiert" || Boolean(task.dependsOn) || hasOpenWaitingRelation(task.id, data.tasks, data.taskRelations))
      || filters.risk === "github" && !hasGitHubIssue(task);
    const matchesQuick = !filters.quick.length || filters.quick.some((quickFilter) => (
      quickFilter === "mine" && (taskBelongsToProfile(task, currentProfile) || Boolean(viewerOpenSubIssueIdsByDeliverableId[task.id]?.length))
      || quickFilter === "open" && normalized === "Offen"
      || quickFilter === "critical" && taskHasCriticalAttention(task, data)
      || quickFilter === "blocked" && (normalized === "Blockiert" || Boolean(task.dependsOn) || hasOpenWaitingRelation(task.id, data.tasks, data.taskRelations))
      || quickFilter === "high" && ["P0", "P1"].includes(task.priority)
    ));

    return matchesQuery && matchesAssignee && matchesStatus && matchesPriority && matchesInitiative
      && matchesWorkstream && matchesTargetFrom && matchesTargetTo && matchesRisk && matchesQuick;
  }));

  return {
    visibleTasks,
    viewerOpenSubIssueIdsByDeliverableId,
    metrics: {
      total: visibleTasks.length,
      open: visibleTasks.filter((task) => normalizeDeliveryStatus(task.status) !== "Erledigt").length,
      blocked: visibleTasks.filter((task) => task.dependsOn || hasOpenWaitingRelation(task.id, data.tasks, data.taskRelations) || normalizeDeliveryStatus(task.status) === "Blockiert").length,
      done: visibleTasks.filter((task) => normalizeDeliveryStatus(task.status) === "Erledigt").length,
    },
  };
}
