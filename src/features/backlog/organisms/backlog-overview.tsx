"use client";

import { useMemo, useRef, useState } from "react";
import { useBacklogModel } from "@/features/backlog/hooks/use-backlog-model";
import { useBacklogOrdering } from "@/features/backlog/hooks/use-backlog-ordering";
import { BacklogDeliverableActions } from "@/features/backlog/molecules/backlog-deliverable-actions";
import { BacklogRankTable } from "@/features/backlog/molecules/backlog-rank-table";
import { PlanningBacklogTree, type BacklogPlanningLevel } from "@/features/backlog/molecules/planning-backlog-tree";
import { DEFAULT_BACKLOG_FILTERS, buildBacklogOverviewViewModel, buildSelectedBacklogOverviewViewModel, backlogAssigneeLabel, backlogUsesGlobalRank } from "@/features/backlog/model/backlog-view-model";
import { PlanningLevelSelect } from "@/features/planning/molecules/planning-level-select";
import type { PlanningState } from "@/features/planning/model/planning-state";
import type { TaskUpdateCommand } from "@/features/tasks/hooks/task-mutation-command-types";
import { isOperationalLeadRole } from "@/lib/platform";
import type { AuthenticatedProfile, Task } from "@/lib/types";
import { CustomSelect } from "@/shared/atoms/custom-select";
import { UiNotice, UiButton } from "@/shared/atoms/ui-primitives";
import { FilterField, FilterToolbar } from "@/shared/molecules/filter-toolbar";
import { useTableUrlState } from "@/shared/hooks/use-table-url-state";
import { backlogFilterSchema, normalizeBacklogUrlFilters } from "../model/backlog-url-filters";

type BacklogOverviewProps = {
  readMode: "legacy" | "selected";
  planningState: PlanningState;
  currentProfile: AuthenticatedProfile | null;
  updateTask: TaskUpdateCommand;
  onOpenTask: (taskId: string) => void;
  onCreatePlanningItem: (taskType: BacklogPlanningLevel) => void;
};

export function BacklogOverview({ readMode, planningState, currentProfile, updateTask, onOpenTask, onCreatePlanningItem }: BacklogOverviewProps) {
  const root = useRef<HTMLDivElement>(null);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [message, setMessage] = useState("");
  const { state, updateState: updateFilters } = useTableUrlState({ namespace: "backlog", schema: backlogFilterSchema });
  const filters = useMemo(() => normalizeBacklogUrlFilters(state), [state]);
  const backlog = useBacklogModel(planningState, readMode, filters);
  const { model, scoped } = backlog;
  const level = filters.level;
  const canManageBacklog = Boolean(currentProfile?.id && isOperationalLeadRole(currentProfile.platformRole));
  const canCreate = canManageBacklog || Boolean(currentProfile?.id && currentProfile.platformRole === "founder" && level !== "epic");
  const view = useMemo(
    () => scoped ? buildSelectedBacklogOverviewViewModel(model, filters, canManageBacklog) : buildBacklogOverviewViewModel(model, filters, canManageBacklog),
    [canManageBacklog, filters, model, scoped],
  );
  const selectionCurrent = !scoped || "selectionCurrent" in view && view.selectionCurrent === true;
  const canEdit = selectionCurrent && (!scoped || backlog.readStatus === "current");
  const { isReordering, moveTask, reorderTask } = useBacklogOrdering({
    planningState, canManageBacklog, scoped, orderedTasks: view.orderedTasks, setMessage,
  });
  const profileNames = useMemo(() => new Map(model.people.map(profile => [profile.id, profile.name])), [model.people]);
  const assigneeLabel = (task: Task) => backlogAssigneeLabel(task, profileNames);
  const rankByTaskId = new Map(view.visibleItems.filter(item => item.rank > 0).map(item => [item.task.id, item.rank]));
  const activeFilters = view.activeFilters.map(({ reset, ...filter }) => ({ ...filter, onRemove: () => updateFilters(reset) }));
  const { assignees, epics, initiatives, priorities, statuses } = view.filterOptions;
  const total = scoped ? model.selection?.total : level === "deliverable" ? view.allItems.length : view.levelTasks.length;
  const hasContextFilter = level !== "epic";
  const parentLabel = level === "initiative" ? "Epic" : "Initiative";
  const parentField = level === "initiative" ? "epic" : "initiative";

  const save: TaskUpdateCommand = async (task, patch) => {
    const focused = document.activeElement;
    const wasFocusedInside = focused instanceof HTMLElement && root.current?.contains(focused);
    const result = await updateTask(task, patch);
    if (result.ok && patch.placement && wasFocusedInside && (document.activeElement === focused || document.activeElement === document.body)) {
      Array.from(root.current?.querySelectorAll<HTMLInputElement>('input[type="search"]') || []).find(input => input.getClientRects().length)?.focus();
    }
    return result;
  };

  if (backlog.readStatus === "forbidden" || !scoped && backlog.readStatus === "not-loaded") return <UiNotice>Backlog ist in dieser Sitzung nicht verfügbar.</UiNotice>;

  return (
    <div ref={root} className="grid min-w-0 gap-4" data-tour-id="backlog-overview" onKeyDownCapture={event => {
      if (scoped && event.key === "Enter" && event.target instanceof HTMLInputElement && event.target.type === "search") {
        event.preventDefault();
        backlog.commitSearch(event.target.value);
      }
    }}>
      {canManageBacklog && planningState.backlogOrders().filter(item => ["unconfirmed", "blocked", "conflict"].includes(item.phase)).map(item => <UiNotice key={item.id} role="status" tone="warning">
        <p>Verschiebung: {item.source?.title} {item.placement === "before" ? "vor" : "nach"} {item.target?.title}</p>
        <p>{item.error}</p>
        {item.phase === "unconfirmed" ? <p>{item.confirmedIds.length} Positionsänderung{item.confirmedIds.length === 1 ? "" : "en"} bestätigt. Für die übrigen ist das noch unklar.</p> : null}
        {item.serverTasks.length > 0 ? <><p>Reihenfolge der betroffenen Aufgaben:</p><ol aria-label="Aktuelle Reihenfolge der betroffenen Aufgaben" className="list-inside list-decimal">{item.serverTasks.toSorted((left, right) => left.order - right.order || left.id.localeCompare(right.id)).map(task => <li key={task.id}>{task.title}</li>)}</ol></> : null}
        <UiButton className="min-h-11" disabled={item.checking} onClick={() => { const editor = planningState.resumeBacklogOrder(item.id); void (item.phase === "conflict" ? editor?.refreshConflict() : editor?.checkOutcome()); }}>Reihenfolge prüfen</UiButton>
        {item.canResave ? <UiButton className="min-h-11" onClick={() => void planningState.resumeBacklogOrder(item.id)?.resave()}>Erneut verschieben</UiButton> : null}
      </UiNotice>)}
      {!scoped && model.coverage?.items !== "complete" ? <UiNotice>Du siehst nur einen Teil des Backlogs.</UiNotice> : null}
      {message && canManageBacklog ? <UiNotice role="status" tone={message.endsWith("gespeichert.") ? "success" : "warning"}>{message}</UiNotice> : null}
      <FilterToolbar
        compactMobile
        searchLabel="Backlog durchsuchen"
        searchPlaceholder="Aufgabe, Initiative oder Zuständigkeit suchen"
        query={filters.query}
        onQueryChange={(query) => updateFilters({ query }, "replace")}
        expanded={filtersOpen}
        onExpandedChange={setFiltersOpen}
        activeFilters={activeFilters}
        isDirty={view.filterStateIsDirty}
        onReset={() => updateFilters({ ...DEFAULT_BACKLOG_FILTERS, level })}
        results={selectionCurrent && total !== undefined ? [{ id: "backlog", visibleCount: view.visibleLevelTasks.length, totalCount: total }] : []}
        panelId="backlog-data-filters"
        leadingControls={(
          <div data-tour-id="backlog-level-switch" aria-busy={scoped && !selectionCurrent && backlog.readStatus !== "unavailable"}>
            <PlanningLevelSelect ariaLabel="Planungsebene im Backlog" value={level} tasks={[...model.items]}
              totals={scoped ? model.controls?.levelTotals || { epic: null, initiative: null, deliverable: null } : undefined}
              onChange={level => updateFilters({ level, epic: "Alle", initiative: "Alle", status: "Alle" })} />
          </div>
        )}
        contextControls={hasContextFilter ? <FilterField label={parentLabel}>
          <CustomSelect aria-label={`Backlog nach Parent-${parentLabel} filtern`} value={filters[parentField]}
            onChange={value => updateFilters({ [parentField]: value })} options={parentField === "epic" ? epics : initiatives} className="h-11 text-sm" />
        </FilterField> : undefined}
      >
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          <FilterField label="Status"><CustomSelect aria-label="Backlog nach Status filtern" value={filters.status} onChange={(status) => updateFilters({ status })} options={statuses} className="h-11 text-sm" /></FilterField>
          <FilterField label="Priorität"><CustomSelect aria-label="Backlog nach Priorität filtern" value={filters.priority} onChange={(priority) => updateFilters({ priority })} options={priorities} className="h-11 text-sm" /></FilterField>
          <FilterField label="Zuständig"><CustomSelect aria-label="Backlog nach Zuständigkeit filtern" value={filters.assignee} onChange={(assignee) => updateFilters({ assignee })} options={assignees} className="h-11 text-sm" /></FilterField>
        </div>
      </FilterToolbar>
      {scoped && !selectionCurrent ? <UiNotice role="status" tone={backlog.readStatus === "unavailable" ? "warning" : "info"}>
        {backlog.readStatus === "unavailable" ? "Backlog konnte nicht geladen werden." : "Backlog wird geladen."}
        {backlog.readStatus === "unavailable" ? <UiButton onClick={backlog.reload}>Backlog erneut laden</UiButton> : null}
      </UiNotice> : null}
      {scoped && backlog.supportReadStatus.controls === "unavailable" ? <UiNotice role="status" tone="warning">Backlog-Filter konnten nicht geladen werden. <UiButton onClick={backlog.loadControls}>Filter erneut laden</UiButton></UiNotice> : null}
      {!scoped || selectionCurrent || model.items.length ? <PlanningBacklogTree
        childOwner={planningState}
        orphanGroups={backlog.orphanGroups}
        parentProgressById={selectionCurrent ? model.selection?.parentProgressById : undefined}
        collectionCoverage={selectionCurrent ? model.coverage?.items : undefined}
        independentMembership={!scoped && !view.filterStateIsDirty}
        canCreate={canCreate}
        data={[...model.items]}
        level={level}
        onCreateItem={onCreatePlanningItem}
        onOpenTask={onOpenTask}
        visibleTaskIds={view.visibleTaskIds}
        rankByTaskId={rankByTaskId}
        assigneeLabel={assigneeLabel}
        renderDeliverableActions={selectionCurrent ? task => <BacklogDeliverableActions task={task} profile={currentProfile} planningState={planningState} readCurrent={canEdit} updateTask={save} /> : undefined}
      /> : null}
      {level === "deliverable" && selectionCurrent ? (
        <details className="min-w-0 overflow-hidden rounded-lg border border-slate-200 bg-white" data-tour-id="backlog-deliverable-ranking">
          <summary className="min-h-11 cursor-pointer border-l-4 border-blue-700 px-4 py-3 text-sm font-semibold text-slate-950 hover:bg-slate-50 focus-visible:ring-2 focus-visible:ring-blue-500">
            Deliverable-Rangfolge
          </summary>
          {canManageBacklog && !backlogUsesGlobalRank(filters) ? <UiNotice tone="info">Rangänderungen sind in der ungefilterten Backlog-Rangfolge möglich.</UiNotice> : null}
          <BacklogRankTable
            canManageBacklog={canManageBacklog}
            canReorder={canEdit && view.rankEditingEnabled}
            lastRank={!model.selection?.continuation ? view.orderedTasks.length : undefined}
            totalItems={total ?? view.visibleItems.length}
            isReordering={isReordering}
            items={view.visibleItems}
            orderedTasks={view.orderedTasks}
            assigneeLabel={assigneeLabel}
            filters={filters}
            onFiltersChange={updateFilters}
            onMoveTask={moveTask}
            onOpenTask={onOpenTask}
            onReorderTask={reorderTask}
          />
        </details>
      ) : null}
      {scoped && selectionCurrent && model.selection?.continuation ? <div className="grid justify-items-start gap-2">
        {backlog.pageStatus === "unavailable" ? <UiNotice role="status" tone="warning">Weitere Einträge konnten nicht geladen werden.</UiNotice> : null}
        <UiButton className="min-h-11" disabled={backlog.pageStatus === "loading"} onClick={backlog.loadMore}>
          {level === "epic" ? "Weitere Epics laden" : level === "initiative" ? "Weitere Initiativen laden" : "Weitere Deliverables laden"}
        </UiButton>
      </div> : null}
    </div>
  );
}
