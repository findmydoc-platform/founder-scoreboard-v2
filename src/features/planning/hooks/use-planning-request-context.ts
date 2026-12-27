import { useEffect, useMemo, useState } from "react";
import { createBrowserApiClient } from "@/lib/browser-api-client";
import { isLocalLoginSimulationEnabled } from "@/lib/local-development-auth";
import type { Profile } from "@/lib/types";

const devProfileStateKey = "fmd-planning-dev-profile-v1";

type UsePlanningRequestContextOptions = {
  source: "supabase";
  profiles: Profile[];
  currentProfileId?: string;
};

export function usePlanningRequestContext({ source, profiles, currentProfileId = "" }: UsePlanningRequestContextOptions) {
  const [devProfileId, setDevProfileId] = useState("");
  const actualProfile = currentProfileId ? profiles.find(profile => profile.id === currentProfileId) || null : null;
  const devRoleSwitchAvailable = source === "supabase"
    && isLocalLoginSimulationEnabled()
    && (actualProfile?.platformRole === "ceo" || actualProfile?.platformRole === "deputy");
  const devProfile = devRoleSwitchAvailable && devProfileId ? profiles.find((profile) => profile.id === devProfileId) || null : null;
  const currentProfile = devProfile || actualProfile;

  useEffect(() => {
    const storedDevProfile = window.localStorage.getItem(devProfileStateKey) || "";
    if (storedDevProfile) window.queueMicrotask(() => setDevProfileId(storedDevProfile));
  }, []);

  useEffect(() => {
    if (!devRoleSwitchAvailable && devProfileId) {
      window.queueMicrotask(() => setDevProfileId(""));
      window.localStorage.removeItem(devProfileStateKey);
      return;
    }
    if (!devRoleSwitchAvailable) return;
    if (devProfileId) window.localStorage.setItem(devProfileStateKey, devProfileId);
    else window.localStorage.removeItem(devProfileStateKey);
  }, [devProfileId, devRoleSwitchAvailable]);

  const apiClient = useMemo(() => createBrowserApiClient({
    devProfileId,
    devProfileOverrideEnabled: devRoleSwitchAvailable,
  }), [devProfileId, devRoleSwitchAvailable]);

  return {
    actualProfile,
    currentProfile,
    devProfileId,
    setDevProfileId,
    devRoleSwitchAvailable,
    apiClient,
  };
}
