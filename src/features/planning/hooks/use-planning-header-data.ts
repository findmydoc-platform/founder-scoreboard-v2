"use client";

import { useEffect, useEffectEvent, useRef } from "react";
import type { PlanningState } from "../model/planning-state";

function loadMissingHeaderSlots(planningState: PlanningState) {
  if (document.visibilityState !== "visible") return;
  const { slots } = planningState.header();
  for (const key of ["quickLinks", "calendarEvents"] as const) {
    if (slots[key].readStatus === "not-loaded" || slots[key].readStatus === "stale") void planningState.refreshHeader([key]);
  }
}

export function usePlanningHeaderData({ planningState, enabled, notificationsWorkspace = false, previewOpen = false }: { planningState: PlanningState; enabled: boolean; notificationsWorkspace?: boolean; previewOpen?: boolean }) {
  const { slots, data } = planningState.header();
  const countMissing = planningState.notificationCount().readStatus === "not-loaded";
  const inboxMissing = notificationsWorkspace && planningState.notifications().readStatus === "not-loaded";
  useEffect(() => {
    if (enabled) loadMissingHeaderSlots(planningState);
  }, [enabled, planningState, slots.quickLinks.readStatus, slots.calendarEvents.readStatus]);

  // Session replacement can clear the same owner without remounting this header.
  useEffect(() => {
    if (!enabled || document.visibilityState !== "visible") return;
    if (countMissing) void planningState.refreshNotificationCount();
    if (inboxMissing) void planningState.refreshNotifications();
  }, [planningState, enabled, countMissing, inboxMissing]);

  useEffect(() => {
    if (!enabled) return;
    planningState.setNotificationPreviewActive(previewOpen);
    if (previewOpen && document.visibilityState === "visible" && ["not-loaded", "stale"].includes(planningState.header().slots.notifications.readStatus)) {
      void planningState.refreshHeader(["notifications"]);
    }
    return () => planningState.setNotificationPreviewActive(false);
  }, [planningState, enabled, previewOpen]);

  const checkVisibleScopes = useEffectEvent((signal: AbortSignal) => {
    void planningState.checkNotificationSource({ inbox: notificationsWorkspace, preview: previewOpen }, signal);
  });
  const previousVisit = useRef<{ owner: PlanningState; inbox: boolean } | undefined>(undefined);
  useEffect(() => {
    if (!enabled) { previousVisit.current = undefined; return; }
    const newOwner = previousVisit.current?.owner !== planningState;
    const enteringInbox = notificationsWorkspace && (newOwner || !previousVisit.current?.inbox);
    previousVisit.current = { owner: planningState, inbox: notificationsWorkspace };
    planningState.setNotificationHeaderActive(document.visibilityState === "visible");
    planningState.setNotificationInboxActive(notificationsWorkspace);
    const count = planningState.notificationCount();
    if ((newOwner || enteringInbox) && count.readStatus === "stale" && document.visibilityState === "visible") void planningState.refreshNotificationCount();
    if (enteringInbox && planningState.notifications().readStatus === "stale" && document.visibilityState === "visible") void planningState.refreshNotifications();
    let controller: AbortController | undefined;
    let interval: number | undefined;
    const refresh = () => {
      if (document.visibilityState === "visible" && controller) checkVisibleScopes(controller.signal);
    };
    const stop = () => {
      planningState.setNotificationHeaderActive(false);
      controller?.abort();
      controller = undefined;
      if (interval !== undefined) window.clearInterval(interval);
      interval = undefined;
    };
    const visible = () => {
      if (document.visibilityState !== "visible") { stop(); return; }
      planningState.setNotificationHeaderActive(true);
      loadMissingHeaderSlots(planningState);
      controller ||= new AbortController();
      interval ??= window.setInterval(refresh, 60_000);
      refresh();
    };
    if (document.visibilityState === "visible") {
      controller = new AbortController();
      interval = window.setInterval(refresh, 60_000);
      // A return with usable Inbox content confirms its source, while cold entry uses its pending reads.
      if (enteringInbox && planningState.notifications().readStatus === "current") refresh();
    }
    document.addEventListener("visibilitychange", visible);
    window.addEventListener("online", visible);
    return () => {
      planningState.setNotificationInboxActive(false);
      stop();
      document.removeEventListener("visibilitychange", visible);
      window.removeEventListener("online", visible);
    };
  }, [planningState, enabled, notificationsWorkspace]);
  return data;
}
