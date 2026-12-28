import { Plus, SlidersHorizontal, UserRound } from "lucide-react";
import type { PlanningAppController } from "@/features/planning/hooks/use-planning-app-controller";
import { DEFAULT_PLANNING_FILTERS, normalizePlanningFilters } from "@/features/planning/model/planning-board-query";

type PlanningContextControlsProps = Pick<PlanningAppController,
  "filters" | "filtersAvailable" | "headerActions" | "workspace" | "setFilters" | "setShowFilters" | "showFilters"
>;

export function PlanningContextControls({ filters: requestedFilters, filtersAvailable, headerActions, workspace, setFilters, setShowFilters, showFilters }: PlanningContextControlsProps) {
  const filters = normalizePlanningFilters(requestedFilters);
  const planningFiltersDirty = JSON.stringify(filters) !== JSON.stringify(DEFAULT_PLANNING_FILTERS);
  const mineActive = filters.quick.includes("mine");
  const actionButtons = headerActions.map((action) => (
    <button
      key={action.id}
      type="button"
      onClick={() => {
        if (!action.disabled) action.onClick();
      }}
      aria-disabled={action.disabled || undefined}
      title={action.disabledReason}
      aria-label={action.disabledReason ? `${action.label}. ${action.disabledReason}` : action.label}
      className={`coarse-touch-target inline-flex min-h-11 min-w-0 items-center justify-center gap-2 whitespace-nowrap rounded-md px-2 text-sm! font-medium! transition min-[1200px]:px-3 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 min-[1200px]:min-h-9 ${
        action.disabled
          ? "cursor-not-allowed border border-slate-200 bg-slate-100 text-slate-400"
          : action.variant === "primary"
          ? "border border-blue-600 bg-blue-600 text-white hover:bg-blue-700"
          : "border border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
      }`}
    >
      <Plus size={16} aria-hidden="true" />
      <span className="truncate">{action.label}</span>
    </button>
  ));
  return <>
      {filtersAvailable && (
        <div className="hidden gap-2 min-[1200px]:grid">
          <div className="grid gap-3 md:flex md:flex-wrap md:items-center md:justify-between">
            <div className="grid min-w-0 flex-1 gap-2">
              <div className="grid max-w-full grid-cols-[74px_minmax(0,1fr)] items-center gap-2" data-tour-id="planning-task-scope">
                <div className="text-xs font-semibold uppercase text-slate-500">Aufgaben</div>
                <div className="flex min-w-0 flex-nowrap gap-2 overflow-x-auto pb-1 [contain:inline-size] sm:flex-wrap sm:overflow-visible sm:pb-0 sm:[contain:none]">
                  {[
                    { id: "", label: "Alle" },
                    { id: "mine", label: "Meine" },
                  ].map((scope) => {
                    const active = scope.id ? filters.quick.includes(scope.id) : !filters.quick.includes("mine");
                    return (
                      <button
                        key={scope.label}
                        type="button"
                        onClick={() => setFilters({
                          ...filters,
                          assignee: "Alle",
                          quick: scope.id
                            ? Array.from(new Set([scope.id, ...filters.quick.filter((item) => item !== "mine")]))
                            : filters.quick.filter((item) => item !== "mine"),
                        })}
                        className={`inline-flex h-8 shrink-0 items-center border-b-2 px-1 text-sm font-semibold ${
                          active ? "border-blue-600 text-blue-700" : "border-transparent text-slate-500 hover:text-slate-800"
                        }`}
                        aria-pressed={active}
                      >
                        {scope.label}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
            <div className={`grid items-center gap-2 sm:flex sm:flex-wrap md:shrink-0 md:justify-end ${headerActions.length > 1 ? "grid-cols-2" : "grid-cols-[max-content]"}`}>
              {actionButtons}
            </div>
          </div>
        </div>
      )}
      {!filtersAvailable && headerActions.length > 0 && workspace !== "notifications" && (
        <div className="flex justify-end">
          <div className={`grid w-full gap-2 sm:flex sm:w-auto sm:flex-wrap ${headerActions.length > 1 ? "grid-cols-2" : "grid-cols-[max-content]"}`}>{actionButtons}</div>
        </div>
      )}
      {filtersAvailable ? (
        <div
          data-mobile-planning-toolbar
          className="min-w-0 min-[1200px]:hidden"
        >
          <div className="flex min-h-11 min-w-0 flex-wrap items-center gap-2">
            <button
              type="button"
              data-tour-id="planning-task-scope"
              aria-pressed={mineActive}
              onClick={() => setFilters({
                ...filters,
                assignee: "Alle",
                quick: mineActive
                  ? filters.quick.filter((item) => item !== "mine")
                  : Array.from(new Set(["mine", ...filters.quick])),
              })}
              className={`inline-flex h-11 w-24 shrink-0 items-center justify-center gap-2 rounded-md border px-3 text-sm! font-medium! transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 ${
                mineActive ? "border-blue-300 bg-blue-50 text-blue-700" : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
              }`}
            >
              <UserRound size={16} aria-hidden="true" />
              {mineActive ? "Meine" : "Alle"}
            </button>
            <button
              type="button"
              data-tour-id="planning-mobile-filter-trigger"
              onClick={() => setShowFilters(true)}
              aria-expanded={showFilters}
              aria-controls="planning-mobile-filter-sheet"
              className={`relative inline-flex h-11 w-22 shrink-0 items-center justify-center gap-2 rounded-md border px-3 text-sm! font-medium! transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 ${
                planningFiltersDirty ? "border-blue-300 bg-blue-50 text-blue-700" : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
              }`}
            >
              <SlidersHorizontal size={16} aria-hidden="true" />
              Filter
              {planningFiltersDirty ? <span className="absolute right-1 top-1 size-2 rounded-full bg-blue-600" aria-label="Filter aktiv" /> : null}
            </button>
            {actionButtons.length > 0 ? <div className="grid w-56 max-w-full shrink-0 items-center gap-2">{actionButtons}</div> : null}
          </div>
        </div>
      ) : null}
  </>;
}
