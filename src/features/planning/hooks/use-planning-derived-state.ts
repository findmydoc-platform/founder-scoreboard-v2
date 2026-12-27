"use client";

import { usePlanningHeaderActions } from "@/features/planning/hooks/use-planning-header-actions";
import { useMemo } from "react";
import { buildPlanningBoardViewModel } from "@/features/planning/model/planning-board-view-model";
import type { PlanningFilters, usePlanningViewState } from "@/features/planning/hooks/use-planning-view-state";
import { planningWorkspaces, sortTasks } from "@/features/planning/model/planning-app-model";
import type { AppWorkspace } from "@/features/planning/model/workspace-routes";
import type { PlanningShellState, Profile, Task } from "@/lib/types";

type PlanningViewState = ReturnType<typeof usePlanningViewState>;

type UsePlanningDerivedStateOptions = {
  boardResult?: import("../model/planning-board-query").PlanningBoardResult;
  currentProfile: Profile | null;
  data: PlanningShellState;
  workspaceTasks?: readonly Task[];
  filters: PlanningFilters;
  setInitiativeDialogDefaults: PlanningViewState["setInitiativeDialogDefaults"];
  setEpicDialogDefaults: PlanningViewState["setEpicDialogDefaults"];
  setTaskDialogDefaults: PlanningViewState["setTaskDialogDefaults"];
  workspace: AppWorkspace;
};

export function usePlanningDerivedState({
  currentProfile,
  boardResult,
  data,
  workspaceTasks,
  filters,
  setInitiativeDialogDefaults,
  setEpicDialogDefaults,
  setTaskDialogDefaults,
  workspace,
}: UsePlanningDerivedStateOptions) {
  const {
    metrics,
    viewerOpenSubIssueIdsByDeliverableId,
    visibleTasks,
  } = useMemo(() => buildPlanningBoardViewModel({
    currentProfile,
    data: workspaceTasks ? { ...data, tasks: [...workspaceTasks] } : data,
    filters,
  }), [currentProfile, data, filters, workspaceTasks]);
  const filtersAvailable = planningWorkspaces.includes(workspace);
  const headerActions = usePlanningHeaderActions({
    currentProfile,
    data,
    setInitiativeDialogDefaults,
    setEpicDialogDefaults,
    setTaskDialogDefaults,
    workspace,
  });

  const selectedBoardTasks = boardResult
    ? sortTasks((workspaceTasks || data.tasks).filter(task => boardResult.cardIds.includes(task.id)).sort((left, right) => left.id.localeCompare(right.id, "en")))
    : visibleTasks;
  return {
    filtersAvailable,
    headerActions,
    metrics: boardResult?.metrics || metrics,
    viewerOpenSubIssueIdsByDeliverableId: boardResult?.viewerOpenSubIssueIdsByDeliverableId || viewerOpenSubIssueIdsByDeliverableId,
    visibleTasks: selectedBoardTasks,
  };
}
