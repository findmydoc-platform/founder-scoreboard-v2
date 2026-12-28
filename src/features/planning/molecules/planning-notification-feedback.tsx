"use client";
import { usePlanningBusinessState } from "../hooks/use-planning-business-state";
export function PlanningNotificationFeedback({ inlineEvents = [] }: { inlineEvents?: readonly { id: number }[] }) {
  const state = usePlanningBusinessState();
  const operations = state?.notifications().operations.filter(operation =>
    operation.phase !== "saved" && !(operation.phase === "rejected" && inlineEvents.some(event => event.id === operation.eventId))
  ) || [];
  if (!operations.length) return null;
  return <div className="min-w-0 text-sm text-slate-700 [overflow-wrap:anywhere]" aria-live="polite">
    {operations.map(operation => <div key={operation.releaseVersion || operation.eventId} role="status" className={operation.phase === "saving" ? "sr-only" : "my-2 rounded-md border border-amber-200 bg-amber-50 p-3"}>
      <span className="block font-medium">{operation.action === "dismiss" ? "Schließen" : "Als gesehen markieren"}: {operation.releaseVersion || state?.notifications().events.find(event => event.id === operation.eventId)?.title || "Benachrichtigung"}</span>
      {operation.phase === "saving"
        ? operation.action === "dismiss" ? "Benachrichtigung wird geschlossen." : "Wird als gesehen markiert."
        : operation.phase === "unconfirmed"
          ? operation.action === "dismiss" ? "Ob die Benachrichtigung geschlossen wurde, ist noch unklar. Prüfe den aktuellen Stand." : "Ob die Benachrichtigung als gesehen markiert wurde, ist noch unklar. Prüfe den aktuellen Stand."
          : operation.error}
      {operation.phase === "unconfirmed" ? <button className="mt-1 block min-h-11 rounded px-2 py-1 font-semibold text-blue-700 focus-visible:ring-2 focus-visible:ring-blue-500" disabled={operation.checking} onClick={() => { if (operation.releaseVersion) void state?.checkPlatformReleaseSeen(operation.releaseVersion); else if (operation.eventId) void state?.checkNotificationStatus(operation.eventId); }}>{operation.checking ? "Aktueller Stand wird geprüft" : "Aktuellen Stand prüfen"}</button> : null}
    </div>)}
  </div>;
}
