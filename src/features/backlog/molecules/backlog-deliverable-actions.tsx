"use client";

import { useState } from "react";
import type { TaskUpdateCommand } from "@/features/tasks/hooks/task-mutation-command-types";
import { priorityOptions } from "@/features/tasks/model/task-form-options";
import { taskDetailPermissions } from "@/features/tasks/model/task-detail-permissions";
import type { AuthenticatedProfile, Task } from "@/lib/types";
import { CustomSelect } from "@/shared/atoms/custom-select";
import { UiButton } from "@/shared/atoms/ui-primitives";

export function BacklogDeliverableActions({ task, profile, updateTask }: {
  task: Task;
  profile?: AuthenticatedProfile | null;
  updateTask: TaskUpdateCommand;
}) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const { canChangePlacement, canPrioritize } = taskDetailPermissions({ task, profile });
  if (task.taskType !== "deliverable" || task.placement !== "backlog") return null;

  const save = async (patch: Partial<Pick<Task, "placement" | "priority">>) => {
    setError("");
    setPending(true);
    try {
      const result = await updateTask(task, patch);
      if (!result.ok && result.kind !== "sessionSuperseded") setError(result.error);
    } finally {
      setPending(false);
    }
  };

  return (
    <div className="flex min-w-0 flex-wrap items-center gap-2">
      {canPrioritize ? <CustomSelect aria-label={`Priorität ändern für ${task.title}`} value={task.priority} options={priorityOptions}
        onChange={priority => { if (priority !== task.priority) void save({ priority }); }} disabled={pending} className="h-11 w-20 text-sm" />
        : <span aria-label={`Priorität ${task.priority}`} className="text-xs font-semibold text-slate-600">{task.priority}</span>}
      {canChangePlacement ? <UiButton variant="blueOutline" className="min-h-11" aria-label={`Aufs Board: ${task.title}`}
        disabled={pending} onClick={() => void save({ placement: "board" })}>Aufs Board</UiButton> : null}
      {error ? <p role="alert" className="basis-full text-sm text-rose-700">{error}</p> : null}
    </div>
  );
}
