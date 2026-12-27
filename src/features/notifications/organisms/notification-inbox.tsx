"use client";

import { Bell, LoaderCircle, X } from "lucide-react";
import Link from "next/link";
import { useEffect, useRef } from "react";
import { useModalDialog } from "@/shared/hooks/use-modal-dialog";
import { notificationBadgeTone, notificationTypeLabel } from "@/features/notifications/model/notification-display";
import { isVisibleNotification } from "@/lib/notification-catalog";
import { notificationTarget } from "@/features/notifications/model/notification-target";
import { formatDate } from "@/lib/display";
import type { HeaderDataSlot, HeaderNotification, HeaderNotificationsData } from "@/lib/types";
import { UiBadge, UiEmptyState } from "@/shared/atoms/ui-primitives";

export function NotificationInbox({
  notifications,
  count,
  open,
  onToggle,
  onOpen,
  onOpenCenter,
  onDismiss,
  onRetryCount,
  onRetryPreview,
}: {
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
  const dialogRef = useModalDialog<HTMLElement>({ open, onClose: onToggle, manageEnvironment: false, restoreFocusRef: triggerRef });
  const countSlot = count ?? { ...notifications, data: notifications.data.unreadCount };
  const unreadCount = countSlot.state === "ready" ? countSlot.data : null;
  const countStale = countSlot.freshness === "stale";
  const items = notifications.data.items.filter(event => isVisibleNotification(event.type, event.entityType));
  const loading = (open && notifications.state === "idle") || notifications.state === "loading";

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
        className="relative grid h-9 w-9 place-items-center rounded-md border border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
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
        <section ref={dialogRef} tabIndex={-1} role="dialog" aria-label="Benachrichtigungen" className="fixed inset-x-4 top-20 z-50 max-h-[calc(100dvh-6rem)] overflow-hidden rounded-lg border border-slate-200 bg-white shadow-xl sm:absolute sm:inset-x-auto sm:right-0 sm:top-11 sm:w-[min(92vw,380px)]">
          <div className="flex items-center justify-between border-b border-slate-100 px-4 py-3">
            <div>
              <h2 className="text-sm font-semibold text-slate-950">Notifications</h2>
              <p className="mt-0.5 text-xs text-slate-500">Neue Hinweise. Gesehene bleiben im Notification Center offen.</p>
            </div>
            <div className="flex shrink-0 items-center gap-2">
              <Link
                href="/notifications"
                className="rounded-md px-2 py-1 text-xs font-semibold text-blue-700 hover:bg-blue-50"
                onClick={click => {
                  if (onOpenCenter && !click.defaultPrevented && click.button === 0 && !click.metaKey && !click.ctrlKey && !click.shiftKey && !click.altKey) {
                    click.preventDefault();
                    onOpenCenter();
                  } else onToggle();
                }}
              >
                Zum Center
              </Link>
              {countSlot.state === "error" ? (
                onRetryCount ? <button type="button" onClick={onRetryCount} className="rounded-md px-2 py-1 text-xs font-semibold text-blue-700">Ungelesene Anzahl erneut laden</button> : <span className="text-xs text-slate-600">Ungelesene Anzahl nicht verfügbar.</span>
              ) : countSlot.state === "idle" || countSlot.state === "loading" ? (
                <span role="status" className="text-xs text-slate-600">Ungelesene Anzahl wird geladen.</span>
              ) : unreadCount !== null ? <UiBadge tone="slate" bordered={false}>{countStale ? "Stand wird geprüft" : unreadCount}</UiBadge> : null}
            </div>
          </div>
          <div className="max-h-[calc(100dvh-12rem)] overflow-y-auto p-2 sm:max-h-[420px]">
            {notifications.error && onRetryPreview ? <div className="flex items-center justify-between gap-2 px-4 py-2 text-xs text-slate-600"><span>{notifications.error}</span><button type="button" onClick={onRetryPreview} className="min-h-11 font-semibold text-blue-700">Benachrichtigungen erneut laden</button></div> : null}
            {loading ? (
              <UiEmptyState className="px-4 py-8">
                Benachrichtigungen werden geladen.
              </UiEmptyState>
            ) : notifications.state === "error" ? (
              <UiEmptyState className="px-4 py-8">
                {notifications.error || "Benachrichtigungen konnten nicht geladen werden."}
              </UiEmptyState>
            ) : items.length ? items.map((event) => {
              const content = (
                <>
                  <UiBadge tone={notificationBadgeTone(event.type)} size="xs" className="text-[11px]">
                    {notificationTypeLabel(event.type)}
                  </UiBadge>
                  <span className="mt-1.5 block truncate text-sm font-semibold text-slate-950">{event.title}</span>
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
                    {onDismiss && (
                      <button
                        type="button"
                        onClick={() => onDismiss(event.id)}
                        className="grid h-7 w-7 shrink-0 place-items-center rounded-md text-slate-400 opacity-100 hover:bg-white hover:text-slate-700 sm:opacity-0 sm:group-hover:opacity-100"
                        aria-label="Notification schließen"
                      >
                        <X size={14} />
                      </button>
                    )}
                  </div>
                </article>
              );
            }) : (
              <UiEmptyState className="px-4 py-8">
                Keine neuen Hinweise.
              </UiEmptyState>
            )}
          </div>
        </section>
      )}
    </div>
  );
}
