"use client";

import { RefreshCw } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { NotificationDismissButton } from "../molecules/notification-dismiss-button";
import { NotificationCenterSkeleton } from "../molecules/notification-list-skeleton";
import { notificationBadgeTone, notificationTypeLabel } from "@/features/notifications/model/notification-display";
import { TaskReferenceLink } from "@/features/tasks/atoms/task-reference-link";
import { formatDate } from "@/lib/display";
import { isVisibleNotification } from "@/lib/notification-catalog";
import { notificationLifecycleLabel } from "@/lib/notification-lifecycle";
import { isOperationalLeadRole } from "@/lib/platform";
import type { HeaderDataSlot, NotificationEvent, PlanningShellState, Profile } from "@/lib/types";
import { UiBadge, UiEmptyState, UiPanel } from "@/shared/atoms/ui-primitives";
import { FilterSegmentedControl } from "@/shared/molecules/filter-toolbar";
import { ApplicationWorkspaceControls } from "@/features/application-shell/molecules/application-workspace-context";

type PersonalNotificationFilter = "pending" | "done" | "all";

const personalFilterLabels: Record<PersonalNotificationFilter, string> = {
  pending: "Offen",
  done: "Erledigt",
  all: "Alle",
};

function isToday(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return false;
  return date.toDateString() === new Date().toDateString();
}

function eventStatusTone(status: NotificationEvent["status"]) {
  if (status === "pending") return "amber";
  if (status === "dismissed" || status === "resolved") return "slate";
  if (status === "sent") return "emerald";
  return "red";
}

function profileName(profiles: Profile[], profileId: string) {
  return profiles.find((profile) => profile.id === profileId)?.name || "";
}

function personalFilterCount(filter: PersonalNotificationFilter, notifications: NotificationEvent[]) {
  if (filter === "all") return notifications.length;
  if (filter === "done") return notifications.filter((event) => isPersonalNotificationDone(event)).length;
  return notifications.filter((event) => event.status === filter).length;
}

function isPersonalNotificationDone(event: NotificationEvent) {
  return event.status === "dismissed" || event.status === "resolved";
}

function shouldShowTypeBadge(type: NotificationEvent["type"]) {
  return notificationTypeLabel(type) !== "Hinweis";
}

export function NotificationsOverview({
  currentProfile,
  data,
  onOpenNotification,
  onDismissNotification,
  hasPage = false,
  completeness = "partial",
  operations = [],
  readStatus = "current",
  count,
  onRetryCount,
  continuation,
  loadingMore = false,
  pageError = false,
  onLoadMore,
  onRetryInbox,
  references = [],
  referenceCoverage,
  onInteractionChange,
}: {
  hasPage?: boolean;
  completeness?: "complete" | "partial";
  operations?: readonly import("@/features/planning/model/planning-notifications-state").NotificationOperationView[];
  readStatus?: import("@/features/planning/model/planning-state").PlanningReadStatus;
  count?: HeaderDataSlot<number | null>;
  onRetryCount?: () => void;
  continuation?: string | null;
  loadingMore?: boolean;
  pageError?: boolean;
  onLoadMore?: () => void;
  onRetryInbox?: () => void;
  references?: readonly import("@/features/planning/model/planning-notifications-state").NotificationInboxReference[];
  referenceCoverage?: "complete" | "partial" | "unavailable";
  onInteractionChange?: (active: boolean) => void;
  currentProfile: Profile | null;
  data: PlanningShellState;
  onOpenNotification: (event: NotificationEvent) => void;
  onDismissNotification: (eventId: number) => void;
}) {
  const centerRef = useRef<HTMLDivElement>(null);
  const filtersRef = useRef<HTMLDivElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const [personalFilter, setPersonalFilter] = useState<PersonalNotificationFilter>("pending");
  const interaction = useRef({ focused: false, scrolling: false, timer: undefined as ReturnType<typeof setTimeout> | undefined });
  const onInteraction = useRef(onInteractionChange);
  useEffect(() => { onInteraction.current = onInteractionChange; }, [onInteractionChange]);
  useEffect(() => () => { if (interaction.current.timer) clearTimeout(interaction.current.timer); onInteraction.current?.(false); }, []);
  const personalNotifications = useMemo(
    () => currentProfile
      ? data.notificationEvents.filter((event) => isVisibleNotification(event.type, event.entityType) && (
        event.recipientProfileId === currentProfile.id
        || !event.recipientProfileId && isOperationalLeadRole(currentProfile.platformRole)
      ))
      : data.notificationEvents.filter(event => isVisibleNotification(event.type, event.entityType)),
    [currentProfile, data.notificationEvents],
  );
  const filteredPersonalNotifications = personalNotifications.filter((event) => {
    if (personalFilter === "all") return true;
    if (personalFilter === "done") return isPersonalNotificationDone(event);
    return event.status === personalFilter;
  });
  const personalNewCount = personalNotifications.filter((event) => event.status === "pending" && !event.seenAt).length;
  const personalTodayCount = personalNotifications.filter((event) => isToday(event.createdAt)).length;
  const refreshing = readStatus === "loading";
  const missingPage = !hasPage && !personalNotifications.length;
  const retryAvailable = readStatus === "unavailable" || readStatus === "stale" && pageError && !continuation;
  const canLoadMore = !loadingMore && !refreshing && readStatus !== "stale";
  const partial = completeness === "partial";
  const missingDetails = referenceCoverage && referenceCoverage !== "complete";
  function setInteractionFocus(focused: boolean) {
    interaction.current.focused = focused;
    if (!interaction.current.scrolling) onInteraction.current?.(focused);
  }
  function retry(load: () => void) {
    centerRef.current?.focus({ preventScroll: true });
    load();
  }
  const exactCount = <>
    {count?.state === "ready" && count.data !== null && count.freshness !== "stale" && <span>{count.data} ungelesen insgesamt</span>}
    {count?.state === "loading" || count?.state === "idle" || count?.state === "ready" && count.freshness === "stale" ? (
      <span role="status" className="inline-flex items-center gap-1">
        <RefreshCw size={14} aria-hidden="true" className="motion-safe:animate-spin" />
        <span className="sr-only">{count.freshness === "stale" ? "Ungelesene Anzahl wird geprüft." : "Ungelesene Anzahl wird geladen."}</span>
      </span>
    ) : null}
    {count?.state === "error" ? onRetryCount ? <button type="button" onClick={() => retry(onRetryCount)} aria-label="Ungelesene Anzahl erneut laden" className="min-h-7 text-left text-sm! font-semibold! text-blue-700 max-sm:-my-2 pointer-coarse:-my-2">Anzahl erneut laden</button> : <span>Ungelesene Anzahl nicht verfügbar.</span> : null}
  </>;
  let placeholder;
  if (readStatus === "forbidden") {
    placeholder = <div className="p-4 text-sm text-slate-700"><p role="status">Kein Zugriff auf Benachrichtigungen.</p>{exactCount}</div>;
  } else if (readStatus === "not-loaded" || refreshing && missingPage) {
    placeholder = <NotificationCenterSkeleton count={count && exactCount} />;
  } else if (missingPage && (readStatus === "stale" || readStatus === "unavailable")) {
    placeholder = <div className="p-4 text-sm text-slate-700">
      <p role="status">{readStatus === "stale" ? "Der Stand der Benachrichtigungen wird geprüft." : "Benachrichtigungen konnten nicht geladen werden."}</p>
      {exactCount}
      {onRetryInbox && <button type="button" onClick={() => retry(onRetryInbox)} className="min-h-11 font-semibold text-blue-700">Benachrichtigungen erneut laden</button>}
    </div>;
  }
  return (
    <div
      ref={centerRef}
      tabIndex={-1}
      role="region"
      aria-label="Benachrichtigungscenter"
      className="grid min-w-0 gap-4"
      onFocusCapture={event => setInteractionFocus(event.target !== event.currentTarget)}
      onBlurCapture={event => {
        // The workspace can render these filters in a separate header portal.
        if (!event.currentTarget.contains(event.relatedTarget) && !filtersRef.current?.contains(event.relatedTarget)) {
          setInteractionFocus(false);
        }
      }}
    >
      {placeholder ?? (
        <UiPanel padding="none" className="min-w-0 overflow-hidden">
          <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-100 px-4 py-4">
            <div className="min-w-0 flex-1 max-sm:basis-full">
              <div className="flex min-h-7 items-center gap-2 max-sm:min-h-11 pointer-coarse:min-h-11">
                <h2 ref={headingRef} tabIndex={-1} className="text-base font-semibold text-slate-950">Für mich{currentProfile && isOperationalLeadRole(currentProfile.platformRole) ? " & Team" : ""}</h2>
                {partial && readStatus === "current" && <UiBadge tone="slate" size="xs">Teilweise geladen</UiBadge>}
                {readStatus === "stale" && !retryAvailable && (
                  <span role="status" className="text-slate-500" title="Aktualisierung ausstehend">
                    <RefreshCw size={14} aria-hidden="true" />
                    <span className="sr-only">Aktualisierung ausstehend.</span>
                  </span>
                )}
                {refreshing ? <span role="status" className="text-slate-600">
                  <RefreshCw size={14} aria-hidden="true" className="motion-safe:animate-spin" />
                  <span className="sr-only">Der Stand der Benachrichtigungen wird geprüft.</span>
                </span> : null}
                {readStatus === "unavailable" && (
                  <span role="status" className="text-xs text-amber-900" title="Letzter verfügbarer Stand">
                    Veraltet<span className="sr-only">. Benachrichtigungen konnten nicht aktualisiert werden.</span>
                  </span>
                )}
                {retryAvailable && onRetryInbox && (
                  <button type="button" onClick={() => retry(onRetryInbox)}
                    className="ml-auto inline-flex min-h-7 shrink-0 items-center justify-center gap-1 rounded px-1 text-sm! text-blue-700 focus-visible:ring-2 focus-visible:ring-blue-500"
                    aria-label="Benachrichtigungen erneut laden" title="Benachrichtigungen erneut laden">
                    <RefreshCw size={14} aria-hidden="true" />
                    <span className="hidden sm:inline">Aktualisieren</span>
                  </button>
                )}
              </div>
              <div className="mt-1 grid min-h-10 max-w-[18rem] grid-cols-[minmax(0,1fr)_auto] items-center gap-2 text-sm tabular-nums text-slate-600">
                {count ? exactCount : <span>{personalNewCount} neu</span>}
                <span>{personalTodayCount} heute</span>
              </div>
            </div>
            <ApplicationWorkspaceControls>
              <div ref={filtersRef} className="contents">
                <FilterSegmentedControl
                  className="[&_button]:min-h-11 max-sm:flex-nowrap max-sm:gap-1 max-sm:overflow-x-auto max-sm:[&_button]:shrink-0 max-sm:[&_button]:gap-1 max-sm:[&_button]:px-1 max-sm:[&_button]:text-sm! max-sm:[&_button_span+span]:min-w-6 max-sm:[&_button_span+span]:px-1"
                  label="Persönliche Hinweise filtern"
                  value={personalFilter}
                  options={(["pending", "done", "all"] as PersonalNotificationFilter[]).map((filter) => ({
                    value: filter,
                    label: personalFilterLabels[filter],
                    count: personalFilterCount(filter, personalNotifications),
                  }))}
                  onChange={setPersonalFilter}
                />
              </div>
            </ApplicationWorkspaceControls>
          </div>

          <div className="max-h-[max(16rem,calc(100dvh-20rem))] overflow-auto overscroll-contain" onScroll={() => { interaction.current.scrolling = true; onInteraction.current?.(true); if (interaction.current.timer) clearTimeout(interaction.current.timer); interaction.current.timer = setTimeout(() => { interaction.current.scrolling = false; if (!interaction.current.focused) onInteraction.current?.(false); }, 500); }}>
            <div className="min-w-0">
              {filteredPersonalNotifications.map((event) => {
                const operation = operations.find(entry => entry.eventId === event.id);
                const actorName = profileName(data.profiles, event.actorProfileId) || event.actorLabel;
                const reference = references.find(item => item.itemId === event.entityId);
                const showTypeBadge = shouldShowTypeBadge(event.type);
                const task = event.entityType.trim().toLowerCase() === "task"
                  ? data.tasks.find((item) => item.id === event.entityId) || null
                  : null;
                const content = (
                  <>
                    <span className="line-clamp-2 font-semibold text-slate-950 [overflow-wrap:anywhere]">{event.title}</span>
                    {event.body && <span className="mt-1 line-clamp-2 text-sm leading-5 text-slate-600 [overflow-wrap:anywhere]">{event.body}</span>}
                    {reference ? <span className="mt-1 block truncate text-xs text-slate-600">{reference.title}</span> : null}
                    <span className="mt-2 flex flex-wrap items-center gap-2 text-xs text-slate-500">
                      {showTypeBadge && <UiBadge tone={notificationBadgeTone(event.type)} size="xs">{notificationTypeLabel(event.type)}</UiBadge>}
                      {(personalFilter === "all" || event.status === "pending" && event.seenAt) && (
                        <UiBadge tone={eventStatusTone(event.status)} size="xs">{notificationLifecycleLabel(event)}</UiBadge>
                      )}
                      <span className="inline-flex min-w-0 items-center gap-2">
                        <span className="min-w-0 [overflow-wrap:anywhere]">{actorName || "System"}</span>
                        <span className="whitespace-nowrap">· {formatDate(event.createdAt)}</span>
                      </span>
                    </span>
                  </>
                );
                return (
                  <article key={event.id} className="group relative border-b border-slate-100 last:border-b-0">
                    {task ? (
                      <TaskReferenceLink
                        task={task}
                        onOpenTask={() => onOpenNotification(event)}
                        showIcon={false}
                        layout="block"
                        className="w-full min-w-0 px-4 py-3 pr-14 text-left transition hover:bg-slate-50 hover:no-underline focus-visible:ring-inset"
                      >
                        {content}
                      </TaskReferenceLink>
                    ) : (
                      <button type="button" onClick={() => onOpenNotification(event)} className="block w-full min-w-0 cursor-pointer px-4 py-3 pr-14 text-left transition hover:bg-slate-50 focus:outline-none focus:ring-2 focus:ring-blue-200">
                        {content}
                      </button>
                    )}
                    {event.status === "pending" && (
                      <NotificationDismissButton
                        focusFallback={personalFilter === "pending" ? headingRef : undefined}
                        pending={operation?.phase === "saving" || operation?.phase === "unconfirmed"}
                        onDismiss={() => onDismissNotification(event.id)}
                      />
                    )}
                    {operation?.phase === "rejected" && <p role="status" className="px-4 pb-3 text-sm text-amber-900 [overflow-wrap:anywhere]">{operation.error}</p>}
                  </article>
                );
              })}
            </div>
          </div>
          {!filteredPersonalNotifications.length && (
            <div className="p-4">
              <UiEmptyState minHeight="sm">{continuation || partial || readStatus !== "current" ? "Keine geladenen Hinweise für diesen Filter." : "Keine Hinweise für diesen Filter."}</UiEmptyState>
            </div>
          )}
          {count && !partial && <span className="sr-only">{personalNewCount} neu in geladenen Hinweisen</span>}
          {(partial || missingDetails || continuation) && (
            <div className="grid gap-1 border-t border-slate-100 px-4 py-3 text-xs text-slate-600">
              {partial && count && <p>{personalNewCount} neu in geladenen Hinweisen</p>}
              {partial && <p>Die Filterzahlen und „heute“ beziehen sich nur auf geladene Hinweise.</p>}
              {missingDetails && <p>Planungsdetails sind nicht vollständig verfügbar.</p>}
              {pageError && <p role="status">Weitere Hinweise konnten nicht geladen werden.</p>}
              {continuation && onLoadMore && (
                <button type="button" onClick={() => { if (canLoadMore) onLoadMore(); }} aria-disabled={!canLoadMore}
                  className="inline-flex min-h-11 items-center gap-2 justify-self-start rounded-md text-sm! font-semibold! text-blue-700 hover:bg-blue-50 aria-disabled:cursor-wait">
                  {loadingMore && <RefreshCw size={14} aria-hidden="true" className="motion-safe:animate-spin" />}
                  Weitere Hinweise laden
                  {loadingMore && <span role="status" className="sr-only">Weitere Hinweise werden geladen.</span>}
                </button>
              )}
            </div>
          )}
        </UiPanel>
      )}
    </div>
  );
}
