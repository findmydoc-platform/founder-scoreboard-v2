import type { Task } from "@/lib/types";

type TaskDetailPlanningViewInput = {
  task: Task;
  allTasks: Task[];
  canManageTaskMeta: boolean;
  canReparentSubIssue: boolean;
};

export function taskDetailPlanningView({
  task,
  allTasks,
  canManageTaskMeta,
  canReparentSubIssue,
}: TaskDetailPlanningViewInput) {
  const currentParent = allTasks.find((item) => item.id === task.parentTaskId) || null;
  const initiatives = allTasks.filter((item) => item.taskType === "initiative");
  const epics = allTasks.filter((item) => item.taskType === "epic");
  const currentInitiative = initiatives.find(item => item.id === (task.taskType === "sub_issue" ? currentParent?.parentTaskId : task.parentTaskId));
  const kind = task.taskType === "sub_issue"
    ? "sub_issue"
    : task.taskType === "epic" || task.taskType === "initiative"
      ? "strategic"
      : "deliverable";

  return {
    kind,
    currentParent,
    currentInitiative,
    initiatives,
    epics,
    targetDate: task.targetDate || "",
    canEditPlanning: task.taskType === "sub_issue" ? canReparentSubIssue : canManageTaskMeta,
  } as const;
}
