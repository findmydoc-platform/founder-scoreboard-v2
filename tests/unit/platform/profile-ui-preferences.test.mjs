import assert from "node:assert/strict";
import { test } from "vitest";
import { importTestModule } from "../../helpers/vitest-module.mjs";

const workspacePreferences = await importTestModule(
  "src/features/planning/model/workspace-preferences.ts",
);

const planningProfileMappers = await importTestModule(
  "src/lib/planning-profile-mappers.ts",
);

const icon = () => null;
const workspaceRoutes = await importTestModule(
  "src/features/planning/model/workspace-routes.ts",
  {
    "lucide-react": {
      Archive: icon,
      Bell: icon,
      BookOpenCheck: icon,
      CalendarClock: icon,
      LayoutDashboard: icon,
      Link2: icon,
      ListOrdered: icon,
      ShieldCheck: icon,
      UserCircle: icon,
      Users: icon,
    },
    "@/features/planning/model/workspace-preferences": workspacePreferences,
  },
);

const profileSettingsModel = await importTestModule(
  "src/features/profile/model/profile-settings-view-model.ts",
  {
    "@/lib/notification-policy": { googleChatDigestEventTypes: ["task.created"] },
    "@/features/planning/model/workspace-routes": workspacePreferences,
  },
);

const currentProfile = {
  id: "profile-1",
  name: "Founder",
  platformRole: "founder",
  focus: "",
  color: "#3b82f6",
  notificationsEnabled: true,
};

test("Planning navigation exposes Kanban and Backlog, with old Sprint links resolving to Planning", () => {
  assert.deepEqual(
    workspaceRoutes.appNavItems.filter((route) => route.navigationSection === "planning").map(({ label, href }) => ({ label, href })),
    [{ label: "Kanban", href: "/planning" }, { label: "Backlog", href: "/backlog" }],
  );
  assert.equal(workspaceRoutes.appNavItems.some((route) => route.href === "/sprint"), false);
  assert.equal(workspaceRoutes.workspacePath("sprint"), "/planning");
  assert.equal(workspacePreferences.rootWorkspaceFromPreference("sprint"), "planning");
  assert.equal(workspacePreferences.rootWorkspaceFromPreference("projects"), "backlog");
  assert.equal(workspacePreferences.appWorkspaceFromValue("decision-log"), "decision-log");
  assert.equal(workspacePreferences.rootWorkspaceFromPreference("decision-log"), "planning");
});

test("workspace preferences normalize every retired workspace", () => {
  assert.equal(workspacePreferences.rootWorkspaceFromPreference("execution"), "planning");
  assert.equal(workspacePreferences.rootWorkspaceFromPreference("mine"), "planning");
  assert.equal(workspacePreferences.rootWorkspaceFromPreference("reviews"), "planning");
  assert.equal(workspacePreferences.rootWorkspaceFromPreference("decisions"), "planning");
  assert.equal(workspacePreferences.rootWorkspaceFromPreference("meetings"), "planning");
  assert.equal(workspacePreferences.rootWorkspaceFromPreference("settings"), "planning");
  assert.equal(workspacePreferences.rootWorkspaceFromPreference("ceo-intake"), "planning");
});

test("new profiles start with neutral planning defaults instead of current controller state", () => {
  const draft = profileSettingsModel.buildInitialDraft({
    currentProfile,
    data: { notificationPreferences: [] },
    profileUiPreference: null,
  });

  assert.equal(draft.defaultWorkspace, "planning");
  assert.equal(Object.hasOwn(draft, "defaultTaskView"), false);
  assert.equal(Object.hasOwn(draft, "expandedInitiativeIds"), false);
  assert.deepEqual(draft.planningFilters, {
    query: "",
    assignee: "Alle",
    status: "Alle",
    priority: "Alle",
    initiativeId: "Alle",
    quick: [],
    workstream: "Alle",
    risk: "Alle",
    targetFrom: "",
    targetTo: "",
  });
});

test("saved profile preferences remain intact while legacy workspaces are normalized", () => {
  const planningFilters = {
    ...profileSettingsModel.defaultFilters(),
    query: "Current default",
    quick: ["open"],
  };
  const draft = profileSettingsModel.buildInitialDraft({
    currentProfile,
    data: { notificationPreferences: [] },
    profileUiPreference: {
      defaultWorkspace: "reviews",
      defaultTaskView: "table",
      planningFilters,
      expandedInitiativeIds: ["initiative-1"],
    },
  });

  assert.equal(draft.defaultWorkspace, "planning");
  assert.equal(Object.hasOwn(draft, "defaultTaskView"), false);
  assert.deepEqual(draft.planningFilters, planningFilters);
  assert.equal(Object.hasOwn(draft, "expandedInitiativeIds"), false);
});

test("profile preference reads use only canonical planning fields", () => {
  const preference = planningProfileMappers.mapProfileUiPreference({
    profile_id: "profile-1",
    default_workspace: "planning",
    default_task_view: "board",
    planning_filters: { assignee: "profile-2", initiativeId: "initiative-current" },
    expanded_item_ids: ["initiative-1"],
    created_at: "2026-08-12T00:00:00.000Z",
    updated_at: "2026-08-12T00:00:00.000Z",
  });

  assert.equal(preference.planningFilters.initiativeId, "initiative-current");
  assert.equal(preference.planningFilters.assignee, "profile-2");
  assert.equal(Object.hasOwn(preference, "expandedInitiativeIds"), false);
  assert.equal(Object.hasOwn(preference, "defaultTaskView"), false);
  assert.deepEqual(preference.persistenceBasis.expanded_item_ids, ["initiative-1"]);
});


test("profile read bases preserve nullable stored business values without copying credential or identity data", () => {
  const profile = planningProfileMappers.mapProfile({ id: "sebastian", name: "Founder", platform_role: "founder", org_role: null, focus: null, profile_color: null, notifications_enabled: null, weekly_capacity: 20, deputy_for: null, deputy_active_from: null, deputy_active_until: null, auth_user_id: "private-binding", github_access_token: "private-token" });
  assert.equal(profile.color, "#3b82f6");
  assert.equal(Object.hasOwn(profile, "weeklyCapacity"), false);
  assert.deepEqual(profile.persistenceBasis, { focus: null, profile_color: null, notifications_enabled: null, platform_role: "founder", org_role: null, deputy_for: null, deputy_active_from: null, deputy_active_until: null });
  assert.equal(JSON.stringify(profile).includes("private-binding"), false);
  assert.equal(JSON.stringify(profile).includes("private-token"), false);
  const preference = planningProfileMappers.mapProfileUiPreference({ profile_id: "sebastian", default_workspace: "reviews", default_task_view: "board", planning_filters: {}, expanded_item_ids: [], created_at: "before", updated_at: "before" });
  assert.equal(preference.defaultWorkspace, "planning");
  assert.deepEqual(preference.persistenceBasis, { default_workspace: "reviews", default_task_view: "board", planning_filters: {}, expanded_item_ids: [] });
});
