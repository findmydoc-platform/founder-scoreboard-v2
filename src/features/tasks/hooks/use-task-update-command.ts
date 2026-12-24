"use client";

import type { Dispatch, SetStateAction } from "react";
import type { PlanningCommandContext } from "@/features/planning/hooks/planning-command-context";
import { founderTaskAssignmentGuardMessage } from "@/features/planning/model/planning-app-model";
import type { TaskSyncCommand, TaskUpdateCommand } from "@/features/tasks/hooks/task-mutation-command-types";
import { isStrategicPlanningItem } from "@/features/tasks/model/planning-item-capabilities";
import { taskDetailPermissions } from "@/features/tasks/model/task-detail-permissions";
import { buildClientTaskUpdatePatch } from "@/features/tasks/model/task-mutation-contract";
import { hasGitHubIssue } from "@/lib/platform";

type UseTaskUpdateCommandOptions = Pick<
  PlanningCommandContext,
  | "planningState"
  | "canChangeTaskStatus"
  | "currentProfile"
  | "data"
  | "githubInstallationAvailable"
  | "setSaveError"
  | "startTransition"
> & {
  setStatusGuardNotice: Dispatch<SetStateAction<string>>;
  setStatusGuardTaskId: Dispatch<SetStateAction<string | null>>;
  syncTaskToGitHub: TaskSyncCommand;
};

export function useTaskUpdateCommand({
  planningState,
  canChangeTaskStatus,
  currentProfile,
  data,
  githubInstallationAvailable,
  setSaveError,
  setStatusGuardNotice,
  setStatusGuardTaskId,
  startTransition,
  syncTaskToGitHub,
}: UseTaskUpdateCommandOptions) {
  const updateTask: TaskUpdateCommand = (task, patch, options) => {
    setSaveError("");
    setStatusGuardNotice("");
    setStatusGuardTaskId(null);
    const normalizedPatch = buildClientTaskUpdatePatch(patch, data.profiles);
    const hasWorkflowIntent = normalizedPatch.status !== undefined || normalizedPatch.placement !== undefined;
    if (hasWorkflowIntent) {
      const canChange = isStrategicPlanningItem(task)
        ? canChangeTaskStatus(task)
        : taskDetailPermissions({ task, profile: currentProfile }).canUpdateStatus;
      if (!canChange) {
        const error = founderTaskAssignmentGuardMessage();
        setStatusGuardNotice(error);
        setStatusGuardTaskId(task.id);
        return Promise.resolve({ ok: false, error, status: 403 });
      }
    }

    const editor = options?.editor || planningState.beginTaskEdit(task);
    const saving = (options?.resave ? editor.resave(normalizedPatch) : editor.save(normalizedPatch)).then((result) => {
      if (!result.ok) {
        setSaveError(result.error);
      } else if (hasWorkflowIntent && hasGitHubIssue(task) && githubInstallationAvailable) {
        syncTaskToGitHub({ ...task, ...result.task }, { silent: true });
      }
      return result;
    });
    startTransition(async () => { await saving; });
    return saving;
  };

  return { updateTask };
}
