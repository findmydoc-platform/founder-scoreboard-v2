import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import type { PlanningProgressiveBoardReadModel } from "@/features/planning/model/planning-board-read-model";
import { loadPlanningDeliverableBoard, loadPlanningDeliverableSummaries, startPlanningDeliverableQuery } from "@/features/planning-items/server/planning-deliverable-read-source";

export function createSupabasePlanningBoardReadModel(supabase: SupabaseClient): PlanningProgressiveBoardReadModel {
  return {
    load: context => loadPlanningDeliverableBoard(supabase, context),
    startQuery: context => startPlanningDeliverableQuery(supabase, context),
    loadSummaries: (context, token) => loadPlanningDeliverableSummaries(supabase, context, token),
  };
}
