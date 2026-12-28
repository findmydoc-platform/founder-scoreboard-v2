"use client";

import { CalendarDays, CircleDot, Columns3, Flag, Hourglass, ListChecks, UserRound } from "lucide-react";
import { useId, type ReactNode } from "react";
import { TaskStatusControl, TaskStatusBadge } from "@/features/tasks/atoms/task-status-control";
import { TaskReferenceLink } from "@/features/tasks/atoms/task-reference-link";
import { TaskTypeIndicator, taskTypeColorClassName } from "@/features/tasks/atoms/task-type-indicator";
import { assigneeOptions, priorityOptions } from "@/features/tasks/model/task-form-options";
import {
  activeTaskDetailDependencyRows,
  taskDetailOperationalHeaderView,
  type TaskDetailRelationshipRow,
} from "@/features/tasks/model/task-detail-operational-header-view";
import { formatDate, taskAssigneeLabel } from "@/lib/display";
import { normalizeDeliveryStatus, priorityBadgeTone } from "@/lib/status";
import type { Profile, Task, TaskStatus } from "@/lib/types";
import { CustomDatePicker } from "@/shared/atoms/custom-date-picker";
import { CustomSelect } from "@/shared/atoms/custom-select";
import { classNames, UiBadge, UiButton } from "@/shared/atoms/ui-primitives";

export type { TaskDetailRelationshipRow } from "@/features/tasks/model/task-detail-operational-header-view";

export type TaskDetailOperationalHeaderProps = {
  task: Task;
  initiative?: Task;
  parentTask?: Task;
  profiles: Profile[];
  subIssues: Task[];
  subIssuesKnown?: boolean;
  childProgress?: { completed: number; total: number } | null;
  statusOptions: TaskStatus[];
  canChangeStatus: boolean;
  canChangePlacement?: boolean;
  workflowEditing?: boolean;
  onStatusChange?: (status: TaskStatus) => void;
  onPlacementChange?: (placement: "board" | "backlog") => void;
  statusLockedReason?: string;
  canManageTaskMeta: boolean;
  pending?: boolean;
  titleId?: string;
  className?: string;
  actions?: ReactNode;
  onOpenTask?: (taskId: string) => void;
  onEditingStart?: () => void;
  onUpdate: (patch: Partial<Task>) => void;
};

export type TaskDetailDependencyBandProps = {
  blocks: TaskDetailRelationshipRow[];
  className?: string;
  error?: string;
  loading?: boolean;
  onOpenTask: (taskId: string) => void;
  waitsOn: TaskDetailRelationshipRow[];
};

const metadataControl = "h-11 w-full text-sm sm:h-10 pointer-coarse:h-11";

function OperationalFact({ children, icon, label }: {
  children: ReactNode;
  icon: ReactNode;
  label: string;
}) {
  return (
    <div className="grid min-w-0 grid-cols-[6rem_minmax(0,1fr)] items-center gap-2 sm:grid-cols-1 sm:gap-1">
      <span className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600">
        <span className="shrink-0 text-slate-500" aria-hidden="true">{icon}</span>
        {label}
      </span>
      <div className="flex min-h-8 min-w-0 items-center text-sm font-semibold text-slate-900 [overflow-wrap:anywhere] sm:min-h-10">{children}</div>
    </div>
  );
}

function DirectChildProgress({ completed, label, total }: { completed: number; label: string; total: number }) {
  const percentage = total > 0 ? Math.round((completed / total) * 100) : 0;

  return (
    <div className="col-span-full flex min-w-0 items-center gap-2 text-sm text-slate-600">
      <ListChecks size={16} aria-hidden="true" />
      <div
        className="min-w-0 flex-1"
        role="progressbar"
        aria-label={`${completed} von ${total} ${label} erledigt`}
        aria-valuemin={0}
        aria-valuemax={total}
        aria-valuenow={completed}
      >
        <div>{completed} von {total} {label} erledigt</div>
        <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-slate-200" aria-hidden="true">
          <div className="h-full rounded-full bg-blue-600" style={{ width: `${percentage}%` }} />
        </div>
      </div>
    </div>
  );
}

function DependencyLinkedTask({ onOpenTask, task }: { onOpenTask: (taskId: string) => void; task: Task }) {
  return (
    <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-1">
      <TaskReferenceLink task={task} onOpenTask={onOpenTask} className="min-w-0 break-words font-semibold text-slate-900">
        {task.title}
      </TaskReferenceLink>
      <TaskStatusBadge status={task.status} size="xs" />
      <span className="text-xs font-medium text-slate-600">{taskAssigneeLabel(task)}</span>
    </div>
  );
}

function DependencyBandRow({
  icon,
  label,
  onOpenTask,
  rows,
  tone,
}: {
  icon: ReactNode;
  label: string;
  onOpenTask: (taskId: string) => void;
  rows: Array<TaskDetailRelationshipRow & { task: Task }>;
  tone: "primary" | "secondary";
}) {
  const first = rows[0];
  if (!first) return null;

  return (
    <div className={classNames(
      "grid min-w-0 gap-2 px-4 sm:grid-cols-[10rem_minmax(0,1fr)_auto] sm:items-center sm:gap-3",
      tone === "primary"
        ? "bg-amber-50 py-3 text-amber-950"
        : "border-t border-slate-200 bg-slate-50/70 py-2.5 text-slate-900",
    )}>
      <div className={classNames(
        "flex items-center gap-2 text-sm font-semibold",
        tone === "primary" ? "text-amber-900" : "text-slate-700",
      )}>
        {icon}
        <span>{label} {rows.length}</span>
      </div>
      <DependencyLinkedTask task={first.task} onOpenTask={onOpenTask} />
      {rows.length > 1 && (
        <span className={classNames(
          "shrink-0 rounded-full border px-2 py-1 text-xs font-semibold",
          tone === "primary"
            ? "border-amber-200 bg-white text-amber-800"
            : "border-slate-200 bg-white text-slate-600",
        )}>
          +{rows.length - 1} weitere
        </span>
      )}
    </div>
  );
}

export function TaskDetailDependencyBand({
  blocks,
  className,
  error = "",
  loading = false,
  onOpenTask,
  waitsOn,
}: TaskDetailDependencyBandProps) {
  const activeWaitsOn = activeTaskDetailDependencyRows(waitsOn);
  const activeBlocks = activeTaskDetailDependencyRows(blocks);

  if (error) {
    return (
      <section
        role="alert"
        aria-label="Item-Daten"
        className={classNames("mt-4 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm font-medium text-red-700", className)}
      >
        Zusätzliche Item-Daten konnten nicht geladen werden. {error}
      </section>
    );
  }

  if (loading) {
    return (
      <section
        aria-label="Abhängigkeiten werden geladen"
        aria-busy="true"
        className={classNames("mt-4 overflow-hidden rounded-lg border border-slate-200 bg-slate-50 p-3", className)}
      >
        <div className="h-12 animate-pulse rounded-md bg-slate-100" />
      </section>
    );
  }

  if (!activeWaitsOn.length && !activeBlocks.length) return null;

  return (
    <section className={classNames(
      "mt-4 overflow-hidden rounded-lg border",
      activeWaitsOn.length > 0 ? "border-amber-200" : "border-slate-200",
      className,
    )} aria-label="Abhängigkeiten">
      <DependencyBandRow
        label="Wartet auf"
        rows={activeWaitsOn}
        tone="primary"
        icon={<Hourglass size={17} aria-hidden="true" />}
        onOpenTask={onOpenTask}
      />
      <DependencyBandRow
        label="Andere warten hierauf"
        rows={activeBlocks}
        tone="secondary"
        icon={<Flag size={17} aria-hidden="true" />}
        onOpenTask={onOpenTask}
      />
    </section>
  );
}

export function TaskDetailOperationalHeader({
  task,
  initiative,
  parentTask,
  profiles,
  subIssues,
  subIssuesKnown = true,
  childProgress,
  statusOptions,
  canChangeStatus,
  canChangePlacement,
  workflowEditing = false,
  onStatusChange,
  onPlacementChange,
  statusLockedReason,
  canManageTaskMeta,
  pending = false,
  titleId,
  className,
  actions,
  onOpenTask,
  onUpdate,
  onEditingStart,
}: TaskDetailOperationalHeaderProps) {
  const isDeliverable = task.taskType === "deliverable";
  const isDelivery = isDeliverable || task.taskType === "sub_issue";
  const status = isDelivery ? normalizeDeliveryStatus(task.status) : task.status;
  const parked = task.placement === "backlog";
  const generatedTitleId = useId();
  const resolvedTitleId = titleId || generatedTitleId;
  const updatedAt = task.updatedAt ? new Date(task.updatedAt) : null;
  const updatedAtLabel = updatedAt && !Number.isNaN(updatedAt.getTime())
    ? new Intl.DateTimeFormat("de-DE", {
      day: "2-digit",
      month: "2-digit",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    }).format(updatedAt)
    : task.updatedAt;
  const view = taskDetailOperationalHeaderView({
    task,
    initiative,
    parentTask,
    profiles,
    subIssues,
    canManageTaskMeta,
  });

  return (
    <header aria-labelledby={resolvedTitleId} className={classNames("bg-white", className)}>
      <div className="grid min-w-0 grid-cols-1 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-start sm:gap-x-4">
        <div className="flex min-w-0 flex-wrap items-center gap-2 text-xs font-semibold uppercase tracking-wide text-slate-500 sm:col-start-1 sm:row-start-1">
          <TaskTypeIndicator taskType={task.taskType} className={task.taskType === "epic" ? "text-orange-700" : task.taskType === "sub_issue" ? "text-yellow-700" : taskTypeColorClassName(task.taskType)} />
          {task.taskType !== "epic" && (view.hierarchyTask || view.hierarchyFallback) && (
            <span className="inline-flex min-w-0 max-w-full items-center gap-2 normal-case tracking-normal">
              <span className="hidden sm:inline" aria-hidden="true">·</span>
              {view.hierarchyTask ? (
                <TaskReferenceLink
                  task={view.hierarchyTask}
                  onOpenTask={onOpenTask}
                  showIcon={false}
                  className="min-w-0 max-w-full text-slate-600 max-sm:items-center!"
                >
                  <span className="min-w-0 break-words">{view.hierarchyTask.title}</span>
                </TaskReferenceLink>
              ) : (
                <span className="text-slate-600">{view.hierarchyFallback}</span>
              )}
            </span>
          )}
          {view.accountableLabel && (
            <span className="inline-flex min-w-0 items-center gap-2 break-words normal-case tracking-normal">
              <span className="hidden sm:inline" aria-hidden="true">·</span>
              <span className="text-slate-600">
                Accountable: {view.accountableLabel}
              </span>
            </span>
          )}
        </div>
        <h1 id={resolvedTitleId} className="mt-2 min-w-0 w-full [overflow-wrap:anywhere] text-2xl font-semibold leading-tight tracking-tight text-slate-950 sm:col-span-2 sm:row-start-2">
          {task.title}
        </h1>
        {task.updatedAt ? (
          <p className="mt-2 text-xs text-slate-500 sm:col-span-2 sm:row-start-3">
            Zuletzt aktualisiert am <time dateTime={task.updatedAt}>{updatedAtLabel}</time>
          </p>
        ) : null}
        {actions ? <div className="mt-4 min-w-0 sm:col-start-2 sm:row-start-1 sm:mt-0 sm:justify-self-end">{actions}</div> : null}
      </div>

      <div className="mt-5 grid min-w-0 gap-2 border-y border-slate-200 py-3 sm:grid-cols-3 sm:gap-3 lg:grid-cols-[repeat(auto-fit,minmax(9rem,1fr))]">
        <OperationalFact label="Status" icon={<CircleDot size={15} />}>
          <TaskStatusControl
            onEditingStart={onEditingStart}
            status={status}
            canChange={canChangeStatus && !pending && !workflowEditing}
            lockedReason={pending ? "Änderung wird gespeichert." : workflowEditing ? "Die Übersicht wird bearbeitet." : statusLockedReason}
            showLockedReason={false}
            options={statusOptions}
            className="w-full min-w-0!"
            selectClassName={metadataControl}
            compact
            onChange={onStatusChange || (status => onUpdate({ status }))}
          />
        </OperationalFact>

        {isDeliverable && task.placement ? (
          <OperationalFact label="Platzierung" icon={<Columns3 size={15} />}>
            {canChangePlacement && onPlacementChange ? (
              <UiButton
                type="button"
                size="sm"
                className="min-h-11 w-full sm:min-h-10"
                disabled={pending || workflowEditing}
                onClick={() => onPlacementChange(parked ? "board" : "backlog")}
              >
                {parked ? "Aufs Board" : "Ins Backlog"}
              </UiButton>
            ) : <UiBadge>{parked ? "Backlog" : "Kanban"}</UiBadge>}
          </OperationalFact>
        ) : null}

        {canManageTaskMeta ? (
          <OperationalFact label="Zuständig" icon={<UserRound size={16} />}>
            <CustomSelect
              onOpen={onEditingStart}
              value={task.assigneeId || task.assignee}
              options={assigneeOptions(task.taskType, profiles)}
              disabled={pending}
              className={metadataControl}
              aria-label="Zuständige Person ändern"
              onChange={(value) => onUpdate({ assignee: value, assigneeId: value })}
            />
          </OperationalFact>
        ) : (
          <OperationalFact label="Zuständig" icon={<UserRound size={16} />}>{taskAssigneeLabel(task)}</OperationalFact>
        )}

        {task.taskType !== "sub_issue" ? (
          <>
            {task.taskType !== "epic" && (canManageTaskMeta ? (
              <OperationalFact label="Priorität" icon={<Flag size={16} />}>
                <CustomSelect
                  onOpen={onEditingStart}
                  value={task.priority}
                  options={priorityOptions}
                  disabled={pending}
                  className={metadataControl}
                  aria-label="Priorität ändern"
                  onChange={(value) => onUpdate({ priority: value })}
                />
              </OperationalFact>
            ) : (
              <OperationalFact label="Priorität" icon={<Flag size={16} />}>
                <UiBadge tone={priorityBadgeTone(task.priority)}>{task.priority}</UiBadge>
              </OperationalFact>
            ))}

            {view.showTargetDate && (canManageTaskMeta ? (
              <OperationalFact label={task.taskType === "deliverable" ? "Fixtermin" : "Ziel"} icon={<CalendarDays size={16} />}>
                <CustomDatePicker
                  onOpen={onEditingStart}
                  value={view.targetDate || ""}
                  disabled={pending}
                  className={metadataControl}
                  aria-label={task.taskType === "deliverable" ? "Fixtermin ändern" : "Zieltermin ändern"}
                  onChange={(value) => onUpdate(task.taskType === "deliverable" ? { fixedDate: value } : { targetDate: value })}
                />
              </OperationalFact>
            ) : (
              <OperationalFact label={task.taskType === "deliverable" ? "Fixtermin" : "Ziel"} icon={<CalendarDays size={16} />}>{formatDate(view.targetDate || "", { includeYear: true })}</OperationalFact>
            ))}

            {subIssuesKnown && (childProgress === undefined ? view.directChildCount > 0 : childProgress && childProgress.total > 0) && (
              <DirectChildProgress completed={childProgress?.completed ?? view.completedChildCount} label={view.directChildLabel} total={childProgress?.total ?? view.directChildCount} />
            )}
          </>
        ) : null}
      </div>
    </header>
  );
}
