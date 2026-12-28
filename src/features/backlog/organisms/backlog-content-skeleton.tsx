import { UiPanel } from "@/shared/atoms/ui-primitives";
import { UiSkeletonPulse } from "@/shared/atoms/skeleton-primitives";

export function BacklogContentSkeleton() {
  return (
    <div className="grid min-w-0 gap-4">
      <UiPanel as="div" appearance="structural" className="flex flex-wrap gap-3">
        <UiSkeletonPulse className="h-11 w-40" />
        <UiSkeletonPulse className="h-11 w-full max-w-64" />
        <UiSkeletonPulse className="h-11 w-32" />
      </UiPanel>
      <BacklogListSkeleton />
    </div>
  );
}

export function BacklogListSkeleton() {
  return (
    <UiPanel as="div" aria-hidden="true" padding="none" appearance="structural" className="overflow-hidden border-l-4 border-l-blue-600">
      <div className="border-b border-slate-200 bg-slate-50 px-4 py-4">
        <UiSkeletonPulse className="h-4 w-44 max-w-full" />
      </div>
      {Array.from({ length: 5 }, (_, index) => (
        <div key={index} className="flex min-w-0 flex-wrap items-center justify-between gap-3 border-b border-slate-100 px-4 py-4 last:border-b-0">
          <div className="grid min-w-0 flex-1 gap-2">
            <UiSkeletonPulse className="h-3 w-24" />
            <UiSkeletonPulse className="h-4 w-full max-w-64" />
          </div>
          <UiSkeletonPulse className="h-10 w-24" />
        </div>
      ))}
    </UiPanel>
  );
}
