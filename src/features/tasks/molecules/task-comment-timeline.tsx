"use client";

import {
  AlertTriangle,
  BadgeCheck,
  CalendarClock,
  CircleDot,
  CirclePlus,
  ClipboardCheck,
  CloudUpload,
  Flag,
  GitBranch,
  GitPullRequestArrow,
  History,
  Network,
  OctagonAlert,
  Paperclip,
  Pencil,
  RotateCcw,
  Trash2,
  Undo2,
  Unlink2,
  UserRoundCog,
} from "lucide-react";
import { useEffect, useState } from "react";
import { TaskCommentCreationNotices } from "./task-comment-creation-notices";
import { TaskCommentStatusHelp } from "@/features/tasks/atoms/task-comment-status-help";
import type { TaskCommentCreationView } from "@/features/tasks/model/task-comment-creation";
import { TaskReferenceLink } from "@/features/tasks/atoms/task-reference-link";
import { parseEvidenceUrl } from "@/features/tasks/model/task-evidence-links";
import { CommentBody } from "@/features/tasks/atoms/task-comment-body";
import { describeTaskActivity, type TaskActivityIconKey, type TaskActivityTone } from "@/features/tasks/model/task-activity-presentation";
import { taskCommentElementId } from "@/features/tasks/model/task-comment-target";
import type { GitHubCommentDeliveryStatus, Profile, Task, TaskActivity } from "@/lib/types";
import { LinkifiedText } from "@/shared/atoms/linkified-text";
import type { TaskReview } from "@/lib/types";
import { UiEmptyState } from "@/shared/atoms/ui-primitives";
import { classNames } from "@/shared/atoms/ui-primitives";

export type TaskCommentTimelineItem =
  | {
      id: string;
      type: "activity";
      createdAt: string;
      activity: TaskActivity;
      profileId: string;
      comment: string;
      authorLogin: string;
      authorAvatarUrl: string;
      htmlUrl: string;
      githubDeliveryStatus?: GitHubCommentDeliveryStatus;
      githubCommentUrl?: string;
    }
  | {
      id: string;
      type: "comment";
      creation?: TaskCommentCreationView;
      createdAt: string;
      message: string;
      profileId: string;
      comment: string;
      authorLogin: string;
      authorAvatarUrl: string;
      htmlUrl: string;
      githubDeliveryStatus?: GitHubCommentDeliveryStatus;
      githubCommentUrl?: string;
    }
  | {
      id: string;
      type: "github-comment";
      createdAt: string;
      message: string;
      profileId: string;
      comment: string;
      authorLogin: string;
      authorAvatarUrl: string;
      htmlUrl: string;
      githubDeliveryStatus?: GitHubCommentDeliveryStatus;
      githubCommentUrl?: string;
    }
  | {
      id: string;
      type: "review";
      createdAt: string;
      review: TaskReview;
      profileId: string;
      comment: string;
      authorLogin: string;
      authorAvatarUrl: string;
      htmlUrl: string;
      githubDeliveryStatus?: GitHubCommentDeliveryStatus;
      githubCommentUrl?: string;
    };

function formatDateTime(value: string) {
  if (!value) return "";
  return new Intl.DateTimeFormat("de-DE", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(value));
}

function ProfileAvatar({ profile }: { profile?: Profile }) {
  const login = profile?.githubLogin || "";
  return (
    <span className="grid h-8 w-8 shrink-0 place-items-center overflow-hidden rounded-full bg-slate-100 text-xs font-semibold text-slate-700">
      {login ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={`https://github.com/${login}.png?size=64`} alt="" className="h-full w-full object-cover" />
      ) : (
        profile?.name?.slice(0, 1).toUpperCase() || "?"
      )}
    </span>
  );
}

const activityIcons: Record<TaskActivityIconKey, typeof History> = {
  approval: BadgeCheck,
  assignment: UserRoundCog,
  attachment: Paperclip,
  blocker: OctagonAlert,
  create: CirclePlus,
  delete: Trash2,
  github: GitBranch,
  "github-error": AlertTriangle,
  history: History,
  priority: Flag,
  "relationship-add": GitPullRequestArrow,
  "relationship-remove": Unlink2,
  restore: RotateCcw,
  review: ClipboardCheck,
  "review-rework": Undo2,
  schedule: CalendarClock,
  status: CircleDot,
  structure: Network,
  update: Pencil,
};

function activityToneClass(tone: TaskActivityTone) {
  if (tone === "blue") return "border-blue-100 bg-blue-50 text-blue-700";
  if (tone === "emerald") return "border-emerald-100 bg-emerald-50 text-emerald-700";
  if (tone === "amber") return "border-amber-100 bg-amber-50 text-amber-700";
  if (tone === "red") return "border-red-100 bg-red-50 text-red-700";
  if (tone === "violet") return "border-violet-100 bg-violet-50 text-violet-700";
  return "border-slate-200 bg-slate-50 text-slate-600";
}

function deliveryHint(status?: GitHubCommentDeliveryStatus) {
  if (status === "waiting_for_author_connection") return "Wartet auf deine GitHub-Verbindung";
  if (status === "waiting_for_issue") return "Wird nach der Issue-Anlage veröffentlicht";
  if (status === "pending" || status === "processing" || status === "retry_scheduled") return "GitHub-Veröffentlichung ausstehend";
  if (status === "failed") return "GitHub-Veröffentlichung braucht Aufmerksamkeit";
  return "";
}

type TaskCommentTimelineProps = {
  currentProfileId?: string;
  error?: string;
  items: TaskCommentTimelineItem[];
  onCheckCommentCreation?: (id: string) => void;
  onRetryCommentCreation?: (id: string) => void;
  labelsById?: ReadonlyMap<string, string>;
  tasks?: readonly Pick<Task, "id" | "title">[];
  onOpenTask?: (id: string) => void;
  loading?: boolean;
  profiles: Profile[];
  requestedCommentTarget?: string;
  unavailable?: boolean;
};

export function TaskCommentTimeline({
  items,
  onCheckCommentCreation,
  onRetryCommentCreation,
  profiles,
  labelsById,
  tasks = [],
  onOpenTask,
  currentProfileId = "",
  error = "",
  loading = false,
  unavailable = false,
  requestedCommentTarget = "",
}: TaskCommentTimelineProps) {
  const [highlightedTarget, setHighlightedTarget] = useState(requestedCommentTarget);
  const profileName = (profileId: string) => profiles.find((profile) => profile.id === profileId)?.name || profileId || "Unbekannt";
  const profileById = (profileId: string) => profiles.find((profile) => profile.id === profileId);
  const requestedCommentExists = items.some((item) => item.id === requestedCommentTarget);

  useEffect(() => {
    if (!requestedCommentTarget || !requestedCommentExists) return;
    const target = document.getElementById(taskCommentElementId(requestedCommentTarget));
    if (!target) return;
    const frame = window.requestAnimationFrame(() => setHighlightedTarget(requestedCommentTarget));
    target.scrollIntoView({ behavior: "smooth", block: "center" });
    const timeout = window.setTimeout(() => setHighlightedTarget(""), 4000);
    return () => {
      window.cancelAnimationFrame(frame);
      window.clearTimeout(timeout);
    };
  }, [requestedCommentExists, requestedCommentTarget]);

  return (
    <div className="mt-3 grid min-w-0 gap-2" aria-busy={loading}>
      {error ? (
        <div role="alert" className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm font-medium text-red-700">
          {error}
        </div>
      ) : null}
      {requestedCommentTarget.startsWith("github:") && !requestedCommentExists && !loading && !error && !unavailable ? (
        <div role="status" className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm font-medium text-amber-800">
          Der erwähnende GitHub-Kommentar wurde inzwischen gelöscht.
        </div>
      ) : null}
      {items.map((item) => {
        const commentDeliveryHint = item.type === "comment" && item.profileId === currentProfileId ? deliveryHint(item.githubDeliveryStatus) : "";
        const deliveryNotice = item.type === "comment" && item.creation?.phase === "confirmed" ? item.creation.notice : null;
        const noticeExplainsDelivery = deliveryNotice?.code === "github_author_connection_required" && item.githubDeliveryStatus === "waiting_for_author_connection";
        return (
        item.type === "comment" ? (
          <article id={taskCommentElementId(item.id)} key={item.id} className={classNames("flex min-w-0 gap-3 overflow-hidden rounded-md border bg-slate-50 px-3 py-2 text-sm transition", highlightedTarget === item.id ? "border-blue-300 ring-4 ring-blue-100" : "border-slate-100")}>
            <ProfileAvatar profile={profileById(item.profileId)} />
            <div className="min-w-0 flex-1 overflow-hidden">
              <div className="flex items-center justify-between gap-2 text-xs text-slate-500">
                <span className="font-semibold text-slate-700">{profileName(item.profileId)}</span>
                <span className="inline-flex shrink-0 items-center gap-1">
                  <span>{formatDateTime(item.createdAt)}</span>
                  {commentDeliveryHint ? (
                    <TaskCommentStatusHelp label={commentDeliveryHint} icon={item.githubDeliveryStatus === "failed" || item.githubDeliveryStatus === "waiting_for_author_connection" ? AlertTriangle : CloudUpload}>
                      <p>{noticeExplainsDelivery ? deliveryNotice.message : `Kommentar gespeichert. ${commentDeliveryHint}.`}</p>
                      {deliveryNotice && !noticeExplainsDelivery ? <p>{deliveryNotice.message}</p> : null}
                      {item.creation?.phase === "confirmed" && item.creation.error ? <p>{item.creation.error}</p> : null}
                    </TaskCommentStatusHelp>
                  ) : null}
                </span>
              </div>
              <CommentBody value={item.comment} />
              {item.creation && !(item.creation.phase === "confirmed" && commentDeliveryHint) ? <TaskCommentCreationNotices creations={[item.creation]} onCheck={onCheckCommentCreation} onRetry={onRetryCommentCreation} /> : null}
              {item.profileId === currentProfileId && item.githubDeliveryStatus === "delivered" && item.githubCommentUrl && (
                <a href={item.githubCommentUrl} target="_blank" rel="noreferrer" aria-label="Kommentar in GitHub öffnen (öffnet in neuem Tab)" className="mt-2 inline-flex text-xs font-semibold text-blue-600 hover:text-blue-700">
                  In GitHub öffnen
                </a>
              )}
            </div>
          </article>
        ) : item.type === "github-comment" ? (
          <article id={taskCommentElementId(item.id)} key={item.id} className={classNames("flex min-w-0 gap-3 overflow-hidden rounded-md border bg-white px-3 py-2 text-sm transition", highlightedTarget === item.id ? "border-blue-300 ring-4 ring-blue-100" : "border-slate-100")}>
            <span className="grid h-8 w-8 shrink-0 place-items-center overflow-hidden rounded-full bg-slate-100 text-xs font-semibold text-slate-700">
              {item.authorAvatarUrl ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={item.authorAvatarUrl} alt="" className="h-full w-full object-cover" />
              ) : (
                item.authorLogin.slice(0, 1).toUpperCase() || "G"
              )}
            </span>
            <div className="min-w-0 flex-1 overflow-hidden">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
                <span className="inline-flex items-center gap-1 font-semibold text-slate-700">
                  <GitBranch size={13} />
                  {item.authorLogin}
                </span>
                <span>{formatDateTime(item.createdAt)}</span>
              </div>
              <CommentBody value={item.comment} />
              {item.htmlUrl && (
                <a href={item.htmlUrl} target="_blank" rel="noreferrer" aria-label="Kommentar in GitHub öffnen (öffnet in neuem Tab)" className="mt-2 inline-flex text-xs font-semibold text-blue-600 hover:text-blue-700">
                  In GitHub öffnen
                </a>
              )}
            </div>
          </article>
        ) : item.type === "review" ? (
          <article id={taskCommentElementId(item.id)} key={item.id} className={classNames("flex min-w-0 gap-3 overflow-hidden rounded-md border bg-white px-3 py-3 text-sm transition", highlightedTarget === item.id ? "border-blue-300 ring-4 ring-blue-100" : "border-slate-200")}>
            <ProfileAvatar profile={profileById(item.profileId)} />
            <div className="min-w-0 flex-1 overflow-hidden">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-semibold text-slate-900">
                  {item.review.decision === "accepted" ? "Review angenommen" : item.review.decision === "partial" ? "Kleine Nacharbeit" : "Grundlegende Nacharbeit"}
                </span>
                <span className="text-xs text-slate-500">{formatDateTime(item.createdAt)}</span>
              </div>
              <div className="mt-1 text-xs text-slate-600">{item.review.points}/10 Punkte · {profileName(item.profileId)}</div>
              {item.comment ? <CommentBody value={item.comment} /> : null}
              {deliveryHint(item.githubDeliveryStatus) ? (
                <div className="mt-2 text-xs font-medium text-amber-800">{deliveryHint(item.githubDeliveryStatus)}</div>
              ) : null}
              {item.githubDeliveryStatus === "delivered" && item.githubCommentUrl ? (
                <a href={item.githubCommentUrl} target="_blank" rel="noreferrer" aria-label="Review in GitHub öffnen (öffnet in neuem Tab)" className="mt-2 inline-flex text-xs font-semibold text-blue-600 hover:text-blue-700">
                  In GitHub öffnen
                </a>
              ) : null}
            </div>
          </article>
        ) : (() => {
          const activity = describeTaskActivity(item.activity, { labelsById });
          const Icon = activityIcons[activity.icon];
          const completion = item.activity.action === "planning_item.completed" ? item.activity.afterData?.completionEvidence : undefined;
          const proofUrl = completion && parseEvidenceUrl(completion.url);
          const isDirectProof = completion?.sourceTaskId === item.activity.taskId;
          const proofTask = completion && !isDirectProof
            ? tasks.find(task => task.id === completion.sourceTaskId) || { id: completion.sourceTaskId, title: "Sub-Issue" }
            : null;
          const actorName = item.activity.actorProfileId
            ? profileById(item.activity.actorProfileId)?.name || "Unbekannte Person"
            : "System";
          return (
            <article key={item.id} className="flex min-w-0 gap-3 overflow-hidden rounded-md border border-slate-100 bg-slate-50 px-3 py-2 text-sm">
              <span className={`mt-0.5 grid h-8 w-8 shrink-0 place-items-center rounded-full border ${activityToneClass(activity.tone)}`}>
                <Icon size={15} />
              </span>
              <div className="min-w-0 flex-1 overflow-hidden">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-semibold text-slate-800">{activity.title}</span>
                  <time dateTime={item.createdAt} className="text-xs text-slate-500">{formatDateTime(item.createdAt)}</time>
                </div>
                {proofUrl ? (
                  <div className="mt-1 flex flex-wrap items-baseline gap-x-3 gap-y-1 text-sm leading-6 text-slate-600">
                    <a href={proofUrl.href} target="_blank" rel="noreferrer" className="coarse-touch-target inline-flex min-h-11 items-center font-semibold text-blue-700 underline-offset-2 hover:underline sm:min-h-0">
                      Verwendeten Nachweis öffnen
                    </a>
                    {proofTask ? (
                      <span>
                        Quelle: <TaskReferenceLink task={proofTask} onOpenTask={onOpenTask} prefetch={false} showIcon={false} className="font-semibold text-blue-700 [overflow-wrap:anywhere]" />
                      </span>
                    ) : <span>Quelle: Dieses Deliverable</span>}
                  </div>
                ) : null}
                {activity.detail && <div className="mt-1 text-sm leading-6 text-slate-600 [overflow-wrap:anywhere]"><LinkifiedText value={activity.detail} /></div>}
                <div className="mt-1 text-xs text-slate-500">durch {actorName}</div>
              </div>
            </article>
          );
        })()
        );
      })}
      {loading ? (
        <div className="grid gap-2" aria-label="Aktivitäten werden geladen">
          <div className="h-16 animate-pulse rounded-md bg-slate-100" />
          <div className="h-16 animate-pulse rounded-md bg-slate-100" />
          <div className="h-16 animate-pulse rounded-md bg-slate-100" />
        </div>
      ) : null}
      {!items.length && !loading && !error && !unavailable && (
        <UiEmptyState>
          Noch keine Kommentare, Nachfragen oder relevante Aktivitäten.
        </UiEmptyState>
      )}
    </div>
  );
}
