import type { PlanningShellState } from "@/lib/types";

// Client-only composition state for the legacy shell. Never expose it from a server read interface.
export const emptyPlanningShellState: PlanningShellState = {
  project: {
    id: "findmydoc-founder-execution",
    name: "findmydoc Planning",
    range: "Geschützter Teamzugriff",
    githubProjectOwner: "findmydoc-platform",
    githubProjectNumber: 21,
  },
  profiles: [],
  tasks: [],
  taskComments: [],
  taskExternalComments: [],
  taskBlockers: [],
  taskRelations: [],
  taskActivity: [],
  taskFocusItems: [],
  notificationEvents: [],
  notificationDeliveries: [],
  notificationPreferences: [],
  profileUiPreferences: [],
  profileFeatureTourAcknowledgements: [],
  fmdTools: [],
  events: [],
  audit: [],
};
