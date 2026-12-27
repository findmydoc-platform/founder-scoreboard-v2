"use client";

import { usePlanningHeaderActions } from "@/features/planning/hooks/use-planning-header-actions";
import { useMemo } from "react";
import { buildPlanningBoardViewModel } from "@/features/planning/model/planning-board-view-model";
import type { PlanningFilters, usePlanningViewState } from "@/features/planning/hooks/use-planning-view-state";
import { planningWorkspaces } from "@/features/planning/model/planning-app-model";
import type { AppWorkspace } from "@/features/planning/model/workspace-routes";
import type { PlanningShellState, Profile, Task } from "@/lib/types";

type PlanningViewState = ReturnType<typeof usePlanningViewState>;

type UsePlanningDerivedStateOptions = {
  boardResult?: import("../model/planning-board-query").PlanningBoardResult;
  currentProfile: Profile | null;
  data: PlanningShellState;
  workspaceTasks?: readonly Task[];
  filters: PlanningFilters;
  setTaskDialogDefaults: PlanningViewState["setTaskDialogDefaults"];
  workspace: AppWorkspace;
};

export function usePlanningDerivedState({
  currentProfile,
  boardResult,
  data,
  workspaceTasks,
  filters,
  setTaskDialogDefaults,
  workspace,
}: UsePlanningDerivedStateOptions) {
  const fallback = useMemo(() => boardResult || workspace !== "planning" ? undefined : buildPlanningBoardViewModel({
    currentProfile,
    data: workspaceTasks ? { ...data, tasks: [...workspaceTasks] } : data,
    filters,
  }), [boardResult, currentProfile, data, filters, workspace, workspaceTasks]);
  const filtersAvailable = planningWorkspaces.includes(workspace);
  const headerActions = usePlanningHeaderActions({ setTaskDialogDefaults, workspace });

  return {
    filtersAvailable,
    headerActions,
    viewerOpenSubIssueIdsByDeliverableId: boardResult?.viewerOpenSubIssueIdsByDeliverableId ?? fallback?.viewerOpenSubIssueIdsByDeliverableId ?? {},
    visibleTasks: fallback?.visibleTasks ?? [],
  };
}
