import type { ReactNode } from "react";
import { UiSkeletonPulse as Pulse } from "@/shared/atoms/skeleton-primitives";
import { UiPanel } from "@/shared/atoms/ui-primitives";

export function NotificationListSkeleton({ preview = false }: { preview?: boolean }) {
  return (
    <div role="status" className="divide-y divide-slate-100">
      <span className="sr-only">Benachrichtigungen werden geladen.</span>
      {Array.from({ length: preview ? 3 : 5 }, (_, index) => (
        <div key={index} aria-hidden="true" className={preview ? "grid gap-2 p-2" : "grid gap-2 px-4 py-3"}>
          <Pulse className="h-5 w-2/3 max-w-lg" />
          <Pulse className="h-4 w-5/6 max-w-2xl bg-slate-100" />
          <Pulse className="h-4 w-32 bg-slate-100" />
        </div>
      ))}
    </div>
  );
}

export function NotificationCenterSkeleton({ count }: { count?: ReactNode }) {
  return (
    <UiPanel padding="none" className="min-w-0 overflow-hidden">
      <div className="border-b border-slate-100 p-4">
        <Pulse className="h-7 w-36 max-sm:h-11 pointer-coarse:h-11" />
        <div className="mt-1 flex min-h-10 items-center text-sm text-slate-600">{count ?? <Pulse className="h-4 w-48" />}</div>
      </div>
      <NotificationListSkeleton />
    </UiPanel>
  );
}
