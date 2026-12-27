import { DELIVERY_STATUSES } from "@/lib/status";
import { UiSkeletonPulse as Pulse } from "@/shared/atoms/skeleton-primitives";

export const boardColumnWidth = "w-[min(82vw,360px)] md:max-[1199px]:w-[min(360px,calc(50%_-_6px))] min-[1200px]:w-80 min-[1200px]:min-w-64 min-[1200px]:shrink";

export function TaskCardSkeleton() {
  return (
    <div aria-hidden="true" className="rounded-md border border-slate-200 bg-white p-3">
      <Pulse className="h-5 w-4/5" />
      <Pulse className="mt-2 h-4 w-2/3" />
      <Pulse className="mt-2 h-5 w-1/2" />
      <div className="mt-3 flex items-center gap-2">
        <Pulse className="size-9 rounded-full" />
        <Pulse className="h-3 w-1/3" />
      </div>
      <div className="mt-2.5 flex justify-between border-t border-slate-100 pt-2.5">
        <Pulse className="h-11 w-16 min-[1200px]:h-7" />
        <Pulse className="h-11 w-20 min-[1200px]:h-7" />
      </div>
    </div>
  );
}

export function TaskBoardSkeleton() {
  return (
    <div role="status" aria-label="Kanban wird geladen" className="flex min-w-0 gap-3 overflow-hidden">
      {DELIVERY_STATUSES.map(status => (
        <div key={status} aria-hidden="true" className={`shrink-0 overflow-hidden rounded-lg border border-slate-200 bg-slate-50 ${boardColumnWidth}`}>
          <div className="flex h-12 items-center border-b border-slate-200 bg-white px-3.5">
            <Pulse className="h-6 w-20" />
          </div>
          <div className="p-2"><TaskCardSkeleton /></div>
        </div>
      ))}
    </div>
  );
}
