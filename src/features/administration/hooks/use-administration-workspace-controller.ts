"use client";

import { useEffect, useEffectEvent, useReducer } from "react";
import type { AuthorityCapabilities } from "@/features/administrator-access/model/administrator-access";
import type { PlanningState } from "@/features/planning/model/planning-state";

export function useAdministrationWorkspaceController({
  planningState,
  capabilities,
  onAdministratorAccessInvalid,
}: {
  planningState: PlanningState;
  capabilities: AuthorityCapabilities;
  onAdministratorAccessInvalid: () => void;
}) {
  const [, publish] = useReducer(value => value + 1, 0);
  useEffect(() => planningState.subscribe(publish), [planningState]);
  const { model, readStatus, coverage } = planningState.administration();
  const invalidate = useEffectEvent(onAdministratorAccessInvalid);
  useEffect(() => {
    if (!capabilities.manageAdministratorEligibility) return;
    let active = true;
    window.queueMicrotask(() => { if (active) void planningState.loadAdministration(); });
    return () => { active = false; };
  }, [planningState, capabilities.manageAdministratorEligibility, capabilities.technicalAdministration]);
  useEffect(() => {
    if (readStatus === "forbidden" && capabilities.manageAdministratorEligibility) invalidate();
  }, [readStatus, capabilities.manageAdministratorEligibility]);

  return {
    load: planningState.loadAdministration,
    readStatus,
    coverage,
    model,
  };
}
