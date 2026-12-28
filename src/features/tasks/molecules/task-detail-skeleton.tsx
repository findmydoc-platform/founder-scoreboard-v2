import { UiSkeletonPulse as Pulse } from "@/shared/atoms/skeleton-primitives";

export function TaskDetailSkeleton() {
  return (
    <div role="status" className="grid min-w-0 content-start gap-4 px-4 pt-4 sm:px-6">
      <span className="sr-only">Aufgabendetails werden geladen …</span>
      <Pulse className="h-5 w-32" />
      <Pulse className="h-7 w-4/5" />
      <div aria-hidden="true" className="flex flex-wrap gap-2">
        <Pulse className="h-8 w-20" />
        <Pulse className="h-8 w-28" />
        <Pulse className="h-8 w-24" />
      </div>
      <div aria-hidden="true" className="grid gap-3 border-t border-slate-200 pt-5">
        <Pulse className="h-5 w-36" />
        <Pulse className="h-4 w-full bg-slate-100" />
        <Pulse className="h-4 w-5/6 bg-slate-100" />
        <Pulse className="h-4 w-3/4 bg-slate-100" />
      </div>
    </div>
  );
}
