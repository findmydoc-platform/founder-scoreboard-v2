"use client";

import { useRouter } from "next/navigation";
import type { AppWorkspace } from "@/features/planning/organisms/app-sidebar";
import { workspacePath } from "@/features/planning/model/workspace-routes";
import { useNotificationNavigation } from "@/features/notifications/hooks/use-notification-navigation";
import { notificationTarget } from "@/features/notifications/model/notification-target";
import type { PlanningCommandContext } from "@/features/planning/hooks/planning-command-context";
import type { HeaderNotification } from "@/lib/types";

type UseNotificationCommandsOptions = PlanningCommandContext & {
  openTaskPanel: (taskId: string) => void;
  setWorkspace: (workspace: AppWorkspace) => void;
  workspace: AppWorkspace;
};

const taskOverlayWorkspaces = new Set<AppWorkspace>(["planning", "backlog", "projects"]);

export function useNotificationCommands({
  planningState,
  data,
  openTaskPanel,
  setWorkspace,
  workspace,
}: UseNotificationCommandsOptions) {
  const router = useRouter();

  const navigateAfterSeen = useNotificationNavigation(planningState);

  const openNotification = (event: HeaderNotification) => {
    const target = notificationTarget(event);
    void navigateAfterSeen(event.id, () => {
      if (!event.targetPath && target.taskId && taskOverlayWorkspaces.has(workspace) && data.tasks.some(task => task.id === target.taskId)) {
        openTaskPanel(target.taskId);
      } else if (!event.targetPath && !target.taskId && target.href === workspacePath(target.workspace)) {
        setWorkspace(target.workspace);
      } else {
        router.push(target.href);
      }
    });
  };

  const dismissNotification = (eventId: number) => {
    void planningState.updateNotificationStatus(eventId, "dismiss");
  };

  return {
    dismissNotification,
    openNotification,
  };
}
