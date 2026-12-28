"use client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { PlanningState } from "@/features/planning/model/planning-state";
import { currentIsoDate } from "@/lib/planning-schedule";
import { normalizeBacklogSelection, type BacklogSelection, type BacklogSelectionQuery, type BacklogOrphanSection } from "../model/backlog-selection";
import type { BacklogTableFilters } from "../model/backlog-view-model";

type PageRequest = { selection: BacklogSelection; status: "loading" | "unavailable" };

function useBacklogOrphanSection(planningState: PlanningState, section: BacklogOrphanSection, active: boolean, awaitingAdmission: boolean) {
  const query = useMemo(() => active ? normalizeBacklogSelection({ view: "backlog", section, filters: { level: "epic" }, limit: 20 }) : null, [active, section]);
  const lease = useRef<AbortController | null>(null);
  const [page, setPage] = useState<PageRequest | null>(null);
  const shared = planningState.backlog(), readStatus = shared.orphanReadStatus[section];
  const selection = shared.model.orphanSelections?.[section];
  if (page && page.selection !== selection) setPage(null);
  const request = useCallback((previous?: BacklogSelection, refresh = false) => {
    if (!query) return;
    const current = planningState.backlog();
    if (!previous && !refresh && current.orphanReadStatus[section] === "loading") return;
    const continuation = previous?.continuation;
    lease.current?.abort(); const controller = new AbortController(); lease.current = controller;
    void planningState.loadBacklogSelection({ ...query, ...(continuation ? { continuation } : {}) }, { immediate: true, append: !!continuation, refresh, signal: controller.signal })
      .then(ok => { if (previous && !controller.signal.aborted) setPage(ok ? null : { selection: previous, status: "unavailable" }); });
  }, [planningState, query, section]);
  function loadMore() {
    const previous = planningState.backlog().model.orphanSelections?.[section];
    if (!query || !previous?.continuation || page?.status === "loading") return;
    setPage({ selection: previous, status: "loading" });
    request(previous);
  }
  useEffect(() => { request(); }, [request, awaitingAdmission]);
  useEffect(() => () => { lease.current?.abort(); }, [query]);
  useEffect(() => {
    if (!query || readStatus !== "stale") return;
    const timer = setTimeout(() => request(undefined, true), 500);
    return () => clearTimeout(timer);
  }, [query, readStatus, request, shared.invalidationEpoch]);
  return { readStatus, selection, progress: shared.model.controls?.orphanProgress?.[section], pageStatus: page?.status ?? "idle" as const,
    reload: () => request(undefined, true), loadMore };
}

export function useBacklogModel(planningState: PlanningState, filters: BacklogTableFilters) {
  const shared = planningState.backlog(), previous = useRef<BacklogSelectionQuery | null>(null);
  const awaitingAdmission = shared.readStatus === "not-loaded";
  const forbidden = shared.readStatus === "forbidden";
  const orphanInitiatives = useBacklogOrphanSection(planningState, "orphanInitiatives", filters.level === "epic", awaitingAdmission);
  const orphanDeliverables = useBacklogOrphanSection(planningState, "orphanDeliverables", filters.level === "epic", awaitingAdmission);
  const query = useMemo(() => normalizeBacklogSelection({ view: "backlog", filters, limit: 20 }), [filters]);
  const pending = useRef<{ key: string; controller: AbortController; timer?: ReturnType<typeof setTimeout>; start(): void } | null>(null);
  const controlsController = useRef<AbortController | null>(null);
  const day = currentIsoDate();
  const [pageRequest, setPageRequest] = useState<PageRequest | null>(null);
  const pageController = useRef<AbortController | null>(null);
  const queryKey = JSON.stringify(query);
  if (pageRequest && pageRequest.selection !== shared.model.selection) setPageRequest(null);
  const pageStatus = pageRequest?.status ?? "idle";
  const loadMore = useCallback(() => {
    const selection = planningState.backlog().model.selection;
    if (!query || !selection?.continuation || pageController.current) return;
    const controller = new AbortController(); pageController.current = controller;
    setPageRequest({ selection, status: "loading" });
    void planningState.loadBacklogSelection({ ...query, continuation: selection.continuation }, { immediate: true, append: true, signal: controller.signal })
      .then(ok => { if (!controller.signal.aborted) setPageRequest(ok ? null : { selection, status: "unavailable" }); })
      .finally(() => { if (pageController.current === controller) pageController.current = null; });
  }, [planningState, query]);
  useEffect(() => () => { pageController.current?.abort(); pageController.current = null; }, [queryKey]);
  const request = useCallback((next: BacklogSelectionQuery, delayed: boolean) => {
    const key = JSON.stringify(next), existing = pending.current;
    if (existing?.key === key && !existing.controller.signal.aborted && ["current", "loading"].includes(planningState.backlog().readStatus)) { if (!delayed && existing.timer) { clearTimeout(existing.timer); existing.timer = undefined; existing.start(); } return; }
    if (existing) { clearTimeout(existing.timer); existing.controller.abort(); }
    const controller = new AbortController();
    const entry = { key, controller, timer: undefined as ReturnType<typeof setTimeout> | undefined, start: () => { void planningState.loadBacklogSelection(next, { immediate: true, signal: controller.signal }); } };
    pending.current = entry;
    if (delayed) entry.timer = setTimeout(() => { entry.timer = undefined; entry.start(); }, 250); else entry.start();
  }, [planningState]);
  useEffect(() => {
    if (!query) return;
    const old = previous.current;
    const typing = Boolean(old && old.filters.query !== query.filters.query && JSON.stringify({ ...old.filters, query: "" }) === JSON.stringify({ ...query.filters, query: "" }));
    previous.current = query;
    request(query, typing);
  }, [query, request, awaitingAdmission]);
  const loadControls = useCallback(() => {
    if (planningState.backlog().supportReadStatus.controls === "loading") return;
    controlsController.current?.abort();
    const controller = new AbortController(); controlsController.current = controller;
    void planningState.loadBacklogSupport({ view: "backlog-support", area: "controls", day }, { signal: controller.signal });
  }, [planningState, day]);
  useEffect(() => {
    if (forbidden || !["not-loaded", "stale", "forbidden"].includes(shared.supportReadStatus.controls)) return;
    if (shared.supportReadStatus.controls === "stale") {
      const timer = setTimeout(() => loadControls(), 500); return () => clearTimeout(timer);
    }
    loadControls();
  }, [shared.supportReadStatus.controls, shared.invalidationEpoch, loadControls, awaitingAdmission, forbidden]);
  useEffect(() => () => {
    pending.current?.controller.abort();
    clearTimeout(pending.current?.timer);
    controlsController.current?.abort();
  }, [planningState]);
  const reload = useCallback(() => { if (query) request(query, false); }, [query, request]);
  useEffect(() => {
    if (!query || shared.readStatus !== "stale") return;
    const timer = setTimeout(reload, 500);
    return () => clearTimeout(timer);
  }, [reload, query, shared.readStatus, shared.invalidationEpoch]);
  const commitSearch = useCallback((value: string) => {
    if (!query) return;
    const next = normalizeBacklogSelection({ ...query, filters: { ...query.filters, query: value } });
    if (next) request(next, false);
  }, [query, request]);
  return { ...shared, orphanGroups: filters.level === "epic" ? { orphanInitiatives, orphanDeliverables } : undefined, commitSearch, loadMore, pageStatus, reload, loadControls };
}
