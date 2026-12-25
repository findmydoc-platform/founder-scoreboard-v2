import { ArrowDown, ArrowUp, ChevronsDown, ChevronsUp, GripVertical } from "lucide-react";
import { useState, type DragEvent } from "react";
import type { BacklogMoveAction, BacklogMoveResult } from "@/features/backlog/model/backlog-ordering";
import type { Task } from "@/lib/types";
import { CustomActionMenu } from "@/shared/molecules/custom-action-menu";

const actions = [
  { id: "top", label: "Ganz nach oben", icon: ChevronsUp },
  { id: "up", label: "Eine Position nach oben", icon: ArrowUp },
  { id: "down", label: "Eine Position nach unten", icon: ArrowDown },
  { id: "bottom", label: "Ganz nach unten", icon: ChevronsDown },
] as const;

export function BacklogTaskActions({ task, rank, lastRank, canReorder, isReordering, orderedTasks, onDragEnd, onDragStart, onMoveTask }: {
  task: Task;
  rank: number;
  lastRank?: number;
  canReorder: boolean;
  isReordering: boolean;
  orderedTasks: readonly Task[];
  onDragEnd: () => void;
  onDragStart: (event: DragEvent<HTMLButtonElement>) => void;
  onMoveTask: (taskId: string, action: BacklogMoveAction, shown?: readonly Task[]) => BacklogMoveResult;
}) {
  const [basis, setBasis] = useState<readonly Task[] | null>(null);
  const rankReason = !canReorder ? "Rangaktionen sind in der ungefilterten Backlog-Rangfolge verfügbar."
    : isReordering ? "Die Rangfolge wird gerade gespeichert." : "";
  return (
    <CustomActionMenu
      label={`Aktionen für ${task.title}`}
      triggerAriaLabel={`Backlog-Aktionen für ${task.title}`}
      triggerIcon={<GripVertical size={17} aria-hidden="true" />}
      triggerClassName="h-11 min-h-11 w-11 rounded-md border-0 bg-transparent p-0 text-slate-500 hover:bg-blue-50 hover:text-blue-700"
      triggerButtonProps={{ draggable: !rankReason, onDragEnd, onDragStart, title: canReorder ? "Ziehen oder Aktionsmenü öffnen" : "Aktionsmenü öffnen" }}
      onOpenChange={open => setBasis(open ? structuredClone(orderedTasks) : null)}
      groups={[{ id: "rank", label: "Rangfolge", items: actions.map(({ id, label, icon: Icon }) => {
        const upward = id === "top" || id === "up";
        const atBoundary = upward ? rank === 1 : rank === lastRank;
        const disabledReason = rankReason || (atBoundary ? `Die Aufgabe steht bereits an ${upward ? "erster" : "letzter"} Stelle.` : "");
        return {
          id, label, icon: <Icon size={15} />,
          disabled: Boolean(disabledReason), disabledReason,
          onSelect: () => onMoveTask(task.id, id, basis || orderedTasks),
        };
      }) }]}
    />
  );
}
