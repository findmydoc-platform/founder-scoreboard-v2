import type { PlanningCandidateAccess } from "@/features/planning-items/model/planning-item-candidates";
import type { PlanningTaskRelationships } from "@/features/tasks/model/task-relationship-change";
import type { PlanningTaskGitHubSync } from "@/features/tasks/model/task-github-sync-state";
import type { PlanningTaskAttachments } from "@/features/tasks/model/task-attachment-upload";
import type { PlanningTaskGitHubImports } from "@/features/tasks/model/task-github-comment-import";
import type { PlanningTaskComments } from "@/features/tasks/model/task-comment-creation";
import type { PlanningTaskCommentDrafts } from "@/features/tasks/model/task-comment-draft";
import type { PlanningTaskBlockerReports } from "@/features/tasks/model/task-blocker-report";
import type { GoogleWorkspacePlanningState } from "@/features/team-workweek/model/google-workspace-state";
import type { PrivateWorkweekPlanningState } from "@/features/team-workweek/model/private-workweek-planning-state";
import type { PublishedWorkweekCalendars } from "@/features/team-workweek/model/published-workweek-calendar-state";
import type { ApprovalDecisionAction, Task, TaskComment, TaskExternalComment, TaskBlocker, TaskRelation, TaskActivity } from "@/lib/types";
import type { AppWorkspace } from "./workspace-routes";
import type { TaskUpdateResult } from "@/features/tasks/hooks/task-mutation-command-types";

export type PlanningTaskEditorView = {
  phase: "editing" | "saving" | "saved" | "conflict" | "rejected" | "unconfirmed" | "blocked" | "ended";
  submitted: Readonly<Partial<Task>> | null;
  serverTask: Task | null;
  error: string;
  canResave: boolean;
};
export interface PlanningTaskEditor {
  view(): PlanningTaskEditorView;
  save(patch: Partial<Task>): Promise<TaskUpdateResult>;
  refreshConflict(): Promise<boolean>;
  resave(patch: Partial<Task>): Promise<TaskUpdateResult>;
  checkOutcome(): Promise<PlanningTaskSaveCheck>;
  close(): void;
}

export type PlanningTaskSaveView = {
  phase: "saving" | "queued" | "unconfirmed" | "blocked";
  submitted: Readonly<Partial<Task>> | null;
  checkStatus: "not-checked" | "checking" | "checked" | "unavailable" | "forbidden";
  serverTask: Task | null;
};
export type PlanningTaskSaveCheck = {
  outcome: "confirmed" | "unconfirmed" | "not-pending" | "session-ended";
  readStatus: PlanningReadStatus | "not-needed";
};
export type PlanningTaskSaveStatus = "saved" | "saving" | "rejected" | "unconfirmed";
export type PlanningSourceStatus = "current" | "checking" | "changed" | "unverified";
export type PlanningSourceObservation = "unchanged" | "changed" | "unverified" | "session-ended" | "content-read";
export type PlanningBoardView = { query?: import("./planning-board-query").PlanningBoardQuery; sourceStatus?: PlanningSourceStatus; requiresQueryRead?: boolean; scopeRevision?: string; deniedChildListIds?: readonly string[]; tasks: readonly Task[]; freshness: "current" | "stale"; result?: import("./planning-board-query").PlanningBoardResult; queryKey?: string; pageStatus?: PlanningReadStatus; columnReadStatus?: Partial<Record<import("@/lib/types").TaskStatus, PlanningReadStatus>>; readStatus?: PlanningReadStatus };
export type PlanningReadStatus = "not-loaded" | "loading" | "current" | "stale" | "unavailable" | "forbidden";
export type PlanningTaskDetailView = {
  removed: boolean;
  children: readonly Task[];
  childrenReadStatus: PlanningReadStatus;
  childrenCoverage: "not-loaded" | "loading" | "partial" | "complete" | "complete-empty" | "stale" | "failed" | "forbidden";
  childEvidence?: {
    status: PlanningReadStatus;
    summary?: import("@/features/tasks/model/sub-issue-evidence").CompleteSubIssueEvidence;
  };
  childProgress: ReturnType<typeof import("@/features/tasks/model/task-card-presentation").taskChildProgress> | null;
  scopedRead?: boolean;
  areaReadStatus?: Record<"discussion" | "timeline" | "relationships", PlanningReadStatus>;
  task: Task | null;
  saveStatus: PlanningTaskSaveStatus;
  readStatus: PlanningReadStatus;
  unavailable: readonly import("@/features/tasks/model/task-detail-read-model").TaskDetailUnavailableArea[];
  comments: readonly TaskComment[];
  externalComments: readonly TaskExternalComment[];
  blockers: readonly TaskBlocker[];
  relationships: readonly TaskRelation[];
  activities: readonly TaskActivity[];
};

export type PlanningWorkspaceView = {
  tasks: readonly Task[];
  readStatus: PlanningReadStatus;
  completeness: "complete" | "partial" | "none";
};
export type PlanningInteraction = {
  selectedTaskId: string | null;
  position?: { queryKey: string; top: number; left: number };
};
import type { PlanningToolsState } from "@/features/tools/model/tool-state";
import type { PlanningEventsState } from "@/features/events/model/event-state";
import type { PlanningNotificationsState } from "./planning-notifications-state";

export type PlanningConfirmedSnapshot = { readonly [Key in "tasks" | "profiles" | "notificationPreferences" | "profileUiPreferences" | "profileFeatureTourAcknowledgements"]: import("@/lib/types").PlanningShellState[Key] extends readonly (infer Item)[] ? readonly Readonly<Item>[] : Readonly<import("@/lib/types").PlanningShellState[Key]> };

import type { AdministrationPeopleState } from "@/features/administration/model/administration-state";
export interface PlanningState extends PlanningCandidateAccess, PlanningTaskGitHubSync, PlanningTaskRelationships, GoogleWorkspacePlanningState, PlanningTaskAttachments, PlanningTaskGitHubImports, AdministrationPeopleState, PlanningTaskComments, PlanningTaskCommentDrafts, PlanningTaskBlockerReports, PrivateWorkweekPlanningState, PublishedWorkweekCalendars, PlanningNotificationsState, PlanningEventsState, PlanningToolsState {
  decisionLog(): import("./planning-decision-log").PlanningDecisionLogView;
  loadDecisionLog(): Promise<boolean>;
  checkPlanningSource(workspace?: "planning" | "backlog"): Promise<PlanningSourceObservation>;
  activatePlanningView(workspace?: "planning" | "backlog"): () => void;
  beginBoardInteraction(): () => void;
  planningInteraction(): Readonly<PlanningInteraction>;
  rememberPlanningInteraction(patch: Partial<PlanningInteraction>): void;
  currentProfile(): import("@/lib/types").AuthenticatedProfile | null;
  beginBacklogOrder(tasks: readonly Task[], options?: { complete?: boolean }): import("@/features/backlog/model/backlog-ordering").BacklogOrderEditor;
  backlogOrders(): readonly import("@/features/backlog/model/backlog-ordering").BacklogOrderView[];
  resumeBacklogOrder(id: string): import("@/features/backlog/model/backlog-ordering").BacklogOrderEditor | null;
  moveBacklogRelative(source: Task, action: import("@/features/backlog/model/backlog-ordering").BacklogMoveAction, options?: { signal?: AbortSignal }): Promise<import("@/features/backlog/model/backlog-ordering").BacklogOrderResult | null>;
  loadBacklogSupport(query: import("@/features/backlog/model/backlog-support").BacklogSupportQuery, options?: { signal?: AbortSignal }): Promise<boolean>;
  loadBacklogSelection(query: import("@/features/backlog/model/backlog-selection").BacklogSelectionQuery, options?: { immediate?: boolean; signal?: AbortSignal; refresh?: boolean; append?: boolean }): Promise<boolean>;
  backlog(): { retainedSelection?: import("@/features/backlog/model/backlog-selection").BacklogSelection; invalidationEpoch: number; orphanReadStatus: Record<import("@/features/backlog/model/backlog-selection").BacklogOrphanSection, PlanningReadStatus>; supportReadStatus: { controls: PlanningReadStatus }; model: import("@/features/backlog/model/backlog-read-model").BacklogModel; readStatus: PlanningReadStatus };
  decideInitiativeApproval(task: Task, action: ApprovalDecisionAction, note?: string): Promise<TaskUpdateResult>;
  beginEpicCreation(creationRequestId: string): (draft: Pick<Task, "title" | "description" | "targetDate" | "status">) => Promise<import("./planning-task-lifecycle").PlanningTaskCreationResult>;
  createTask(input: import("./planning-task-lifecycle").PlanningTaskCreationInput): Promise<import("./planning-task-lifecycle").PlanningTaskCreationResult>;
  withdrawTask(task: Task, reason: string): Promise<import("./planning-task-lifecycle").PlanningTaskRemovalResult>;
  rejectTask(task: Task, reason: string): Promise<import("./planning-task-lifecycle").PlanningTaskRemovalResult>;
  checkTaskLifecycle(id: string): Promise<PlanningTaskSaveCheck>;
  taskLifecycle(): readonly import("./planning-task-lifecycle").PlanningTaskLifecycleView[];
  beginOwnProfileEdit(shown: import("@/features/profile/model/profile-settings-contract").OwnProfileEditingSnapshot): import("@/features/profile/model/profile-settings-contract").OwnProfileEditor;
  beginTeamProfileEdit(shown: import("@/lib/types").Profile): import("./planning-team-state").TeamProfileEditor;
  initiativeApprovalOperations(taskId?: string): readonly import("./internal/initiative-approval-operations").InitiativeApprovalOperation[];
  checkInitiativeApproval(id: string): Promise<PlanningTaskSaveCheck>;
  team(): import("./planning-team-state").PlanningTeamView;
  teamMetrics(): { enabled: boolean; readStatus: PlanningReadStatus; metricsByProfileId: Readonly<Record<string, Readonly<import("@/features/team/model/team-profile-view-model").TeamMemberStats>>> };
  loadTeamMetrics(): Promise<boolean>;
  activateTeamMetrics(): () => void;
  checkTeamMetricsSource(): Promise<void>;
  saveTeamProfile(profileId: string, patch: import("./planning-team-state").TeamProfilePatch): Promise<import("./planning-team-state").TeamProfileResult>;
  checkTeamProfile(profileId: string): Promise<boolean>;
  profileApiTokens(): import("@/features/profile/model/profile-api-token-state").ProfileApiTokensView;
  loadProfileApiTokens(): Promise<boolean>;
  issueProfileApiToken(draft: import("@/features/profile/model/profile-api-token-state").ProfileApiTokenDraft): Promise<import("@/features/profile/model/profile-api-token-state").ProfileApiTokenIssueResult>;
  revokeProfileApiToken(tokenId: string): Promise<import("@/features/profile/model/profile-settings-contract").ProfileSettingsResult>;
  acknowledgeFeatureTour(profileId: string, tourId: string): Promise<import("@/features/profile/model/profile-settings-contract").ProfileSettingsResult>;
  checkOwnProfileSettings(profileId: string): Promise<boolean>;
  profileSettings(profileId: string): import("@/features/profile/model/profile-settings-contract").ProfileSettingsView;
  saveOwnProfileSettings(profileId: string, patch: import("@/features/profile/model/profile-settings-contract").OwnProfileSettingsPatch): Promise<import("@/features/profile/model/profile-settings-contract").ProfileSettingsResult>;
  board(): PlanningBoardView;
  ensureBoardQuery(query: import("./planning-board-query").PlanningBoardQueryInput): Promise<boolean>;
  scheduleBoardQuery(query: import("./planning-board-query").PlanningBoardQueryInput, options?: { immediate?: boolean }): Promise<boolean>;
  acceptServerBoardColumn(readId: string, outcome: import("./planning-board-delivery").PlanningBoardColumnOutcome): Promise<boolean>;
  acceptServerBoardSummary(readId: string, outcome: import("./planning-board-delivery").PlanningBoardSummaryOutcome): Promise<boolean>;
  refreshBoardSummaries(): Promise<boolean>;
  loadCompletedHistory(): Promise<boolean>;
  loadBoardColumn(status: import("@/lib/types").TaskStatus): Promise<boolean>;
  refreshBoardColumn(status: import("@/lib/types").TaskStatus): Promise<boolean>;
  workspace(workspace: AppWorkspace): PlanningWorkspaceView;
  taskDetail(taskId: string): PlanningTaskDetailView;
  protectedCache(workspace?: AppWorkspace): PlanningConfirmedSnapshot | null;
  subscribe(listener: () => void): () => void;
  taskSaves(taskId: string): readonly PlanningTaskSaveView[];
  checkTaskSave(taskId: string): Promise<PlanningTaskSaveCheck>;
  taskEdits(taskId: string): readonly PlanningTaskEditorView[];
  beginTaskEdit(task: Task | string): PlanningTaskEditor;
  saveTask(task: Task, patch: Partial<Task>): Promise<TaskUpdateResult>;
  loadTaskDetail(taskId: string, options?: { area?: import("@/features/tasks/model/task-detail-read-model").TaskDetailReadArea; signal?: AbortSignal; refresh?: boolean }): Promise<{ ok: boolean; error?: string; unavailable?: import("@/features/tasks/model/task-detail-read-model").TaskDetailUnavailableArea[] }>;
  refreshWorkspace(workspace: AppWorkspace): Promise<boolean>;
  prepareWorkspaceHydration(workspace: AppWorkspace): void;
}
