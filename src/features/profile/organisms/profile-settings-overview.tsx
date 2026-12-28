"use client";

import { useRef, useState } from "react";
import { ApplicationWorkspaceControls } from "@/features/application-shell/molecules/application-workspace-context";
import { quickFilters } from "@/features/planning/model/planning-app-model";
import {
  isPersistedWorkspace,
  workspaceRoutes,
} from "@/features/planning/model/workspace-routes";
import { BoardSettingsSection } from "@/features/profile/molecules/profile-board-section";
import { ProfileIdentitySection } from "@/features/profile/molecules/profile-identity-section";
import { NotificationSettingsSection } from "@/features/profile/molecules/profile-notification-section";
import { ProfilePlanningItemsTokens } from "@/features/profile/organisms/profile-planning-items-tokens";
import { ProfileSettingsNavButton, profileSettingsSections } from "@/features/profile/molecules/profile-settings-layout";
import {
  buildInitialDraft,
  serializeDraft,
  type ProfileSettingsDraft,
  type ProfileSettingsSectionId,
} from "@/features/profile/model/profile-settings-view-model";
import { ownProfileSettingsValues } from "../model/profile-settings-values";
import { ProfileColorConflictError } from "@/features/profile/model/profile-color-api";
import {
  buildProfileColorPickerModel,
  buildProfileColorSavePatch,
  restoreProfileColorAfterConflict,
} from "@/features/profile/model/profile-color-policy";
import type { OwnProfileEditor } from "@/features/profile/model/profile-settings-contract";
import type { OwnProfileSettingsPatch } from "@/features/profile/hooks/use-own-profile-settings-commands";
import type { PlanningState } from "@/features/planning/model/planning-state";
import { DELIVERY_STATUSES } from "@/lib/status";
import type { PlanningShellState, PlanningFilterPreferences, Profile } from "@/lib/types";
import { UiButton, UiEmptyState, UiNotice, UiPanel } from "@/shared/atoms/ui-primitives";

type ProfileSettingsOverviewProps = {
  planningState: PlanningState;
  data: PlanningShellState;
  currentProfile: Profile | null;
  pending: boolean;
  source: "supabase";
  onSaveOwnProfileSettings: (patch: OwnProfileSettingsPatch, editor?: OwnProfileEditor, resave?: boolean) => Promise<void>;
};

export function ProfileSettingsOverview(props: ProfileSettingsOverviewProps) {
  const { currentProfile, data } = props;
  const [binding, setBinding] = useState({ owner: props.planningState, version: 0 });
  if (binding.owner !== props.planningState) setBinding({ owner: props.planningState, version: binding.version + 1 });
  const settings = currentProfile ? props.planningState.profileSettings(currentProfile.id) : null;
  if (settings?.readStatus === "forbidden") return <UiPanel padding="xl"><UiNotice tone="warning">Profileinstellungen sind nicht verfügbar.</UiNotice><UiButton className="mt-2 min-h-11" onClick={() => { void props.planningState.checkOwnProfileSettings(currentProfile!.id); }}>Zugriff erneut prüfen</UiButton></UiPanel>;
  if (!currentProfile) {
    return (
      <UiPanel padding="xl">
        <UiEmptyState minHeight="md">Kein eigenes Profil verfügbar.</UiEmptyState>
      </UiPanel>
    );
  }

  const profileUiPreference = data.profileUiPreferences.find((item) => item.profileId === currentProfile.id);

  return (
    <ProfileSettingsForm
      key={`${currentProfile.id}:${binding.version}`}
      {...props}
      currentProfile={currentProfile}
      profileUiPreference={profileUiPreference || null}
    />
  );
}

function ProfileSettingsForm({
  planningState,
  data,
  currentProfile,
  pending,
  source,
  onSaveOwnProfileSettings,
  profileUiPreference,
}: Omit<ProfileSettingsOverviewProps, "currentProfile"> & { currentProfile: Profile; profileUiPreference: NonNullable<PlanningShellState["profileUiPreferences"][number]> | null }) {
  const settings = planningState.profileSettings(currentProfile.id);
  const [submitting, setSubmitting] = useState(false);
  const confirmationPending = submitting || settings.save.phase === "unconfirmed" || settings.save.phase === "saving" || settings.save.checkStatus === "checking";
  const beginEdit = () => planningState.beginOwnProfileEdit({ profile: currentProfile, uiPreference: profileUiPreference, notificationPreferences: data.notificationPreferences.filter(item => item.profileId === currentProfile.id) });
  const [editor, setEditor] = useState(beginEdit);
  const editing = editor.view();
  const initialDraft = buildInitialDraft({ currentProfile, data, profileUiPreference });
  const [draft, setDraft] = useState<ProfileSettingsDraft>(() => initialDraft);
  const [savedDraft, setSavedDraft] = useState<ProfileSettingsDraft>(() => initialDraft);
  const [activeSection, setActiveSection] = useState<ProfileSettingsSectionId>("profile");
  const [advancedBoardOpen, setAdvancedBoardOpen] = useState(false);
  const [message, setMessage] = useState("");
  const [failure, setFailure] = useState("");
  const colorChanges = useRef(0);
  const operationalProfile = currentProfile.platformRole === "ceo" || currentProfile.platformRole === "deputy" || currentProfile.platformRole === "founder";
  const visibleSections = profileSettingsSections.filter((section) => {
    if (section.id === "api") return operationalProfile;
    return true;
  });
  const draftSnapshot = serializeDraft(draft);
  const savedSnapshot = serializeDraft(savedDraft);
  const isDirty = draftSnapshot !== savedSnapshot;
  if (!isDirty && !confirmationPending && settings.save.phase === "saved" && serializeDraft(initialDraft) !== savedSnapshot) {
    setDraft(initialDraft);
    setSavedDraft(initialDraft);
    setEditor(beginEdit);
    setMessage("");
  }
  const colorPicker = buildProfileColorPickerModel({
    currentColor: draft.color,
    currentProfileId: currentProfile.id,
    profiles: data.profiles,
  });

  const workspaceOptions = workspaceRoutes
    .filter(
      (route) =>
        isPersistedWorkspace(route.id) &&
        (!route.ceoOnly || currentProfile.platformRole === "ceo"),
    )
    .map((route) => ({ value: route.id, label: route.label }));
  const assigneeOptions = [{ value: "Alle", label: "Alle Zuständigen" }, ...data.profiles.map((profile) => ({ value: profile.id, label: profile.name }))];
  const statusOptions = [{ value: "Alle", label: "Alle" }, ...DELIVERY_STATUSES.map((status) => ({ value: status, label: status }))];
  const priorityOptions = ["Alle", "P0", "P1", "P2", "P3", "P4"].map((priority) => ({ value: priority, label: priority }));
  const quickFilterOptions = [{ value: "mine", label: "Meine Aufgaben" }, ...quickFilters.map((item) => ({ value: item.id, label: item.label }))];

  const updateDraft = <Key extends keyof ProfileSettingsDraft>(key: Key, value: ProfileSettingsDraft[Key]) => {
    setMessage("");
    setFailure("");
    if (key === "color") colorChanges.current++;
    setDraft((current) => ({ ...current, [key]: value }));
  };

  const updatePlanningFilters = (patch: Partial<PlanningFilterPreferences>) => {
    setMessage("");
    setFailure("");
    setDraft((current) => ({ ...current, planningFilters: { ...current.planningFilters, ...patch } }));
  };

  const updateNotificationEvent = (eventType: string, enabled: boolean) => {
    setMessage("");
    setFailure("");
    setDraft((current) => ({
      ...current,
      notificationEvents: {
        ...current.notificationEvents,
        [eventType]: enabled,
      },
    }));
  };

  const save = async (resave = false) => {
    setMessage("");
    setFailure("");
    const submittedColorChange = colorChanges.current;
    const colorPatch = buildProfileColorSavePatch({
      draftColor: draft.color,
      persistedColor: savedDraft.color,
      duplicateMode: colorPicker.duplicateMode,
    });
    setSubmitting(true);
    try {
      await onSaveOwnProfileSettings({
        profilePatch: {
          focus: draft.focus,
          ...(colorPatch.color ? { color: colorPatch.color } : {}),
          notificationsEnabled: draft.notificationsEnabled,
        },
        profileColorDuplicateMode: colorPatch.profileColorDuplicateMode,
        notificationEvents: draft.notificationEvents,
        uiPreferences: {
          defaultWorkspace: draft.defaultWorkspace,
          planningFilters: draft.planningFilters,
        },
      }, editor, resave);
      setSavedDraft(draft);
      setMessage(source === "supabase" ? "Gespeichert." : "Lokal gespeichert.");
    } catch (error) {
      if (error instanceof ProfileColorConflictError) {
        if (submittedColorChange !== colorChanges.current) return;
        setDraft((current) => restoreProfileColorAfterConflict(current, savedDraft.color));
      }
      if (error instanceof Error && editor.view().phase === "rejected") setFailure(error.message);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-w-0 pb-24">
      <ApplicationWorkspaceControls>
      <nav className="flex min-w-0 max-w-full gap-2 overflow-x-auto pb-1" aria-label="Profilbereiche">
        {visibleSections.map((section) => (
          <ProfileSettingsNavButton
            key={section.id}
            active={activeSection === section.id}
            section={section}
            compact
            onClick={() => setActiveSection(section.id)}
          />
        ))}
      </nav>
      </ApplicationWorkspaceControls>

      <div className="grid min-w-0 gap-5">
        <div className="min-w-0 rounded-lg border border-slate-200 bg-white shadow-sm" data-profile-settings-section={activeSection}>
          {activeSection === "profile" && (
            <ProfileIdentitySection
              currentProfile={currentProfile}
              colorPicker={colorPicker}
              draft={draft}
              onColorChange={(color) => updateDraft("color", color)}
              onFocusChange={(focus) => updateDraft("focus", focus)}
            />
          )}
          {activeSection === "notifications" && (
            <NotificationSettingsSection
              draft={draft}
              pending={pending}
              onMasterChange={(enabled) => updateDraft("notificationsEnabled", enabled)}
              onEventChange={updateNotificationEvent}
            />
          )}
          {activeSection === "board" && (
            <BoardSettingsSection
              advancedBoardOpen={advancedBoardOpen}
              planningState={planningState}
              draft={draft}
              priorityOptions={priorityOptions}
              quickFilterOptions={quickFilterOptions}
              statusOptions={statusOptions}
              assigneeOptions={assigneeOptions}
              workspaceOptions={workspaceOptions}
              onAdvancedBoardOpenChange={setAdvancedBoardOpen}
              onDefaultWorkspaceChange={(defaultWorkspace) => updateDraft("defaultWorkspace", defaultWorkspace)}
              onPlanningFiltersChange={updatePlanningFilters}
            />
          )}
          {activeSection === "api" && operationalProfile && (
            <ProfilePlanningItemsTokens planningState={planningState} source={source} />
          )}
        </div>
      </div>

      {failure && <UiNotice role="alert" className="mt-4" tone="warning">{failure}</UiNotice>}
      {settings.save.phase === "conflict" && (
        <div className="mt-4 space-y-2" role="status">
          <UiNotice tone="warning">Das Profil wurde zwischenzeitlich geändert. Deine Eingaben bleiben erhalten. Prüfe den aktuellen Stand vor dem erneuten Speichern.</UiNotice>
          {editing.current && <div className="break-words text-sm text-slate-700"><p className="font-semibold">Aktueller Stand</p><dl className="mt-2 grid gap-2">{ownProfileSettingsValues({ profilePatch: editing.current.profile, uiPreferences: editing.current.uiPreference || undefined, notificationEvents: Object.fromEntries(editing.current.notificationPreferences.map(preference => [preference.eventType, preference.enabled])) }, data).map(([label, value]) => <div key={label}><dt className="font-semibold">{label}</dt><dd>{value}</dd></div>)}</dl></div>}
          <UiButton className="min-h-11" onClick={() => { void editor.refreshConflict(); }} disabled={settings.save.checkStatus === "checking"}>Aktuellen Stand laden</UiButton>
          {editing.phase === "conflict" && <UiButton className="min-h-11" onClick={() => { void save(true); }} disabled={!editing.canResave || pending} variant="primary">Erneut speichern</UiButton>}
        </div>
      )}
      {settings.save.phase === "unconfirmed" && (
        <div className="mt-4" role="status">
          <UiNotice tone="warning">Ob deine Änderungen gespeichert wurden, ist noch unklar. Deine Eingaben bleiben erhalten.</UiNotice>
          <UiButton className="mt-2 min-h-11" onClick={() => { void planningState.checkOwnProfileSettings(currentProfile.id); }} disabled={settings.save.checkStatus === "checking"}>Aktuellen Stand prüfen</UiButton>
          {settings.save.checkStatus === "checked" && <p className="mt-2 text-sm text-slate-700">Profil geprüft. Ob die Änderungen gespeichert wurden, bleibt unklar.</p>}
          {settings.save.submitted && <details className="mt-2 text-sm text-slate-700"><summary>Abgesendete Angaben</summary><dl className="grid gap-2 whitespace-pre-wrap break-words">{ownProfileSettingsValues(settings.save.submitted, data).map(([label, value]) => <div key={label}><dt className="font-semibold">{label}</dt><dd>{value}</dd></div>)}</dl></details>}
        </div>
      )}
      {(isDirty || message) && (
        <div className="sticky bottom-4 z-10 mt-5 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 bg-white/95 px-4 py-3 shadow-lg backdrop-blur" data-profile-save-bar>
          <div className="text-sm font-semibold text-slate-700">
            {settings.save.phase === "unconfirmed" ? "Speicherung unklar" : isDirty ? "Ungespeicherte Änderungen" : message}
          </div>
          <div className="flex items-center gap-2">
            {isDirty && (
              <UiButton onClick={() => { void save(); }} disabled={pending || confirmationPending || editing.phase === "conflict" || settings.readStatus === "forbidden"} variant="primary">
                Speichern
              </UiButton>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
