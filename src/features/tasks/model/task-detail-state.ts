import { taskAssigneeLabel } from "@/lib/display";
import { effectiveTaskRelation, taskRelationsFor } from "@/lib/platform";
import type { Task, TaskRelation } from "@/lib/types";

export type TaskRelationshipRow = {
  relation: TaskRelation;
  linkedTaskId: string;
  task?: Task;
};

export type TaskRelationshipRows = {
  waitsOn: TaskRelationshipRow[];
  blocks: TaskRelationshipRow[];
  related: TaskRelationshipRow[];
};

export function buildTaskRelationshipRows(task: Task, tasks: Task[], relations: TaskRelation[]): TaskRelationshipRows {
  const taskById = new Map(tasks.map((item) => [item.id, item]));
  const relationGroups = taskRelationsFor(task.id, relations);
  const toRow = (relation: TaskRelation): TaskRelationshipRow | null => {
    const effective = effectiveTaskRelation(task.id, relation);
    if (!effective) return null;
    return {
      relation,
      linkedTaskId: effective.linkedTaskId,
      task: taskById.get(effective.linkedTaskId),
    };
  };
  const uniqueRows = (group: TaskRelation[]) => {
    const seen = new Set<string>();
    return group.flatMap((relation) => {
      const row = toRow(relation);
      if (!row || seen.has(row.linkedTaskId)) return [];
      seen.add(row.linkedTaskId);
      return [row];
    });
  };
  const waitsOn = uniqueRows(relationGroups.waitsOn);
  const blocks = uniqueRows(relationGroups.blocks);
  const directionalTaskIds = new Set([...waitsOn, ...blocks].map((row) => row.linkedTaskId));
  const related = uniqueRows(relationGroups.related).filter((row) => !directionalTaskIds.has(row.linkedTaskId));

  return {
    waitsOn,
    blocks,
    related,
  };
}

export function relationTargetOptionsForTask(task: Task, allTasks: Task[]) {
  return allTasks
    .filter((item) => item.id !== task.id && item.taskType !== "sub_issue")
    .map((item) => ({ value: item.id, label: `${item.title} · ${taskAssigneeLabel(item)}` }));
}
