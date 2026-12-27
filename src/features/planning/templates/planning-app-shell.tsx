import { TaskGitHubSyncNotice } from "@/features/tasks/molecules/task-github-sync-notice";
import { hasGitHubIssue } from "@/lib/platform";
import { InitiativeApprovalOperationNotice } from "@/features/planning/molecules/initiative-approval-operation-notice";
import { TaskLifecycleNotice } from "@/features/tasks/molecules/task-lifecycle-notice";
import { AppSidebar } from "@/features/planning/organisms/app-sidebar";
import type { PlanningAppController } from "@/features/planning/hooks/use-planning-app-controller";
import { PlanningBootShell } from "@/features/planning/templates/planning-boot-shell";
import { PlanningAuthGate } from "@/features/planning/molecules/planning-auth-gate";
import { PlanningBoardStatus } from "@/features/planning/molecules/planning-board-status";
import { PlanningFilters } from "@/features/planning/organisms/planning-filters";
import { PlanningHeader } from "@/features/planning/organisms/planning-header";
import { ApplicationWorkspaceContext } from "@/features/application-shell/molecules/application-workspace-context";
import { PlanningOverlayLayer } from "@/features/planning/organisms/planning-overlay-layer";
import { PlanningWorkspaceRenderer } from "@/features/planning/organisms/planning-workspace-renderer";
import { FeatureTourProvider } from "@/features/product-tours/organisms/feature-tour-provider";
import { ProductUpdatesProvider } from "@/features/product-updates/organisms/product-updates-provider";
import type { BacklogModel } from "@/features/backlog/model/backlog-read-model";
import type { AdministratorAccessController } from "@/features/administrator-access/hooks/use-administrator-access-controller";
import type { AdministrationWorkspaceModel } from "@/features/administration/model/administration-read-model";

type PlanningAppShellProps = {
  authRequired: boolean;
  controller: PlanningAppController;
  administratorAccessController: AdministratorAccessController;
  initialAdministrationModel?: AdministrationWorkspaceModel | null;
  onAdministratorAccessInvalid: () => void;
  source: "supabase";
  initialBacklogModel?: BacklogModel;
};

export function PlanningAppShell({ authRequired, controller, administratorAccessController, initialAdministrationModel = null, onAdministratorAccessInvalid, source, initialBacklogModel }: PlanningAppShellProps) {
  const {
    authAvailable,
    authBusy,
    authChecked,
    authError,
    authUser,
    currentProfile,
    data,
    filters,
    filtersAvailable,
    focusModeActive,
    mobileNavOpen,
    protectedDataLoaded,
    releaseSidebarFocus,
    setFilters,
    setMobileNavOpen,
    setWorkspace,
    signIn,
    signOut,
    showFilters,
    sidebarRef,
    workspace,
  } = controller;
  if (authRequired && !authChecked) {
    return (
      <PlanningBootShell
        workspace={workspace}
        source={source}
        authAvailable={authAvailable}
        authUserEmail=""
        title="Zugriff wird geprüft"
        description="FounderOps prüft den Teamzugriff, bevor Planungsdaten geladen werden."
      />
    );
  }

  if (authRequired && !authUser) {
    return <PlanningAuthGate controller={controller} state="sign-in" />;
  }

  if (authRequired && authUser && !protectedDataLoaded && !data.tasks.length) {
    return (
      <PlanningBootShell
        workspace={workspace}
        source={source}
        authAvailable={authAvailable}
        authUserEmail={authUser.email || ""}
        title={authError ? "Planungsdaten konnten nicht geladen werden" : "Planungsdaten werden geladen"}
        description={authError ? "Der Teamzugriff ist aktiv, aber die Planungsdaten konnten nicht geladen werden." : "Der Teamzugriff ist gültig. Die Daten werden jetzt geladen."}
        error={authError || undefined}
        authUser={authUser}
        authBusy={authBusy}
        onSignIn={signIn}
        onSignOut={signOut}
      />
    );
  }

  const board = controller.planningBoard;
  const boardResult = board?.result;
  return (
    <div className="min-h-screen bg-[#f4f7fb] text-slate-900">
      {!focusModeActive ? (
        <AppSidebar
          ref={sidebarRef}
          onMouseLeave={releaseSidebarFocus}
          activeWorkspace={workspace}
          source={source}
          authAvailable={authAvailable}
          authUserEmail={authUser?.email || ""}
          currentPlatformRole={currentProfile?.platformRole || ""}
          canAccessAdministration={administratorAccessController.authority.capabilities.manageAdministratorEligibility}
          mobileOpen={mobileNavOpen}
          onMobileClose={() => setMobileNavOpen(false)}
          onRequestNavigation={controller.navigateWorkspaceHref}
        />
      ) : null}

      <main className={focusModeActive ? "min-w-0" : "app-sidebar-main"}>
        <ApplicationWorkspaceContext>
        <PlanningHeader controller={controller} administratorAccessController={administratorAccessController} />

        <FeatureTourProvider
          planningState={controller.planningState}
          currentProfile={currentProfile}
          data={data}
          setWorkspace={setWorkspace}
          workspace={workspace}
        />

        <ProductUpdatesProvider profileId={currentProfile?.id ?? controller.planningState.currentProfile()?.id ?? null} />

        {filtersAvailable ? (
          <PlanningFilters
            filters={filters}
            scalarReadStatus={board?.readStatus}
            status={
              <PlanningBoardStatus
                board={board}
                queryReady={controller.planningQueryReady}
                onRetryBoard={() => {
                  if (controller.planningQueryReady === false) void controller.retryPlanningQuery();
                  else void controller.planningState.refreshWorkspace("planning");
                }}
                onRetrySummaries={() => controller.planningState.refreshBoardSummaries()}
              />
            }
            profiles={data.profiles}
            initiatives={boardResult?.initiativeOptions || []}
            workstreams={boardResult?.workstreams || []}
            expanded={showFilters}
            visibleCount={boardResult?.metrics.total ?? null}
            totalCount={boardResult?.levelTotals?.deliverable ?? null}
            onExpandedChange={controller.setShowFilters}
            onChange={setFilters}
            onSearchSubmit={() => { void controller.submitPlanningSearch(); }}
          />
        ) : null}

        {controller.planningState.taskGitHubSyncs().map(view=><TaskGitHubSyncNotice key={view.taskId} view={view} onCheck={()=>{void controller.planningState.checkTaskGitHubSync(view.taskId);}} onRetry={()=>{const task=controller.planningState.taskDetail(view.taskId).task;if(task)controller.syncTaskToGitHub(task,{createIfMissing:!hasGitHubIssue(task)});}}/>)}
        {controller.planningState.initiativeApprovalOperations().map(operation=><InitiativeApprovalOperationNotice key={operation.id} operation={operation} onCheck={id=>{void controller.planningState.checkInitiativeApproval(id);}} />)}
        {controller.planningState.taskLifecycle().map(operation => <TaskLifecycleNotice key={operation.id} operation={operation} onCheck={id => controller.planningState.checkTaskLifecycle(id)} />)}
        <PlanningWorkspaceRenderer
          controller={controller}
          administrationCapabilities={administratorAccessController.authority.capabilities}
          initialAdministrationModel={initialAdministrationModel}
          onAdministratorAccessInvalid={onAdministratorAccessInvalid}
          source={source}
          initialBacklogModel={initialBacklogModel}
        />
        </ApplicationWorkspaceContext>
      </main>

      <PlanningOverlayLayer controller={controller} />
    </div>
  );
}
