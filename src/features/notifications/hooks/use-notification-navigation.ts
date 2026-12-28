"use client";

import { useLayoutEffect, useRef } from "react";
import { usePathname } from "next/navigation";
import type { PlanningNotificationsState } from "@/features/planning/model/planning-notifications-state";
import { navigateAfterNotificationStatusUpdate } from "../model/notification-navigation";

export function useNotificationNavigation(planningState: PlanningNotificationsState) {
  const pathname = usePathname();
  const visit = useRef<symbol | null>(null);
  useLayoutEffect(() => {
    visit.current = Symbol();
    return () => { visit.current = null; };
  }, [planningState, pathname]);

  return async (eventId: number, navigate: () => void) => {
    const origin = visit.current;
    if (!origin) return;
    const isCurrent = planningState.beginNotificationNavigation();
    await navigateAfterNotificationStatusUpdate(
      () => planningState.updateNotificationStatus(eventId, "seen"),
      navigate,
      () => visit.current === origin && isCurrent(),
    );
  };
}
