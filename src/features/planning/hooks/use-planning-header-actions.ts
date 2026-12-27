"use client";

import type { AppWorkspace } from "@/features/planning/organisms/app-sidebar";
import type { NewTaskDraft } from "@/features/tasks/organisms/new-task-dialog";

export type HeaderAction = {
  id: string;
  label: string;
  variant: "primary" | "secondary";
  onClick: () => void;
  disabled?: boolean;
  disabledReason?: string;
};

type UsePlanningHeaderActionsOptions = {
  setTaskDialogDefaults: (defaults: Partial<NewTaskDraft> | null) => void;
  workspace: AppWorkspace;
};

export function usePlanningHeaderActions({
  setTaskDialogDefaults,
  workspace,
}: UsePlanningHeaderActionsOptions): HeaderAction[] {
  if (workspace === "planning") {
    return [{
      id: "new-task",
      label: "Neue Aufgabe fürs Backlog",
      variant: "secondary",
      onClick: () => setTaskDialogDefaults({ taskType: "deliverable" }),
    }];
  }

  return [];
}
