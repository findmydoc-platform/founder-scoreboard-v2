import {
  type PlanningItemGitHubSyncResult,
  type TeamPlanningItemType,
} from "@/features/planning-items/model/planning-items-contract";

export function previewPlanningItemGitHubSync({
  itemType,
}: {
  itemType: TeamPlanningItemType;
}): PlanningItemGitHubSyncResult {
  if (itemType === "epic" || itemType === "initiative") {
    return {
      status: "notEligible",
      code: "github_sync_invalid_target",
      error: itemType === "epic"
        ? "Epics können nicht mit GitHub synchronisiert werden."
        : "Initiativen können nicht mit GitHub synchronisiert werden.",
      retryable: false,
    };
  }
  return { status: "accepted" };
}
