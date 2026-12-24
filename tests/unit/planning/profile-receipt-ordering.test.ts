import { expect, test } from "vitest";
import { createPlanningState } from "@/features/planning/model/internal/planning-state-owner";
import { emptyPlanningShellState } from "@/features/planning/model/planning-shell-state";
import type { PlanningShellState, Profile } from "@/lib/types";
import { defaultFilters } from "@/features/profile/model/profile-settings-view-model";
import type { OwnProfileSettingsConfirmation } from "@/features/profile/model/profile-settings-contract";
const profile = { id: "person", name: "Ada", focus: "Before", color: "#111111", notificationsEnabled: true } as Profile;
const other = { ...profile, id: "other", focus: "Independent" };
function deferred<T>() {
    let resolve!: (value: T) => void;
    const promise = new Promise<T>(yes => { resolve = yes; });
    return { promise, resolve };
}
test("a later accepted foreign profile read survives a held own receipt in the view and confirmed cache", async () => {
    const response = deferred<OwnProfileSettingsConfirmation>();
    const cache: {
        current: PlanningShellState | null;
    } = { current: null };
    const { planning } = createPlanningState({ userId: "account", initialWorkspace: "profile", initialData: { ...emptyPlanningShellState, profiles: [profile, other] }, publishCache: data => { cache.current = data; }, adapter: {
            saveTask: async () => ({ task: {} }),
            saveOwnProfileSettings: () => response.promise,
            readWorkspace: async () => ({ data: { ...emptyPlanningShellState, profiles: [{ ...profile, focus: "Foreign current", color: "#222222" }, other] }, coverage: { profiles: "complete" } }),
        } });
    const saving = planning.saveOwnProfileSettings(profile.id, { profilePatch: { focus: "Mine" } });
    await planning.refreshWorkspace("profile");
    response.resolve({ profile: { ...profile, focus: "Mine" }, notificationPreferences: [] });
    expect(await saving).toMatchObject({ ok: true });
    expect(planning.profileSettings(profile.id)).toMatchObject({ profile: { focus: "Foreign current", color: "#222222" }, save: { phase: "saved" } });
    expect(cache.current?.profiles).toEqual(expect.arrayContaining([expect.objectContaining({ id: profile.id, focus: "Foreign current" }), other]));
});
for (const order of ["read-first", "receipt-first"] as const)
    for (const readValue of ["baseline", "foreign"] as const)
        test(`own profile ${order}/${readValue}: actual receipt and newer accepted fields remain distinct`, async () => {
            const response = deferred<OwnProfileSettingsConfirmation>(), readReady = deferred<void>();
            const cache: {
                current: PlanningShellState | null;
            } = { current: null };
            let reads = 0, writes = 0;
            const ui = { profileId: profile.id, defaultWorkspace: "planning", planningFilters: defaultFilters(), createdAt: "before", updatedAt: "before" } as import("@/lib/types").ProfileUiPreference;
            const event = { id: 1, profileId: profile.id, channel: "google_chat", eventType: "task_assigned", enabled: true } as import("@/lib/types").NotificationPreference;
            const initial = { ...emptyPlanningShellState, profiles: [profile, other], profileUiPreferences: [ui], notificationPreferences: [event] };
            const foreign = { ...initial, profiles: [{ ...profile, focus: "Foreign", color: "#222222" }, other], profileUiPreferences: [{ ...ui, defaultWorkspace: "team" as const, updatedAt: "foreign" }], notificationPreferences: [{ ...event, enabled: false }] };
            const { planning } = createPlanningState({ userId: "account", initialWorkspace: "profile", initialData: initial, publishCache: data => { cache.current = data; }, adapter: {
                    saveTask: async () => ({ task: {} }), saveOwnProfileSettings: () => { writes++; return response.promise; }, readWorkspace: async () => { reads++; await readReady.promise; return { data: readValue === "foreign" ? foreign : initial, coverage: { profiles: "complete", profileUiPreferences: "complete", notificationPreferences: "complete" } }; },
                } });
            const saving = planning.saveOwnProfileSettings(profile.id, { profilePatch: { focus: "Mine" }, uiPreferences: { ...ui, planningFilters: { ...ui.planningFilters, priority: "P1" } }, notificationEvents: { task_assigned: false } });
            const reading = planning.refreshWorkspace("profile");
            if (order === "read-first") {
                readReady.resolve();
                await reading;
            }
            response.resolve({ profile: { ...profile, focus: "Mine" }, uiPreference: { ...ui, planningFilters: { ...ui.planningFilters, priority: "P1" }, updatedAt: "own" }, notificationPreferences: [{ ...event, enabled: false }] });
            expect(await saving).toMatchObject({ ok: true });
            if (order === "receipt-first") {
                readReady.resolve();
                await reading;
            }
            expect(planning.profileSettings(profile.id)).toMatchObject({ profile: { focus: readValue === "foreign" ? "Foreign" : "Mine", color: readValue === "foreign" ? "#222222" : "#111111" }, uiPreference: { defaultWorkspace: readValue === "foreign" ? "team" : "planning", planningFilters: { priority: readValue === "foreign" ? "Alle" : "P1" } }, notificationPreferences: [{ enabled: false }], save: { phase: "saved" } });
            expect(cache.current?.profiles.find(row => row.id === profile.id)?.focus).toBe(readValue === "foreign" ? "Foreign" : "Mine");
            expect(cache.current?.profileUiPreferences[0].planningFilters.priority).toBe(readValue === "foreign" ? "Alle" : "P1");
            expect(planning.profileSettings(other.id).profile?.focus).toBe("Independent");
            expect({ reads, writes }).toEqual({ reads: 1, writes: 1 });
        });
test("a confirmed own editor never adopts a foreign field as its next editing basis", async () => {
    const response = deferred<OwnProfileSettingsConfirmation>();
    let writes = 0;
    const { planning } = createPlanningState({ userId: "account", initialWorkspace: "profile", initialData: { ...emptyPlanningShellState, profiles: [profile] }, adapter: {
            saveTask: async () => ({ task: {} }), saveOwnProfileSettings: () => { writes++; return response.promise; }, readWorkspace: async () => ({ data: { ...emptyPlanningShellState, profiles: [{ ...profile, focus: "Foreign" }] }, coverage: { profiles: "complete" } }),
        } });
    const editor = planning.beginOwnProfileEdit({ profile, uiPreference: null, notificationPreferences: [] });
    const saving = editor.save({ profilePatch: { focus: "Mine" } });
    await planning.refreshWorkspace("profile");
    response.resolve({ profile: { ...profile, focus: "Mine" }, notificationPreferences: [] });
    expect(await saving).toMatchObject({ ok: true });
    expect(await editor.save({ profilePatch: { focus: "Another deliberate edit" } })).toMatchObject({ kind: "versionConflict" });
    expect(writes).toBe(1);
});
test("an own profile receipt does not erase the ordering of an already accepted newer read", async () => {
  const response = deferred<OwnProfileSettingsConfirmation>(), older = deferred<void>();
  const { planning } = createPlanningState({ userId: "account", initialWorkspace: "profile", initialData: { ...emptyPlanningShellState, profiles: [profile] }, adapter: {
    saveTask: async () => ({ task: {} }), saveOwnProfileSettings: () => response.promise,
    readWorkspace: async workspace => { if (workspace === "team") await older.promise; return { data: { ...emptyPlanningShellState, profiles: [{ ...profile, focus: workspace === "team" ? "Older foreign" : "Mine" }] }, coverage: { profiles: "complete" } }; },
  } });
  const saving = planning.saveOwnProfileSettings(profile.id, { profilePatch: { focus: "Mine" } });
  const oldRead = planning.refreshWorkspace("team"); await planning.refreshWorkspace("profile");
  response.resolve({ profile: { ...profile, focus: "Mine" }, notificationPreferences: [] }); await saving;
  older.resolve(); await oldRead;
  expect(planning.profileSettings(profile.id).profile?.focus).toBe("Mine");
  expect(planning.protectedCache()?.profiles[0].focus).toBe("Mine");
});
