import { UiSkeletonPulse } from "@/shared/atoms/skeleton-primitives";
import type { AppWorkspace } from "../model/workspace-routes";

export function WorkspaceControlSkeleton({ workspace }: { workspace: AppWorkspace }) {
  const size = workspace === "profile" ? "h-12 w-80"
    : workspace === "administration" ? "h-11 w-52 sm:h-12 pointer-coarse:h-11"
    : workspace === "notifications" ? "h-11 w-64" : "h-11 w-40";
  return <UiSkeletonPulse aria-hidden="true" className={`max-w-full ${size}`} />;
}
