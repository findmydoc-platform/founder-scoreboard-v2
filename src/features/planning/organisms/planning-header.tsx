"use client";

import { useCallback } from "react";
import { RefreshCw } from "lucide-react";
import { WorkspaceControlSkeleton } from "../molecules/workspace-control-skeleton";
import type { PlanningAppController } from "@/features/planning/hooks/use-planning-app-controller";
import { ApplicationHeader } from "@/features/application-shell/organisms/application-header";
import { ApplicationWorkspaceContextOutlet, useApplicationWorkspaceContextAvailable } from "@/features/application-shell/molecules/application-workspace-context";
import { PlanningContextControls } from "@/features/planning/molecules/planning-context-controls";
import { TestProfileBanner } from "@/features/planning/molecules/test-profile-banner";
import { workspaceDescriptions, workspaceLabels } from "@/features/planning/model/planning-app-model";
import { testProfilePersona, testProfilePersonas } from "@/features/planning/model/test-profile-personas";
import { projectGitHubSyncQueue } from "@/features/tasks/model/github-sync-queue";
import { isLocalLoginSimulationEnabled } from "@/lib/local-development-auth";
import type { AdministratorAccessController } from "@/features/administrator-access/hooks/use-administrator-access-controller";
import { AdministratorModeIndicator } from "@/features/administrator-access/molecules/administrator-mode-indicator";

function expectsWorkspaceControls(controller: PlanningAppController, canOpenAdministration: boolean) {
  const { workspace, planningState, currentProfile } = controller;
  switch (workspace) {
    case "notifications": return ["not-loaded", "loading", "current"].includes(planningState.notifications().readStatus);
    case "administration": return canOpenAdministration && !["forbidden", "unavailable"].includes(planningState.administration().readStatus);
    case "profile": return Boolean(currentProfile && planningState.profileSettings(currentProfile.id).readStatus !== "forbidden");
    case "events": return (controller.canManageTaskMeta || controller.canCorrectOperationally) && !["forbidden", "unavailable"].includes(planningState.events().readStatus);
    case "tools": return !["forbidden", "unavailable"].includes(planningState.tools().readStatus);
    case "decision-log": return true;
    default: return false;
  }
}

export function PlanningHeader({ controller, administratorAccessController }: { controller: PlanningAppController; administratorAccessController: AdministratorAccessController }) {
  const workspaceContextAvailable = useApplicationWorkspaceContextAvailable();
  const retainSourceRetryFocus = useCallback((button: HTMLButtonElement | null) => {
    if (!button) return;
    return () => {
      if (button.ownerDocument.activeElement !== button) return;
      const heading = button.closest("header")?.querySelector<HTMLElement>("h1");
      if (!heading) return;
      heading.tabIndex = -1;
      heading.focus({ preventScroll: true });
    };
  }, []);
  const {
    authAvailable, authBusy, authNotice, authUser, data, devProfileId, devRoleSwitchAvailable,
    focusModeActive, githubConnectionState, githubInstallationAvailable,
    githubSyncQueueOpen, mobileNavOpen,
    planningRemoteChangesAvailable, planningRemoteChangesRefreshing, refreshPlanningRemoteChanges,
    planningRemoteChangesUnverified, checkForPlanningRemoteChanges,
    saveError, setDevProfileId, setGithubSyncQueueOpen, setMobileNavOpen,
    signIn, signOut,
    toggleFocusMode, workspace,
  } = controller;
  const githubSyncQueue = projectGitHubSyncQueue(data.tasks, data.taskComments);
  const availableTestProfiles = devRoleSwitchAvailable ? testProfilePersonas(data.profiles, devProfileId) : [];
  const activeTestProfile = devProfileId ? data.profiles.find(profile => profile.id === devProfileId) || null : null;
  const activeTestPersona = activeTestProfile ? testProfilePersona(activeTestProfile) : null;
  const openAccountMenu = () => window.dispatchEvent(new Event("fmd:open-account-menu"));
  const administratorModeActive = administratorAccessController.administratorAccess.active;
  const administratorModeIndicator = administratorModeActive ? <AdministratorModeIndicator busy={administratorAccessController.busy} remainingSeconds={administratorAccessController.remainingSeconds} onEnd={() => void administratorAccessController.end()} /> : null;
  const focusModeAvailable = workspace === "planning" || workspace === "backlog";

  const waitingForControls = !workspaceContextAvailable
    && expectsWorkspaceControls(controller, administratorAccessController.authority.capabilities.manageAdministratorEligibility);
  const sourceStatus = planningRemoteChangesAvailable ? (
    <div role="status" className="flex shrink-0 items-center gap-1 text-xs text-blue-800">
      <span className="sr-only">Neue Änderungen an Planungselementen sind verfügbar.</span>
      <button
        ref={retainSourceRetryFocus}
        type="button"
        aria-label={planningRemoteChangesRefreshing ? "Wird aktualisiert …" : "Aktualisieren"}
        aria-disabled={planningRemoteChangesRefreshing}
        title="Neue Änderungen verfügbar. Planung aktualisieren"
        onClick={() => { if (!planningRemoteChangesRefreshing) void refreshPlanningRemoteChanges(); }}
        className="inline-flex min-h-7 items-center gap-1.5 rounded-md bg-blue-50 px-2 font-semibold hover:bg-blue-100 focus-visible:ring-2 focus-visible:ring-blue-500 aria-disabled:cursor-wait"
      >
        <RefreshCw size={14} className={planningRemoteChangesRefreshing ? "motion-safe:animate-spin" : undefined} aria-hidden="true" />
        Aktualisieren
      </button>
    </div>
  ) : workspace === "planning" && planningRemoteChangesUnverified ? (
    <button ref={retainSourceRetryFocus} type="button" aria-label="Aktualität der Planung erneut prüfen" title="Aktualität der Planung konnte nicht geprüft werden." onClick={() => void checkForPlanningRemoteChanges()} className="inline-flex min-h-7 shrink-0 items-center gap-1.5 rounded-md px-2 text-xs text-slate-600 hover:bg-slate-100 focus-visible:ring-2 focus-visible:ring-blue-500">
      <RefreshCw size={14} aria-hidden="true" />
      <span role="status" className="max-sm:sr-only">Aktualität ungeprüft</span>
      <span aria-hidden="true" className="sm:hidden">Prüfen</span>
    </button>
  ) : null;

  return <>
    <ApplicationHeader
      area={{
        title: workspaceLabels[workspace],
        shortTitle: workspace === "notifications" ? "Hinweise" : undefined,
        description: workspaceDescriptions[workspace],
        supportingContext: workspace === "planning" ? `${data.project.name} · ${data.project.range}` : undefined,
        status: sourceStatus,
      }}
      navigation={{ mobileNavOpen, openMobileNav: () => setMobileNavOpen(true), navigate: controller.navigateWorkspaceHref }}
      lifecycle={{
        planningState: controller.planningState,
        enabled: Boolean(authUser) && controller.protectedDataLoaded,
        notificationsWorkspace: workspace === "notifications",
        profiles: data.profiles,
        account: authAvailable ? {
          user: authUser, busy: authBusy, onSignIn: signIn, onSignOut: signOut,
          administratorAccess: administratorAccessController.administratorAccess,
          administratorAccessBusy: administratorAccessController.busy,
          administratorRemainingSeconds: administratorAccessController.remainingSeconds,
          canOpenAdministration: administratorAccessController.authority.capabilities.manageAdministratorEligibility,
          onActivateAdministrator: () => void administratorAccessController.activate(),
          onEndAdministrator: () => void administratorAccessController.end(),
          testProfileOptions: availableTestProfiles.map(profile => ({ id: profile.profileId, initials: profile.initials, label: profile.label })),
          activeTestProfileId: devProfileId, onTestProfileChange: setDevProfileId,
        } : undefined,
        github: { count: githubSyncQueue.count, failedCount: githubSyncQueue.failedCount, installationAvailable: githubInstallationAvailable, localMode: isLocalLoginSimulationEnabled(), connectionState: githubConnectionState, open: githubSyncQueueOpen, onOpen: () => setGithubSyncQueueOpen(true) },
      }}
      focus={focusModeAvailable ? { active: focusModeActive, toggle: toggleFocusMode } : undefined}
      context={controller.filtersAvailable || controller.headerActions.length > 0 || workspaceContextAvailable || waitingForControls ? (
        <div className="flex min-w-0 flex-wrap items-end justify-between gap-3">
          {waitingForControls ? <WorkspaceControlSkeleton workspace={workspace} /> : <ApplicationWorkspaceContextOutlet />}
          {controller.filtersAvailable || controller.headerActions.length > 0 ? <div className={controller.filtersAvailable ? "min-w-0 w-full" : "ml-auto min-w-0 max-w-full"}><PlanningContextControls {...controller} /></div> : null}
        </div>
      ) : undefined}
      notices={(
        <>
          {administratorModeIndicator ? (
            <div className="hidden min-h-14 items-center justify-center border-b border-slate-200 bg-white px-4 py-2 min-[1200px]:flex">
              {administratorModeIndicator}
            </div>
          ) : null}
          {activeTestPersona ? (
            <div className="hidden min-[1200px]:block">
              <TestProfileBanner
                initials={activeTestPersona.initials}
                label={activeTestPersona.label}
                onOpen={openAccountMenu}
                onEnd={() => setDevProfileId("")}
              />
            </div>
          ) : null}
          {saveError && (
            <div role="alert" className="border-b border-red-200 bg-red-50 px-4 py-2 text-sm font-medium text-red-700 lg:px-6">
              {saveError}
            </div>
          )}
          {authNotice && (
            <div className="border-b border-emerald-200 bg-emerald-50 px-4 py-2 text-sm font-medium text-emerald-800 lg:px-6">
              {authNotice}
            </div>
          )}
        </>
      )}
    />
      {administratorModeIndicator ? (
        <div className="sticky top-0 z-50 flex min-h-12 items-center justify-center border-b border-slate-200 bg-white/95 px-3 py-1 backdrop-blur min-[1200px]:hidden">
          {administratorModeIndicator}
        </div>
      ) : null}
      {activeTestPersona ? (
        <div className={`sticky z-40 min-[1200px]:hidden ${administratorModeActive ? "top-12" : "top-0"}`}>
          <TestProfileBanner
            initials={activeTestPersona.initials}
            label={activeTestPersona.label}
            onOpen={openAccountMenu}
            onEnd={() => setDevProfileId("")}
          />
        </div>
      ) : null}
  </>;
}
