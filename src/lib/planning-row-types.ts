import type { FmdTool, FounderEvent, NotificationDelivery, NotificationEvent, NotificationPreference, PlanningFilterPreferences, Profile, ProfileFeatureTourAcknowledgement, Task, TaskActivityPayload, TaskBlocker, TaskComment, TaskExternalComment, TaskFocusItem, TaskRelation } from "./types";

export type DbProfile = {
  id: string;
  name: string;
  platform_role: Profile["platformRole"];
  org_role: string | null;
  github_login?: string | null;
  deputy_for: string | null;
  deputy_active_from: string | null;
  deputy_active_until: string | null;
  focus: string | null;
  profile_color: string | null;
  google_chat_user_id?: string | null;
  google_chat_dm_space?: string | null;
  notifications_enabled?: boolean | null;
};

export type DbTask = {
  id: string;
  sort_order: number;
  title: string;
  description: string | null;
  status: string;
  priority: string | null;
  owner: string | null;
  assignee: string | null;
  created_by: string | null;
  workstream: string | null;
  target_date: string | null;
  fixed_date: string | null;
  problem_statement: string | null;
  intended_outcome: string | null;
  scope_constraints: string | null;
  acceptance_criteria: string | null;
  evidence_link: string | null;
  issue_number: string | null;
  issue_url: string | null;
  watched: boolean | null;
  github_repo: string | null;
  github_issue_number: number | null;
  github_issue_url: string | null;
  github_issue_sync_status: Task["githubIssueSyncStatus"] | null;
  github_issue_last_synced_at: string | null;
  github_issue_sync_error: string | null;
  task_type: Task["taskType"] | null;
  placement?: Task["placement"] | null;
  parent_task_id: string | null;
  approval_status: Task["approvalStatus"];
  approval_revision: number | null;
  proposed_by: string | null;
  proposed_at: string | null;
  decided_by: string | null;
  decided_at: string | null;
  decision_note: string | null;
  trashed_at: string | null;
  trashed_by: string | null;
  trash_reason: string | null;
  trash_cause: Task["trashCause"] | null;
  purge_after: string | null;
  trash_root_type: Task["trashRootType"] | null;
  trash_root_id: string | null;
  trash_revision: number;
  updated_at: string;
  created_at: string | null;
  task_dependencies?: { note: string }[];
  task_notes?: { note: string } | null;
};

export type DbTaskLink = {
  id: number;
  task_id: string;
  type: string;
  label: string;
  url: string;
  position: number;
  metadata: Record<string, unknown> | null;
};

type DbTaskScalarColumn = Exclude<keyof DbTask, "task_dependencies" | "task_notes">;

// The existing Backlog hydration RPC returns this fixed scalar projection.
export const taskRowColumns = [
  "id",
  "sort_order",
  "title",
  "description",
  "status",
  "priority",
  "owner",
  "assignee",
  "created_by",
  "workstream",
  "target_date",
  "fixed_date",
  "problem_statement",
  "intended_outcome",
  "scope_constraints",
  "acceptance_criteria",
  "evidence_link",
  "issue_number",
  "issue_url",
  "watched",
  "github_repo",
  "github_issue_number",
  "github_issue_url",
  "github_issue_sync_status",
  "github_issue_last_synced_at",
  "github_issue_sync_error",
  "task_type",
  "placement",
  "parent_task_id",
  "approval_status",
  "approval_revision",
  "proposed_by",
  "proposed_at",
  "decided_by",
  "decided_at",
  "decision_note",
  "trashed_at",
  "trashed_by",
  "trash_reason",
  "trash_cause",
  "purge_after",
  "trash_root_type",
  "trash_root_id",
  "trash_revision",
  "updated_at",
  "created_at",
] as const satisfies readonly DbTaskScalarColumn[];

export const taskRelationSelect = "task_dependencies(note), task_notes(note)";
export const taskRowSelect: string = `${taskRowColumns.join(",")}, ${taskRelationSelect}`;

export type DbPlanningItemStrategy = {
  task_id: string;
  goal: string | null;
  success_criteria: string | null;
  scope_constraints: string | null;
};

export type DbPlanningItemRaciAssignment = {
  task_id: string;
  profile_id: string;
  role: "accountable" | "responsible" | "consulted" | "informed";
  sort_order: number;
};

export type DbAuditEntry = {
  id: number;
  entity_type: string;
  entity_id: string;
  action: string;
  actor_profile_id: string | null;
  created_at: string;
  before_data: Record<string, unknown> | null;
  after_data: Record<string, unknown> | null;
};

export type DbTaskAuditActivity = {
  id: number;
  task_id: string;
  action: string;
  actor_profile_id: string | null;
  message: string;
  payload: TaskActivityPayload | null;
  created_at: string;
};

export type DbTaskComment = {
  id: number;
  task_id: string;
  profile_id: string | null;
  comment: string;
  created_at: string;
  github_delivery_applicable?: boolean | null;
  task_comment_submissions?: { id: string; submitted_at: string } | Array<{ id: string; submitted_at: string }> | null;
  task_comment_github_deliveries?: {
    status: TaskComment["githubDeliveryStatus"];
    github_comment_url: string | null;
  } | Array<{
    status: TaskComment["githubDeliveryStatus"];
    github_comment_url: string | null;
  }> | null;
};

export type DbTaskExternalComment = {
  id: number;
  task_id: string;
  source: TaskExternalComment["source"];
  external_id: string;
  author_login: string;
  author_avatar_url: string | null;
  body: string;
  html_url: string | null;
  created_at: string;
  imported_at: string;
};

export type DbTaskBlocker = {
  id: number;
  task_id: string;
  profile_id: string | null;
  reason: string;
  impact: string | null;
  needs_help_from: string | null;
  status: TaskBlocker["status"];
  created_at: string;
  resolved_at: string | null;
};

export type DbTaskRelation = {
  id: number;
  task_id: string;
  related_task_id: string;
  relation_type: TaskRelation["relationType"];
  note: string | null;
  created_by: string | null;
  created_at: string;
};

export type DbTaskFocusItem = {
  id: number;
  profile_id: string | null;
  task_id: string;
  focus_date: string;
  position: number;
  next_step: string | null;
  status: TaskFocusItem["status"];
  created_at: string;
  updated_at: string;
};

export type DbNotificationEvent = {
  id: number;
  type: string;
  actor_profile_id: string | null;
  actor_label: string | null;
  recipient_profile_id: string | null;
  entity_type: string;
  entity_id: string;
  title: string;
  body: string | null;
  target_path: string | null;
  status: NotificationEvent["status"];
  seen_at: string | null;
  dismissed_at: string | null;
  resolved_at: string | null;
  resolution_reason: string | null;
  created_at: string;
};

export type DbNotificationDelivery = {
  id: number;
  event_id: number;
  channel: NotificationDelivery["channel"];
  status: NotificationDelivery["status"];
  attempts: number;
  target: string | null;
  payload: {
    deliveryMode?: "direct_dm" | "webhook_digest";
    digestSize?: number;
  } | null;
  last_error: string | null;
  delivered_at: string | null;
  created_at: string;
};

export type DbNotificationPreference = {
  id: number;
  profile_id: string;
  channel: NotificationPreference["channel"];
  event_type: string;
  enabled: boolean;
};

export type DbProfileUiPreference = {
  profile_id: string;
  default_workspace: string | null;
  default_task_view: string | null;
  planning_filters: Partial<PlanningFilterPreferences> | null;
  expanded_item_ids: string[] | null;
  created_at: string;
  updated_at: string;
};

export type DbProfileFeatureTourAcknowledgement = {
  profile_id: string;
  tour_id: ProfileFeatureTourAcknowledgement["tourId"];
  seen_at: string;
};

export type DbFmdTool = {
  updated_at?: string;
  id: string;
  name: string;
  category: FmdTool["category"];
  kind: string;
  description: string | null;
  url: string | null;
  owner: string | null;
  status: FmdTool["status"];
  is_curated: boolean | null;
  preview_image_url: string | null;
  preview_image_source: FmdTool["previewImageSource"] | null;
  sort_order: number;
};

export type DbFounderEvent = {
  id: number;
  title: string;
  category: FounderEvent["category"];
  starts_at: string;
  ends_at: string | null;
  location: string | null;
  description: string | null;
  audience_mode: FounderEvent["audienceMode"];
  participant_profile_ids: string[] | null;
  reminder_days_before: number;
  reminder_generated_at: string | null;
  status: FounderEvent["status"];
  created_by: string | null;
  created_at: string;
  updated_at: string;
};
