import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { AuthenticatedProfile } from "../../types";
import type { PlanningCredentialInput } from "../types";
import { ACTIVE_TASKS_TABLE } from "../../planning-read-model";
import { observePlanningSprintCompletion, readPlanningSprintCompletion, type SprintCompletionAccess } from "@/features/planning-items/server/planning-sprint-completion-source";

type PlanningSprintContext = {
  action: PlanningCredentialInput["action"]; targetId: string; profile: AuthenticatedProfile | null; service: SupabaseClient;
  current(): Promise<{ code?: string; message: string } | null>;
  completion?: { user: SupabaseClient; access: SprintCompletionAccess; currentEnvironment(): boolean };
};
const forbidden = () => ({ code: "42501", message: "Keine Berechtigung für diese Aktion." });

export function planningSprintOperations({ action, targetId, profile, service, current, completion }: PlanningSprintContext) {
  function completionAccess(signal?: AbortSignal) {
    if (!completion || !completion.currentEnvironment() || !targetId) return;
    const deadline = AbortSignal.timeout(Math.max(0, Math.ceil(completion.access.deadline - Date.now())));
    return { ...completion.access, signal: signal ? AbortSignal.any([signal, deadline]) : deadline };
  }
  return {
    async loadSprintCompletion(signal?: AbortSignal) {
      if (action !== "planning.sprint.completion.read" || profile?.platformRole !== "ceo") return { status: "forbidden" as const };
      const access = completionAccess(signal);
      if (!completion || !access) return { status: "unavailable" as const };
      const result = await readPlanningSprintCompletion(service, completion.user, access, targetId);
      return completion.currentEnvironment() ? result : { status: "unavailable" as const };
    },
    async observeSprintCompletion(signal?: AbortSignal) {
      if (action !== "planning.sprint.completion.read" || profile?.platformRole !== "ceo") return { status: "forbidden" as const };
      const access = completionAccess(signal);
      if (!completion || !access) return { status: "unavailable" as const };
      const result = await observePlanningSprintCompletion(completion.user, access, targetId);
      return completion.currentEnvironment() ? result : { status: "unavailable" as const };
    },
    async readSprintLock() {
      if (action !== "planning.sprint.completion.read" || !targetId || await current()) return { data: null, error: forbidden() };
      return service.from("sprints").select("id,project_id,name,status,start_date,end_date,review_due_at,score_locked,updated_at,lock_result").eq("id", targetId).single();
    },
    async readSprintTaskRows() {
      if (action !== "planning.sprint.completion.read" || !targetId || await current()) return { data: null, error: forbidden(), count: null };
      return service.from(ACTIVE_TASKS_TABLE).select("id,title,updated_at", { count: "exact" }).eq("sprint_id", targetId);
    },
  };
}
