"use client";

import dynamic from "next/dynamic";
import { useEffect, useState, type ComponentProps } from "react";
import type { PlanningState } from "@/features/planning/model/planning-state";
import type { TaskDetailTabId } from "@/features/tasks/molecules/task-detail-tabs";
import { TaskDetailSkeleton } from "@/features/tasks/molecules/task-detail-skeleton";
import { TaskDetailPendingPanel } from "@/features/tasks/molecules/task-detail-pending-panel";
import type { PlanningAppController } from "@/features/planning/hooks/use-planning-app-controller";

function DialogLoadingFallback({ label }: { label: string }) {
  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-slate-950/40 p-4">
      <div role="status" className="flex items-center gap-3 rounded-lg border border-slate-200 bg-white px-4 py-3 text-sm font-medium text-slate-700 shadow-xl">
        <span aria-hidden="true" className="size-2.5 rounded-full bg-blue-500 motion-safe:animate-pulse" />
        {label}
      </div>
    </div>
  );
}

function PanelLoadingFallback() {
  return (
    <div className="fixed inset-0 z-30 bg-slate-950/25 backdrop-blur-[1px]">
      <aside className="absolute inset-y-0 right-0 w-full max-w-[920px] overflow-hidden border-l border-slate-200 bg-white shadow-xl">
        <div aria-hidden="true" className="border-b border-slate-200 px-4 py-3 sm:px-6">
          <div className="flex h-11 items-center text-xs font-semibold uppercase tracking-wide text-slate-500">Item-Detail</div>
        </div>
        <TaskDetailSkeleton />
      </aside>
    </div>
  );
}

const EpicDialog = dynamic(
  () => import("@/features/projects/organisms/epic-dialog").then((module) => module.EpicDialog),
  { loading: () => <DialogLoadingFallback label="Meilensteinformular wird geladen …" /> },
);
const NewTaskDialog = dynamic(
  () => import("@/features/tasks/organisms/new-task-dialog").then((module) => module.NewTaskDialog),
  { loading: () => <DialogLoadingFallback label="Aufgabenformular wird geladen …" /> },
);
const TaskDetailPanel = dynamic(
  () => import("@/features/tasks/organisms/task-detail-panel").then((module) => module.TaskDetailPanel),
  { loading: PanelLoadingFallback },
);

// This scope mounts on selection while the presentation module remains lazy.
function ModalReadScope({ planningState, ...props }: ComponentProps<typeof TaskDetailPanel> & { planningState: PlanningState }) {
  const [activeTab, setActiveTab] = useState<TaskDetailTabId>("overview");
  const childCapable = props.task.taskType === "epic" || props.task.taskType === "initiative" || props.task.taskType === "deliverable";
  useEffect(() => {
    if (props.detailReadMode !== "scoped" || activeTab !== "overview" || !childCapable) return;
    const controller = new AbortController();
    void planningState.loadTaskDetail(props.task.id, { area: "children", signal: controller.signal });
    return () => controller.abort();
  }, [planningState, props.detailReadMode, props.task.id, activeTab, childCapable]);
  return <TaskDetailPanel {...props} tabControl={{ value: activeTab, onChange: setActiveTab }} childrenDemandOwned />;
}

export function PlanningOverlayLayer({ controller }: { controller: PlanningAppController }) {
  const {
    addTaskComment,
    addTaskRelation,
    backTaskPanel,
    closeTaskPanel,
    commentImportNotice,
    commentImportPendingTaskIds,
    createTask,
    decideTaskApproval,
    data,
    importGitHubComments,
    epicDialogOpen,
    isPending,
    openTaskPanel,
    removeTaskRelation,
    reportTaskBlocker,
    selectedInitiative,
    selectedTask,
    selectedTaskActivity,
    selectedTaskBlockers,
    selectedTaskComments,
    retrySelectedTaskDetail,
    selectedTaskDetailError,
    selectedTaskDetailLoading,
    selectedTaskExternalComments,
    selectedTaskSubIssues,
    setEpicDialogOpen,
    setTaskDialogDefaults,
    syncTaskToGitHub,
    taskDialogDefaults,
    updateTask,
    uploadTaskAttachment,
    currentProfile,
    source,
    taskPanelPreviousTask,
  } = controller;

  return (
    <>

      {controller.selectedTaskId && !selectedTask && !controller.planningState.taskDetail(controller.selectedTaskId).removed && (
        <TaskDetailPendingPanel
          restoreFocusRef={controller.taskPanelReturnFocusRef}
          error={selectedTaskDetailError}
          loading={selectedTaskDetailLoading}
          onRetry={retrySelectedTaskDetail}
          onClose={closeTaskPanel}
          onBack={taskPanelPreviousTask ? backTaskPanel : undefined}
        />
      )}
      {selectedTask && (
        <ModalReadScope
          key={selectedTask.id}
          planningState={controller.planningState}
          detailReadMode="scoped"
          restoreFocusRef={controller.taskPanelReturnFocusRef}
          task={selectedTask}
          previousTask={taskPanelPreviousTask}
          comments={selectedTaskComments}
          externalComments={selectedTaskExternalComments}
          activities={selectedTaskActivity}
          detailDataError={selectedTaskDetailError}
          detailDataLoading={selectedTaskDetailLoading}
          onRetryDetailData={retrySelectedTaskDetail}
          commentImportNotice={commentImportNotice}
          blockers={selectedTaskBlockers}
          subIssues={selectedTaskSubIssues}
          teamProfiles={data.profiles}
          initiative={selectedInitiative}
          currentProfile={currentProfile}
          operationalCorrection={controller.canCorrectOperationally}
          source={source}
          allTasks={data.tasks}
          relations={data.taskRelations}
          pending={isPending}
          error={controller.saveError}
          githubInstallationAvailable={controller.githubInstallationAvailable}
          commentImportPending={commentImportPendingTaskIds.has(selectedTask.id)}
          onBack={taskPanelPreviousTask ? backTaskPanel : undefined}
          onClose={closeTaskPanel}
          onOpenTask={(taskId) => openTaskPanel(taskId, "push")}
          taskSaves={controller.planningState.taskSaves(selectedTask.id)}
          relationshipChanges={controller.planningState.taskRelationshipChanges(selectedTask.id)}
          onCheckRelationshipChange={changeId => { void controller.planningState.checkTaskRelationshipChange(changeId); }}
          attachmentUploads={controller.planningState.taskAttachmentUploads(selectedTask.id)}
          onCheckAttachmentUpload={id => { void controller.planningState.checkTaskAttachmentUpload(id); }}
          githubImport={controller.planningState.taskGitHubImport(selectedTask.id)}
          externalCommentCompleteness={controller.planningState.taskGitHubComments(selectedTask.id).completeness}
          onCheckGitHubImport={() => { void controller.planningState.checkTaskGitHubImport(selectedTask.id); }}
          commentDraft={controller.planningState.taskCommentDraft(selectedTask.id)}
          commentCreations={controller.planningState.taskCommentCreations(selectedTask.id)}
          commentCompleteness={controller.planningState.taskComments(selectedTask.id).completeness}
          onCheckCommentCreation={id => { void controller.planningState.checkTaskCommentCreation(id); }}
          onRetryCommentCreation={id => { void controller.planningState.retryTaskCommentCreation(id); }}
          blockerReports={controller.planningState.taskBlockerReports(selectedTask.id)}
          onCheckBlockerReport={id => { void controller.planningState.checkTaskBlockerReport(id); }}
          onCheckTaskSave={() => controller.planningState.checkTaskSave(selectedTask.id)}
          onBeginEdit={() => controller.beginTaskEdit(selectedTask)}
          onUpdate={(patch, options) => updateTask(selectedTask, patch, options)}
          onAddComment={(comment) => addTaskComment(selectedTask, comment)}
          onUploadAttachment={(file) => uploadTaskAttachment(selectedTask, file)}
          onImportGitHubComments={() => importGitHubComments(selectedTask)}
          onReportBlocker={(payload) => reportTaskBlocker(selectedTask, payload)}
          onCreateSubIssue={() => setTaskDialogDefaults({
            taskType: selectedTask.taskType === "epic"
              ? "initiative"
              : selectedTask.taskType === "initiative"
                ? "deliverable"
                : "sub_issue",
            parentTaskId: selectedTask.id,
            assignee: currentProfile?.id || "",
            status: "Offen",
          })}
          onSyncGitHub={(options) => syncTaskToGitHub(selectedTask, options)}
          onAddRelation={(payload, basis) => addTaskRelation(basis || selectedTask, payload)}
          onRemoveRelation={(relation) => removeTaskRelation(selectedTask, relation)}
          onDecideApproval={(action, note, basis) => decideTaskApproval(basis || selectedTask, action, note)}
        />
      )}
      {taskDialogDefaults && (
        <NewTaskDialog
          defaults={taskDialogDefaults}
          data={data}
          currentProfileId={currentProfile?.id || ""}
          pending={isPending}
          onClose={() => setTaskDialogDefaults(null)}
          onCreate={createTask}
          taskLifecycle={controller.planningState.taskLifecycle()}
          onCheckTaskLifecycle={id => controller.planningState.checkTaskLifecycle(id)}
        />
      )}
      {epicDialogOpen && (
        <EpicDialog
          onClose={() => setEpicDialogOpen(false)}
          planningState={controller.planningState}
        />
      )}
    </>
  );
}
