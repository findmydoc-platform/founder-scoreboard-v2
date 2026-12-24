import { isOperationalLeadRole } from "@/lib/platform";
import { allowedPlanningItemStatuses, isStrategicPlanningItem } from "@/features/tasks/model/planning-item-capabilities";
import { normalizeStatus, normalizeSubIssueStatus } from "@/lib/status";
import type { AuthenticatedProfile, Task, TaskStatus } from "@/lib/types";

type TaskPermissionProfile = Pick<AuthenticatedProfile, "id" | "platformRole">;
type TaskPermissionTask = Pick<Task, "assigneeId" | "ownerId" | "taskType">
  & Partial<Pick<Task, "status" | "placement" | "assignee" | "owner" | "reviewStatus" | "reviewOwnerProfileId" | "scoreFinal">>;

export type TaskDetailPermissions = {
  canChangePlacement: boolean;
  canComment: boolean;
  canCreateSubIssue: boolean;
  canEditBrief: boolean;
  canEditChecklist: boolean;
  canEditEvidence: boolean;
  canEditNotes: boolean;
  canCompleteSubIssue: boolean;
  canManageFinalStatus: boolean;
  canManageReviewOwner: boolean;
  canManageTaskMeta: boolean;
  canOpenReview: boolean;
  canPrioritize: boolean;
  canReopenSubIssue: boolean;
  canReportBlocker: boolean;
  canReparentSubIssue: boolean;
  canUpdateStatus: boolean;
  canUpdateWorkingStatus: boolean;
};

export function taskOwnedByProfile(task: Pick<Task, "assigneeId" | "ownerId">, profile?: Pick<TaskPermissionProfile, "id"> | null) {
  const effectiveOwner = task.assigneeId?.trim() || task.ownerId?.trim();
  return Boolean(profile?.id && profile.id === effectiveOwner);
}

export function taskDetailPermissions({
  task,
  profile,
  unrestricted = false,
  operationalCorrection = false,
}: {
  task: TaskPermissionTask;
  profile?: (TaskPermissionProfile & { name?: string }) | null;
  unrestricted?: boolean;
  operationalCorrection?: boolean;
}): TaskDetailPermissions {
  const role = profile?.id ? profile.platformRole : undefined;
  const isLead = unrestricted || isOperationalLeadRole(role);
  const isContributor = unrestricted || Boolean(role && role !== "viewer");
  const ownsTask = role === "founder" && taskOwnedByProfile(task, profile);
  const isCorrection = Boolean(profile?.id && operationalCorrection);
  const isStrategic = isStrategicPlanningItem(task);
  const canUpdateStatus = isLead || ownsTask || (isStrategic && isCorrection);
  const canWorkOnTask = canUpdateStatus || isCorrection;
  const isSubIssue = task.taskType === "sub_issue";
  const isDeliverable = task.taskType === "deliverable";
  const completed = task.status === "Erledigt";

  return {
    canChangePlacement: isDeliverable && canUpdateStatus && (!completed || task.placement === "backlog"),
    canComment: isContributor,
    canCreateSubIssue: !completed && isDeliverable && isContributor,
    canEditBrief: !completed && canWorkOnTask,
    canEditChecklist: false,
    canEditEvidence: !completed && isDeliverable && canWorkOnTask,
    canEditNotes: !completed && !isSubIssue && canWorkOnTask,
    canCompleteSubIssue: !completed && isSubIssue && canUpdateStatus,
    canManageFinalStatus: isStrategic ? unrestricted || role === "ceo" : isDeliverable && canUpdateStatus,
    canManageReviewOwner: false,
    canManageTaskMeta: !completed && (isLead || isCorrection),
    canOpenReview: false,
    canPrioritize: !completed && task.taskType !== "epic" && isLead,
    canReopenSubIssue: isSubIssue && canUpdateStatus,
    canReportBlocker: !completed && canWorkOnTask,
    canReparentSubIssue: !completed && isSubIssue && canUpdateStatus,
    canUpdateStatus,
    canUpdateWorkingStatus: !completed && canUpdateStatus,
  };
}

export function taskStatusOptionsForPermissions(
  status: string,
  permissions: Pick<
    TaskDetailPermissions,
    "canCompleteSubIssue" | "canManageFinalStatus" | "canReopenSubIssue" | "canUpdateWorkingStatus"
  >,
  taskType: Task["taskType"] = "deliverable",
): TaskStatus[] {
  const normalized = isStrategicPlanningItem(taskType) ? normalizeStatus(status) : normalizeSubIssueStatus(status);
  if (normalized === "Erledigt") {
    return permissions.canManageFinalStatus || permissions.canReopenSubIssue ? ["Erledigt", "Offen"] : ["Erledigt"];
  }
  if (permissions.canManageFinalStatus || permissions.canCompleteSubIssue) return allowedPlanningItemStatuses(taskType);
  if (permissions.canUpdateWorkingStatus) return allowedPlanningItemStatuses(taskType).filter((item) => item !== "Erledigt");
  return [normalized];
}
