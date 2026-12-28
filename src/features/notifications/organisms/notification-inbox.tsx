"use client";

import { Bell, LoaderCircle, RefreshCw, X } from "lucide-react";
import Link from "next/link";
import { useEffect, useRef, type ReactNode } from "react";
import { useModalDialog } from "@/shared/hooks/use-modal-dialog";
import { NotificationDismissButton } from "../molecules/notification-dismiss-button";
import { NotificationListSkeleton } from "../molecules/notification-list-skeleton";
import { notificationBadgeTone, notificationTypeLabel } from "@/features/notifications/model/notification-display";
import { isVisibleNotification } from "@/lib/notification-catalog";
import { notificationTarget } from "@/features/notifications/model/notification-target";
import { formatDate } from "@/lib/display";
import type { HeaderDataSlot, HeaderNotification, HeaderNotificationsData } from "@/lib/types";
import { UiBadge, UiEmptyState } from "@/shared/atoms/ui-primitives";

export function NotificationInbox({
  notifications,
  feedback,
  operations = [],
  count,
  open,
  onToggle,
  onOpen,
  onOpenCenter,
  onDismiss,
  onRetryCount,
  onRetryPreview,
}: {
  feedback?: ReactNode;
  operations?: readonly import("@/features/planning/model/planning-notifications-state").NotificationOperationView[];
  notifications: HeaderDataSlot<HeaderNotificationsData>;
  count?: HeaderDataSlot<number | null>;
  open: boolean;
  onToggle: () => void;
  onOpen?: (event: HeaderNotification) => void;
  onOpenCenter?: () => void;
  onDismiss?: (eventId: number) => void;
  onRetryCount?: () => void;
  onRetryPreview?: () => void;
}) {
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const dialogRef = useModalDialog<HTMLElement>({ open, onClose: onToggle, manageEnvironment: false, restoreFocusRef: triggerRef });
  const countSlot = count ?? { ...notifications, data: notifications.data.unreadCount };
  const unreadCount = countSlot.state === "ready" ? countSlot.data : null;
  const countStale = countSlot.freshness === "stale";
  const items = notifications.data.items.filter(event => isVisibleNotification(event.type, event.entityType));
  const previewError = notifications.error || (notifications.state === "error" ? "Benachrichtigungen konnten nicht geladen werden." : null);
  const loading = open && (notifications.state === "idle" || notifications.state === "loading");
  const emptyPreview = !items.length && !previewError && !operations.some(operation => operation.eventId && operation.phase === "unconfirmed");
  const checkingPreview = emptyPreview && !loading && notifications.freshness === "stale";

  function dismiss(id: number) {
    // Reserve the actual final row, including wrapped text, until this dialog closes.
    const dialog = dialogRef.current;
    if (items.length === 1 && dialog) {
      const row = dialog.querySelector("article");
      if (row) dialog.style.setProperty("--preview-row-height", `${row.getBoundingClientRect().height}px`);
    }
    onDismiss?.(id);
  }

  useEffect(() => {
    if (!open) return;

    const closeOnOutside = (event: PointerEvent) => {
      const target = event.target as Node;
      if (!rootRef.current?.contains(target)) onToggle();
    };

    window.addEventListener("pointerdown", closeOnOutside);
    return () => {
      window.removeEventListener("pointerdown", closeOnOutside);
    };
  }, [open, onToggle]);

  return (
    <div ref={rootRef} className="relative">
      <button
        ref={triggerRef}
        type="button"
        onClick={onToggle}
        aria-expanded={open}
        aria-haspopup="dialog"
        aria-busy={loading}
        className="relative grid size-11 place-items-center sm:size-9 pointer-coarse:size-11 rounded-md border border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
        aria-label={loading ? "Benachrichtigungen werden geladen" : "Benachrichtigungen"}
      >
        {loading ? <LoaderCircle size={16} className="motion-safe:animate-spin" /> : <Bell size={16} />}
        {unreadCount !== null && unreadCount > 0 && (
          <span className="absolute -right-1 -top-1 grid min-h-5 min-w-5 place-items-center rounded-full bg-blue-600 px-1 text-[11px] font-semibold text-white">
            {countStale ? "…" : unreadCount > 9 ? "9+" : unreadCount}
          </span>
        )}
        {count && unreadCount === null ? <span aria-hidden="true" className="absolute -right-1 -top-1 grid min-h-5 min-w-5 place-items-center rounded-full bg-slate-500 px-1 text-[11px] font-semibold text-white">…</span> : null}
      </button>

      {open && (
        <section ref={dialogRef} tabIndex={-1} role="dialog" aria-label="Benachrichtigungen" className="fixed inset-x-4 top-16 z-50 flex max-h-[calc(100dvh-5rem)] flex-col overflow-y-auto overscroll-contain rounded-lg border border-slate-200 bg-white shadow-xl sm:absolute sm:inset-x-auto sm:right-0 sm:top-[calc(100%+0.5rem)] sm:max-h-[calc(100dvh-6rem)] sm:w-[min(92vw,380px)]">
          <div className="shrink-0 border-b border-slate-100 px-3 py-2">
            <div className="flex min-h-11 items-center gap-1 sm:gap-2">
              <h2 className="text-sm font-semibold text-slate-950">Hinweise</h2>
              {countSlot.state === "idle" || countSlot.state === "loading" || (countSlot.state === "ready" && countStale) ? (
                <span aria-live="polite" className="inline-flex text-slate-600">
                  {!checkingPreview && <LoaderCircle size={14} aria-hidden="true" className="motion-safe:animate-spin" />}
                  <span className="sr-only">{countStale ? "Stand wird geprüft" : "Ungelesene Anzahl wird geladen."}</span>
                </span>
              ) : countSlot.state === "error" && onRetryCount ? (
                <button
                  type="button" aria-label="Ungelesene Anzahl erneut laden" title="Ungelesene Anzahl erneut laden"
                  className="grid size-11 shrink-0 place-items-center rounded-md text-amber-800 hover:bg-amber-50 focus-visible:ring-2 focus-visible:ring-blue-500 sm:size-7"
                  onClick={() => { closeRef.current?.focus({ preventScroll: true }); onRetryCount(); }}
                >
                  <RefreshCw size={15} aria-hidden="true" />
                </button>
              ) : unreadCount !== null ? <UiBadge tone="slate" bordered={false}>{unreadCount}</UiBadge> : null}
              <Link
                href="/notifications"
                className="ml-auto inline-flex min-h-11 items-center rounded-md px-1 text-xs font-semibold text-blue-700 hover:bg-blue-50 focus-visible:ring-2 focus-visible:ring-blue-500"
                onClick={click => {
                  if (onOpenCenter && !click.defaultPrevented && click.button === 0 && !click.metaKey && !click.ctrlKey && !click.shiftKey && !click.altKey) {
                    click.preventDefault();
                    onOpenCenter();
                  } else onToggle();
                }}
              >
                Zum Center
              </Link>
              <button ref={closeRef} type="button" aria-label="Vorschau schließen" onClick={onToggle} className="grid size-11 place-items-center rounded-md text-slate-600 hover:bg-slate-100 focus-visible:ring-2 focus-visible:ring-blue-500">
                <X size={16} aria-hidden="true" />
              </button>
            </div>
            <p className="min-h-9 pb-1 text-xs leading-4 text-slate-600 sm:min-h-5">
              {countSlot.state === "error" ? "Ungelesene Anzahl nicht verfügbar." : "Gesehene Hinweise bleiben im Center offen."}
            </p>
          </div>
          <div className="min-h-20 max-h-[420px] overflow-y-auto overscroll-contain p-2 [overflow-wrap:anywhere]">
            {feedback}
            {previewError && (
              <div className="grid gap-1 p-2 text-xs text-slate-600">
                <span role="alert">{previewError}</span>
                {onRetryPreview && <button type="button" onClick={() => { closeRef.current?.focus({ preventScroll: true }); onRetryPreview(); }} className="min-h-11 text-left font-semibold text-blue-700">Benachrichtigungen erneut laden</button>}
              </div>
            )}
            {emptyPreview && (loading
              ? <NotificationListSkeleton preview />
              : <UiEmptyState role="status" className="min-h-[var(--preview-row-height,5.5rem)] px-4">
                {checkingPreview
                  ? <><LoaderCircle size={18} aria-hidden="true" className="motion-safe:animate-spin" /><span className="sr-only">Vorschau wird aktualisiert.</span></>
                  : "Keine neuen Hinweise."}
              </UiEmptyState>)}
            {items.map((event) => {
              const rejection = operations.find(operation => operation.eventId === event.id && operation.phase === "rejected");
              const content = (
                <>
                  <UiBadge tone={notificationBadgeTone(event.type)} size="xs" className="text-[11px]">
                    {notificationTypeLabel(event.type)}
                  </UiBadge>
                  <span className="mt-1.5 line-clamp-2 text-sm font-semibold text-slate-950">{event.title}</span>
                  {event.body && <span className="mt-1 block line-clamp-2 text-xs leading-5 text-slate-600">{event.body}</span>}
                  <span className="mt-1 block text-xs text-slate-600">{formatDate(event.createdAt)}</span>
                </>
              );

              return (
                <article key={event.id} className="group rounded-md border border-transparent p-2 hover:border-slate-100 hover:bg-slate-50">
                  <div className="flex items-start justify-between gap-2">
                    <Link
                      href={notificationTarget(event).href}
                      onClick={click => {
                        if (!onOpen || click.defaultPrevented || click.button !== 0 || click.metaKey || click.ctrlKey || click.shiftKey || click.altKey) return;
                        click.preventDefault();
                        onOpen(event);
                      }}
                      className="block min-h-11 min-w-0 flex-1 cursor-pointer text-left hover:no-underline focus-visible:rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 sm:min-h-0"
                    >
                      {content}
                    </Link>
                    {onDismiss && <NotificationDismissButton preview focusFallback={closeRef} onDismiss={() => dismiss(event.id)} />}
                  </div>
                  {rejection && <p role="status" className="mt-1 text-sm text-amber-900">{rejection.error}</p>}
                </article>
              );
            })}
          </div>
        </section>
      )}
    </div>
  );
}
