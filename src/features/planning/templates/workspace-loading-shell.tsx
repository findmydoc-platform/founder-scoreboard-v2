import { NotificationCenterSkeleton } from "@/features/notifications/molecules/notification-list-skeleton";
import { ApplicationHeading } from "@/features/application-shell/molecules/application-heading";
import { ApplicationContextBar } from "@/features/application-shell/molecules/application-context-bar";
import { WorkspaceControlSkeleton } from "../molecules/workspace-control-skeleton";
import { TaskBoardSkeleton } from "@/features/tasks/molecules/task-board-skeleton";
import { AppSidebar } from "@/features/planning/organisms/app-sidebar";
import { workspaceDescriptions, workspaceLabels } from "@/features/planning/model/planning-app-model";
import type { AppWorkspace } from "@/features/planning/model/workspace-routes";
import { BacklogContentSkeleton } from "@/features/backlog/organisms/backlog-content-skeleton";
import { UiPanel } from "@/shared/atoms/ui-primitives";
import { UiSkeletonChips, UiSkeletonPulse as Pulse } from "@/shared/atoms/skeleton-primitives";

export type WorkspaceLoadingVariant = AppWorkspace | "task-detail" | "generic";

type WorkspaceLoadingShellProps = {
  workspace?: AppWorkspace;
  variant?: WorkspaceLoadingVariant;
};

function HeaderLoading({ workspace, detail }: { workspace: AppWorkspace; detail: boolean }) {
  const planning = !detail && workspace === "planning";
  const focus = planning || workspace === "backlog";
  return (
    <header className="border-b border-slate-200 bg-white">
      <ApplicationHeading
        area={detail ? { title: "Planung", heading: false } : {
          title: workspaceLabels[workspace],
          shortTitle: workspace === "notifications" ? "Hinweise" : undefined,
          description: workspaceDescriptions[workspace],
          supportingContext: planning ? <Pulse className="h-4 w-52 max-w-full" /> : undefined,
        }}
        navigation={<Pulse className="size-11 shrink-0 lg:hidden" />}
        actions={[0, 1, 2, 3, 4, 5].map(index => <Pulse key={index} className={`size-11 sm:size-9 pointer-coarse:size-11 ${index > 2 ? "hidden sm:block" : ""}`} />)}
      />
      {workspace !== "team" && (
        <ApplicationContextBar>
          <div aria-hidden="true" className="flex items-start justify-between gap-2">
            {planning ? <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2 min-[1200px]:justify-between">
              <Pulse className="h-11 w-48 min-[1200px]:h-9 pointer-coarse:min-h-11" />
              <Pulse className="h-11 w-56 max-w-full min-[1200px]:h-9 pointer-coarse:min-h-11" />
            </div> : !focus && <WorkspaceControlSkeleton workspace={workspace} />}
            {focus && <Pulse className="ml-auto size-11 shrink-0 min-[1200px]:size-9 pointer-coarse:size-11" />}
          </div>
        </ApplicationContextBar>
      )}
    </header>
  );
}

function PlanningContentSkeleton() {
  return <>
    <div aria-hidden="true" className="hidden h-[66px] items-center gap-3 pointer-coarse:h-[70px] rounded-lg border border-slate-200 bg-white px-4 min-[1200px]:flex">
      <Pulse className="h-10 flex-1" />
      <Pulse className="h-10 w-1/4" />
      <Pulse className="h-9 w-24" />
    </div>
    <div aria-hidden="true" className="h-10 max-sm:h-11 pointer-coarse:h-11" />
    <TaskBoardSkeleton />
  </>;
}

function OverviewSkeleton({ team = false }: { team?: boolean }) {
  return (
    <UiPanel as="div" className="grid min-w-0 grid-cols-1 gap-4">
      <div className="flex flex-wrap justify-between gap-3">
        <div className="grid w-full max-w-96 grid-cols-1 gap-1">
          <Pulse className="h-6 w-full max-w-44" />
          <Pulse className="h-6 bg-slate-100" />
          <Pulse className="h-5 w-2/3 bg-slate-100 sm:hidden" />
        </div>
        {team && <Pulse className="h-6.5 w-36 rounded-full" />}
      </div>
      <div className={team ? "grid grid-cols-2 gap-2 lg:grid-cols-4" : "grid gap-2 sm:grid-cols-2 xl:grid-cols-4"}>
        {[0, 1, 2, 3].map(index => <Pulse key={index} className="h-16.5 bg-slate-100" />)}
      </div>
      {team && <Pulse className="h-16.5 bg-slate-100 sm:h-10.5" />}
    </UiPanel>
  );
}

function ListSkeleton({ variant }: { variant: WorkspaceLoadingVariant }) {
  return (
    <UiPanel as="div" padding="none" className="min-w-0 overflow-hidden">
      <div className="grid min-w-0 grid-cols-1 gap-4 p-4">
        {variant === "administration" || variant === "profile"
          ? <div className="grid min-w-0 grid-cols-1 gap-2">
              <Pulse className="h-5 w-44 max-w-full" />
              <Pulse className="h-4 w-80 max-w-full bg-slate-100" />
            </div>
          : <UiSkeletonChips />}
        <Pulse className="h-11 max-w-lg bg-slate-100" />
      </div>
      {[0, 1, 2, 3].map(index => (
        <div key={index} className="flex items-center gap-3 border-t border-slate-100 px-4 py-4">
          {variant === "administration" && <Pulse className="size-9 shrink-0 rounded-full" />}
          <div className="grid min-w-0 flex-1 grid-cols-1 gap-2">
            <Pulse className="h-4 w-44 max-w-full" />
            <Pulse className="h-3 w-72 max-w-full bg-slate-100" />
          </div>
        </div>
      ))}
    </UiPanel>
  );
}

function DetailContentSkeleton() {
  return (
    <div className="grid gap-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <Pulse className="h-4 w-16 bg-slate-100" />
          <Pulse className="mt-2 h-6 w-[min(70vw,520px)]" />
        </div>
        <Pulse className="h-9 w-36 bg-slate-100" />
      </div>
      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_360px]">
        <div className="grid min-w-0 gap-5">
          <UiPanel as="div" padding="lg" className="grid gap-4">
            <Pulse className="h-5 w-36" />
            <Pulse className="h-4 w-full bg-slate-100" />
            <Pulse className="h-4 w-5/6 bg-slate-100" />
            <Pulse className="h-28 bg-slate-100" />
          </UiPanel>
          <UiPanel as="div" padding="lg" className="grid gap-3">
            <Pulse className="h-5 w-28" />
            {[0, 1, 2].map((item) => <Pulse key={item} className="h-12 bg-slate-100" />)}
          </UiPanel>
        </div>
        <div aria-hidden="true" className="grid content-start gap-5">
          {[0, 1, 2].map((item) => (
            <UiPanel key={item} as="div" padding="lg" className="grid gap-3">
              <Pulse className="h-5 w-32" />
              <Pulse className="h-4 w-full bg-slate-100" />
              <Pulse className="h-4 w-2/3 bg-slate-100" />
            </UiPanel>
          ))}
        </div>
      </div>
    </div>
  );
}

export function WorkspaceContentSkeleton({ variant = "generic" }: { variant?: WorkspaceLoadingVariant }) {
  if (variant === "planning") return <PlanningContentSkeleton />;
  if (variant === "notifications") return <NotificationCenterSkeleton />;
  if (variant === "backlog") return <BacklogContentSkeleton />;
  if (variant === "task-detail") return <DetailContentSkeleton />;
  return (
    <div aria-hidden="true" className={`grid min-w-0 grid-cols-1 gap-4 ${variant === "administration" ? "pt-4" : ""}`}>
      {(variant === "events" || variant === "team") && <OverviewSkeleton team={variant === "team"} />}
      {variant === "team" && (
        <UiPanel as="div" className="flex flex-col gap-4 sm:flex-row sm:justify-between">
          <div className="grid min-w-0 grid-cols-1 gap-1">
            <Pulse className="h-6 w-full max-w-72" />
            <Pulse className="h-6 w-full max-w-56 bg-slate-100" />
          </div>
          <Pulse className="h-11 sm:w-44" />
        </UiPanel>
      )}
      <ListSkeleton variant={variant} />
    </div>
  );
}

export function WorkspaceLoadingShell({ workspace = "planning", variant = workspace }: WorkspaceLoadingShellProps) {
  const detailVariant = variant === "task-detail";

  return (
    <div className="min-h-screen bg-[#f4f7fb] text-slate-900">
      <AppSidebar activeWorkspace={workspace} />
      <main className="app-sidebar-main min-w-0" aria-busy="true">
        <HeaderLoading workspace={workspace} detail={detailVariant} />
        {detailVariant ? (
          <div role="status" aria-label="Aufgabendetails werden geladen" className="mx-auto max-w-[1392px] px-6 py-6 sm:px-8">
            <WorkspaceContentSkeleton variant={variant} />
          </div>
        ) : (
          <section className={variant === "planning" ? "px-4 lg:px-6 min-[1200px]:pt-4" : "grid min-w-0 gap-4 px-4 py-4 lg:px-6"}>
            <WorkspaceContentSkeleton variant={variant} />
          </section>
        )}
      </main>
    </div>
  );
}
