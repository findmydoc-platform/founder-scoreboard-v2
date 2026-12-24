import { effectivePlanningOwnerId } from "@/features/planning-items/model/planning-item-domain";
import { isOperationalLeadRole } from "@/lib/platform";
import { strategicPlanningStatuses } from "@/features/tasks/model/planning-item-capabilities";
import { DELIVERY_STATUSES, normalizeStatus, normalizeSubIssueStatus } from "@/lib/status";
import type { AuthenticatedProfile, Task, TaskStatus } from "@/lib/types";

type TaskPermissionProfile = Pick<AuthenticatedProfile, "id" | "platformRole">;
type TaskPermissionTask = Pick<Task, "assigneeId" | "ownerId" | "taskType">
  & Partial<Pick<Task, "status" | "placement" | "assignee" | "owner" | "reviewStatus" | "reviewOwnerProfileId" | "scoreFinal">>;

export type TaskDetailPermissions = {
  canChangePlacement: boolean;
  canComment: boolean;
  canCreateSubIssue: boolean;
  canEditBrief: boolean;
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
  const effectiveOwner = effectivePlanningOwnerId(task.assigneeId, task.ownerId);
  return Boolean(profile?.id && profile.id === effectiveOwner);
}

export function taskDetailPermissions({
  task,
  profile,
  parentStatus,
  unrestricted = false,
  operationalCorrection = false,
}: {
  task: TaskPermissionTask;
  parentStatus?: string;
  profile?: (TaskPermissionProfile & { name?: string }) | null;
  unrestricted?: boolean;
  operationalCorrection?: boolean;
}): TaskDetailPermissions {
  const role = profile?.id ? profile.platformRole : undefined;
  const isLead = unrestricted || isOperationalLeadRole(role);
  const isContributor = unrestricted || Boolean(role && role !== "viewer");
  const ownsTask = role === "founder" && taskOwnedByProfile(task, profile);
  const isCorrection = Boolean(profile?.id && operationalCorrection);
  const isStrategic = task.taskType === "epic" || task.taskType === "initiative";
  const isSubIssue = task.taskType === "sub_issue";
  const lockedByParent = isSubIssue && normalizeStatus(parentStatus || "") === "Erledigt";
  const canUpdateStatus = !lockedByParent && (isLead || ownsTask || (isStrategic && isCorrection));
  const canWorkOnTask = !lockedByParent && (canUpdateStatus || isCorrection);
  const isDeliverable = task.taskType === "deliverable";
  const completed = normalizeStatus(task.status || "") === "Erledigt";

  return {
    canChangePlacement: isDeliverable && canUpdateStatus && (!completed || task.placement === "backlog"),
    canComment: isContributor,
    canCreateSubIssue: !completed && isDeliverable && isContributor,
    canEditBrief: !completed && canWorkOnTask,
    canEditEvidence: !completed && (isDeliverable || isSubIssue) && canWorkOnTask,
    canEditNotes: !completed && !isSubIssue && canWorkOnTask,
    canCompleteSubIssue: !completed && isSubIssue && canUpdateStatus,
    canManageFinalStatus: isStrategic ? unrestricted || role === "ceo" : isDeliverable && canUpdateStatus,
    canManageReviewOwner: false,
    canManageTaskMeta: !completed && !lockedByParent && (isLead || isCorrection),
    canOpenReview: false,
    canPrioritize: !completed && !lockedByParent && !isSubIssue && task.taskType !== "epic" && isLead,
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
  const isStrategic = taskType === "epic" || taskType === "initiative";
  const normalized = isStrategic ? normalizeStatus(status) : normalizeSubIssueStatus(status);
  const availableStatuses = isStrategic ? strategicPlanningStatuses : DELIVERY_STATUSES;
  if (normalized === "Erledigt") {
    return permissions.canManageFinalStatus || permissions.canReopenSubIssue ? ["Erledigt", "Offen"] : ["Erledigt"];
  }
  if (permissions.canManageFinalStatus || permissions.canCompleteSubIssue) return [...availableStatuses];
  if (permissions.canUpdateWorkingStatus) return availableStatuses.filter((item) => item !== "Erledigt");
  return [normalized];
}
