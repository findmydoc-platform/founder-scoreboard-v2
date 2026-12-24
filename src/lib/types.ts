export type PlatformRole = "ceo" | "founder" | "deputy" | "viewer";
export type GitHubIssueSyncStatus = "not_applicable" | "not_synced" | "synced" | "pending" | "failed";
export type GitHubCommentDeliveryStatus = "not_applicable" | "pending" | "waiting_for_issue" | "waiting_for_author_connection" | "processing" | "retry_scheduled" | "delivered" | "failed";
export type ApprovalStatus = "draft" | "proposed" | "approved" | "rejected";
export type ApprovalDecisionAction = "approve" | "reject" | "return_to_draft";
export type PlanningItemType = "epic" | "initiative" | "deliverable" | "sub_issue";
export type TaskType = PlanningItemType;
export type TaskPlacement = "backlog" | "board";
export type TaskRelationType = "blocked_by" | "blocks" | "relates_to";
export type TrashCause = "withdrawn" | "rejected";
export type TrashRootType = "initiative" | "deliverable";

export type TaskStatus = "Offen" | "In Arbeit" | "Pausiert" | "Blockiert" | "Erledigt";

export type PlanningStrategy = {
  goal: string;
  successCriteria: string;
  scopeConstraints: string;
};

export type PlanningItemRaciRole = "accountable" | "responsible" | "consulted" | "informed";

export type PlanningItemRaciAssignment = {
  profileId: string;
  role: PlanningItemRaciRole;
  sortOrder: number;
};

export type ProfilePersistenceBasis = Partial<Record<"focus" | "profile_color" | "notifications_enabled" | "platform_role" | "org_role" | "deputy_for" | "deputy_active_from" | "deputy_active_until", string | number | boolean | null>>;

export type Profile = {
  persistenceBasis?: ProfilePersistenceBasis;
  id: string;
  name: string;
  platformRole: PlatformRole;
  orgRole: string;
  githubLogin: string;
  deputyFor?: string;
  deputyActiveFrom?: string;
  deputyActiveUntil?: string;
  focus?: string;
  color?: string;
  avatarUrl?: string;
  googleChatUserId?: string;
  googleChatDmSpace?: string;
  notificationsEnabled?: boolean;
};

export type Project = {
  id: string;
  name: string;
  range: string;
  githubProjectOwner: string;
  githubProjectNumber: number;
};

export type LinkedPullRequestStatus = "open" | "merged" | "closed";

export type LinkedPullRequest = {
  title: string;
  repository: string;
  number: number;
  url: string;
  status: LinkedPullRequestStatus;
  mergedAt?: string;
};

export type Task = {
  // Planning startup omits detail-only briefs until the task detail API hydrates them.
  detailAvailability?: "summary" | "stale";
  id: string;
  order: number;
  title: string;
  description: string;
  status: string;
  priority: string;
  assigneeId?: string;
  assignee: string;
  ownerId?: string;
  owner: string;
  createdById?: string;
  createdBy?: string;
  workstream: string;
  targetDate?: string;
  fixedDate: string;
  problemStatement?: string;
  intendedOutcome?: string;
  scopeConstraints?: string;
  acceptanceCriteria?: string;
  dependsOn: string;
  evidenceLink: string;
  evidenceLinks: string[];
  linkedPullRequests: LinkedPullRequest[];
  issueNumber: string;
  issueUrl: string;
  note: string;
  watched: boolean;
  githubRepo: string;
  githubIssueNumber: number | null;
  githubIssueUrl: string;
  githubIssueSyncStatus: GitHubIssueSyncStatus;
  githubIssueLastSyncedAt: string;
  githubIssueSyncError: string;
  githubIssueSyncPendingSince?: string;
  taskType: TaskType;
  placement?: TaskPlacement;
  parentTaskId: string;
  strategy?: PlanningStrategy;
  raciAssignments?: PlanningItemRaciAssignment[];
  approvalStatus: ApprovalStatus | null;
  approvalRevision?: number;
  proposedById?: string;
  proposedAt?: string;
  decidedById?: string;
  decidedAt?: string;
  decisionNote?: string;
  parentApprovalStatus: ApprovalStatus | null;
  updatedAt?: string;
  createdAt?: string;
  trashedAt?: string;
  trashedById?: string;
  trashReason?: string;
  trashCause?: TrashCause;
  purgeAfter?: string;
  trashRootType?: TrashRootType;
  trashRootId?: string;
  trashRevision?: number;
};

export type PlanningItem = Task;

export type AuthenticatedProfile = Pick<Profile, "id" | "name" | "platformRole" | "githubLogin">;

export type TaskComment = {
  id: number;
  submissionId?: string;
  submittedAt?: string;
  taskId: string;
  profileId: string;
  comment: string;
  githubDeliveryStatus: GitHubCommentDeliveryStatus;
  githubCommentUrl: string;
  createdAt: string;
};

export type TaskExternalComment = {
  id: number;
  taskId: string;
  source: "github";
  externalId: string;
  authorLogin: string;
  authorAvatarUrl: string;
  body: string;
  htmlUrl: string;
  createdAt: string;
  importedAt: string;
};

export type TaskBlocker = {
  id: number;
  taskId: string;
  profileId: string;
  reason: string;
  impact: string;
  needsHelpFrom: string;
  status: "open" | "resolved" | "accepted_carryover";
  createdAt: string;
  resolvedAt: string;
};

export type TaskRelation = {
  id: number;
  taskId: string;
  relatedTaskId: string;
  relationType: TaskRelationType;
  note: string;
  createdBy: string;
  createdAt: string;
};

export type TaskCompletionEvidence = Readonly<{
  url: string;
  sourceTaskId: string;
}>;

export type TaskActivityPayload = Record<string, unknown> & {
  completionEvidence?: TaskCompletionEvidence;
};

export type TaskActivity = {
  id: number;
  taskId: string;
  action: string;
  actorProfileId: string;
  message: string;
  beforeData?: Record<string, unknown> | null;
  afterData?: TaskActivityPayload | null;
  createdAt: string;
};

export type TaskFocusItem = {
  id: number;
  profileId: string;
  taskId: string;
  focusDate: string;
  position: number;
  nextStep: string;
  status: "planned" | "done" | "blocked" | "deferred" | "needs_decision";
  createdAt: string;
  updatedAt: string;
};

export type NotificationEvent = {
  id: number;
  type: string;
  actorProfileId: string;
  actorLabel?: string;
  recipientProfileId: string;
  entityType: string;
  entityId: string;
  title: string;
  body: string;
  targetPath?: string;
  status: "pending" | "sent" | "failed" | "dismissed" | "resolved";
  seenAt: string;
  dismissedAt: string;
  resolvedAt: string;
  resolutionReason: string;
  createdAt: string;
};

export type NotificationDelivery = {
  id: number;
  eventId: number;
  channel: "google_chat" | "in_app" | "github";
  status: "pending" | "sent" | "failed";
  attempts: number;
  target: string;
  lastError: string;
  deliveryMode: "direct_dm" | "webhook_digest" | "";
  digestSize: number;
  deliveredAt: string;
  createdAt: string;
};

export type NotificationPreference = {
  id: number;
  profileId: string;
  channel: "google_chat" | "in_app" | "github";
  eventType: string;
  enabled: boolean;
};

export type PlanningFilterPreferences = {
  query: string;
  assignee: string;
  status: string;
  priority: string;
  initiativeId: string;
  quick: string[];
  workstream: string;
  risk: string;
  targetFrom: string;
  targetTo: string;
};

export type ProfileUiPersistenceBasis = { default_workspace: string | null; default_task_view: string | null; planning_filters: unknown; expanded_item_ids: string[] | null };

export type ProfileUiPreference = {
  persistenceBasis?: ProfileUiPersistenceBasis;
  profileId: string;
  defaultWorkspace: string;
  planningFilters: PlanningFilterPreferences;
  createdAt: string;
  updatedAt: string;
};

export type ProfileFeatureTourAcknowledgement = {
  profileId: string;
  tourId: string;
  seenAt: string;
};

export type FmdTool = {
  updatedAt?: string;
  id: string;
  name: string;
  category: "tool" | "repo" | "knowledge" | "asset";
  kind: string;
  description: string;
  url: string;
  owner: string;
  status: "active" | "planned" | "missing_link" | "archived";
  isCurated: boolean;
  previewImageUrl: string;
  previewImageSource: "none" | "og" | "manual";
  sortOrder: number;
};

export type FounderEvent = {
  id: number;
  title: string;
  category: "conference" | "legal" | "company" | "travel" | "deadline" | "other";
  startsAt: string;
  endsAt: string;
  location: string;
  description: string;
  audienceMode: "all" | "selected";
  participantProfileIds: string[];
  reminderDaysBefore: number;
  reminderGeneratedAt: string;
  status: "planned" | "done" | "cancelled";
  createdBy: string;
  createdAt: string;
  updatedAt: string;
};

export type HeaderQuickLink = Pick<FmdTool, "id" | "name" | "category" | "url" | "previewImageUrl">;

export type HeaderCalendarEvent = Pick<FounderEvent, "id" | "title" | "category" | "startsAt" | "endsAt" | "location" | "status">;

export type HeaderNotification = Pick<NotificationEvent, "id" | "type" | "actorProfileId" | "actorLabel" | "recipientProfileId" | "entityType" | "entityId" | "title" | "body" | "targetPath" | "createdAt">;

export type HeaderDataSlot<T> = {
  freshness?: "current" | "stale";
  state: "idle" | "loading" | "ready" | "error";
  data: T;
  loadedAt?: string;
  error?: string;
};

export type HeaderNotificationsData = {
  unreadCount: number;
  items: HeaderNotification[];
};

export type PlanningHeaderData = {
  quickLinks: HeaderDataSlot<HeaderQuickLink[]>;
  calendarEvents: HeaderDataSlot<HeaderCalendarEvent[]>;
  notifications: HeaderDataSlot<HeaderNotificationsData>;
};

export type AuditEntry = {
  id: number;
  entityType: string;
  entityId: string;
  action: string;
  actorProfileId: string;
  createdAt: string;
  beforeData?: Record<string, unknown> | null;
  afterData?: Record<string, unknown> | null;
};

export type PlanningShellState = {
  project: Project;
  profiles: Profile[];
  tasks: Task[];
  taskComments: TaskComment[];
  taskExternalComments: TaskExternalComment[];
  taskBlockers: TaskBlocker[];
  taskRelations: TaskRelation[];
  taskActivity: TaskActivity[];
  taskFocusItems: TaskFocusItem[];
  notificationEvents: NotificationEvent[];
  notificationDeliveries: NotificationDelivery[];
  notificationPreferences: NotificationPreference[];
  profileUiPreferences: ProfileUiPreference[];
  profileFeatureTourAcknowledgements: ProfileFeatureTourAcknowledgement[];
  fmdTools: FmdTool[];
  events: FounderEvent[];
  audit: AuditEntry[];
};
