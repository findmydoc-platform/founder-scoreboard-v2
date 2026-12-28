import { ArrowDownToLine } from "lucide-react";
import { useCallback, type DragEvent } from "react";
import { boardColumnWidth, TaskCardSkeleton } from "@/features/tasks/molecules/task-board-skeleton";
import { TaskStatusBadge } from "@/features/tasks/atoms/task-status-control";
import { TaskCard, type TaskCardChildList } from "@/features/tasks/molecules/task-card";
import { groupDirectChildrenByParent } from "@/features/tasks/model/task-card-presentation";
import { DELIVERY_STATUSES } from "@/lib/status";
import type { Profile, Task, TaskBlocker, TaskRelation, TaskStatus } from "@/lib/types";

type ColumnLoading = import("@/features/planning/model/planning-board-query").PlanningBoardColumn & { disabled?: boolean; readStatus: import("@/features/planning/model/planning-state").PlanningReadStatus; onLoadMore(): void; onRefresh(): void };

type TaskBoardViewProps = {
  pendingSummaryIds?: ReadonlySet<string>;
  attentionById?: import("@/features/planning/model/planning-board-query").PlanningBoardResult["attentionById"];
  childListForTask?: (taskId: string) => TaskCardChildList;
  columns?: Partial<Record<TaskStatus, ColumnLoading>>;
  childProgressById?: import("@/features/planning/model/planning-board-query").PlanningBoardResult["childProgressById"];
  visibleTasks: Task[];
  relations: TaskRelation[];
  allTasks: Task[];
  blockers: TaskBlocker[];
  draggedTaskId: string | null;
  selectedTaskId?: string | null;
  dragOverStatus: TaskStatus | null;
  canChangeTaskStatus: (task: Task) => boolean;
  isTaskWritePending?: (task: Task) => boolean;
  assigneeProfileForTask: (task: Task) => Profile | undefined;
  onOpenTask: (taskId: string) => void;
  onBeginTaskEdit?: (task: Task) => void;
  onChangeTaskStatus: (task: Task, status: TaskStatus) => void;
  onMoveToBacklog: (task: Task) => void;
  onDragOverStatus: (status: TaskStatus | null) => void;
  onDropTask: (status: TaskStatus, event: DragEvent<HTMLElement>) => void;
  onDragStart?: (task: Task, event: DragEvent<HTMLElement>) => void;
  onDragEnd: () => void;
  viewerOpenSubIssueIdsByDeliverableId: Record<string, string[]>;
  showParentContext?: boolean;
};

export function TaskBoardView({
  columns,
  childProgressById,
  attentionById,
  pendingSummaryIds,
  childListForTask,
  visibleTasks,
  relations,
  allTasks,
  blockers,
  draggedTaskId,
  selectedTaskId = null,
  dragOverStatus,
  canChangeTaskStatus,
  isTaskWritePending,
  assigneeProfileForTask,
  onOpenTask,
  onChangeTaskStatus,
  onMoveToBacklog,
  onBeginTaskEdit,
  onDragOverStatus,
  onDropTask,
  onDragStart,
  onDragEnd,
  viewerOpenSubIssueIdsByDeliverableId,
  showParentContext = false,
}: TaskBoardViewProps) {
  const keepPageFocus = useCallback((button: HTMLButtonElement | null) => {
    if (!button) return;
    return () => {
      if (button.ownerDocument.activeElement === button) button.closest("section")?.focus({ preventScroll: true });
    };
  }, []);
  const directChildrenByParent = groupDirectChildrenByParent(allTasks);
  const cardsById = new Map(visibleTasks
    .filter(task => task.taskType === "deliverable" && task.placement === "board")
    .map(task => [task.id, task]));

  return (
    <div className="w-full min-w-0 overflow-hidden [contain:layout_paint]">
      <div
        className="flex w-full min-w-0 gap-3 overflow-x-auto overscroll-x-contain pb-3 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-inset"
        tabIndex={0}
        role="region"
        aria-label="Board nach Status"
        onKeyDown={(event) => {
          if (event.target !== event.currentTarget) return;
          if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
            event.preventDefault();
            event.currentTarget.scrollBy({ left: event.key === "ArrowRight" ? 280 : -280 });
          }
          if (event.key === "Home" || event.key === "End") {
            event.preventDefault();
            event.currentTarget.scrollTo({ left: event.key === "End" ? event.currentTarget.scrollWidth : 0 });
          }
        }}
      >
      {DELIVERY_STATUSES.map((status) => {
        const tasks = [...cardsById.values()].filter(task => task.status === status);
        const history = columns?.[status];
        const completedLabel = status === "Erledigt";
        const loading = history?.readStatus === "loading";
        const stale = history?.readStatus === "stale";
        const failed = history?.readStatus === "unavailable";
        const retainingCards = history?.availability === "not-loaded" && tasks.length > 0;
        const canRequestPage = Boolean(history?.continuation || stale || failed);
        const showReadStatus = history && (canRequestPage || !retainingCards && (loading || history.loaded !== history.total));
        const total = history ? history.total : tasks.length;
        const isEmpty = total === 0;
        const isDropTarget = dragOverStatus === status;
        const isAvailableEmptyTarget = Boolean(draggedTaskId) && isEmpty;
        return (
          <section
            key={status}
            tabIndex={-1}
            data-board-column-status={status}
            data-collapsed={isEmpty}
            aria-label={`${status}, ${total ?? "Anzahl unbekannt"} ${total === 1 ? "Deliverable" : "Deliverables"}${isEmpty ? ", eingeklappt" : ""}`}
            onDragOver={(event) => {
              event.preventDefault();
              event.dataTransfer.dropEffect = "move";
              onDragOverStatus(status);
            }}
            onDragLeave={(event) => {
              if (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget)) onDragOverStatus(null);
            }}
            onDrop={(event) => onDropTask(status, event)}
            className={`flex min-w-0 shrink-0 grow-0 flex-col overflow-hidden rounded-lg border bg-slate-50/80 transition-[width,border-color,background-color,box-shadow] duration-200 motion-reduce:transition-none ${
              isEmpty
                ? "w-24"
                : boardColumnWidth
            } ${
              isDropTarget
                ? "border-blue-500 bg-blue-50 ring-2 ring-blue-200"
                : isAvailableEmptyTarget
                  ? "border-blue-300 bg-blue-50/70"
                  : "border-slate-200"
            }`}
          >
            <div data-tour-id={`board-header-${status}`} className={`flex min-h-12 shrink-0 items-center border-b border-slate-200 bg-white py-2 ${isEmpty ? "justify-center gap-1 px-1" : "gap-2 px-3.5"}`}>
              <TaskStatusBadge status={status} size="sm" className={isEmpty ? "px-1! text-[11px]!" : undefined} />
              <span className="text-xs tabular-nums text-slate-600">({total ?? "?"})</span>
            </div>
            <div className={isEmpty ? "flex min-h-72 flex-1 items-start justify-center px-2 py-5" : "grid min-w-0 gap-2 p-2"}>
              {tasks.length ? tasks.map((task) => {
                const canUpdateStatus = canChangeTaskStatus(task);
                const workflowPending = isTaskWritePending?.(task) || false;
                return (
                  <TaskCard
                    key={task.id}
                    task={task}
                    assigneeProfile={assigneeProfileForTask(task)}
                    relations={relations}
                    allTasks={allTasks}
                    blockers={blockers}
                    childItems={directChildrenByParent.get(task.id) || []}
                    childProgress={childProgressById?.[task.id]}
                    attentionSignals={attentionById?.[task.id]}
                    summaryPending={pendingSummaryIds?.has(task.id)}
                    childList={childListForTask?.(task.id)}
                    onOpenTask={onOpenTask}
                    onStatusEditingStart={() => onBeginTaskEdit?.(task)}
                    onStatusChange={canUpdateStatus ? (status) => onChangeTaskStatus(task, status) : undefined}
                    onMoveToBacklog={canUpdateStatus ? () => onMoveToBacklog(task) : undefined}
                    workflowPending={workflowPending}
                    onDragStart={canUpdateStatus && !workflowPending ? onDragStart : undefined}
                    onDragEnd={onDragEnd}
                    statusOptions={canUpdateStatus ? [...DELIVERY_STATUSES] : undefined}
                    viewerOpenSubIssueIds={viewerOpenSubIssueIdsByDeliverableId[task.id] || []}
                    showParentContext={showParentContext}
                    isSelected={selectedTaskId === task.id}
                    isDragging={draggedTaskId === task.id}
                  />
                );
              }) : !isEmpty && !draggedTaskId && (loading || history?.readStatus === "not-loaded") ? (
                <TaskCardSkeleton />
              ) : (
                <div className={`flex flex-col items-center gap-2 text-center text-[11px] font-semibold leading-4 ${
                  draggedTaskId ? "text-blue-700" : "text-slate-400"
                }`}>
                  {draggedTaskId ? (
                    <>
                      <ArrowDownToLine size={18} aria-hidden="true" />
                      <span>{isDropTarget ? "Loslassen" : "Hier ablegen"}</span>
                    </>
                  ) : (
                    <span className="sr-only">{isEmpty ? "Keine Aufgaben in dieser Spalte." : "Karten sind noch nicht geladen."}</span>
                  )}
                </div>
              )}
              {history ? <div className={showReadStatus ? "grid gap-2" : "contents"}>
                <p role="status" aria-live="polite" className={showReadStatus && !retainingCards && (!loading || tasks.length > 0) ? "text-center text-xs text-slate-500" : "sr-only"}>
                  {retainingCards ? loading ? `${status} wird aktualisiert.` : "Bisherige Karten bleiben sichtbar."
                    : history.total === null ? loading ? `${status} wird geladen …` : "Anzahl unbekannt" : `${history.loaded} von ${history.total} geladen`}
                </p>
                {failed ? <p role="alert" className="text-xs text-slate-600">{retainingCards ? "Karten konnten nicht aktualisiert werden." : "Weitere Karten konnten nicht geladen werden."}</p> : null}
                {stale ? <p role="status" className="text-xs text-slate-600">Die Ergebnisliste hat sich geändert. Der angezeigte Stand ist veraltet.</p> : null}
                {canRequestPage ? <button ref={keepPageFocus} type="button" aria-disabled={loading || history.disabled} onClick={() => {
                  if (loading || history.disabled) return;
                  if (stale) history.onRefresh(); else history.onLoadMore();
                }} className="min-h-11 rounded-md border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-600 hover:border-blue-200 hover:bg-blue-50 hover:text-blue-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 aria-disabled:opacity-60">
                  {loading ? `${status} wird geladen …` : failed ? completedLabel ? "Erledigte erneut laden" : `${status} erneut laden` : stale ? completedLabel ? "Erledigte aktualisieren" : `${status} aktualisieren` : completedLabel ? "Weitere erledigte laden" : `Weitere Karten in ${status} laden`}
                </button> : null}
              </div> : null}
            </div>
          </section>
        );
      })}
      </div>
    </div>
  );
}
