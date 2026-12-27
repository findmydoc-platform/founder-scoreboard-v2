import type { Task } from "@/lib/types";

export type PlanningLevel = Extract<Task["taskType"], "epic" | "initiative" | "deliverable">;

export const planningLevels: Array<{ value: PlanningLevel; label: string }> = [
  { value: "epic", label: "Epics" },
  { value: "initiative", label: "Initiativen" },
  { value: "deliverable", label: "Deliverables" },
];
