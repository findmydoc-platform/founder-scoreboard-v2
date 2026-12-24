"use client";

import { useCallback, useState, type SetStateAction } from "react";
import type { InitiativeDraft } from "@/features/projects/model/hierarchy-state";
import type { EpicDeleteTarget } from "@/features/projects/organisms/epic-delete-dialog";
import type { EpicDraft } from "@/features/projects/model/hierarchy-state";
import type { NewTaskDraft } from "@/features/tasks/organisms/new-task-dialog";
import type { PlanningFilterPreferences } from "@/lib/types";
import { DELIVERY_STATUSES } from "@/lib/status";
import { boardQuickFilters, boardRisks } from "../model/planning-board-query";
import { dateUrlField, enumUrlField, multiEnumUrlField, stringUrlField, useTableUrlState, type TableUrlHistoryMode, type TableUrlSchema } from "@/shared/hooks/use-table-url-state";

export type PlanningFilters = PlanningFilterPreferences;

export { DEFAULT_PLANNING_FILTERS } from "../model/planning-board-query";

const planningFilterSchema: TableUrlSchema<PlanningFilters> = {
  query: stringUrlField(),
  assignee: stringUrlField("Alle"),
  status: enumUrlField<string>("Alle", ["Alle", ...DELIVERY_STATUSES]),
  priority: stringUrlField("Alle"),
  initiativeId: stringUrlField("Alle"),
  quick: multiEnumUrlField<string>([], boardQuickFilters),
  workstream: stringUrlField("Alle"),
  risk: enumUrlField<string>("Alle", boardRisks),
  targetFrom: dateUrlField(),
  targetTo: dateUrlField(),
};

type UsePlanningViewStateOptions = {
  planningState: import("../model/planning-state").PlanningState;
  workspace: import("../model/workspace-routes").AppWorkspace;
  initialQuery?: import("../model/planning-board-query").PlanningBoardQuery;
};

export function usePlanningViewState({
  planningState,
  workspace,
  initialQuery,
}: UsePlanningViewStateOptions) {
  const [localSelectedTaskId, setLocalSelectedTaskId] = useState<string | null>(null);
  const selectedTaskId = workspace === "planning" ? planningState.planningInteraction().selectedTaskId : localSelectedTaskId;
  const setSelectedTaskId = useCallback((taskId: string | null) => {
    if (workspace === "planning") planningState.rememberPlanningInteraction({ selectedTaskId: taskId });
    else setLocalSelectedTaskId(taskId);
  }, [planningState, workspace]);
  const [taskDialogDefaults, setTaskDialogDefaults] = useState<Partial<NewTaskDraft> | null>(null);
  const [initiativeDialogDefaults, setInitiativeDialogDefaults] = useState<Partial<InitiativeDraft> | null>(null);
  const [epicDialogDefaults, setEpicDialogDefaults] = useState<Partial<EpicDraft> | null>(null);
  const [epicDeleteTarget, setEpicDeleteTarget] = useState<EpicDeleteTarget | null>(null);
  const [showFilters, setShowFilters] = useState(false);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const { state: filters, updateState: updateFilters, hasUrlState: hasPlanningFilterUrlState } = useTableUrlState({
    namespace: "tasks", schema: planningFilterSchema, initialState: initialQuery?.filters,
  });
  const setFilters = useCallback((next: SetStateAction<PlanningFilters>, history: TableUrlHistoryMode = "push") => {
    updateFilters((current) => typeof next === "function" ? next(current) : next, history);
  }, [updateFilters]);
  return {
    filters,
    hasPlanningFilterUrlState,
    initiativeDialogDefaults,
    epicDeleteTarget,
    epicDialogDefaults,
    mobileNavOpen,
    selectedTaskId,
    setFilters,
    setInitiativeDialogDefaults,
    setEpicDeleteTarget,
    setEpicDialogDefaults,
    setMobileNavOpen,
    setSelectedTaskId,
    setShowFilters,
    setTaskDialogDefaults,
    showFilters,
    taskDialogDefaults,
  };
}
