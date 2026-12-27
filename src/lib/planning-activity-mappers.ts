import type { TaskActivity, TaskBlocker, TaskComment, TaskExternalComment, TaskRelation } from "./types";
import type { DbTaskAuditActivity, DbTaskBlocker, DbTaskComment, DbTaskExternalComment, DbTaskRelation } from "./planning-row-types";

export function mapTaskComment(row: DbTaskComment): TaskComment {
  const submission = Array.isArray(row.task_comment_submissions) ? row.task_comment_submissions[0] : row.task_comment_submissions;
  const delivery = Array.isArray(row.task_comment_github_deliveries)
    ? row.task_comment_github_deliveries[0]
    : row.task_comment_github_deliveries;
  return {
    id: row.id,
    ...(submission ? { submissionId: submission.id, submittedAt: new Date(submission.submitted_at).toISOString() } : {}),
    taskId: row.task_id,
    profileId: row.profile_id || "",
    comment: row.comment,
    githubDeliveryStatus: row.github_delivery_applicable === false ? "not_applicable" : delivery?.status || "pending",
    githubCommentUrl: delivery?.github_comment_url || "",
    createdAt: row.created_at,
  };
}

export function mapTaskExternalComment(row: DbTaskExternalComment): TaskExternalComment {
  return {
    id: row.id,
    taskId: row.task_id,
    source: row.source,
    externalId: row.external_id,
    authorLogin: row.author_login,
    authorAvatarUrl: row.author_avatar_url || "",
    body: row.body,
    htmlUrl: row.html_url || "",
    createdAt: row.created_at,
    importedAt: row.imported_at,
  };
}

export function mapTaskBlocker(row: DbTaskBlocker): TaskBlocker {
  return {
    id: row.id,
    taskId: row.task_id,
    profileId: row.profile_id || "",
    reason: row.reason,
    impact: row.impact || "",
    needsHelpFrom: row.needs_help_from || "",
    status: row.status,
    createdAt: row.created_at,
    resolvedAt: row.resolved_at || "",
  };
}

export function mapTaskRelation(row: DbTaskRelation): TaskRelation {
  return {
    id: row.id,
    taskId: row.task_id,
    relatedTaskId: row.related_task_id,
    relationType: row.relation_type,
    note: row.note || "",
    createdBy: row.created_by || "",
    createdAt: row.created_at,
  };
}

export function mapTaskAuditActivity(row: DbTaskAuditActivity): TaskActivity {
  const { completionEvidence, ...payload } = row.payload ?? {};
  if (row.action === "planning_item.completed" && completionEvidence) {
    const { url, sourceTaskId } = completionEvidence;
    payload.completionEvidence = { url, sourceTaskId };
  }
  return {
    id: row.id,
    taskId: row.task_id,
    action: row.action,
    actorProfileId: row.actor_profile_id || "",
    message: row.message || "",
    beforeData: null,
    afterData: row.payload ? payload : null,
    createdAt: row.created_at,
  };
}
