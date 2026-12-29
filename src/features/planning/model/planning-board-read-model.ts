import type { PlanningWorkspaceLoadContext, PlanningWorkspaceLoadResult } from "@/features/planning-items/model/planning-workspace-model";

export interface PlanningBoardReadModel {
  load(context: PlanningWorkspaceLoadContext): Promise<PlanningWorkspaceLoadResult>;
}

export type PlanningBoardQueryContext = PlanningWorkspaceLoadContext & {
  readonly beforePublication?: Promise<void>;
};

export interface PlanningProgressiveBoardReadModel extends PlanningBoardReadModel {
  startQuery(context: PlanningBoardQueryContext): Promise<import("./planning-board-delivery").PlanningBoardQueryLoadResult>;
  loadSummaries(context: PlanningWorkspaceLoadContext, token: string): Promise<import("./planning-board-summaries").PlanningBoardSummaryLoadResult>;
}
