"use client";

import { TaskGitHubSyncNotice } from "@/features/tasks/molecules/task-github-sync-notice";
import { InitiativeApprovalOperationNotice } from "@/features/planning/molecules/initiative-approval-operation-notice";
import { TaskLifecycleNotice } from "@/features/tasks/molecules/task-lifecycle-notice";
import { hasGitHubIssue } from "@/lib/platform";

import type { User } from "@supabase/supabase-js";
import { useRouter } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import Link from "next/link";
import { useMemo, useState, useTransition, type MouseEvent } from "react";
import { usePlanningAppController } from "@/features/planning/hooks/use-planning-app-controller";
import { PlanningBusinessStateContext } from "@/features/planning/hooks/use-planning-business-state";
import { useAdministratorAccessController } from "@/features/administrator-access/hooks/use-administrator-access-controller";
import type { AdministratorAccessSnapshot } from "@/features/administrator-access/model/administrator-access";
import { AppSidebar } from "@/features/planning/organisms/app-sidebar";
import { PlanningOverlayLayer } from "@/features/planning/organisms/planning-overlay-layer";
import { WorkspaceLoadingShell } from "@/features/planning/templates/workspace-loading-shell";
import { useTaskDiscardGuard } from "@/features/tasks/hooks/use-task-discard-guard";
import { useTaskDetailDataLoader } from "@/features/tasks/hooks/use-task-detail-data-loader";
import { UiButton, UiNotice } from "@/shared/atoms/ui-primitives";
import { projectGitHubSyncQueue } from "@/features/tasks/model/github-sync-queue";
import { ApplicationHeader } from "@/features/application-shell/organisms/application-header";
import { safeTaskDetailReturnTo } from "@/features/tasks/model/task-detail-return-navigation";
import { TaskDiscardChangesDialog } from "@/features/tasks/molecules/task-discard-changes-dialog";
import { TaskGitHubSyncQueue } from "@/features/tasks/organisms/task-github-sync-queue";
import { TaskDetailSurface } from "@/features/tasks/organisms/task-detail-surface";
import { taskDetailModelToPlanningShellState } from "@/features/tasks/model/task-detail-planning-shell-projection";
import { initiativeForPlanningItem } from "@/features/planning/model/planning-app-model";
import type { TaskDetailModel } from "@/features/tasks/model/task-detail-read-model";
import { isLocalLoginSimulationEnabled } from "@/lib/local-development-auth";
import type { AuthenticatedProfile, PlanningHeaderData } from "@/lib/types";

type Props = {
  taskId: string;
  initialModel: TaskDetailModel;
  initialTaskDetailRead?: Omit<import("@/features/tasks/model/task-detail-read-model").TaskDetailHydration, "model">;
  headerData: PlanningHeaderData;
  initialServerHeaderRead?: import("@/features/planning/model/planning-server-header-read").PlanningServerHeaderRead;
  children?: import("react").ReactNode;
  source: "supabase";
  authRequired?: boolean;
  initialAuthUser?: User | null;
  initialCurrentProfile?: AuthenticatedProfile | null;
  initialAdministratorAccess?: AdministratorAccessSnapshot;
  initialDetailDataError?: string;
  initialCommentTarget?: string;
  returnHref?: string;
  returnLabel?: string;
};

export function TaskDetailPage({
  taskId,
  initialModel,
  initialTaskDetailRead,
  headerData,
  initialServerHeaderRead,
  children,
  source,
  authRequired = false,
  initialAuthUser = null,
  initialCurrentProfile = null,
  initialAdministratorAccess,
  initialDetailDataError = "",
  initialCommentTarget = "",
  returnHref = "/planning",
  returnLabel = "Zur Planung",
}: Props) {
  const router = useRouter();
  const [overviewDirty, setOverviewDirty] = useState(false);
  const discardGuard = useTaskDiscardGuard(overviewDirty);
  const initialData = useMemo(() => taskDetailModelToPlanningShellState(initialModel), [initialModel]);
  const administratorAccessController = useAdministratorAccessController({
    initialAccess: initialAdministratorAccess,
    platformRole: initialCurrentProfile?.platformRole || null,
  });
  const detailHydration = useMemo(() => initialTaskDetailRead ? { ...initialTaskDetailRead, model: initialModel } : undefined, [initialTaskDetailRead, initialModel]);
  const controller = usePlanningAppController({
    initialServerHeaderRead,
    initialTaskDetailRead: detailHydration,
    initialData,
    initialHeaderData: headerData,
    initialWorkspace: "planning",
    source,
    authRequired,
    initialAuthUser,
    initialCurrentProfile,
    initialProtectedDataLoaded: Boolean(initialAuthUser),
    operationalCorrection: administratorAccessController.authority.capabilities.operationalCorrection,
  });
  const detail = controller.planningState.taskDetail(taskId);
  const task = detail.task;
  const removal = controller.planningState.taskLifecycle().findLast(operation => operation.taskId === taskId && operation.kind !== "create");
  const removed = detail.removed || removal?.phase === "saving" || removal?.phase === "unconfirmed";
  const approvals = controller.planningState.initiativeApprovalOperations(taskId).filter(operation => operation.phase !== "saving" && operation.phase !== "confirmed");
  const sync = controller.planningState.taskGitHubSync(taskId);
  const [, startDetailTransition] = useTransition();
  const detailLoader = useTaskDetailDataLoader({
    scoped: Boolean(detailHydration),
    initiallyCurrent: Boolean(detailHydration && detail.readStatus === "current"),
    planningState: controller.planningState,
    selectedTask: task,
    taskId: !removed && controller.authUser && controller.protectedDataLoaded ? taskId : undefined,
    initialError: initialDetailDataError,
    source,
    startTransition: startDetailTransition,
  });

  const navigateApproved = (href: string) => {
    controller.setMobileNavOpen(false);
    controller.navigateWorkspaceHref(href);
  };
  const navigate = (href: string) => discardGuard.request(() => navigateApproved(href));
  const safeReturnHref = safeTaskDetailReturnTo(returnHref) || "/planning";
  const safeReturnLabel = safeReturnHref === "/planning" ? "Zur Planung" : returnLabel;
  const requestReturnNavigation = (event: MouseEvent<HTMLAnchorElement>) => {
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    navigate(safeReturnHref);
  };

  const detailError = detail.readStatus === "forbidden" ? "Die Aufgabe ist nicht mehr verfügbar." : detailLoader.selectedTaskDetailError;
  if (!task && !removed) {
    if (!detailError) return <WorkspaceLoadingShell workspace="planning" variant="task-detail" />;
    return (
      <div role="status" className="min-h-screen bg-slate-50 p-6" aria-live="polite" aria-label="Aufgabendetails konnten nicht geladen werden">
        <UiNotice tone="danger">{detailError}</UiNotice>
        <UiButton className="mt-3" onClick={detailLoader.retrySelectedTaskDetail}>Erneut laden</UiButton>
      </div>
    );
  }

  const currentInitiative = initiativeForPlanningItem(controller.data.tasks, task);
  const selectedRelations = controller.data.taskRelations.filter((relation) => relation.taskId === taskId || relation.relatedTaskId === taskId);
  const githubSyncQueue = projectGitHubSyncQueue(controller.data.tasks, controller.data.taskComments);

  return (
    <PlanningBusinessStateContext.Provider value={controller.planningState}>{children}<main className="app-sidebar-main min-h-screen bg-white text-slate-950">
      <AppSidebar
        activeWorkspace="planning"
        source={source}
        currentPlatformRole={controller.currentProfile?.platformRole || ""}
        canAccessAdministration={administratorAccessController.authority.capabilities.manageAdministratorEligibility}
        mobileOpen={controller.mobileNavOpen}
        onMobileClose={() => controller.setMobileNavOpen(false)}
        onRequestNavigation={navigate}
      />
      <ApplicationHeader
        area={{ title: "Planung", heading: false }}
        navigation={{ mobileNavOpen: controller.mobileNavOpen, openMobileNav: () => controller.setMobileNavOpen(true), navigate: navigateApproved, requestNavigation: discardGuard.request }}
        lifecycle={{
          planningState: controller.planningState,
          enabled: Boolean(controller.authUser) && controller.protectedDataLoaded,
          profiles: controller.data.profiles,
          account: controller.authAvailable ? {
            user: controller.authUser, busy: controller.authBusy, onSignIn: () => discardGuard.request(() => { void controller.signIn(); }), onSignOut: controller.signOut,
            administratorAccess: administratorAccessController.administratorAccess,
            administratorAccessBusy: administratorAccessController.busy,
            administratorRemainingSeconds: administratorAccessController.remainingSeconds,
            canOpenAdministration: administratorAccessController.authority.capabilities.manageAdministratorEligibility,
            onActivateAdministrator: () => void administratorAccessController.activate(),
            onEndAdministrator: () => void administratorAccessController.end(),
          } : undefined,
          github: { count: githubSyncQueue.count, failedCount: githubSyncQueue.failedCount, installationAvailable: controller.githubInstallationAvailable, localMode: isLocalLoginSimulationEnabled(), connectionState: controller.githubConnectionState, open: controller.githubSyncQueueOpen, onOpen: () => controller.setGithubSyncQueueOpen(true) },
        }}
        context={(
          <Link href={safeReturnHref} onClick={requestReturnNavigation} className="inline-flex min-h-11 items-center gap-2 rounded-md px-2 text-sm font-semibold text-slate-600 hover:bg-slate-50 hover:text-blue-700 focus-visible:ring-2 focus-visible:ring-blue-500">
            <ArrowLeft size={16} aria-hidden="true" />{safeReturnLabel}
          </Link>
        )}
      />

      <div className="mx-auto max-w-[1392px] px-6 py-6 sm:px-8">
        {removal && <TaskLifecycleNotice operation={removal} onCheck={controller.planningState.checkTaskLifecycle} />}
        {removal?.phase === "saving" && <UiNotice role="status" tone="info">{removal.kind === "reject" ? "Die Ablehnung wird gespeichert." : "Die Initiative wird zurückgezogen."}</UiNotice>}
        {detail.removed && <UiNotice role="status" tone="info">{removal?.kind === "reject" ? "Die Initiative wurde abgelehnt." : "Die Aufgabe wurde aus der Planung entfernt."}</UiNotice>}
        {approvals.map(operation => <InitiativeApprovalOperationNotice key={operation.id} operation={operation} onCheck={id => { void controller.planningState.checkInitiativeApproval(id); }} />)}
        {task && sync && <TaskGitHubSyncNotice view={sync} onCheck={() => { void controller.planningState.checkTaskGitHubSync(taskId); }} onRetry={() => controller.syncTaskToGitHub(task, { createIfMissing: !hasGitHubIssue(task) })} />}
        {task && <TaskDetailSurface
          detailReadMode={detailHydration ? "scoped" : "complete"}
          surface="page"
          task={task}
          comments={controller.data.taskComments.filter((comment) => comment.taskId === task.id)}
          externalComments={controller.data.taskExternalComments.filter((comment) => comment.taskId === task.id)}
          activities={controller.data.taskActivity.filter((activity) => activity.taskId === task.id)}
          blockers={controller.data.taskBlockers.filter((blocker) => blocker.taskId === task.id)}
          subIssues={controller.data.tasks.filter((item) => item.parentTaskId === task.id)}
          teamProfiles={controller.data.profiles}
          initiative={currentInitiative}
          allTasks={controller.data.tasks}
          relations={selectedRelations}
          currentProfile={controller.currentProfile}
          operationalCorrection={controller.canCorrectOperationally}
          pending={controller.isPending}
          error={approvals.some(operation => operation.error === controller.saveError) ? "" : controller.saveError}
          detailDataError={detailLoader.selectedTaskDetailError}
          detailDataLoading={detailLoader.selectedTaskDetailLoading}
          onRetryDetailData={detailLoader.retrySelectedTaskDetail}
          requestedCommentTarget={initialCommentTarget}
          onOverviewDirtyChange={setOverviewDirty}
          onRequestDiscardAction={discardGuard.request}
          commentImportNotice={controller.commentImportNotice}
          commentImportPending={controller.commentImportPendingTaskIds.has(task.id)}
          githubInstallationAvailable={controller.githubInstallationAvailable}
          taskSaves={controller.planningState.taskSaves(task.id)}
          relationshipChanges={controller.planningState.taskRelationshipChanges(task.id)}
          onCheckRelationshipChange={changeId => { void controller.planningState.checkTaskRelationshipChange(changeId); }}
          attachmentUploads={controller.planningState.taskAttachmentUploads(task.id)}
          onCheckAttachmentUpload={id => { void controller.planningState.checkTaskAttachmentUpload(id); }}
          githubImport={controller.planningState.taskGitHubImport(task.id)}
          externalCommentCompleteness={controller.planningState.taskGitHubComments(task.id).completeness}
          onCheckGitHubImport={() => { void controller.planningState.checkTaskGitHubImport(task.id); }}
          commentDraft={controller.planningState.taskCommentDraft(task.id)}
          commentCreations={controller.planningState.taskCommentCreations(task.id)}
          commentCompleteness={controller.planningState.taskComments(task.id).completeness}
          onCheckCommentCreation={id => { void controller.planningState.checkTaskCommentCreation(id); }}
          onRetryCommentCreation={id => { void controller.planningState.retryTaskCommentCreation(id); }}
          blockerReports={controller.planningState.taskBlockerReports(task.id)}
          onCheckBlockerReport={id => { void controller.planningState.checkTaskBlockerReport(id); }}
          onCheckTaskSave={() => controller.planningState.checkTaskSave(task.id)}
          onBeginEdit={() => controller.beginTaskEdit(task)}
          onUpdate={(patch, options) => controller.updateTask(task, patch, options)}
          onAddComment={(comment) => controller.addTaskComment(task, comment)}
          onUploadAttachment={(file) => controller.uploadTaskAttachment(task, file)}
          onImportGitHubComments={() => controller.importGitHubComments(task)}
          onReportBlocker={(payload) => controller.reportTaskBlocker(task, payload)}
          onCreateSubIssue={() => controller.setTaskDialogDefaults({
            taskType: task.taskType === "epic"
              ? "initiative"
              : task.taskType === "initiative"
                ? "deliverable"
                : "sub_issue",
            parentTaskId: task.id,
            assignee: controller.currentProfile?.id || "",
            status: "Offen",
          })}
          onOpenTask={controller.openTaskPanel}
          onOpenHierarchyTask={(parentTaskId) => router.push(`/tasks/${encodeURIComponent(parentTaskId)}`)}
          onSyncGitHub={(options) => controller.syncTaskToGitHub(task, options)}

          onAddRelation={(payload, basis) => controller.addTaskRelation(basis || task, payload)}
          onRemoveRelation={(relation) => controller.removeTaskRelation(task, relation)}
          onDecideApproval={(action, note, basis) => controller.decideTaskApproval(basis || task, action, note)}
        />}
      </div>

      <TaskGitHubSyncQueue
        open={controller.githubSyncQueueOpen}
        tasks={controller.data.tasks}
        comments={controller.data.taskComments}
        pending={controller.isPending}
        githubInstallationAvailable={controller.githubInstallationAvailable}
        githubUserConnected={controller.githubUserConnected}
        githubConnectionState={controller.githubConnectionState}
        waitingGitHubCommentCount={controller.waitingGitHubCommentCount}
        githubReauthFailed={controller.githubReauthFailed}
        authBusy={controller.authBusy}
        localMode={isLocalLoginSimulationEnabled()}
        notice={controller.githubSyncNotice}
        onClose={() => controller.setGithubSyncQueueOpen(false)}
        onOpenTask={controller.openTaskPanel}
        onReconnect={() => discardGuard.request(() => { void controller.signIn({ githubReconnect: true, clearReconnectGuard: true }); })}
        syncOperations={controller.planningState.taskGitHubSyncs()}
        onCheckSync={id=>{void controller.planningState.checkTaskGitHubSync(id);}}
        onSyncLinkedGitHubTasks={controller.syncLinkedGitHubTasks}
        onSyncTaskToGitHub={controller.syncTaskToGitHub}
      />
      <PlanningOverlayLayer controller={controller} />
      <TaskDiscardChangesDialog
        open={discardGuard.open}
        busy={discardGuard.busy}
        onDiscard={discardGuard.discard}
        onKeepEditing={discardGuard.keepEditing}
      />
    </main></PlanningBusinessStateContext.Provider>
  );
}
