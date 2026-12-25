import { isDeliveryStatus } from "@/lib/status";
import type { PlanningFilterPreferences, TaskStatus } from "@/lib/types";

export const DEFAULT_PLANNING_FILTERS: PlanningFilterPreferences = {
  query: "", assignee: "Alle", status: "Alle", priority: "Alle", initiativeId: "Alle", quick: [],
  workstream: "Alle", risk: "Alle", targetFrom: "", targetTo: "",
};
export type PlanningBoardQuery = Readonly<{
  view: "board";
  level: "deliverable";
  parentId: "all";
  filters: PlanningFilterPreferences;
  ordering: "priority-order-id-and-completion-desc-order-id";
}>;
export type PlanningBoardQueryInput = Partial<Omit<PlanningBoardQuery, "filters" | "ordering">> & {
  filters?: Partial<PlanningFilterPreferences>;
  limit?: number;
  continuation?: string;
  column?: TaskStatus;
};
export type PlanningBoardColumn = Readonly<{ total: number | null; loaded: number; availability?: "ready" | "not-loaded"; completeness: "complete" | "partial"; continuation: string | null }>;
export type PlanningBoardResult = Readonly<{
  query: PlanningBoardQuery;
  column?: TaskStatus;
  delivery?: Readonly<{ id: string; columns: readonly TaskStatus[] }>;
  summaryRequests?: readonly import("./planning-board-summaries").PlanningBoardSummaryRequest[];
  queryKey: string;
  revision: string;
  observedAt: string;
  validUntil?: string | null;
  cardIds: readonly string[];
  workstreams?: readonly string[];
  initiativeOptions?: readonly Pick<import("@/lib/types").Task, "id" | "title">[];
  levelTotals?: { deliverable: number };
  attentionById?: Record<string, import("@/features/tasks/model/task-attention-signals").TaskAttentionSignal[] | null>;
  childProgressById: Record<string, { completed: number; total: number; unfinished: number; percentage: number } | null>;
  columns: Record<TaskStatus, PlanningBoardColumn>;
  metrics: { total: number; open: number; blocked: number | null; done: number };
  viewerOpenSubIssueIdsByDeliverableId: Record<string, string[]>;
  workspaceRevision: { activeTaskCount: number; latestUpdatedAt: string };
}>;

export const boardQuickFilters = ["mine", "open", "critical", "blocked", "high"] as const;
export const boardRisks = ["Alle", "critical", "blocked", "github"] as const;

export function normalizePlanningFilters(value?: unknown): PlanningFilterPreferences {
  const candidate = value && typeof value === "object" ? value as Record<string, unknown> : {};
  const filters = { ...DEFAULT_PLANNING_FILTERS };
  for (const key of Object.keys(filters) as (keyof PlanningFilterPreferences)[]) {
    if (key === "quick") continue;
    const field = candidate[key];
    if (typeof field === "string") filters[key] = field.slice(0, key === "query" ? 2048 : 512);
  }
  if (filters.status !== "Alle" && !isDeliveryStatus(filters.status)) filters.status = "Alle";
  if (!boardRisks.some(risk => risk === filters.risk)) filters.risk = "Alle";
  for (const key of ["targetFrom", "targetTo"] as const) {
    const field = filters[key];
    const parsed = new Date(`${field}T00:00:00Z`);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(field) || Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== field) filters[key] = "";
  }
  const quick = typeof candidate.quick === "string" ? [candidate.quick] : candidate.quick;
  filters.quick = Array.isArray(quick) ? [...new Set(quick.filter(field => boardQuickFilters.some(option => field === option)))].sort() : [];
  return filters;
}

export function normalizePlanningBoardQuery(input: PlanningBoardQueryInput = {}): PlanningBoardQuery {
  const filters = normalizePlanningFilters(input.filters);
  filters.query = filters.query.trim().toLocaleLowerCase("de");
  return { view: "board", level: "deliverable", parentId: "all", filters, ordering: "priority-order-id-and-completion-desc-order-id" };
}

export function planningBoardQueryKey(query: PlanningBoardQueryInput = {}) {
  return JSON.stringify(normalizePlanningBoardQuery(query));
}

export function planningBoardQueryFromSearchParams(params: URLSearchParams): PlanningBoardQueryInput {
  const filters: Record<string, unknown> = {};
  for (const key of Object.keys(DEFAULT_PLANNING_FILTERS)) {
    if (params.has(`tasks.${key}`)) filters[key] = key === "quick" ? params.getAll(`tasks.${key}`) : params.get(`tasks.${key}`);
  }
  return {
    ...(Object.keys(filters).length ? { filters: filters as Partial<PlanningFilterPreferences> } : {}),
  };
}
