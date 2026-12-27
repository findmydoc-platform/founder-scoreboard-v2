"use client";

import { ChevronDown, ListChecks, Plus } from "lucide-react";
import { TaskReferenceLink } from "@/features/tasks/atoms/task-reference-link";
import { TaskStatusBadge } from "@/features/tasks/atoms/task-status-control";
import { normalizeStatus } from "@/lib/status";
import { taskAssigneeLabel } from "@/lib/display";
import type { Task } from "@/lib/types";
import { UiButton, UiEmptyState, UiNotice } from "@/shared/atoms/ui-primitives";

type Props = {
  canCreate?: boolean;
  childItems: Task[];
  childType: Task["taskType"];
  loading?: boolean;
  known?: boolean;
  progress?: { completed: number; total: number; percentage: number } | null;
  onLoad?: () => void;
  error?: string;
  onCreateChild: () => void;
  onOpenTask: (taskId: string) => void;
};

function ChildRow({ item, onOpenTask }: { item: Task; onOpenTask: (taskId: string) => void }) {
  return (
    <article className="grid min-h-16 grid-cols-[auto_minmax(0,1fr)] items-start gap-3 rounded-lg border border-slate-200 bg-white px-3 py-3 shadow-sm sm:grid-cols-[auto_minmax(0,1fr)_auto]">
      <TaskStatusBadge status={item.status} size="xs" />
      <div className="min-w-0">
        <TaskReferenceLink task={item} onOpenTask={onOpenTask} className="break-words text-left text-sm font-semibold leading-5 text-slate-900 hover:text-blue-700 sm:min-h-6">
          {item.title}
        </TaskReferenceLink>
        <p className="mt-1 text-xs text-slate-500">{taskAssigneeLabel(item)}</p>
      </div>
      <TaskReferenceLink task={item} onOpenTask={onOpenTask} showIcon={false} className="col-start-2 self-center justify-self-start px-1 text-xs font-medium text-blue-700 sm:col-auto sm:min-h-6">
        Öffnen
      </TaskReferenceLink>
    </article>
  );
}

function childLabel(childType: Task["taskType"], plural = false) {
  if (childType === "initiative") return plural ? "Initiativen" : "Initiative";
  if (childType === "deliverable") return plural ? "Deliverables" : "Deliverable";
  return plural ? "Sub-Issues" : "Sub-Issue";
}

export function TaskDetailPanelChildrenSection({
  canCreate = true,
  childItems,
  childType,
  loading = false,
  known = true,
  progress,
  onLoad,
  error = "",
  onCreateChild,
  onOpenTask,
}: Props) {
  const open = childItems.filter((item) => normalizeStatus(item.status) !== "Erledigt");
  const completed = childItems.filter((item) => normalizeStatus(item.status) === "Erledigt");
  const summary = progress === undefined ? known ? { completed: completed.length, total: childItems.length, percentage: childItems.length ? Math.round((completed.length / childItems.length) * 100) : 0 } : null : progress;
  const singular = childLabel(childType);
  const plural = childLabel(childType, true);

  return (
    <section aria-labelledby="task-direct-children-heading" aria-busy={loading} className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h2 id="task-direct-children-heading" className="flex items-center gap-2 text-base font-semibold text-slate-950">
            <ListChecks size={18} className="text-blue-600" aria-hidden="true" />
            {plural}
          </h2>
          {childType !== "sub_issue" ? (
            <p className="mt-1 text-sm text-slate-500">Die Liste zeigt direkt zugeordnete {plural}.</p>
          ) : null}
        </div>
        {canCreate ? (
          <UiButton onClick={onCreateChild} size="lg" className="h-11">
            <Plus size={15} aria-hidden="true" />
            {singular} hinzufügen
          </UiButton>
        ) : null}
      </div>

      {error ? <div role="alert" className="mt-4 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm font-medium text-red-700">{error}</div> : null}
      {loading && !childItems.length ? (
        <div role="status" className="mt-5 grid gap-3" aria-label={`${plural} werden geladen`}>
          <div className="h-2 animate-pulse rounded-full bg-slate-100" />
          <div className="h-16 animate-pulse rounded-lg bg-slate-100" />
          <div className="h-16 animate-pulse rounded-lg bg-slate-100" />
        </div>
      ) : !known && !childItems.length ? (
        <UiNotice tone="info" className="mt-5">
          Unteraufgaben noch nicht geladen.
          {onLoad ? <UiButton type="button" onClick={onLoad}>{error ? "Unteraufgaben erneut laden" : "Unteraufgaben laden"}</UiButton> : null}
        </UiNotice>
      ) : (
        <>
          {!known ? <UiNotice tone="info" className="mt-5">{loading ? "Unteraufgaben werden aktualisiert …" : "Unteraufgaben sind noch nicht vollständig bestätigt."}{onLoad && !loading ? <UiButton type="button" onClick={onLoad}>Unteraufgaben erneut laden</UiButton> : null}</UiNotice> : null}
          {summary && summary.total > 0 ? (
            <div className="mt-5 rounded-lg border border-slate-200 bg-slate-50 p-4">
              <div className="flex items-center justify-between gap-3 text-sm">
                <span className="font-semibold text-slate-800">{summary.completed} von {summary.total} erledigt</span>
                <span className="text-xs font-semibold text-slate-500">{summary.percentage}%</span>
              </div>
              <div role="progressbar" aria-label={`${summary.completed} von ${summary.total} ${plural} erledigt`} aria-valuemin={0} aria-valuemax={summary.total} aria-valuenow={summary.completed} className="mt-3 h-2 overflow-hidden rounded-full bg-slate-200">
                <div className="h-full rounded-full bg-blue-600" style={{ width: `${summary.percentage}%` }} />
              </div>
            </div>
          ) : null}

          {open.length ? (
            <section className="mt-5" aria-labelledby="task-sub-issues-open-heading">
              <h3 id="task-sub-issues-open-heading" className="text-sm font-semibold text-slate-800">Offen {open.length}</h3>
              <div className="mt-3 grid gap-2">{open.map((item) => <ChildRow key={item.id} item={item} onOpenTask={onOpenTask} />)}</div>
            </section>
          ) : null}

          {completed.length ? (
            <details className="group mt-5 rounded-lg border border-slate-200 bg-slate-50" open={!open.length}>
              <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-3 px-4 py-2 text-sm font-semibold text-slate-700 focus:outline-none focus:ring-2 focus:ring-blue-400">
                Erledigt {completed.length}
                <ChevronDown size={16} className="transition group-open:rotate-180" aria-hidden="true" />
              </summary>
              <div className="grid gap-2 border-t border-slate-200 p-3">{completed.map((item) => <ChildRow key={item.id} item={item} onOpenTask={onOpenTask} />)}</div>
            </details>
          ) : null}

          {known && !childItems.length ? <UiEmptyState tone="muted" className="mt-5">Keine direkten {plural} vorhanden.</UiEmptyState> : null}
        </>
      )}
    </section>
  );
}

export const TaskDetailPanelSubIssuesSection = TaskDetailPanelChildrenSection;
