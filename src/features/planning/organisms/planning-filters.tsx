"use client";

import { Search, X } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { CustomDatePicker } from "@/shared/atoms/custom-date-picker";
import { CustomSelect } from "@/shared/atoms/custom-select";
import { UiButton, UiTextInput } from "@/shared/atoms/ui-primitives";
import { useModalDialog } from "@/shared/hooks/use-modal-dialog";
import { initiativeOptionLabel } from "@/lib/display";
import { DELIVERY_STATUSES } from "@/lib/status";
import type { Profile, Task } from "@/lib/types";
import { FilterField, FilterToolbar, FilterToggleGroup, type ActiveFilter } from "@/shared/molecules/filter-toolbar";
import { DEFAULT_PLANNING_FILTERS, type PlanningFilters as PlanningFiltersValue } from "@/features/planning/hooks/use-planning-view-state";
import { quickFilters } from "@/features/planning/model/planning-app-model";
import { normalizePlanningFilters } from "@/features/planning/model/planning-board-query";
import type { TableUrlHistoryMode } from "@/shared/hooks/use-table-url-state";

function useCompactPlanningViewport() {
  const [compact, setCompact] = useState(false);

  useEffect(() => {
    const mediaQuery = window.matchMedia("(max-width: 1199px)");
    const update = () => setCompact(mediaQuery.matches);
    update();
    mediaQuery.addEventListener("change", update);
    return () => mediaQuery.removeEventListener("change", update);
  }, []);

  return compact;
}

type PlanningFiltersProps = {
  status?: ReactNode;
  scalarReadStatus?: import("../model/planning-state").PlanningReadStatus;
  filters: PlanningFiltersValue;
  profiles: readonly Pick<Profile, "id" | "name">[];
  initiatives: readonly Pick<Task, "id" | "title">[];
  workstreams: readonly string[];
  expanded: boolean;
  visibleCount: number | null;
  totalCount: number | null;
  onExpandedChange: (expanded: boolean) => void;
  onChange: (filters: PlanningFiltersValue, history?: TableUrlHistoryMode) => void;
  onSearchSubmit?: () => void;
};

export function PlanningFilters({
  status,
  scalarReadStatus,
  filters: requestedFilters,
  profiles,
  initiatives,
  workstreams,
  expanded,
  visibleCount,
  totalCount,
  onExpandedChange,
  onChange,
  onSearchSubmit,
}: PlanningFiltersProps) {
  const filters = normalizePlanningFilters(requestedFilters);
  const resultCounts = visibleCount !== null && totalCount !== null ? { visibleCount, totalCount } : undefined;
  const compactViewport = useCompactPlanningViewport();
  const mobileDialogRef = useModalDialog<HTMLDivElement>({
    open: expanded && compactViewport,
    onClose: () => onExpandedChange(false),
  });
  const toolbarRef = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const filterTrigger = () => toolbarRef.current?.querySelector<HTMLButtonElement>('[aria-controls="planning-filters"]');
  useEffect(() => {
    if (!expanded || compactViewport) return;
    const closeOutside = (event: Event) => {
      const target = event.target;
      if (!(target instanceof Element) || target.closest("[data-custom-control-popover]")) return;
      if (!panelRef.current?.contains(target) && !filterTrigger()?.contains(target)) onExpandedChange(false);
    };
    document.addEventListener("pointerdown", closeOutside);
    document.addEventListener("focusin", closeOutside);
    return () => {
      document.removeEventListener("pointerdown", closeOutside);
      document.removeEventListener("focusin", closeOutside);
    };
  }, [compactViewport, expanded, onExpandedChange]);

  const optionsCurrent = scalarReadStatus === undefined || scalarReadStatus === "current";
  const profileName = profiles.find((profile) => profile.id === filters.assignee)?.name || (optionsCurrent ? filters.assignee : "Kontext nicht aktuell");
  const selectedInitiative = initiatives.find((initiative) => initiative.id === filters.initiativeId);
  const initiativeUnavailable = optionsCurrent && filters.initiativeId !== "Alle" && !selectedInitiative;
  const initiativeName = selectedInitiative?.title || (optionsCurrent ? "nicht verfügbar" : "Kontext nicht aktuell");
  const activeFilters: ActiveFilter[] = [
    ...(filters.assignee !== "Alle" ? [{ id: "assignee", label: `Zuständig: ${profileName}`, onRemove: () => onChange({ ...filters, assignee: "Alle" }) }] : []),
    ...(filters.status !== "Alle" ? [{ id: "status", label: `Status: ${filters.status}`, onRemove: () => onChange({ ...filters, status: "Alle" }) }] : []),
    ...(filters.priority !== "Alle" ? [{ id: "priority", label: `Priorität: ${filters.priority}`, onRemove: () => onChange({ ...filters, priority: "Alle" }) }] : []),
    ...(filters.initiativeId !== "Alle" ? [{ id: "initiative", label: `Initiative: ${initiativeName}`, onRemove: () => onChange({ ...filters, initiativeId: "Alle" }) }] : []),
    ...(filters.workstream !== "Alle" ? [{ id: "workstream", label: `Bereich: ${filters.workstream}`, onRemove: () => onChange({ ...filters, workstream: "Alle" }) }] : []),
    ...(filters.risk !== "Alle" ? [{ id: "risk", label: `Risiko: ${filters.risk === "critical" ? "Kritisch" : filters.risk === "blocked" ? "Blockiert" : "GitHub fehlt"}`, onRemove: () => onChange({ ...filters, risk: "Alle" }) }] : []),
    ...(filters.targetFrom ? [{ id: "targetFrom", label: `Ziel ab: ${filters.targetFrom}`, onRemove: () => onChange({ ...filters, targetFrom: "" }) }] : []),
    ...(filters.targetTo ? [{ id: "targetTo", label: `Ziel bis: ${filters.targetTo}`, onRemove: () => onChange({ ...filters, targetTo: "" }) }] : []),
    ...filters.quick.map((quick) => ({
      id: `quick-${quick}`,
      label: quick === "mine" ? "Meine Aufgaben" : quickFilters.find((item) => item.id === quick)?.label || quick,
      onRemove: () => onChange({ ...filters, quick: filters.quick.filter((item) => item !== quick) }),
    })),
  ];
  const isDirty = JSON.stringify(filters) !== JSON.stringify(DEFAULT_PLANNING_FILTERS);
  const desktopFilters = activeFilters.filter(filter => filter.id !== "quick-mine");
  const parentContext = initiatives.length > 0 || initiativeUnavailable ? (
    <div data-tour-id="planning-kanban-parent-filter" className="min-w-0">
      <div className="grid min-w-0 gap-1.5">
        <span className="text-xs font-semibold text-slate-600 min-[1200px]:hidden">Initiative</span>
        <CustomSelect
          aria-label="Nach Initiative filtern"
          disabled={!optionsCurrent} focusableWhenDisabled
          value={initiativeUnavailable ? "" : filters.initiativeId}
          onChange={(initiativeId) => onChange({ ...filters, initiativeId })}
          options={[{ value: "Alle", label: "Alle Initiativen" }, ...initiatives.map(initiative => ({ value: initiative.id, label: initiativeOptionLabel(initiative) }))]}
          className="coarse-touch-target h-11 min-w-0 text-sm min-[1200px]:h-10"
        />
      </div>
    </div>
  ) : null;

  const resetFilters = () => onChange(DEFAULT_PLANNING_FILTERS);

  const advancedFilterControls = (
    <>
      <div className="grid gap-4 md:max-[1200px]:grid-cols-2 min-[1200px]:grid-cols-4">
        <FilterField label="Zuständig">
          <CustomSelect
            aria-label="Nach Zuständigkeit filtern"
            disabled={!optionsCurrent} focusableWhenDisabled
            value={filters.assignee}
            onChange={(assignee) => onChange({ ...filters, assignee })}
            className="coarse-touch-target h-11 text-sm min-[1200px]:h-10"
            options={[{ value: "Alle", label: "Alle Zuständigen" }, ...profiles.map((profile) => ({ value: profile.id, label: profile.name }))]}
          />
        </FilterField>
        <FilterField label="Status">
          <CustomSelect
            aria-label="Nach Status filtern"
            value={filters.status}
            onChange={(status) => onChange({ ...filters, status })}
            className="coarse-touch-target h-11 text-sm min-[1200px]:h-10"
            options={[{ value: "Alle", label: "Alle Status" }, ...DELIVERY_STATUSES.map((status) => ({ value: status, label: status }))]}
          />
        </FilterField>
        <FilterField label="Priorität">
          <CustomSelect
            aria-label="Nach Priorität filtern"
            value={filters.priority}
            onChange={(priority) => onChange({ ...filters, priority })}
            className="coarse-touch-target h-11 text-sm min-[1200px]:h-10"
            options={[{ value: "Alle", label: "Alle Prioritäten" }, ...["P0", "P1", "P2", "P3", "P4"].map((priority) => ({ value: priority, label: priority }))]}
          />
        </FilterField>
        <FilterField label="Bereich">
          <CustomSelect
            aria-label="Nach Bereich filtern"
            disabled={!optionsCurrent} focusableWhenDisabled
            value={filters.workstream}
            onChange={(workstream) => onChange({ ...filters, workstream })}
            className="coarse-touch-target h-11 text-sm min-[1200px]:h-10"
            options={[{ value: "Alle", label: "Alle Bereiche" }, ...workstreams.map((workstream) => ({ value: workstream, label: workstream }))]}
          />
        </FilterField>
        <FilterField label="Risiko">
          <CustomSelect
            aria-label="Nach Risiko filtern"
            value={filters.risk}
            onChange={(risk) => onChange({ ...filters, risk })}
            className="coarse-touch-target h-11 text-sm min-[1200px]:h-10"
            options={[
              { value: "Alle", label: "Alle Risiken" },
              { value: "critical", label: "Kritisch" },
              { value: "blocked", label: "Blockiert" },
              { value: "github", label: "GitHub fehlt" },
            ]}
          />
        </FilterField>
        <FilterField label="Zieltermin von">
          <CustomDatePicker
            aria-label="Nach Zieltermin ab filtern"
            value={filters.targetFrom}
            onChange={(targetFrom) => onChange({ ...filters, targetFrom })}
            className="coarse-touch-target h-11 min-[1200px]:h-10 [&>button]:text-sm!"
          />
        </FilterField>
        <FilterField label="Zieltermin bis">
          <CustomDatePicker
            aria-label="Nach Zieltermin bis filtern"
            value={filters.targetTo}
            onChange={(targetTo) => onChange({ ...filters, targetTo })}
            className="coarse-touch-target h-11 min-[1200px]:h-10 [&>button]:text-sm!"
          />
        </FilterField>
      </div>
      <div className="mt-4 grid gap-2">
        <div className="text-xs font-semibold text-slate-600">Schnellfilter kombinieren</div>
        <FilterToggleGroup
          label="Schnellfilter"
          values={filters.quick.filter((quick) => quick !== "mine")}
          options={quickFilters.map(({ id, label }) => ({ value: id, label }))}
          onChange={(quick) => onChange({ ...filters, quick: filters.quick.includes("mine") ? ["mine", ...quick] : quick })}
        />
      </div>
    </>
  );

  return (
    <div onKeyDown={event => {
      if (event.key === "Tab" && expanded && !compactViewport && !event.shiftKey && event.target === filterTrigger()) {
        event.preventDefault();
        panelRef.current?.querySelector<HTMLElement>("button:not(:disabled)")?.focus({ preventScroll: true });
      }
      if (event.key === "Escape" && expanded && !compactViewport && !event.defaultPrevented && !panelRef.current?.querySelector('[aria-expanded="true"]')) {
        event.preventDefault();
        onExpandedChange(false);
        filterTrigger()?.focus({ preventScroll: true });
      }
      if (event.key === "Enter" && !event.nativeEvent.isComposing && event.target instanceof HTMLInputElement && event.target.type === "search") {
        event.preventDefault();
        onSearchSubmit?.();
      }
    }}>
      <div ref={toolbarRef} className="relative mx-6 mt-4 hidden min-[1200px]:block">
        <FilterToolbar
          fixedControls
          panelId="planning-filters"
          searchLabel="Aufgaben durchsuchen"
          searchPlaceholder={parentContext ? "Aufgabe, Bereich oder GitHub-Referenz" : "Aufgabe, Bereich, Priorität oder GitHub-Referenz suchen"}
          query={filters.query}
          onQueryChange={(query) => onChange({ ...filters, query }, "replace")}
          expanded={expanded}
          onExpandedChange={onExpandedChange}
          activeFilters={[]}
          filterCount={desktopFilters.length}
          isDirty={isDirty}
          onReset={resetFilters}
          results={resultCounts ? [{ id: "tasks", ...resultCounts }] : []}
          contextControls={parentContext}
        />
        <div
          id="planning-filters"
          ref={panelRef}
          hidden={!expanded || compactViewport}
          className="absolute inset-x-0 top-full z-10 max-h-[max(12rem,calc(100dvh-21rem))] overflow-auto overscroll-contain rounded-lg border border-slate-200 bg-white p-4 shadow-xl"
        >
          {advancedFilterControls}
        </div>
      </div>
      <div className="mx-4 flex min-h-10 min-w-0 items-center justify-between gap-2 max-sm:min-h-11 lg:mx-6 pointer-coarse:min-h-11">
        {desktopFilters.length > 0 && (
          <div className="hidden min-w-0 gap-1 overflow-x-auto min-[1200px]:flex" aria-label="Aktive Filter">
            {desktopFilters.map(filter => (
              <button key={filter.id} type="button" aria-label={`${filter.label} entfernen`} onClick={() => {
                filterTrigger()?.focus({ preventScroll: true });
                filter.onRemove();
              }}
                className="inline-flex min-h-7 max-w-60 shrink-0 items-center gap-1 rounded-full border border-blue-200 bg-blue-50 px-2 text-xs! font-semibold! text-blue-700 hover:bg-blue-100 focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-inset">
                <span className="truncate">{filter.label}</span>
                <X size={13} aria-hidden="true" />
              </button>
            ))}
          </div>
        )}
        {status}
      </div>

      {expanded && compactViewport ? (
        <div
          ref={mobileDialogRef}
          id="planning-mobile-filter-sheet"
          className="fixed inset-0 z-[100] grid items-end min-[1200px]:hidden"
          role="dialog"
          aria-modal="true"
          aria-labelledby="planning-mobile-filter-title"
          tabIndex={-1}
        >
          <button
            type="button"
            tabIndex={-1}
            aria-hidden="true"
            onClick={() => onExpandedChange(false)}
            className="absolute inset-0 bg-slate-950/35 backdrop-blur-[1px]"
          />
          <div className="relative z-10 flex h-[min(88dvh,48rem)] min-h-0 w-full flex-col overflow-hidden rounded-t-2xl bg-white shadow-2xl">
            <div className="flex shrink-0 items-center justify-between gap-3 border-b border-slate-200 px-4 py-3">
              <div className="min-w-0">
                <h2 id="planning-mobile-filter-title" className="text-base font-semibold text-slate-950">Planung filtern</h2>
                {resultCounts ? <p className="text-xs text-slate-500" aria-live="polite">{resultCounts.visibleCount} von {resultCounts.totalCount} Ergebnissen</p> : null}
              </div>
              <button
                type="button"
                data-autofocus
                onClick={() => onExpandedChange(false)}
                className="grid h-11 w-11 shrink-0 place-items-center rounded-full text-slate-500 transition hover:bg-slate-100 hover:text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
                aria-label="Filter schließen"
              >
                <X size={20} aria-hidden="true" />
              </button>
            </div>

            <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-4">
              <div className="grid gap-4">
                <label className="relative min-w-0">
                  <span className="sr-only">Aufgaben durchsuchen</span>
                  <Search className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" size={16} aria-hidden="true" />
                  <UiTextInput
                    type="search"
                    value={filters.query}
                    onChange={(event) => onChange({ ...filters, query: event.target.value }, "replace")}
                    inputSize="lg"
                    inputPadding="md"
                    className="w-full pl-9 pr-12 [&::-webkit-search-cancel-button]:appearance-none"
                    placeholder="Aufgaben durchsuchen"
                    aria-label="Aufgaben durchsuchen"
                  />
                  {filters.query ? (
                    <button
                      type="button"
                      onClick={event => {
                        event.currentTarget.closest("label")?.control?.focus({ preventScroll: true });
                        onChange({ ...filters, query: "" }, "replace");
                      }}
                      className="absolute right-1 top-1/2 grid h-10 w-10 -translate-y-1/2 place-items-center rounded-md text-slate-400 hover:bg-slate-100 hover:text-slate-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
                      aria-label="Suche löschen"
                    >
                      <X size={16} aria-hidden="true" />
                    </button>
                  ) : null}
                </label>

                {parentContext}

                <div className="border-t border-slate-100 pt-4">
                  {advancedFilterControls}
                </div>

                {activeFilters.length > 0 ? (
                  <div className="flex flex-wrap gap-2" aria-label="Aktive Filter">
                    {activeFilters.map((filter) => (
                      <button
                        key={filter.id}
                        type="button"
                        onClick={() => {
                          mobileDialogRef.current?.querySelector<HTMLElement>("[data-autofocus]")?.focus({ preventScroll: true });
                          filter.onRemove();
                        }}
                        className="inline-flex min-h-11 max-w-full items-center gap-1.5 rounded-full border border-blue-200 bg-blue-50 px-3 text-xs font-semibold text-blue-700 hover:bg-blue-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
                        aria-label={`${filter.label} entfernen`}
                      >
                        <span className="truncate">{filter.label}</span>
                        <X size={13} aria-hidden="true" />
                      </button>
                    ))}
                  </div>
                ) : null}
              </div>
            </div>

            <div className="flex shrink-0 items-center gap-3 border-t border-slate-200 bg-white px-4 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
              <UiButton variant="ghost" size="lg" aria-disabled={!isDirty} onClick={() => { if (isDirty) resetFilters(); }}
                className="min-w-0 flex-1 px-2 text-sm! text-slate-600 aria-disabled:cursor-default aria-disabled:text-slate-400">
                Zurücksetzen
              </UiButton>
              <UiButton variant="primary" size="lg" onClick={() => onExpandedChange(false)} className="min-w-0 flex-1 px-2 text-sm!">
                {resultCounts ? `${resultCounts.visibleCount} anzeigen` : "Ergebnisse anzeigen"}
              </UiButton>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
