"use client";

import { useState } from "react";
import type { Profile } from "@/lib/types";

export function useTeamProfileDialog(profiles: Profile[]) {
  const [opening, setOpening] = useState<{ id: string } | null>(null);
  const editingProfile = profiles.find(profile => profile.id === opening?.id) || null;

  return {
    closeProfileDialog: () => setOpening(current => current === opening ? null : current),
    editingProfile,
    openProfileDialog: (id: string) => setOpening({ id }),
  };
}
