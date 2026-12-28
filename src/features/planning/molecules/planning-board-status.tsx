"use client";

import { useState } from "react";
import { RefreshCw } from "lucide-react";
import type { PlanningBoardView } from "../model/planning-state";

export function PlanningBoardStatus({ board, queryReady, onRetryBoard, onRetrySummaries }: {
  board?: PlanningBoardView;
  queryReady?: boolean;
  onRetryBoard: () => void;
  onRetrySummaries: () => Promise<boolean>;
}) {
  const result = board?.result;
  const summaryRequests = result?.summaryRequests;
  const [retryingSummaries, setRetryingSummaries] = useState(false);
  const summariesStale = board?.freshness === "stale";
  const summaryStatus = summaryRequests?.some(request => request.status === "unavailable") ? "unavailable"
    : summaryRequests?.some(request => request.status === "loading") ? "loading" : "current";
  const summaryLabel = summariesStale ? "Fortschritt und Signale veraltet."
    : summaryStatus === "loading" ? "Fortschritt und Signale werden geladen …"
    : summaryStatus === "unavailable" ? "Fortschritt und Signale unbekannt."
      : result?.cardIds.every(id => result.attentionById?.[id] != null)
        ? "Fortschritt und Signale aktuell." : "Kindfortschritt aktuell. Signale unbekannt.";

  if ((!board?.query && queryReady === false) || board?.readStatus === "forbidden") return null;
  if (board?.readStatus === "unavailable") {
    return (
      <div role="alert" className="flex min-w-0 items-center gap-2 text-xs text-amber-900">
        <span className="min-w-0 truncate">
          {queryReady === false ? "Suche fehlgeschlagen." : "Planung veraltet."}
          <span className="sr-only"> Die bisherigen Ergebnisse bleiben sichtbar.</span>
        </span>
        <button type="button" aria-controls="planning-results" aria-label={queryReady === false ? "Ansicht erneut laden" : "Planung erneut laden"}
          className="inline-flex min-h-7 shrink-0 items-center gap-1 rounded px-1 text-blue-700 focus-visible:ring-2 focus-visible:ring-blue-500"
          onClick={() => {
            document.getElementById("planning-results")?.focus({ preventScroll: true });
            onRetryBoard();
          }}>
          <RefreshCw size={14} aria-hidden="true" />
          Erneut laden
        </button>
      </div>
    );
  }
  return (
    <div className="flex min-w-0 items-center gap-2 text-xs text-slate-600">
      {queryReady === false ? (
        <span role="status" aria-label="Vorherige Suchergebnisse" className="flex min-w-0 items-center gap-2">
          <RefreshCw size={14} aria-hidden="true" className="shrink-0 motion-safe:animate-spin" />
          <span className="truncate" title={board?.query?.filters.query || "Ohne Suchtext"}>
            Vorherige Ergebnisse · {board?.query?.filters.query || "ohne Suchtext"}
          </span>
        </span>
      ) : board?.freshness === "stale" || board?.readStatus === "loading" ? (
        <span role="status" aria-label={board?.readStatus === "loading" ? "Planung wird aktualisiert" : "Planung veraltet"} className="inline-flex items-center gap-2">
          <RefreshCw size={14} aria-hidden="true" className={board?.readStatus === "loading" ? "motion-safe:animate-spin" : undefined} />
          {board?.readStatus === "loading" ? "Planung wird aktualisiert" : "Planung veraltet"}
        </span>
      ) : board?.readStatus === "current" && result?.metrics.total === 0 ? (
        <span role="status">Keine Aufgaben für diese Auswahl.</span>
      ) : null}
      {summaryRequests?.length ? (
        <span role="status" aria-label={summaryLabel} className={summaryStatus === "unavailable" && !summariesStale ? "min-w-0 truncate" : "sr-only"}>
          {summaryLabel}
        </span>
      ) : null}
      {!summariesStale && (summaryStatus === "unavailable" || retryingSummaries) ? (
        <button type="button" aria-label="Fortschritt und Signale erneut laden" aria-disabled={retryingSummaries}
          className="inline-flex min-h-7 shrink-0 items-center gap-1 rounded px-1 text-blue-700 focus-visible:ring-2 focus-visible:ring-blue-500"
          onClick={async () => {
            if (retryingSummaries) return;
            setRetryingSummaries(true);
            try { await onRetrySummaries(); }
            finally { setRetryingSummaries(false); }
          }}>
          <RefreshCw size={14} aria-hidden="true" className={retryingSummaries ? "motion-safe:animate-spin" : undefined} />
          Erneut laden
        </button>
      ) : null}
    </div>
  );
}
