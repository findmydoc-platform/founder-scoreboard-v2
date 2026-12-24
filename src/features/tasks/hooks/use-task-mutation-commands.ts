"use client";

import type { TaskMutationCommandContext } from "@/features/tasks/hooks/task-mutation-command-types";
import { useTaskCreateCommand } from "@/features/tasks/hooks/use-task-create-command";
import { useTaskWithdrawCommand } from "@/features/tasks/hooks/use-task-withdraw-command";
import { useTaskGitHubSyncCommand } from "@/features/tasks/hooks/use-task-github-sync-command";
import { useTaskUpdateCommand } from "@/features/tasks/hooks/use-task-update-command";
import type { ApprovalDecisionAction, Task } from "@/lib/types";

export function useTaskMutationCommands(options: TaskMutationCommandContext) {
  const {
    closeTaskPanel,
    setTaskDialogDefaults,
  } = options;

  const { githubSyncNotice, syncLinkedGitHubTasks, syncTaskToGitHub } = useTaskGitHubSyncCommand({
    ...options,
  });
  const { updateTask } = useTaskUpdateCommand({
    ...options,
    syncTaskToGitHub,
  });
  const { createTask } = useTaskCreateCommand({
    ...options,
    setTaskDialogDefaults,
    syncTaskToGitHub,
  });
  const { withdrawTask } = useTaskWithdrawCommand({
    ...options,
    closeTaskPanel,
  });

  const decideTaskApproval = (task: Task, action: ApprovalDecisionAction, note = "") => {
    options.setSaveError("");
    options.startTransition(async () => {
      const result = await options.planningState.decideInitiativeApproval(task, action, note);
      if (result.ok) {
        if (action === "reject") closeTaskPanel();
      } else {
        options.setSaveError(result.error);
      }
    });
  };

  return {
    createTask,
    decideTaskApproval,
    withdrawTask,
    githubSyncNotice,
    syncLinkedGitHubTasks,
    syncTaskToGitHub,
    updateTask,
  };
}
