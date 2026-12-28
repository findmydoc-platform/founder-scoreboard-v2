"use client";

import { useEffect, useMemo, useRef } from "react";
import { normalizePlanningBoardQuery, planningBoardQueryKey } from "../model/planning-board-query";
import { usePlanningBootstrapState, type PlanningBootstrapStateOptions } from "@/features/planning/hooks/use-planning-bootstrap-state";
import { usePlanningCommandRegistry } from "@/features/planning/hooks/use-planning-command-registry";
import { usePlanningDerivedState } from "@/features/planning/hooks/use-planning-derived-state";
import { usePlanningTaskSelection } from "@/features/planning/hooks/use-planning-task-selection";
import { useTaskDetailDataLoader } from "@/features/tasks/hooks/use-task-detail-data-loader";

type PlanningAppControllerOptions = PlanningBootstrapStateOptions;

export function usePlanningAppController({
  initialBacklogRead,
  initialWorkspaceRead,
  initialTaskDetailRead,
  initialServerHeaderRead,
  initialNotificationEntry,
  initialDecisionLogResult,
  initialData,
  initialHeaderData,
  initialWorkspace,
  source,
  authRequired,
  initialAuthUser = null,
  initialCurrentProfile = null,
  initialProtectedDataLoaded = false,
  initialAuthError = "",
  operationalCorrection = false,
  administratorAccess,
}: PlanningAppControllerOptions) {
  const sidebarRef = useRef<HTMLElement | null>(null);
  const bootstrap = usePlanningBootstrapState({
    initialBacklogRead,
    initialWorkspaceRead,
    initialTaskDetailRead,
    initialServerHeaderRead,
    initialNotificationEntry,
    initialDecisionLogResult,
    initialData,
    initialHeaderData,
    initialWorkspace,
    source,
    authRequired,
    initialAuthUser,
    initialCurrentProfile,
    initialProtectedDataLoaded,
    initialAuthError,
    operationalCorrection,
    administratorAccess,
  });
  const {
    actualProfile,
    planningState,
    apiClient,
    authAvailable,
    authBusy,
    authChecked,
    authError,
    authNotice,
    authUser,
    canChangeTaskStatus,
    canCorrectOperationally,
    canManageFinalTaskStatus,
    canManageTaskMeta,
    currentProfile,
    currentProfileId,
    data,
    devProfileId,
    devRoleSwitchAvailable,
    filters,
    focusModeActive,
    hasPlanningFilterUrlState,
    githubConnectionState,
    githubInstallationAvailable,
    githubUserConnected,
    waitingGitHubCommentCount,
    githubReauthFailed,
    githubSyncQueueOpen,
    headerData,
    isPending,
    epicDialogOpen,
    mobileNavOpen,
    planningRemoteChangesAvailable,
    planningRemoteChangesUnverified,
    checkForPlanningRemoteChanges,
    planningRemoteChangesRefreshing,
    protectedDataLoaded,
    refreshCurrentWorkspaceModel,
    refreshPlanningRemoteChanges,
    saveError,
    selectedTaskId,
    setDevProfileId,
    setFilters,
    setGithubSyncQueueOpen,
    setEpicDialogOpen,
    setMobileNavOpen,
    setSaveError,
    setSelectedTaskId,
    setShowFilters,
    setTaskDialogDefaults,
    setWorkspace,
    showFilters,
    signIn,
    signOut,
    startTransition,
    taskDialogDefaults,
    toggleFocusMode,
    workspace,
    navigateWorkspaceHref,
  } = bootstrap;

  const commandContext = {
    planningState,
    apiClient,
    canChangeTaskStatus,
    canCorrectOperationally,
    canManageFinalTaskStatus,
    canManageTaskMeta,
    currentProfile,
    data,
    githubInstallationAvailable,
    githubUserConnected,
    setSaveError,
    source,
    startTransition,
  };

  const taskSelection = usePlanningTaskSelection({
    data,
    planningState,
    selectedTaskId,
    setSelectedTaskId,
  });
  const {
    backTaskPanel,
    closeTaskPanel,
    openTaskPanel,
    selectedTask,
  } = taskSelection;
  const taskDetailDataLoader = useTaskDetailDataLoader({
    scoped: true,
    planningState,
    selectedTask,
    taskId: protectedDataLoaded && authUser ? selectedTaskId || undefined : undefined,
    source,
    startTransition,
  });

  const planningBoard = planningState.board();
  const planningQuery = useMemo(() => normalizePlanningBoardQuery({ filters }), [filters]);
  const planningQueryKey = planningBoardQueryKey(planningQuery);
  const usesScopedBoard = Boolean(planningBoard.queryKey) || planningBoard.requiresQueryRead === true;
  useEffect(() => {
    if (workspace === "planning" && usesScopedBoard && !planningBoard.requiresQueryRead) void planningState.scheduleBoardQuery(planningQuery);
  }, [planningState, planningQuery, workspace, usesScopedBoard, planningBoard.requiresQueryRead]);
  const planningQueryReady = !usesScopedBoard || (planningBoard.queryKey === planningQueryKey && JSON.stringify(planningBoard.query) === JSON.stringify(planningQuery));
  const displayedPlanningQuery = !planningQueryReady ? planningBoard.query : undefined;

  const derivedState = usePlanningDerivedState({
    currentProfile,
    data,
    workspaceTasks: planningState.workspace(workspace).tasks,
    boardResult: workspace === "planning" ? planningBoard.result : undefined,
    filters: displayedPlanningQuery?.filters || filters,
    setTaskDialogDefaults,
    workspace,
  });
  const commandRegistry = usePlanningCommandRegistry({
    closeTaskPanel,
    commandContext,
    currentProfileId,
    data,
    hasPlanningFilterUrlState,
    openTaskPanel,
    refreshCurrentWorkspaceModel,
    selectedTask,
    selectedTaskId,
    setFilters,
    setTaskDialogDefaults,
    setWorkspace,
    workspace,
  });
  const { boardState } = commandRegistry;

  const releaseSidebarFocus = () => {
    const activeElement = document.activeElement;
    if (activeElement instanceof HTMLElement && sidebarRef.current?.contains(activeElement)) {
      activeElement.blur();
    }
  };

  return {
    actualProfile,
    planningState,
    planningQueryReady,
    displayedPlanningQuery,
    submitPlanningSearch: () => planningState.scheduleBoardQuery(planningQuery, { immediate: true }),
    retryPlanningQuery: () => planningState.ensureBoardQuery(planningQuery),
    planningBoard,
    beginTaskEdit: planningState.beginTaskEdit,
    authAvailable,
    authBusy,
    authChecked,
    authError,
    authNotice,
    authUser,
    canChangeTaskStatus,
    canCorrectOperationally,
    canManageFinalTaskStatus,
    canManageTaskMeta,
    backTaskPanel,
    closeTaskPanel,
    currentProfile,
    data,
    devProfileId,
    devRoleSwitchAvailable,
    filters,
    filtersAvailable: derivedState.filtersAvailable,
    focusModeActive,
    githubConnectionState,
    githubInstallationAvailable,
    githubUserConnected,
    waitingGitHubCommentCount,
    githubReauthFailed,
    githubSyncQueueOpen,
    headerData,
    headerActions: derivedState.headerActions,
    epicDialogOpen,
    isPending,
    mobileNavOpen,
    planningRemoteChangesAvailable,
    planningRemoteChangesUnverified,
    checkForPlanningRemoteChanges,
    planningRemoteChangesRefreshing,
    openTaskPanel,
    startTaskPanel: taskSelection.startTaskPanel,
    protectedDataLoaded,
    refreshCurrentWorkspaceModel,
    refreshPlanningRemoteChanges,
    releaseSidebarFocus,
    apiClient,
    saveError,
    selectedInitiative: taskSelection.selectedInitiative,
    selectedTask,
    selectedTaskId,
    selectedTaskActivity: taskSelection.selectedTaskActivity,
    selectedTaskBlockers: taskSelection.selectedTaskBlockers,
    selectedTaskComments: taskSelection.selectedTaskComments,
    retrySelectedTaskDetail: taskDetailDataLoader.retrySelectedTaskDetail,
    selectedTaskDetailError: taskDetailDataLoader.selectedTaskDetailError,
    selectedTaskDetailLoading: taskDetailDataLoader.selectedTaskDetailLoading,
    selectedTaskExternalComments: taskSelection.selectedTaskExternalComments,
    selectedTaskSubIssues: taskSelection.selectedTaskSubIssues,
    taskPanelPreviousTask: taskSelection.taskPanelPreviousTask,
    taskPanelReturnFocusRef: taskSelection.taskPanelReturnFocusRef,
    setDevProfileId,
    setFilters,
    setGithubSyncQueueOpen,
    setEpicDialogOpen,
    setMobileNavOpen,
    setShowFilters,
    setTaskDialogDefaults,
    showFilters,
    sidebarRef,
    signIn,
    signOut,
    source,
    taskDialogDefaults,
    toggleFocusMode,
    viewerOpenSubIssueIdsByDeliverableId: derivedState.viewerOpenSubIssueIdsByDeliverableId,
    visibleTasks: derivedState.visibleTasks,
    workspace,
    setWorkspace,
    navigateWorkspaceHref,
    ...boardState,
    ...commandRegistry.eventCommands,
    ...commandRegistry.fmdToolCommands,
    ...commandRegistry.notificationCommands,
    ...commandRegistry.ownProfileSettingsCommands,
    ...commandRegistry.profileSettingsCommands,
    ...commandRegistry.taskCollaborationCommands,
    ...commandRegistry.taskMutationCommands,
  };
}

export type PlanningAppController = ReturnType<typeof usePlanningAppController>;
