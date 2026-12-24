"use client";

import { useRef, useState, type DragEvent } from "react";
import type { BacklogMoveAction, BacklogMoveResult, BacklogPlacement } from "@/features/backlog/model/backlog-ordering";
import { BacklogTaskActions } from "@/features/backlog/molecules/backlog-task-actions";
import type { BacklogItem, BacklogSort, BacklogTableFilters } from "@/features/backlog/model/backlog-view-model";
import { TaskReferenceLink } from "@/features/tasks/atoms/task-reference-link";
import { TaskStatusBadge } from "@/features/tasks/atoms/task-status-control";
import { normalizeStatus, priorityBadgeTone } from "@/lib/status";
import type { Task } from "@/lib/types";
import { CustomSelect } from "@/shared/atoms/custom-select";
import { classNames, UiBadge } from "@/shared/atoms/ui-primitives";
import { DataCell, DataColumnHeader, DataEmptyRow, DataHeaderCell, DataRow, DataTableFrame, DataTableHead } from "@/shared/molecules/data-surface";

const sortColumns = [
  { id: "rank", label: "Rang" },
  { id: "title", label: "Titel" },
  { id: "initiative", label: "Initiative" },
  { id: "assignee", label: "Zuständig" },
  { id: "priority", label: "Priorität" },
  { id: "status", label: "Status" },
] as const;

const mobileSortOptions = sortColumns.flatMap(({ id, label }) => ([
  { value: `${id}:asc`, label: `${label} aufsteigend` },
  { value: `${id}:desc`, label: `${label} absteigend` },
]));

function dropPlacement(event: DragEvent<HTMLTableRowElement>): BacklogPlacement {
  const bounds = event.currentTarget.getBoundingClientRect();
  return event.clientY < bounds.top + bounds.height / 2 ? "before" : "after";
}

export function BacklogRankTable({ canManageBacklog, canReorder, filters, isReordering, items, orderedTasks, lastRank,
  totalItems, assigneeLabel, onFiltersChange, onMoveTask, onOpenTask, onReorderTask }: {
  canManageBacklog: boolean;
  canReorder: boolean;
  filters: BacklogTableFilters;
  isReordering: boolean;
  items: BacklogItem[];
  orderedTasks: readonly Task[];
  lastRank?: number;
  totalItems: number;
  assigneeLabel: (task: Task) => string;
  onFiltersChange: (patch: Partial<BacklogTableFilters>) => void;
  onMoveTask: (taskId: string, action: BacklogMoveAction, shown?: readonly Task[]) => BacklogMoveResult;
  onOpenTask: (taskId: string) => void;
  onReorderTask: (source: string, target: string, placement: BacklogPlacement, shown: readonly Task[]) => BacklogMoveResult;
}) {
  const drag = useRef<{ id: string; tasks: readonly Task[] } | null>(null);
  const [draggedTaskId, setDraggedTaskId] = useState("");
  const [dropTarget, setDropTarget] = useState<{ id: string; placement: BacklogPlacement } | null>(null);
  const finishDrag = () => { drag.current = null; setDraggedTaskId(""); setDropTarget(null); };
  const enabled = canReorder && !isReordering;
  const rowActions = ({ task, rank }: BacklogItem) => canManageBacklog && rank > 0 ? (
    <BacklogTaskActions task={task} rank={rank} lastRank={lastRank} canReorder={canReorder} isReordering={isReordering}
      orderedTasks={orderedTasks} onMoveTask={onMoveTask} onDragEnd={finishDrag} onDragStart={event => {
        if (!enabled) { event.preventDefault(); return; }
        drag.current = { id: task.id, tasks: structuredClone(orderedTasks) };
        setDraggedTaskId(task.id);
        event.dataTransfer.effectAllowed = "move";
        event.dataTransfer.setData("text/plain", task.id);
      }} />
  ) : null;
  const title = ({ task }: BacklogItem) => <TaskReferenceLink task={task} onOpenTask={onOpenTask} prefetch={false}
    className="font-semibold text-slate-950 [overflow-wrap:anywhere]">{task.title}</TaskReferenceLink>;
  const priority = ({ task }: BacklogItem) => <UiBadge tone={priorityBadgeTone(task.priority)} shape="rectangular">{task.priority}</UiBadge>;
  const status = ({ task }: BacklogItem) => <TaskStatusBadge status={normalizeStatus(task.status)} size="sm" />;
  const empty = "Keine Deliverables für diese Auswahl.";

  return (
    <div className="min-w-0" data-tour-id="backlog-rank-table">
      <DataTableFrame
        title="Backlog-Rangfolge"
        className="[&_h2]:sr-only"
        caption="Backlog-Rangfolge"
        description="Der Rang bestimmt die Reihenfolge. Die Priorität zeigt die Dringlichkeit."
        results={[{ id: "backlog", visibleCount: items.length, totalCount: totalItems }]}
        filtering={{ mode: "external", labelledBy: "backlog-data-filters" }}
        minWidth={720}
        surfaceVariant="structural"
        mobileContentBreakpoint="xl"
        mobileContent={(
          <div className="grid divide-y divide-slate-200 bg-white">
            <div className="px-4 py-2">
              <CustomSelect aria-label="Backlog-Rangfolge sortieren" options={mobileSortOptions}
                value={`${filters.sort}:${filters.direction}`} className="h-11 w-full max-w-64" onChange={value => {
                  const [sort, direction] = value.split(":") as [BacklogSort, BacklogTableFilters["direction"]];
                  onFiltersChange({ sort, direction });
                }} />
            </div>
            {items.map(item => (
              <article key={item.task.id} className="flex min-w-0 items-start justify-between gap-2 px-4 py-3">
                <div className="grid min-w-0 gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    {item.rank ? <span className="font-mono text-xs font-semibold text-slate-600">#{item.rank}</span> : null}
                    {priority(item)}{status(item)}
                  </div>
                  {title(item)}
                  <span className="text-xs text-slate-600">{item.initiative?.title || "Ohne Initiative"} · {assigneeLabel(item.task)}</span>
                </div>
                {rowActions(item)}
              </article>
            ))}
            {!items.length ? <p className="px-4 py-8 text-sm text-slate-600">{empty}</p> : null}
          </div>
        )}
      >
        <DataTableHead>
          <tr>
            {canManageBacklog ? <DataHeaderCell><span className="sr-only">Rangaktionen</span></DataHeaderCell> : null}
            {sortColumns.map(({ id, label }) => <DataColumnHeader key={id} label={label}
              direction={filters.sort === id ? filters.direction : null}
              onSort={() => onFiltersChange({ sort: id, direction: filters.sort === id && filters.direction === "asc" ? "desc" : "asc" })} />)}
          </tr>
        </DataTableHead>
        <tbody>
          {items.map(item => {
            const { id } = item.task;
            const target = dropTarget?.id === id ? dropTarget : null;
            const validDrop = () => enabled && item.rank > 0 && drag.current && drag.current.id !== id;
            return <DataRow key={id} onDragOver={event => {
              if (!validDrop()) return;
              event.preventDefault();
              event.dataTransfer.dropEffect = "move";
              setDropTarget({ id, placement: dropPlacement(event) });
            }} onDragLeave={event => {
              if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDropTarget(value => value?.id === id ? null : value);
            }} onDrop={event => {
              if (!validDrop() || !drag.current) return;
              event.preventDefault();
              onReorderTask(drag.current.id, id, target?.placement || dropPlacement(event), drag.current.tasks);
              finishDrag();
            }} className={classNames(target?.placement === "before" && "border-t-4 border-t-blue-700", target?.placement === "after" && "border-b-4 border-b-blue-700", draggedTaskId === id && "opacity-55")}>
              {canManageBacklog ? <DataCell>{rowActions(item)}</DataCell> : null}
              <DataCell className="font-semibold text-slate-600">{item.rank ? `#${item.rank}` : ""}</DataCell>
              <DataCell className="max-w-sm">{title(item)}</DataCell>
              <DataCell className="max-w-40 text-xs text-slate-600">{item.initiative?.title || "Ohne Initiative"}</DataCell>
              <DataCell className="text-xs text-slate-600">{assigneeLabel(item.task)}</DataCell>
              <DataCell>{priority(item)}</DataCell>
              <DataCell>{status(item)}</DataCell>
            </DataRow>;
          })}
          {!items.length ? <DataEmptyRow colSpan={sortColumns.length + Number(canManageBacklog)}>{empty}</DataEmptyRow> : null}
        </tbody>
      </DataTableFrame>
      {isReordering ? <p role="status" className="bg-blue-50 px-4 py-3 text-xs font-semibold text-blue-800">Rangfolge wird gespeichert …</p> : null}
    </div>
  );
}
