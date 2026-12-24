"use client";

import { MessageSquare, RefreshCw } from "lucide-react";
import { useMemo, type ReactNode } from "react";
import { CommentBody } from "@/features/tasks/atoms/task-comment-body";
import type { TaskCommentCreationView } from "@/features/tasks/model/task-comment-creation";
import { TaskAttachmentUploadNotices } from "@/features/tasks/molecules/task-attachment-upload-notices";
import { TaskGitHubImportNotice } from "@/features/tasks/molecules/task-github-import-notice";
import { TaskCommentComposer } from "@/features/tasks/molecules/task-comment-composer";
import { TaskCommentTimeline } from "@/features/tasks/molecules/task-comment-timeline";
import type { TaskCommentTimelineItem } from "@/features/tasks/molecules/task-comment-timeline";
import { isReviewDecisionActivity, isUsefulActivity } from "@/features/tasks/model/task-comment-timeline-policy";
import { githubTaskCommentTarget, localTaskCommentTarget, taskReviewTarget } from "@/features/tasks/model/task-comment-target";
import type { Profile, Sprint, Task, TaskActivity, TaskComment, TaskExternalComment, TaskReview } from "@/lib/types";

type Props = {
  comments: TaskComment[];
  attachmentUploads?: readonly import("@/features/tasks/model/task-attachment-upload").TaskAttachmentUploadView[];
  onCheckAttachmentUpload?: (id: string) => void;
  githubImport?: import("@/features/tasks/model/task-github-comment-import").TaskGitHubImportView | null;
  externalCommentCompleteness?: "complete" | "partial";
  onCheckGitHubImport?: () => void;
  commentDraft?: import("@/features/tasks/model/task-comment-draft").TaskCommentDraft;
  commentCreations?: readonly TaskCommentCreationView[];
  commentCompleteness?: "complete" | "partial";
  onCheckCommentCreation?: (id: string) => void;
  onRetryCommentCreation?: (id: string) => void;
  externalComments?: TaskExternalComment[];
  activities?: TaskActivity[];
  reviews?: TaskReview[];
  profiles: Profile[];
  tasks?: Task[];
  onOpenTask?: (id: string) => void;
  sprints?: Sprint[];
  currentProfileId?: string;
  requestedCommentTarget?: string;
  error?: string;
  loading?: boolean;
  unavailable?: boolean;
  pending?: boolean;
  importPending?: boolean;
  notice?: string;
  readOnly?: boolean;
  title?: string;
  description?: string;
  footer?: ReactNode;
  onAddComment: (comment: string) => import("@/features/tasks/model/task-comment-creation").TaskCommentCapture;
  onImportGitHubComments?: () => void;
  onUploadAttachment?: (file: File) => Promise<string>;
};

function buildTimeline(comments: TaskComment[], externalComments: TaskExternalComment[], activities: TaskActivity[], reviews: TaskReview[], creations: readonly TaskCommentCreationView[], currentProfileId: string): TaskCommentTimelineItem[] {
  const visibleActivities = activities.filter((activity) => isUsefulActivity(activity) && !isReviewDecisionActivity(activity));
  return [
    ...visibleActivities.map((activity) => ({
      id: `activity:${activity.id}`,
      type: "activity" as const,
      createdAt: activity.createdAt,
      activity,
      profileId: "",
      comment: "",
      authorLogin: "",
      authorAvatarUrl: "",
      htmlUrl: "",
    })),
    ...comments.map((comment) => ({
      id: localTaskCommentTarget(comment.id),
      type: "comment" as const,
      createdAt: comment.submittedAt || creations.find(view => view.comment?.id === comment.id)?.submittedAt || comment.createdAt,
      creation: creations.find(view => view.comment?.id === comment.id),
      message: "",
      profileId: comment.profileId,
      comment: comment.comment,
      authorLogin: "",
      authorAvatarUrl: "",
      htmlUrl: "",
      githubDeliveryStatus: comment.githubDeliveryStatus,
      githubCommentUrl: comment.githubCommentUrl,
    })),
    ...creations.filter(view => view.phase !== "confirmed" && !comments.some(comment => comment.submissionId === view.id)).map(view => ({
      id: `submission:${view.id}`,
      type: "comment" as const,
      createdAt: view.submittedAt,
      message: "",
      profileId: currentProfileId,
      comment: view.submitted,
      creation: view,
      authorLogin: "",
      authorAvatarUrl: "",
      htmlUrl: "",
    })),
    ...externalComments.map((comment) => ({
      id: githubTaskCommentTarget(comment.externalId),
      type: "github-comment" as const,
      createdAt: comment.createdAt,
      message: "",
      profileId: "",
      comment: comment.body,
      authorLogin: comment.authorLogin,
      authorAvatarUrl: comment.authorAvatarUrl,
      htmlUrl: comment.htmlUrl,
      githubDeliveryStatus: "delivered" as const,
      githubCommentUrl: comment.htmlUrl,
    })),
    ...reviews.map((review) => ({
      id: taskReviewTarget(review.id),
      type: "review" as const,
      createdAt: review.createdAt,
      review,
      profileId: review.reviewerProfileId,
      comment: review.comment,
      authorLogin: "",
      authorAvatarUrl: "",
      htmlUrl: "",
      githubDeliveryStatus: review.githubDeliveryStatus,
      githubCommentUrl: review.githubCommentUrl,
    })),
  ].sort((left, right) => new Date(right.createdAt).getTime() - new Date(left.createdAt).getTime());
}

export function TaskCommentThread({
  comments,
  attachmentUploads = [],
  onCheckAttachmentUpload,
  githubImport,
  externalCommentCompleteness = "complete",
  onCheckGitHubImport,
  commentDraft,
  commentCreations = [],
  commentCompleteness = "complete",
  onCheckCommentCreation,
  onRetryCommentCreation,
  externalComments = [],
  activities = [],
  reviews = [],
  profiles,
  tasks = [],
  onOpenTask,
  sprints = [],
  currentProfileId = "",
  requestedCommentTarget = "",
  error = "",
  loading = false,
  unavailable = false,
  pending = false,
  importPending = false,
  notice = "",
  readOnly = false,
  title = "Kommunikation",
  description = "Fragen, Updates und Abstimmungen zur Aufgabe bleiben hier nachvollziehbar.",
  footer,
  onAddComment,
  onImportGitHubComments,
  onUploadAttachment,
}: Props) {
  const visibleActivities = activities.filter((activity) => isUsefulActivity(activity) && !isReviewDecisionActivity(activity));
  const commentCount = comments.length + externalComments.length + commentCreations.filter(view => view.phase !== "confirmed" && !comments.some(comment => comment.submissionId === view.id)).length;
  const activityCount = visibleActivities.length + reviews.length;
  const timeline = buildTimeline(comments, externalComments, visibleActivities, reviews, commentCreations, currentProfileId);
  const labelsById = useMemo(() => new Map([
    ...profiles.map((profile) => [profile.id, profile.name] as const),
    ...tasks.map((task) => [task.id, task.title] as const),
    ...sprints.map((sprint) => [sprint.id, sprint.name] as const),
  ]), [profiles, sprints, tasks]);

  return (
    <section className="min-w-0 rounded-lg border border-slate-200 p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="flex items-center gap-2 text-sm font-semibold text-slate-950">
            <MessageSquare size={16} />
            {title}
          </h3>
          <p className="mt-1 text-xs text-slate-500">{description}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {!readOnly && onImportGitHubComments && (
            <button
              type="button"
              onClick={onImportGitHubComments}
              disabled={pending || importPending || githubImport?.phase === "unconfirmed" || githubImport?.phase === "confirmed" && githubImport.taskReadStatus !== "current"}
              className="inline-flex h-11 items-center gap-2 sm:h-8 rounded-md border border-slate-200 bg-white px-2 text-xs font-semibold text-slate-600 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50"
            >
              <RefreshCw size={13} />
              {importPending ? "Aktualisiert..." : "GitHub aktualisieren"}
            </button>
          )}
          {!loading && !error && !unavailable ? (
            <>
              <span className="rounded-full border border-slate-200 px-2 py-1 text-xs font-semibold text-slate-600">
                {commentCount} {commentCompleteness === "partial" || externalCommentCompleteness === "partial" ? commentCount === 1 ? "geladener Kommentar" : "geladene Kommentare" : commentCount === 1 ? "Kommentar" : "Kommentare"}
              </span>
              {activityCount > 0 && (
                <span className="rounded-full border border-slate-200 px-2 py-1 text-xs font-semibold text-slate-500">
                  {activityCount} {activityCount === 1 ? "Aktivität" : "Aktivitäten"}
                </span>
              )}
            </>
          ) : null}
        </div>
      </div>

      {notice && (
        <div className="mt-3 rounded-md border border-blue-100 bg-blue-50 px-3 py-2 text-xs font-semibold text-blue-700">
          {notice}
        </div>
      )}
      {!notice && importPending && (
        <div className="mt-3 rounded-md border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-semibold text-slate-600">
          GitHub-Kommentare und Anhänge werden geprüft...
        </div>
      )}

      {commentCompleteness === "partial" ? <p className="mt-3 text-xs text-slate-600">Du siehst nur einen Teil der Diskussion.</p> : null}
      {externalCommentCompleteness === "partial" ? <p className="mt-3 text-xs text-slate-600">Du siehst nur einen Teil der GitHub-Kommentare.</p> : null}
      <TaskAttachmentUploadNotices uploads={attachmentUploads} onCheck={onCheckAttachmentUpload} />
      <TaskGitHubImportNotice view={githubImport} onCheck={onCheckGitHubImport} />
      {!readOnly && (
        <TaskCommentComposer
          draft={commentDraft}
          attachmentConfirmationPending={attachmentUploads.some(view => view.phase === "uploading" || view.phase === "unconfirmed" || view.phase === "uploaded" && view.taskReadStatus !== "current")}
          pending={pending}
          profiles={profiles}
          onAddComment={onAddComment}
          onUploadAttachment={onUploadAttachment}
          renderPreview={(value) => <CommentBody value={value} />}
        />
      )}
      <TaskCommentTimeline
        items={timeline}
        onCheckCommentCreation={onCheckCommentCreation}
        onRetryCommentCreation={readOnly ? undefined : onRetryCommentCreation}
        profiles={profiles}
        labelsById={labelsById}
        tasks={tasks}
        onOpenTask={onOpenTask}
        currentProfileId={currentProfileId}
        requestedCommentTarget={requestedCommentTarget}
        error={error}
        loading={loading}
        unavailable={unavailable}
      />
      {footer}
    </section>
  );
}
