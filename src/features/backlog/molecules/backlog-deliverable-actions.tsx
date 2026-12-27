"use client";

import { useState } from "react";
import type { PlanningState } from "@/features/planning/model/planning-state";
import type { TaskUpdateCommand } from "@/features/tasks/hooks/task-mutation-command-types";
import { priorityOptions } from "@/features/tasks/model/task-form-options";
import { taskDetailPermissions } from "@/features/tasks/model/task-detail-permissions";
import type { AuthenticatedProfile, Task } from "@/lib/types";
import { CustomSelect } from "@/shared/atoms/custom-select";
import { UiButton } from "@/shared/atoms/ui-primitives";

export function BacklogDeliverableActions({ task, profile, planningState, readCurrent, updateTask }: {
  task: Task;
  profile?: AuthenticatedProfile | null;
  planningState: PlanningState;
  readCurrent: boolean;
  updateTask: TaskUpdateCommand;
}) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const { canChangePlacement, canPrioritize } = taskDetailPermissions({ task, profile });
  if (task.taskType !== "deliverable" || task.placement !== "backlog") return null;

  const saves = planningState.taskSaves(task.id);
  const unconfirmed = saves.find(save => save.phase === "unconfirmed" || save.phase === "blocked");
  const disabled = !readCurrent || pending || saves.length > 0;
  const save = async (patch: Partial<Pick<Task, "placement" | "priority">>) => {
    if (!readCurrent || pending || planningState.taskSaves(task.id).length) return;
    setError("");
    setPending(true);
    try {
      const result = await updateTask(task, patch);
      if (!result.ok && result.kind !== "sessionSuperseded" && result.kind !== "unconfirmed") setError(result.error);
    } finally {
      setPending(false);
    }
  };

  return (
    <div className="flex min-w-0 flex-wrap items-center gap-2">
      {canPrioritize ? <CustomSelect aria-label={`Priorität ändern für ${task.title}`} value={task.priority} options={priorityOptions}
        onChange={priority => { if (priority !== task.priority) void save({ priority }); }} disabled={disabled} className="h-11 w-20 text-sm" />
        : <span aria-label={`Priorität ${task.priority}`} className="text-xs font-semibold text-slate-600">{task.priority}</span>}
      {canChangePlacement ? <UiButton data-tour-id="backlog-to-board" variant="blueOutline" className="min-h-11" aria-label={`Aufs Board: ${task.title}`}
        disabled={disabled} onClick={() => void save({ placement: "board" })}>Aufs Board</UiButton> : null}
      {unconfirmed && (canChangePlacement || canPrioritize) ? <div className="basis-full text-sm text-slate-700">
        <p role="status">{unconfirmed.checkStatus === "checked" ? "Der aktuelle Stand wurde geladen. Die Speicherung bleibt unklar."
          : unconfirmed.checkStatus === "unavailable" ? "Der aktuelle Stand konnte nicht geladen werden. Die Speicherung bleibt unklar."
            : unconfirmed.checkStatus === "forbidden" ? "Der aktuelle Stand ist für dich nicht verfügbar."
              : "Die Speicherung ist noch nicht bestätigt."}</p>
        <UiButton className="mt-1 min-h-11" disabled={unconfirmed.checkStatus === "checking"}
          onClick={() => void planningState.checkTaskSave(task.id)}>Speicherung prüfen</UiButton>
      </div> : null}
      {error ? <p role="alert" className="basis-full text-sm text-rose-700">{error}</p> : null}
    </div>
  );
}
