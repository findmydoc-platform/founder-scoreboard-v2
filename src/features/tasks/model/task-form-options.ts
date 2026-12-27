import { initiativeOptionLabel, taskAssigneeLabel, taskAssigneeOptions } from "@/lib/display";
import type { Profile, Task, TaskRelationType, TaskType } from "@/lib/types";
import type { CustomSelectOption } from "@/shared/atoms/custom-select";

export const priorityOptions: CustomSelectOption[] = ["P0", "P1", "P2", "P3", "P4"].map((priority) => ({
  value: priority,
  label: priority,
}));

export const taskRelationTypeOptions: Array<CustomSelectOption & { value: TaskRelationType }> = [
  { value: "blocked_by", label: "Wartet auf" },
  { value: "blocks", label: "Blockiert" },
  { value: "relates_to", label: "Verknüpft mit" },
];

export function initiativeOptions(initiatives: Task[]): CustomSelectOption[] {
  return initiatives.map((initiative) => ({ value: initiative.id, label: initiativeOptionLabel(initiative) }));
}

export function parentDeliverableOptions(tasks: Task[], legacyInitiatives: Array<{ id: string; title: string }> = []): CustomSelectOption[] {
  const initiativeById = new Map([
    ...tasks.filter((item) => item.taskType === "initiative").map((initiative) => [initiative.id, initiative] as const),
    ...legacyInitiatives.map((initiative) => [initiative.id, initiative] as const),
  ]);
  return tasks
    .filter((task) => task.taskType === "deliverable" && task.status !== "Erledigt")
    .map((task) => {
      const initiative = initiativeById.get(task.parentTaskId);
      return {
        value: task.id,
        label: `${task.title} · ${initiative?.title || "Ohne Initiative"}`,
      };
    });
}

export function assigneeOptions(taskType: TaskType, profiles: Profile[]): CustomSelectOption[] {
  return taskAssigneeOptions(taskType, profiles);
}

export function relatedTaskOptions(tasks: Task[]): CustomSelectOption[] {
  return [
    { value: "", label: "Keine Abhängigkeit" },
    ...tasks
      .filter((task) => task.taskType !== "sub_issue")
      .map((task) => ({ value: task.id, label: `${task.title} · ${taskAssigneeLabel(task)}` })),
  ];
}
