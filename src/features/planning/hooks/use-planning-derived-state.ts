"use client";

import { usePlanningHeaderActions } from "@/features/planning/hooks/use-planning-header-actions";
import { usePlanningTaskViewModel } from "@/features/planning/hooks/use-planning-task-view-model";
import type { PlanningFilters, usePlanningViewState } from "@/features/planning/hooks/use-planning-view-state";
import { planningWorkspaces, sortTasks } from "@/features/planning/model/planning-app-model";
import type { PlanningLevel } from "@/features/planning/model/planning-level";
import type { AppWorkspace } from "@/features/planning/model/workspace-routes";
import type { PlanningShellState, Profile, Task, ViewMode } from "@/lib/types";

type PlanningViewState = ReturnType<typeof usePlanningViewState>;

type UsePlanningDerivedStateOptions = {
  tableResult?: import("../model/planning-table-result").PlanningTableResult;
  boardResult?: import("../model/planning-board-query").PlanningBoardResult;
  currentProfile: Profile | null;
  data: PlanningShellState;
  workspaceTasks?: readonly Task[];
  filters: PlanningFilters;
  planningLevel: PlanningLevel;
  setInitiativeDialogDefaults: PlanningViewState["setInitiativeDialogDefaults"];
  setEpicDialogDefaults: PlanningViewState["setEpicDialogDefaults"];
  setTaskDialogDefaults: PlanningViewState["setTaskDialogDefaults"];
  view: ViewMode;
  workspace: AppWorkspace;
};

export function usePlanningDerivedState({
  currentProfile,
  boardResult,
  tableResult,
  data,
  workspaceTasks,
  filters,
  planningLevel,
  setInitiativeDialogDefaults,
  setEpicDialogDefaults,
  setTaskDialogDefaults,
  view,
  workspace,
}: UsePlanningDerivedStateOptions) {
  const {
    metrics,
    viewerOpenSubIssueIdsByDeliverableId,
    visibleTasks,
  } = usePlanningTaskViewModel({
    currentProfile,
    data: workspaceTasks ? { ...data, tasks: [...workspaceTasks] } : data,
    filters,
    includeAssignedSubIssueParents: view === "board" && planningLevel === "deliverable",
  });
  const filtersAvailable = planningWorkspaces.includes(workspace);
  const headerActions = usePlanningHeaderActions({
    currentProfile,
    data,
    planningLevel,
    setInitiativeDialogDefaults,
    setEpicDialogDefaults,
    setTaskDialogDefaults,
    view,
    workspace,
  });

  const selectedBoardTasks = boardResult
    ? sortTasks((workspaceTasks || data.tasks).filter(task => boardResult.cardIds.includes(task.id)).sort((left, right) => left.id.localeCompare(right.id, "en")))
    : visibleTasks;
  return {
    filtersAvailable,
    headerActions,
    metrics: tableResult?.metrics || boardResult?.metrics || metrics,
    viewerOpenSubIssueIdsByDeliverableId: boardResult?.viewerOpenSubIssueIdsByDeliverableId || viewerOpenSubIssueIdsByDeliverableId,
    visibleTasks: tableResult ? tableResult.rowIds.flatMap(id => data.tasks.find(task => task.id === id) || []) : selectedBoardTasks,
  };
}
