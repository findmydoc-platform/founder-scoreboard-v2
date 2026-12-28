"use client";
import { useEffect, useSyncExternalStore } from "react";
import type { PlanningState } from "@/features/planning/model/planning-state";
import { WorkspaceContentSkeleton } from "@/features/planning/templates/workspace-loading-shell";
import { DecisionLogOverview } from "./decision-log-overview";
import { ApplicationWorkspaceControls } from "@/features/application-shell/molecules/application-workspace-context";
export function PlanningDecisionLog({planningState}:{planningState:PlanningState}) {
  const view=useSyncExternalStore(planningState.subscribe,planningState.decisionLog,planningState.decisionLog);
  useEffect(() => {
    if (view.readStatus !== "not-loaded") return;
    // Let the parent apply the server result in the same commit before requesting a fallback.
    let active = true;
    queueMicrotask(() => {
      if (active && planningState.decisionLog().readStatus === "not-loaded") void planningState.loadDecisionLog();
    });
    return () => { active = false; };
  }, [planningState, view.readStatus]);
  const loading = view.readStatus === "not-loaded" || view.readStatus === "loading";
  return <div>
    <ApplicationWorkspaceControls><button type="button" className="min-h-11 rounded-md border border-slate-200 bg-white px-4 text-sm font-semibold text-slate-700" disabled={loading} onClick={() => { void planningState.loadDecisionLog(); }}>Decision Log aktualisieren</button></ApplicationWorkspaceControls>
    {loading && !view.result?.ok
      ? <div role="status" aria-busy="true" aria-label="Decision Log wird geladen"><WorkspaceContentSkeleton variant="decision-log" /></div>
      : view.result ? <DecisionLogOverview result={view.result} />
        : <p role="status">{view.readStatus === "forbidden" ? "Kein Zugriff auf das Decision Log." : "Decision Log nicht verfügbar."}</p>}
    {view.readStatus === "unavailable" && view.result?.ok ? <p role="status">Decision Log konnte nicht aktualisiert werden.</p> : null}
  </div>;
}
