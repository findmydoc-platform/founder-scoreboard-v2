import type { SupabaseClient } from "@supabase/supabase-js";
import type { PlanningWorkspaceLoadContext } from "@/features/planning-items/model/planning-workspace-model";
import { loadPlanningWorkspaceModel } from "@/features/planning-items/server/planning-workspace-read-source";
import { projectPlanningBoard } from "./planning-board-reference";

// Test-only TypeScript reference. Production Kanban reads use SQL selection.
export function createCompletePlanningReference(supabase: SupabaseClient) {
  return { async load(context: PlanningWorkspaceLoadContext & { complete?: boolean }) {
    const result = await loadPlanningWorkspaceModel(supabase, { ...context, complete: true });
    return result.status === "ready" && !context.complete ? projectPlanningBoard(result.model, context) : result;
  } };
}
