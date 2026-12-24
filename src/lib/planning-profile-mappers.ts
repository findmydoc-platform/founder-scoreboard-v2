import { normalizePlanningFilters } from "@/features/planning/model/planning-board-query";
import { rootWorkspaceFromPreference } from "@/features/planning/model/workspace-preferences";
import type { Profile, ProfileFeatureTourAcknowledgement, ProfileUiPreference } from "./types";
import type { DbProfile, DbProfileFeatureTourAcknowledgement, DbProfileUiPreference } from "./planning-row-types";

const fallbackProfileColors: Record<string, string> = {
  volkan: "#22c55e",
  sebastian: "#3b82f6",
  anil: "#f59e0b",
  ozen: "#8b5cf6",
  youssef: "#ec4899",
};

function profileColor(id: string, value?: string | null) {
  return value || fallbackProfileColors[id] || "#64748b";
}

export function mapProfile(row: DbProfile): Profile {
  return {
    persistenceBasis: { focus: row.focus ?? null, profile_color: row.profile_color ?? null, notifications_enabled: row.notifications_enabled ?? null, platform_role: row.platform_role, org_role: row.org_role ?? null, weekly_capacity: row.weekly_capacity, deputy_for: row.deputy_for ?? null, deputy_active_from: row.deputy_active_from ?? null, deputy_active_until: row.deputy_active_until ?? null },
    id: row.id,
    name: row.name,
    platformRole: row.platform_role,
    orgRole: row.org_role || roleLabelFromPlatformRole(row.platform_role),
    githubLogin: row.github_login || "",
    deputyFor: row.deputy_for || "",
    deputyActiveFrom: row.deputy_active_from || "",
    deputyActiveUntil: row.deputy_active_until || "",
    focus: row.focus || "",
    weeklyCapacity: row.weekly_capacity,
    color: profileColor(row.id, row.profile_color),
    googleChatUserId: row.google_chat_user_id || "",
    googleChatDmSpace: row.google_chat_dm_space || "",
    notificationsEnabled: row.notifications_enabled === true,
  };
}

function roleLabelFromPlatformRole(role: Profile["platformRole"]) {
  if (role === "ceo") return "CEO";
  if (role === "deputy") return "Deputy";
  if (role === "viewer") return "Viewer";
  return "Founder";
}

export function mapProfileUiPreference(row: DbProfileUiPreference): ProfileUiPreference {
  const filters = normalizePlanningFilters(row.planning_filters);
  if (row.default_workspace === "mine") {
    filters.assignee = "Alle";
    filters.quick = [...new Set(["mine", ...filters.quick])].sort();
  }
  return {
    persistenceBasis: { default_workspace: row.default_workspace ?? null, default_task_view: row.default_task_view ?? null, planning_filters: row.planning_filters ?? null, expanded_item_ids: row.expanded_item_ids ?? null },
    profileId: row.profile_id,
    defaultWorkspace: rootWorkspaceFromPreference(row.default_workspace),
    defaultTaskView: "board",
    planningFilters: filters,
    expandedInitiativeIds: row.expanded_item_ids || [],
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function mapProfileFeatureTourAcknowledgement(row: DbProfileFeatureTourAcknowledgement): ProfileFeatureTourAcknowledgement {
  return {
    profileId: row.profile_id,
    tourId: row.tour_id,
    seenAt: row.seen_at,
  };
}

export function profileNameById(profiles: Profile[], profileId?: string | null) {
  return profiles.find((profile) => profile.id === profileId)?.name || profileId || "";
}
