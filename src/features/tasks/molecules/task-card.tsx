"use client";

import { SiGithub } from "@icons-pack/react-simple-icons";
import {
  ChevronRight,
  ChevronUp,
  Circle,
  CircleAlert,
  CircleCheck,
  CircleDot,
  Ellipsis,
  ExternalLink,
  ListTodo,
} from "lucide-react";
import { memo, useId, useRef, useState, type DragEvent, type MouseEvent } from "react";
import { TaskChildProgress } from "@/features/tasks/atoms/task-child-progress";
import { TaskAssigneeAvatar } from "@/features/tasks/atoms/task-assignee-avatar";
import { TaskCardSubIssueNotice } from "@/features/tasks/atoms/task-card-sub-issue-notice";
import { TaskReferenceLink } from "@/features/tasks/atoms/task-reference-link";
import { TaskTypeIcon } from "@/features/tasks/atoms/task-type-indicator";
import { taskPlanningAttentionSignals, type TaskAttentionSignal } from "@/features/tasks/model/task-attention-signals";
import { directChildPluralLabel, taskChildProgress } from "@/features/tasks/model/task-card-presentation";
import { formatDate, taskAssigneeLabel } from "@/lib/display";
import { hasOpenWaitingRelation, taskRelationsFor } from "@/lib/platform";
import { profileColor } from "@/lib/profile-style";
import { normalizeStatus, priorityBadgeTone } from "@/lib/status";
import type { Profile, Task, TaskBlocker, TaskRelation, TaskStatus } from "@/lib/types";
import { UiBadge, UiButton, type UiTone } from "@/shared/atoms/ui-primitives";
import { CustomActionMenu } from "@/shared/molecules/custom-action-menu";

export type TaskCardChildList = {
  items: readonly Task[];
  readStatus: import("@/features/planning/model/planning-state").PlanningReadStatus;
  load(): void;
};

const taskCardControlSelector = "a, button, input, select, textarea, [role='menuitem'], [data-task-card-interactive='true']";
const collapsedOtherChildLimit = 10;
const emptyTaskIds: string[] = [];

function isTaskCardControlClick(event: MouseEvent<HTMLElement>) {
  return event.target instanceof Element && Boolean(event.target.closest(taskCardControlSelector));
}

function taskGitHubIssueReference(task: Task) {
  const issueUrl = task.githubIssueUrl || task.issueUrl;
  if (!issueUrl) return null;

  try {
    const url = new URL(issueUrl);
    if (url.protocol !== "https:" || url.hostname !== "github.com") return null;
    const issueNumber = String(task.githubIssueNumber || task.issueNumber || url.pathname.match(/\/issues\/(\d+)/)?.[1] || "")
      .replace(/^#/u, "")
      .trim();
    const repository = task.githubRepo.split("/").at(-1)?.trim() || "GitHub";
    return {
      href: url.toString(),
      label: issueNumber ? `${repository} #${issueNumber}` : `${repository} · GitHub`,
    };
  } catch {
    return null;
  }
}

function TaskCardGitHubLink({ task }: { task: Task }) {
  if (task.taskType === "epic" || task.taskType === "initiative") return null;
  const issue = taskGitHubIssueReference(task);
  if (!issue) return null;

  return (
    <a
      href={issue.href}
      target="_blank"
      rel="noreferrer"
      draggable={false}
      className="coarse-touch-target mt-2 inline-flex min-h-11 max-w-full items-center gap-1.5 rounded-sm text-[11px] font-medium text-slate-500 underline-offset-2 transition hover:text-blue-700 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-offset-2 sm:min-h-0"
      aria-label={`GitHub Issue ${issue.label} in einem neuen Tab öffnen`}
    >
      <SiGithub size={13} className="shrink-0" aria-hidden="true" />
      <span className="truncate">{issue.label}</span>
      <ExternalLink size={11} className="shrink-0 opacity-70" aria-hidden="true" />
    </a>
  );
}

function childStatusPresentation(status: TaskStatus) {
  if (status === "Erledigt") {
    return {
      Icon: CircleCheck,
      iconClassName: "text-emerald-500",
      labelClassName: "text-emerald-700",
    };
  }
  if (status === "In Arbeit") {
    return {
      Icon: CircleDot,
      iconClassName: "text-blue-600",
      labelClassName: "text-blue-700",
    };
  }
  if (status === "Review") {
    return {
      Icon: CircleDot,
      iconClassName: "text-violet-600",
      labelClassName: "text-violet-700",
    };
  }
  if (status === "Nacharbeit" || status === "Pausiert") {
    return {
      Icon: CircleDot,
      iconClassName: "text-amber-600",
      labelClassName: "text-amber-700",
    };
  }
  if (status === "Blockiert") {
    return {
      Icon: CircleAlert,
      iconClassName: "text-rose-600",
      labelClassName: "text-rose-700",
    };
  }
  return {
    Icon: Circle,
    iconClassName: "text-slate-400",
    labelClassName: "text-slate-500",
  };
}

const TaskCardChildItem = memo(function TaskCardChildItem({
  id,
  title,
  status: childStatus,
  isViewerChild,
  onOpenTask,
  prefetchTaskLinks,
  showDoneDivider,
}: {
  id: string;
  title: string;
  status: string;
  isViewerChild: boolean;
  onOpenTask: (taskId: string) => void;
  prefetchTaskLinks?: false;
  showDoneDivider: boolean;
}) {
  const status = normalizeStatus(childStatus);
  const isDone = status === "Erledigt";
  const { Icon, iconClassName, labelClassName } = childStatusPresentation(status);

  return (
    <li className={showDoneDivider ? "mt-1 border-t border-slate-200 pt-1" : undefined}>
      <TaskReferenceLink
        task={{ id, title }}
        onOpenTask={onOpenTask}
        prefetch={prefetchTaskLinks}
        showIcon={false}
        layout="flex"
        draggable={false}
        onDragStart={(event) => {
          event.preventDefault();
          event.stopPropagation();
        }}
        aria-label={`${title}, Status ${status}`}
        className={`group/direct-child min-w-0 items-center gap-2 rounded-sm px-1 py-1.5 hover:no-underline ${
          isViewerChild
            ? "bg-yellow-50 text-slate-800 hover:bg-yellow-100 hover:text-slate-900"
            : isDone
              ? "text-slate-500 hover:bg-slate-50 hover:text-slate-700"
              : "text-slate-700 hover:bg-slate-50"
        }`}
      >
        <Icon size={13} className={`shrink-0 ${iconClassName}`} aria-hidden="true" />
        <span title={title} className="min-w-0 flex-1 truncate text-[11px] font-medium">{title}</span>
        {isViewerChild ? (
          <span className="shrink-0 rounded-full bg-yellow-100 px-1.5 py-0.5 text-[10px] font-semibold text-yellow-800">
            Für dich
          </span>
        ) : (
          <span className={`shrink-0 text-[10px] font-medium ${labelClassName}`}>{status}</span>
        )}
        <ChevronRight
          size={13}
          className="shrink-0 text-slate-300 transition group-hover/direct-child:text-blue-500"
          aria-hidden="true"
        />
      </TaskReferenceLink>
    </li>
  );
});

function TaskCardChildRollup({
  task,
  childItems,
  childProgress,
  childList,
  onOpenTask,
  prefetchTaskLinks,
  viewerOpenSubIssueIds,
}: {
  task: Task;
  childItems: readonly Task[];
  childProgress?: ReturnType<typeof taskChildProgress> | null;
  childList?: TaskCardChildList;
  onOpenTask: (taskId: string) => void;
  prefetchTaskLinks?: false;
  viewerOpenSubIssueIds: string[];
}) {
  const [isExpanded, setIsExpanded] = useState(false);
  const [showAllOtherChildren, setShowAllOtherChildren] = useState(false);
  const [retryRequested, setRetryRequested] = useState(false);
  const generatedId = useId().replaceAll(":", "");
  const listId = `task-card-children-${generatedId}`;
  const progressKnown = childProgress !== null;
  const { completed, percentage, total, unfinished } = childProgress || taskChildProgress(childItems);
  const plural = directChildPluralLabel(task.taskType);
  const completedWithOpenChildren = normalizeStatus(task.status) === "Erledigt" && unfinished > 0;
  const sortedChildren = [...(childList?.readStatus === "forbidden" ? [] : childItems)].sort((first, second) => {
    const firstDone = normalizeStatus(first.status) === "Erledigt";
    const secondDone = normalizeStatus(second.status) === "Erledigt";
    if (firstDone !== secondDone) return firstDone ? 1 : -1;
    return first.order - second.order;
  });
  const viewerOpenSubIssueIdSet = new Set(viewerOpenSubIssueIds);
  const viewerChildren = sortedChildren.filter((child) => viewerOpenSubIssueIdSet.has(child.id));
  const otherChildren = sortedChildren.filter((child) => !viewerOpenSubIssueIdSet.has(child.id));
  const visibleOtherChildren = showAllOtherChildren
    ? otherChildren
    : otherChildren.slice(0, collapsedOtherChildLimit);
  const hiddenOtherChildCount = otherChildren.length - visibleOtherChildren.length;

  if (progressKnown && !total) return null;

  return (
    <div className="mt-2.5">
      {progressKnown ? <TaskChildProgress completed={completed} label={plural} percentage={percentage} total={total} /> : <p className="text-xs text-slate-500">Kindfortschritt unbekannt</p>}
      {progressKnown && completedWithOpenChildren && (
        <p className="mt-1.5 inline-flex items-center gap-1 rounded-full bg-amber-50 px-2 py-1 text-[10px] font-semibold text-amber-800">
          <CircleAlert size={11} aria-hidden="true" />
          {unfinished === 1 ? "1 Kind noch offen" : `${unfinished} Kinder noch offen`}
        </p>
      )}
      <button
        type="button"
        draggable={false}
        aria-expanded={isExpanded}
        aria-controls={listId}
        aria-label={progressKnown ? `${plural} ${isExpanded ? "einklappen" : "anzeigen"}: ${unfinished} offen, ${completed} erledigt` : `${plural} ${isExpanded ? "einklappen" : "anzeigen"}: Fortschritt unbekannt`}
        onClick={() => {
          setIsExpanded((current) => !current);
          if (!isExpanded && childList && childList.readStatus !== "current" && childList.readStatus !== "loading") childList.load();
          if (isExpanded) setShowAllOtherChildren(false);
        }}
        onDragStart={(event) => {
          event.preventDefault();
          event.stopPropagation();
        }}
        className="coarse-touch-target mt-2 flex min-h-11 sm:min-h-6 w-full items-center justify-between gap-2 rounded-sm border border-transparent py-1 text-left font-medium text-slate-500 transition hover:bg-slate-50 hover:text-slate-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-offset-2"
      >
        {progressKnown ? <span className="inline-flex min-w-0 items-center gap-1.5 text-[11px]">
          <Circle size={10} className="shrink-0 text-slate-300" aria-hidden="true" />
          <span className="tabular-nums">{unfinished} offen</span>
          <span aria-hidden="true">·</span>
          <CircleCheck size={10} className="shrink-0 text-emerald-500" aria-hidden="true" />
          <span className="tabular-nums">{completed} erledigt</span>
        </span> : <span className="text-[11px]">{plural} {isExpanded ? "einklappen" : "anzeigen"}</span>}
        {isExpanded ? (
          <ChevronUp size={14} className="shrink-0 text-slate-400" aria-hidden="true" />
        ) : (
          <ChevronRight size={14} className="shrink-0 text-slate-300" aria-hidden="true" />
        )}
      </button>
      {isExpanded && (
        <div id={listId} className="mt-1" aria-busy={childList?.readStatus === "loading"}>
          {childList?.readStatus === "loading" ? <p role="status" className="px-1 py-2 text-xs text-slate-500">Kinder werden geladen …</p> : null}
          {childList?.readStatus === "unavailable" || childList?.readStatus === "forbidden" || childList?.readStatus === "stale" ? <div role="alert" className="px-1 py-2 text-xs text-slate-600">
            <p>{childList.readStatus === "forbidden" ? "Kinder dürfen nicht geladen werden." : childList.readStatus === "stale" ? "Kinderliste ist nicht mehr aktuell." : "Kinder konnten nicht geladen werden."}</p>
          </div> : null}
          {childList && (retryRequested || childList.readStatus === "unavailable" || childList.readStatus === "forbidden" || childList.readStatus === "stale") ? <button
            type="button"
            aria-disabled={childList.readStatus === "loading"}
            onClick={() => { if (childList.readStatus !== "loading") { setRetryRequested(true); childList.load(); } }}
            className="mt-1 min-h-11 rounded-sm px-1 text-xs font-medium text-blue-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
          >{childList.readStatus === "current" ? "Kinder aktualisieren" : "Kinder erneut laden"}</button> : null}
          <ul>
          {viewerChildren.length > 0 ? (
            <li className="px-1 pb-1 pt-1.5 text-[11px] font-semibold text-slate-800">
              Für dich ({viewerChildren.length})
            </li>
          ) : null}
          {(viewerChildren.length > 0 ? viewerChildren : sortedChildren).map((child, index) => {
            const renderedChildren = viewerChildren.length > 0 ? viewerChildren : sortedChildren;
            const previousStatus = index > 0 ? normalizeStatus(renderedChildren[index - 1].status) : null;
            const isViewerChild = viewerOpenSubIssueIdSet.has(child.id);

            return (
              <TaskCardChildItem
                key={child.id}
                id={child.id}
                title={child.title}
                status={child.status}
                isViewerChild={isViewerChild}
                onOpenTask={onOpenTask}
                prefetchTaskLinks={prefetchTaskLinks}
                showDoneDivider={normalizeStatus(child.status) === "Erledigt" && previousStatus !== "Erledigt"}
              />
            );
          })}
          {viewerChildren.length > 0 && otherChildren.length > 0 ? (
            <li className="mt-1 border-t border-slate-200 px-1 pb-1 pt-2 text-[11px] font-semibold text-slate-800">
              Weitere Sub-Issues ({otherChildren.length})
            </li>
          ) : null}
          {viewerChildren.length > 0 ? visibleOtherChildren.map((child, index) => {
            const previousStatus = index > 0 ? normalizeStatus(visibleOtherChildren[index - 1].status) : null;

            return (
              <TaskCardChildItem
                key={child.id}
                id={child.id}
                title={child.title}
                status={child.status}
                isViewerChild={false}
                onOpenTask={onOpenTask}
                prefetchTaskLinks={prefetchTaskLinks}
                showDoneDivider={normalizeStatus(child.status) === "Erledigt" && previousStatus !== "Erledigt"}
              />
            );
          }) : null}
          {viewerChildren.length > 0 && otherChildren.length > collapsedOtherChildLimit ? (
            <li className="mt-1">
              <button
                type="button"
                aria-expanded={showAllOtherChildren}
                aria-label={showAllOtherChildren
                  ? "Weitere Sub-Issues ausblenden"
                  : `Weitere ${hiddenOtherChildCount} Sub-Issues anzeigen`}
                onClick={() => setShowAllOtherChildren((current) => !current)}
                className="flex min-h-7 w-full items-center gap-2 rounded-sm px-1 py-1.5 text-left font-medium text-slate-500 hover:bg-slate-50 hover:text-slate-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-offset-2"
              >
                <Ellipsis size={13} className="shrink-0 text-slate-400" aria-hidden="true" />
                <span className="min-w-0 flex-1 truncate text-[10px]">
                  {showAllOtherChildren ? "Weniger Sub-Issues anzeigen" : `Weitere ${hiddenOtherChildCount} Sub-Issues`}
                </span>
                {showAllOtherChildren ? (
                  <ChevronUp size={13} className="shrink-0 text-slate-400" aria-hidden="true" />
                ) : (
                  <ChevronRight size={13} className="shrink-0 text-slate-300" aria-hidden="true" />
                )}
              </button>
            </li>
          ) : null}
          </ul>
        </div>
      )}
    </div>
  );
}

export function RelationBadge({ label, count, tone = "slate" }: { label: string; count: number; tone?: Extract<UiTone, "amber" | "blue" | "slate"> }) {
  if (!count) return null;
  return (
    <UiBadge tone={tone} size="xs" className="text-[11px]">
      {label} {count}
    </UiBadge>
  );
}

function TaskCardStatusMenu({
  disabled,
  onStatusChange,
  onStatusEditingStart,
  status,
  statusOptions,
  taskTitle,
}: {
  disabled: boolean;
  onStatusChange?: (status: TaskStatus) => void;
  onStatusEditingStart?: () => void;
  status: string;
  statusOptions?: TaskStatus[];
  taskTitle: string;
}) {
  const currentStatus = normalizeStatus(status);
  const nextStatuses = Array.from(new Set(statusOptions || [])).filter((option) => normalizeStatus(option) !== currentStatus);

  if (!onStatusChange || !nextStatuses.length) return null;

  const triggerTone = (() => {
    if (currentStatus === "In Arbeit") return "!border-blue-200 !bg-blue-50 !text-blue-700 hover:!bg-blue-100";
    if (currentStatus === "Review") return "!border-violet-200 !bg-violet-50 !text-violet-700 hover:!bg-violet-100";
    if (currentStatus === "Nacharbeit" || currentStatus === "Pausiert") return "!border-amber-200 !bg-amber-50 !text-amber-700 hover:!bg-amber-100";
    if (currentStatus === "Blockiert") return "!border-rose-200 !bg-rose-50 !text-rose-700 hover:!bg-rose-100";
    if (currentStatus === "Erledigt") return "!border-emerald-200 !bg-emerald-50 !text-emerald-700 hover:!bg-emerald-100";
    return "!border-slate-200 !bg-slate-50 !text-slate-700 hover:!bg-slate-100";
  })();

  return (
    <CustomActionMenu
      disabled={disabled}
      onOpenChange={(open) => { if (open) onStatusEditingStart?.(); }}
      label={`Status für ${taskTitle} ändern`}
      triggerAriaLabel={`Status für ${taskTitle} ändern`}
      triggerLabel={currentStatus}
      menuClassName="[&_button[role=menuitem]]:min-h-11 min-[1200px]:[&_button[role=menuitem]]:min-h-9"
      triggerIcon={<CircleDot size={12} aria-hidden="true" />}
      triggerClassName={`coarse-touch-target min-h-11 min-w-0 rounded-full px-2.5 text-[11px] min-[1200px]:min-h-7 ${triggerTone}`}
      triggerButtonProps={{
        draggable: false,
        title: "Status ändern",
        onDragStart: (event) => {
          event.preventDefault();
          event.stopPropagation();
        },
      }}
      groups={[{
        id: "status",
        label: currentStatus === "Erledigt" ? "Wieder öffnen" : "Status ändern",
        items: nextStatuses.map((option) => ({
          id: option,
          label: option,
          icon: <CircleDot size={15} />,
          onSelect: () => onStatusChange(option),
        })),
      }]}
    />
  );
}

type CardRiskSignal = {
  id: string;
  label: string;
  tone: Extract<UiTone, "amber" | "blue" | "red" | "slate" | "white">;
};

function attentionTone(signal: TaskAttentionSignal): CardRiskSignal["tone"] {
  if (signal.kind === "critical") return "red";
  if (signal.kind === "review") return "blue";
  return "amber";
}

function TaskCardRiskBadges({
  task,
  relations,
  allTasks,
  blockers,
  maxVisible = 3,
  attentionSignals,
}: {
  task: Task;
  relations: TaskRelation[];
  allTasks: Task[];
  blockers: TaskBlocker[];
  maxVisible?: number;
  attentionSignals?: TaskAttentionSignal[] | null;
}) {
  const relationGroups = taskRelationsFor(task.id, relations);
  const hasOpenWait = hasOpenWaitingRelation(task.id, allTasks, relations);
  const signals = [
    ...(attentionSignals || taskPlanningAttentionSignals(task, { taskBlockers: blockers, taskRelations: relations, tasks: allTasks }))
      .filter(signal => task.placement !== "board" || (
        signal.kind !== "review" && signal.id !== "definition-of-done-missing" && signal.id !== "evidence-missing"
      ))
      .map((signal) => ({ id: signal.id, label: signal.label, tone: attentionTone(signal) })),
    relationGroups.waitsOn.length ? { id: "waits-on", label: `Wartet auf ${relationGroups.waitsOn.length}`, tone: hasOpenWait ? "amber" : "slate" } : null,
    relationGroups.blocks.length ? { id: "blocks", label: `Blockiert ${relationGroups.blocks.length}`, tone: "blue" } : null,
  ].filter((signal): signal is CardRiskSignal => Boolean(signal));

  if (attentionSignals === null) return <span className="text-[11px] text-slate-500">Signale unbekannt</span>;
  if (!signals.length) return null;

  const visibleSignals = signals.slice(0, maxVisible);
  const hiddenCount = signals.length - visibleSignals.length;

  return (
    <>
      {visibleSignals.map((signal) => (
        <UiBadge key={signal.id} tone={signal.tone} size="xs" className="text-[11px]">
          {signal.label}
        </UiBadge>
      ))}
      {hiddenCount > 0 && (
        <UiBadge tone="white" size="xs" className="text-[11px]">
          +{hiddenCount}
        </UiBadge>
      )}
    </>
  );
}

export function TaskCard({
  task,
  assigneeProfile,
  relations,
  allTasks,
  blockers,
  subIssues = [],
  childItems,
  childProgress,
  attentionSignals,
  childList,
  onOpenTask,
  prefetchTaskLinks,
  onStatusChange,
  onStatusEditingStart,
  onMoveToBacklog,
  workflowPending = false,
  onDragStart,
  onDragEnd,
  statusOptions,
  viewerOpenSubIssueIds = emptyTaskIds,
  showParentContext = false,
  isSelected = false,
  isDragging,
}: {
  task: Task;
  assigneeProfile?: Pick<Profile, "id" | "name" | "color" | "avatarUrl">;
  relations: TaskRelation[];
  allTasks: Task[];
  blockers: TaskBlocker[];
  subIssues?: Task[];
  childItems?: Task[];
  childProgress?: ReturnType<typeof taskChildProgress> | null;
  attentionSignals?: TaskAttentionSignal[] | null;
  childList?: TaskCardChildList;
  onOpenTask: (taskId: string) => void;
  prefetchTaskLinks?: false;
  onStatusChange?: (status: TaskStatus) => void;
  onStatusEditingStart?: () => void;
  onMoveToBacklog?: () => void;
  workflowPending?: boolean;
  onDragStart?: (task: Task, event: DragEvent<HTMLElement>) => void;
  onDragEnd?: () => void;
  statusOptions?: TaskStatus[];
  viewerOpenSubIssueIds?: string[];
  showParentContext?: boolean;
  isSelected?: boolean;
  isDragging?: boolean;
}) {
  const canMoveToBacklog = task.taskType === "deliverable" && task.placement === "board"
    && normalizeStatus(task.status) !== "Erledigt" && Boolean(onMoveToBacklog);
  const directChildren = childList?.items || childItems || subIssues || [];
  const directParentType = task.taskType === "initiative" ? "Epic" : task.taskType === "deliverable" ? "Initiative" : null;
  const directParent = directParentType && task.parentTaskId ? allTasks.find((candidate) => candidate.id === task.parentTaskId) : null;
  const draggedRef = useRef(false);
  const ownerColor = profileColor(assigneeProfile);

  return (
    <article
      aria-busy={workflowPending || undefined}
      draggable={Boolean(onDragStart)}
      onClick={(event) => {
        if (draggedRef.current || event.defaultPrevented || isTaskCardControlClick(event)) return;
        onOpenTask(task.id);
      }}
      onDragStart={(event) => {
        if (!onDragStart) return;
        onDragStart(task, event);
        draggedRef.current = !event.defaultPrevented;
      }}
      onDragEnd={() => {
        onDragEnd?.();
        requestAnimationFrame(() => {
          draggedRef.current = false;
        });
      }}
      className={`min-w-0 max-w-full overflow-hidden border bg-white p-3 transition ${
        isDragging ? "scale-[0.98] cursor-grabbing border-dashed opacity-55 ring-2 ring-blue-200" : onDragStart ? "cursor-grab active:cursor-grabbing" : "cursor-pointer"
      } ${isSelected ? "border-blue-200 opacity-75 ring-1 ring-blue-200" : "border-slate-200"} rounded-md border-l-4 shadow-[0_1px_2px_rgba(15,23,42,0.06)]`}
      style={{ borderLeftColor: ownerColor }}
    >
      <TaskCardSubIssueNotice count={viewerOpenSubIssueIds.length} />
      <TaskReferenceLink
        task={task}
        onOpenTask={onOpenTask}
        prefetch={prefetchTaskLinks}
        showIcon={false}
        className="min-w-0 max-w-full text-left text-sm font-semibold leading-snug text-slate-900 hover:text-blue-700"
      >
        <TaskTypeIcon taskType={task.taskType} size={15} className="mt-0.5" />
        <span className="min-w-0 break-words [overflow-wrap:anywhere]">{task.title}</span>
      </TaskReferenceLink>
      {showParentContext && directParentType && (
        <p className="mt-1.5 flex min-w-0 items-center gap-1 text-[11px] font-medium text-slate-500">
          <span className="shrink-0 text-slate-600">{directParentType} ·</span>
          <span className={`truncate ${directParent ? "" : "text-amber-700"}`} title={directParent?.title}>
            {directParent?.title || `Ohne ${directParentType}`}
          </span>
        </p>
      )}
      <TaskCardGitHubLink task={task} />
      <div className="mt-2 flex flex-wrap gap-1.5 empty:hidden">
        {task.priority && (
          <UiBadge tone={priorityBadgeTone(task.priority)} size="xs" className="text-[11px]">
            {task.priority}
          </UiBadge>
        )}
        {task.workstream ? <UiBadge tone="slate" size="xs" className="text-[11px]">{task.workstream}</UiBadge> : null}
        <TaskCardRiskBadges task={task} relations={relations} allTasks={allTasks} blockers={blockers} attentionSignals={attentionSignals} maxVisible={2} />
      </div>
      <TaskCardChildRollup
        task={task}
        childItems={directChildren}
        childProgress={childProgress}
        childList={childList}
        onOpenTask={onOpenTask}
        prefetchTaskLinks={prefetchTaskLinks}
        viewerOpenSubIssueIds={viewerOpenSubIssueIds}
      />
      <div className="mt-3 flex min-w-0 flex-wrap items-center justify-between gap-x-2 gap-y-1 text-xs text-slate-500">
        <span className="inline-flex min-w-32 flex-1 items-center gap-2">
          <TaskAssigneeAvatar profile={assigneeProfile} color={ownerColor} />
          <span className="min-w-0 break-words [overflow-wrap:anywhere]">{taskAssigneeLabel(task)}</span>
        </span>
        <span className="shrink-0">{task.taskType === "deliverable" && task.fixedDate ? `Zieltermin ${formatDate(task.fixedDate)}` : task.targetDate || ""}</span>
      </div>
      {onStatusChange || canMoveToBacklog ? (
        <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-2.5">
          <TaskCardStatusMenu
            disabled={workflowPending}
            onStatusEditingStart={onStatusEditingStart}
            onStatusChange={onStatusChange}
            status={task.status}
            statusOptions={statusOptions}
            taskTitle={task.title}
          />
          {canMoveToBacklog ? <UiButton
            type="button"
            variant="ghost"
            draggable={false}
            aria-disabled={workflowPending}
            aria-label={`${task.title} ins Backlog verschieben`}
            className="coarse-touch-target min-h-11 gap-1.5 px-2 text-xs min-[1200px]:min-h-7"
            onClick={() => { if (!workflowPending) onMoveToBacklog?.(); }}
          >
            <ListTodo size={14} aria-hidden="true" />
            Ins Backlog
          </UiButton> : null}
        </div>
      ) : null}
    </article>
  );
}
