import { isDeliveryStatus } from "@/lib/status";
import type { PlanningFilterPreferences, TaskStatus } from "@/lib/types";
import type { PlanningLevel } from "./planning-level";

export const DEFAULT_PLANNING_FILTERS: PlanningFilterPreferences = {
  query: "", assignee: "Alle", status: "Alle", priority: "Alle", review: "Alle", initiativeId: "Alle", quick: [],
  sprintId: "Alle", workstream: "Alle", risk: "Alle", targetFrom: "", targetTo: "", sort: "priority", direction: "asc",
};
export type PlanningBoardQuery = Readonly<{
  view: "board" | "table" | "complete";
  level: PlanningLevel;
  parentId: string;
  filters: PlanningFilterPreferences;
  ordering: "priority-order-id-and-completion-desc-order-id" | "table-sort-direction-order-priority-id";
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
  epicOptions?: readonly Pick<import("@/lib/types").Task, "id" | "title">[];
  levelTotals?: Record<PlanningLevel, number>;
  attentionById?: Record<string, import("@/features/tasks/model/task-attention-signals").TaskAttentionSignal[] | null>;
  childProgressById: Record<string, { completed: number; total: number; unfinished: number; percentage: number } | null>;
  columns: Record<TaskStatus, PlanningBoardColumn>;
  metrics: { total: number; open: number; blocked: number | null; done: number };
  viewerOpenSubIssueIdsByDeliverableId: Record<string, string[]>;
  workspaceRevision: { activeTaskCount: number; latestUpdatedAt: string };
}>;

export function normalizePlanningBoardQuery(input: PlanningBoardQueryInput = {}): PlanningBoardQuery {
  const candidate = input.filters || {};
  const filters = { ...DEFAULT_PLANNING_FILTERS };
  for (const key of Object.keys(filters) as (keyof PlanningFilterPreferences)[]) {
    if (key === "quick" || key === "direction") continue;
    const value = candidate[key];
    if (typeof value === "string") Object.assign(filters, { [key]: value.slice(0, key === "query" ? 2048 : 512) });
  }
  filters.query = filters.query.trim().toLocaleLowerCase("de");
  if (!["Alle", "requested", "changes_requested", "accepted", "partial", "not_requested"].includes(filters.review)) filters.review = "Alle";
  if (!["priority", "title", "status", "assignee", "sprint", "start", "fixedDate"].includes(filters.sort)) filters.sort = "priority";
  for (const key of ["targetFrom", "targetTo"] as const) {
    const value = filters[key];
    const parsed = new Date(`${value}T00:00:00Z`);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== value) filters[key] = "";
  }
  filters.quick = Array.isArray(candidate.quick) ? [...new Set(candidate.quick.filter(value => ["mine", "my-reviews", "open", "critical", "blocked", "week", "high", "evidence"].includes(value)))].sort() : [];
  filters.direction = candidate.direction === "desc" ? "desc" : "asc";
  const view = input.view === "complete" ? "complete" : input.view === "table" ? "table" : "board";
  if (view === "board" && input.level !== "epic" && input.level !== "initiative") {
    filters.review = "Alle";
    filters.sprintId = "Alle";
    if (filters.status !== "Alle" && !isDeliveryStatus(filters.status)) filters.status = "Alle";
    if (filters.risk === "evidence") filters.risk = "Alle";
    filters.quick = filters.quick.filter(value => value !== "my-reviews" && value !== "week" && value !== "evidence");
    filters.sort = "priority";
    filters.direction = "asc";
  }
  return { view, level: view !== "table" && (input.level === "epic" || input.level === "initiative") ? input.level : "deliverable", parentId: view !== "table" && typeof input.parentId === "string" ? input.parentId.slice(0, 512) : "all", filters, ordering: view === "table" ? "table-sort-direction-order-priority-id" : "priority-order-id-and-completion-desc-order-id" };
}
export function planningBoardQueryKey(query: PlanningBoardQueryInput = {}) {
  const normalized = normalizePlanningBoardQuery(query);
  // Complete views receive the whole authorized Planning collection and filter it locally.
  return JSON.stringify(normalized.view === "complete" ? { view: "complete" } : normalized);
}
export function planningBoardQueryFromSearchParams(params: URLSearchParams): PlanningBoardQueryInput {
  const filters: Record<string, unknown> = {};
  for (const key of Object.keys(DEFAULT_PLANNING_FILTERS)) {
    if (params.has(`tasks.${key}`)) filters[key] = key === "quick" ? params.getAll(`tasks.${key}`) : params.get(`tasks.${key}`);
  }
  return {
    ...(params.has("board.level") ? { level: params.get("board.level") as PlanningLevel } : {}),
    ...(params.has("board.parentId") ? { parentId: params.get("board.parentId")! } : {}),
    ...(Object.keys(filters).length ? { filters: filters as Partial<PlanningFilterPreferences> } : {}),
  };
}
