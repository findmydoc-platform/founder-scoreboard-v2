"use client";

import { useEffect, useLayoutEffect, useRef } from "react";
import { RefreshCw } from "lucide-react";
import type { PlanningAppController } from "@/features/planning/hooks/use-planning-app-controller";
import { taskAssigneeProfile } from "@/features/tasks/model/task-card-presentation";
import { DELIVERY_STATUSES } from "@/lib/status";
import type { Task, TaskStatus } from "@/lib/types";
import { TaskSaveNotice } from "@/features/tasks/molecules/task-save-notice";
import { TaskBoardView } from "@/features/tasks/organisms/task-board-view";
import { UiButton, UiNotice } from "@/shared/atoms/ui-primitives";

function isCardInteraction(target: EventTarget | null) {
  return target instanceof Element && Boolean(target.closest("article"));
}

export function PlanningTaskViewRenderer({ controller }: { controller: PlanningAppController }) {
  const {
    canChangeTaskStatus: mayChangeTaskStatus,
    data,
    dragOverStatus,
    draggedTaskId,
    dropTaskOnStatus,
    endTaskDrag,
    filters: requestedFilters,
    filtersAvailable,
    startTaskPanel: openTaskPanel,
    selectedTaskId,
    setDragOverStatus,
    startTaskDrag,
    updateBoardTask,
    beginBoardTaskEdit,
    boardTaskEditConflict,
    resaveBoardTask,
    reloadBoardTaskConflict,
    viewerOpenSubIssueIdsByDeliverableId,
    visibleTasks,
  } = controller;
  const filters = controller.displayedPlanningQuery?.filters || requestedFilters;
  const resultsRef = useRef<HTMLElement>(null);
  const focusInteraction = useRef<(() => void) | undefined>(undefined);
  const pointerInteraction = useRef<(() => void) | undefined>(undefined);
  const focusedResult = useRef<HTMLElement | null>(null);
  const board = controller.planningBoard;
  const result = board?.result;
  const acceptedQuery = result?.queryKey;
  const planningState = controller.planningState;
  const visibleColumnDemand = controller.workspace === "planning" && controller.planningQueryReady !== false
    ? DELIVERY_STATUSES.filter(status => result?.columns[status]?.availability === "not-loaded"
      && board.columnReadStatus?.[status] === "not-loaded").join("|")
    : "";
  useEffect(() => {
    if (!visibleColumnDemand) return;
    for (const status of visibleColumnDemand.split("|")) void planningState.loadBoardColumn(status as TaskStatus);
  }, [planningState, visibleColumnDemand]);
  const previousQuery = useRef(acceptedQuery);
  const positionQuery = useRef(acceptedQuery || "planning");
  useLayoutEffect(() => {
    const saved = controller.planningState.planningInteraction().position;
    if (saved?.queryKey === positionQuery.current) {
      resultsRef.current?.querySelector('[aria-label="Board nach Status"]')?.scrollTo({ left: saved.left });
      window.scrollTo({ top: saved.top });
    }
    const remember = () => {
      const board = resultsRef.current?.querySelector('[aria-label="Board nach Status"]');
      controller.planningState.rememberPlanningInteraction({ position: { queryKey: positionQuery.current, top: window.scrollY, left: board?.scrollLeft || 0 } });
    };
    window.addEventListener("scroll", remember, { capture: true, passive: true });
    return () => window.removeEventListener("scroll", remember, true);
  }, [controller.planningState]);
  useEffect(() => {
    const finishPointer = () => { pointerInteraction.current?.(); pointerInteraction.current = undefined; };
    window.addEventListener("pointerup", finishPointer);
    window.addEventListener("pointercancel", finishPointer);
    window.addEventListener("dragend", finishPointer);
    return () => {
      focusInteraction.current?.(); finishPointer();
      window.removeEventListener("pointerup", finishPointer);
      window.removeEventListener("pointercancel", finishPointer);
      window.removeEventListener("dragend", finishPointer);
    };
  }, []);
  useLayoutEffect(() => {
    if (previousQuery.current && acceptedQuery && previousQuery.current !== acceptedQuery) {
      resultsRef.current?.querySelector('[aria-label="Board nach Status"]')?.scrollTo({ left: 0 });
      window.scrollTo({ top: 0 });
    }
    previousQuery.current = acceptedQuery;
    positionQuery.current = acceptedQuery || "planning";
    if (focusedResult.current && !focusedResult.current.isConnected) {
      focusInteraction.current?.();
      focusInteraction.current = undefined;
      focusedResult.current = null;
      if (document.activeElement === document.body) resultsRef.current?.focus({ preventScroll: true });
    }
  });

  const deniedChildListIds = board?.deniedChildListIds || [];
  const summaryRequests = result?.summaryRequests;
  const summariesStale = board?.freshness === "stale";
  const summaryStatus = summaryRequests?.some(request => request.status === "unavailable") ? "unavailable"
    : summaryRequests?.some(request => request.status === "loading") ? "loading" : "current";
  const summaryLabel = summariesStale ? "Fortschritt und Signale veraltet."
    : summaryStatus === "loading" ? "Fortschritt und Signale werden geladen …"
    : summaryStatus === "unavailable" ? "Fortschritt und Signale unbekannt."
      : result?.cardIds.every(id => result.attentionById?.[id] != null)
        ? "Fortschritt und Signale aktuell." : "Kindfortschritt aktuell. Signale unbekannt.";

  const canChangeTaskStatus = (task: Task) => mayChangeTaskStatus(task) && planningState.taskDetail(task.id).saveStatus !== "unconfirmed";
  const isTaskWritePending = (task: Task) => planningState.taskDetail(task.id).saveStatus === "saving";
  const boardTasks = result ? [...board.tasks] : visibleTasks;
  if (!filtersAvailable) return null;
  if (controller.workspace === "planning" && board?.readStatus === "forbidden") return <UiNotice role="alert" tone="danger">Planung darf nicht geladen werden.</UiNotice>;
  if (board?.requiresQueryRead && deniedChildListIds.length) return <UiNotice role="alert" tone="danger">
    Kinder dürfen nicht geladen werden.
    <UiButton type="button" aria-disabled={deniedChildListIds.some(id => controller.planningState.taskDetail(id).childrenReadStatus === "loading")} onClick={() => {
      if (deniedChildListIds.some(id => controller.planningState.taskDetail(id).childrenReadStatus === "loading")) return;
      void Promise.all(deniedChildListIds.map(id => controller.planningState.loadTaskDetail(id, { area: "children" }))).then(results => { if (results.every(result => result.ok)) void controller.retryPlanningQuery(); });
    }}>Kinder erneut laden</UiButton>
  </UiNotice>;
  if (controller.planningQueryReady === false && !board?.query) return <UiNotice role="status" tone="info">
    {board?.readStatus === "unavailable" ? "Diese Ansicht konnte nicht geladen werden." : "Planung wird geladen …"}
    {board?.readStatus === "unavailable" ? <UiButton type="button" onClick={() => void controller.retryPlanningQuery()}>Ansicht erneut laden</UiButton> : null}
  </UiNotice>;

  return (
    <section ref={resultsRef} aria-label="Planungsergebnisse" tabIndex={-1}
      onFocusCapture={event => {
        focusedResult.current = event.target as HTMLElement;
        if (!isCardInteraction(event.target)) return;
        focusInteraction.current ||= controller.planningState.beginBoardInteraction();
      }}
      onBlurCapture={event => {
        if (event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget) && isCardInteraction(event.relatedTarget)) return;
        focusInteraction.current?.(); focusInteraction.current = undefined;
      }}
      onPointerDownCapture={event => { if (isCardInteraction(event.target)) pointerInteraction.current ||= controller.planningState.beginBoardInteraction(); }}
      onPointerUpCapture={() => { pointerInteraction.current?.(); pointerInteraction.current = undefined; }}
      onPointerCancelCapture={() => { pointerInteraction.current?.(); pointerInteraction.current = undefined; }}
      onDragEndCapture={() => { pointerInteraction.current?.(); pointerInteraction.current = undefined; }}
    >
      {summaryRequests?.length ? <div role="status" aria-label={summaryLabel} className="mx-4 mb-3 flex min-h-11 items-center gap-2 text-xs leading-5 text-slate-600 lg:mx-6">
        <span className="min-w-0 flex-1">{summaryLabel}</span>
        <UiButton type="button" aria-label="Fortschritt und Signale erneut laden" disabled={summariesStale || summaryStatus === "current"}
          className={summariesStale || summaryStatus === "current" ? "invisible min-h-11" : "min-h-11"}
          onClick={() => { void controller.planningState.refreshBoardSummaries(); }}>Erneut laden</UiButton>
      </div> : null}
      {(board?.freshness === "stale" || board?.readStatus === "loading") ? <span role="status" aria-label={board?.readStatus === "loading" ? "Planung wird aktualisiert" : "Planung veraltet"} title={board?.readStatus === "loading" ? "Planung wird aktualisiert" : "Planung veraltet"} className="mx-6 inline-flex text-slate-500">
        <RefreshCw size={14} aria-hidden="true" className={board?.readStatus === "loading" ? "animate-spin motion-reduce:animate-none" : undefined} />
      </span> : null}
      {controller.planningQueryReady === false ? <UiNotice role="status" aria-label="Vorherige Suchergebnisse" tone="info">
        {`Vorherige Suche: ${board?.query?.filters.query || "ohne Suchtext"}. ${board?.readStatus === "unavailable" ? "Neue Ergebnisse konnten nicht geladen werden." : "Neue Ergebnisse werden geladen …"}`}
        {board?.readStatus === "unavailable" ? <UiButton type="button" onClick={() => void controller.retryPlanningQuery()}>Ansicht erneut laden</UiButton> : null}
      </UiNotice> : null}
      {deniedChildListIds.length > 0 ? <UiNotice role="alert" tone="danger">
        Kinder dürfen nicht geladen werden.
        <UiButton type="button" onClick={() => { for (const taskId of deniedChildListIds) void controller.planningState.loadTaskDetail(taskId, { area: "children" }); }}>Kinder erneut laden</UiButton>
      </UiNotice> : null}
      {controller.workspace === "planning" && board?.readStatus === "unavailable" ? <UiNotice tone="info" role="alert">
        Der aktuelle Stand konnte nicht geladen werden. Deine geladenen Karten bleiben sichtbar.
        <UiButton type="button" onClick={() => void controller.planningState.refreshWorkspace("planning")}>Planung erneut laden</UiButton>
      </UiNotice> : null}
      {data.tasks.map(task => <TaskSaveNotice key={task.id} taskTitle={controller.planningState.taskDetail(task.id).task ? task.title : "Aufgabe"} saves={controller.planningState.taskSaves(task.id)} labels={{ profiles: data.profiles, tasks: data.tasks, sprints: data.sprints }} onCheck={() => controller.planningState.checkTaskSave(task.id)} />)}
      {boardTaskEditConflict ? <UiNotice tone="info" role="alert" className="mb-4">
        <p>Die Aufgabe wurde inzwischen geändert. Deine Eingaben bleiben erhalten.</p>
        <p className="mt-2">Aktuell gespeichert: {boardTaskEditConflict.serverTask?.title || "Noch nicht verfügbar"}</p>
        <UiButton size="lg" type="button" disabled={!boardTaskEditConflict.canResave} onClick={() => { void resaveBoardTask(); }}>Änderung erneut speichern</UiButton>
        {!boardTaskEditConflict.canResave ? <UiButton size="lg" type="button" onClick={() => { void reloadBoardTaskConflict(); }}>Aktuellen Stand erneut laden</UiButton> : null}
      </UiNotice> : null}
      <TaskBoardView
        key={acceptedQuery}
        childProgressById={result?.childProgressById}
        attentionById={result?.attentionById}
        childListForTask={taskId => {
          const detail = planningState.taskDetail(taskId);
          return { items: detail.children, readStatus: detail.childrenReadStatus, load: () => { void planningState.loadTaskDetail(taskId, { area: "children" }); } };
        }}
        columns={result ? Object.fromEntries(DELIVERY_STATUSES.map(status => [status, {
          ...result.columns[status],
          readStatus: board.columnReadStatus?.[status] || "current",
          onLoadMore: () => { void planningState.loadBoardColumn(status); },
          onRefresh: () => { void planningState.refreshBoardColumn(status); },
        }])) : undefined}
        visibleTasks={boardTasks}
        relations={data.taskRelations}
        allTasks={data.tasks}
        blockers={data.taskBlockers}
        draggedTaskId={draggedTaskId}
        selectedTaskId={selectedTaskId}
        dragOverStatus={dragOverStatus}
        canChangeTaskStatus={canChangeTaskStatus}
        isTaskWritePending={isTaskWritePending}
        assigneeProfileForTask={(task) => taskAssigneeProfile(task, data.profiles)}
        onOpenTask={openTaskPanel}
        onBeginTaskEdit={beginBoardTaskEdit}
        onChangeTaskStatus={(task, status) => { void updateBoardTask(task, { status }); }}
        onMoveToBacklog={task => { void updateBoardTask(task, { placement: "backlog" }); }}
        onDragOverStatus={setDragOverStatus}
        onDropTask={dropTaskOnStatus}
        onDragStart={startTaskDrag}
        onDragEnd={endTaskDrag}
        viewerOpenSubIssueIdsByDeliverableId={viewerOpenSubIssueIdsByDeliverableId}
        showParentContext={filters.initiativeId === "Alle"}
      />
    </section>
  );
}
