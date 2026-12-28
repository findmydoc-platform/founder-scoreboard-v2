"use client";

import { useLayoutEffect, useMemo, useRef } from "react";
import type { TaskMutationCommandContext } from "@/features/tasks/hooks/task-mutation-command-types";
import { useTaskCreateCommand } from "@/features/tasks/hooks/use-task-create-command";
import { useTaskGitHubSyncCommand } from "@/features/tasks/hooks/use-task-github-sync-command";
import { useTaskUpdateCommand } from "@/features/tasks/hooks/use-task-update-command";
import type { ApprovalDecisionAction, Task } from "@/lib/types";

export function useTaskMutationCommands(options: TaskMutationCommandContext) {
  const {
    closeTaskPanel,
    planningState,
    selectedTaskId,
    setTaskDialogDefaults,
  } = options;
  // An optimistic rejection hides the item before its selection changes.
  const visit = useMemo(() => ({ planningState, selectedTaskId }), [planningState, selectedTaskId]);
  const activeVisit = useRef<typeof visit | null>(null);
  useLayoutEffect(() => {
    activeVisit.current = visit;
    return () => { activeVisit.current = null; };
  }, [visit]);
  const setSaveError: TaskMutationCommandContext["setSaveError"] = value => {
    if (activeVisit.current === visit) options.setSaveError(value);
  };

  const { githubSyncNotice, syncLinkedGitHubTasks, syncTaskToGitHub } = useTaskGitHubSyncCommand({
    ...options,
    setSaveError,
  });
  const { updateTask } = useTaskUpdateCommand({
    ...options,
    setSaveError,
    syncTaskToGitHub,
  });
  const { createTask } = useTaskCreateCommand({
    ...options,
    setTaskDialogDefaults,
    syncTaskToGitHub,
  });

  const decideTaskApproval = (task: Task, action: ApprovalDecisionAction, note = "") => {
    setSaveError("");
    options.startTransition(async () => {
      const result = await options.planningState.decideInitiativeApproval(task, action, note);
      if (result.ok) {
        if (action === "reject" && activeVisit.current === visit && selectedTaskId === task.id) closeTaskPanel();
      } else if (result.kind !== "sessionSuperseded") {
        setSaveError(result.error);
      }
    });
  };

  return {
    createTask,
    decideTaskApproval,
    githubSyncNotice,
    syncLinkedGitHubTasks,
    syncTaskToGitHub,
    updateTask,
  };
}
