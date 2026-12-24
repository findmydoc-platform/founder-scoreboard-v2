"use client";

import { useEffect, useMemo, useRef } from "react";
import type { PlanningShellState, PlanningFilterPreferences } from "@/lib/types";

type ProfileUiPreferenceSyncOptions = {
  currentProfileId: string;
  data: PlanningShellState;
  hasPlanningFilterUrlState: boolean;
  setFilters: (filters: PlanningFilterPreferences) => void;
};

export function useProfileUiPreferenceSync({
  currentProfileId,
  data,
  hasPlanningFilterUrlState,
  setFilters,
}: ProfileUiPreferenceSyncOptions) {
  const preference = useMemo(
    () => data.profileUiPreferences.find((item) => item.profileId === currentProfileId) || null,
    [currentProfileId, data.profileUiPreferences],
  );
  const hydratedProfileRef = useRef("");

  useEffect(() => {
    if (!currentProfileId || hydratedProfileRef.current === currentProfileId) return;
    hydratedProfileRef.current = currentProfileId;
    if (!preference) return;

    if (!hasPlanningFilterUrlState) {
      setFilters(preference.planningFilters);
    }
  }, [currentProfileId, hasPlanningFilterUrlState, preference, setFilters]);
}
