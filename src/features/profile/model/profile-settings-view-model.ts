import { googleChatDigestEventTypes } from "@/lib/notification-policy";
import { rootWorkspaceFromPreference, type AppWorkspace } from "@/features/planning/model/workspace-preferences";
import { normalizePlanningFilters } from "@/features/planning/model/planning-board-query";
import type { PlanningShellState, PlanningFilterPreferences, Profile, ViewMode } from "@/lib/types";

export type ProfileSettingsSectionId = "profile" | "notifications" | "board" | "api";

export type ProfileSettingsDraft = {
  focus: string;
  color: string;
  notificationsEnabled: boolean;
  notificationEvents: Record<string, boolean>;
  defaultWorkspace: AppWorkspace;
  defaultTaskView: ViewMode;
  planningFilters: PlanningFilterPreferences;
  expandedInitiativeIds: string[];
};

function eventEnabled(data: PlanningShellState, profileId: string, eventType: string) {
  const preference = data.notificationPreferences.find((item) => item.profileId === profileId && item.channel === "google_chat" && item.eventType === eventType);
  return preference?.enabled !== false;
}

export const defaultFilters = normalizePlanningFilters;

export function buildInitialDraft({
  currentProfile,
  data,
  profileUiPreference,
}: {
  currentProfile: Profile;
  data: PlanningShellState;
  profileUiPreference: NonNullable<PlanningShellState["profileUiPreferences"][number]> | null;
}): ProfileSettingsDraft {
  return {
    focus: currentProfile.focus || "",
    color: currentProfile.color || "#64748b",
    notificationsEnabled: currentProfile.notificationsEnabled !== false,
    notificationEvents: Object.fromEntries(googleChatDigestEventTypes.map((eventType) => [eventType, eventEnabled(data, currentProfile.id, eventType)])),
    defaultWorkspace: profileUiPreference?.defaultWorkspace ? rootWorkspaceFromPreference(profileUiPreference.defaultWorkspace) : "planning",
    defaultTaskView: "board",
    planningFilters: defaultFilters(profileUiPreference?.planningFilters),
    expandedInitiativeIds: profileUiPreference?.expandedInitiativeIds || [],
  };
}

export function serializeDraft(draft: ProfileSettingsDraft) {
  return JSON.stringify({
    ...draft,
    expandedInitiativeIds: [...draft.expandedInitiativeIds].sort(),
    notificationEvents: Object.fromEntries(Object.entries(draft.notificationEvents).sort(([left], [right]) => left.localeCompare(right))),
  });
}
