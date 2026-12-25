import type { ApprovalDecisionAction, ApprovalStatus, PlanningShellState, Profile, Task } from "@/lib/types";

type ApprovalSubject = {
  approvalStatus: ApprovalStatus | null;
  approvalRevision?: number;
  decisionNote?: string;
};

export function approvalStatusForAction(action: ApprovalDecisionAction): ApprovalStatus {
  return action === "approve" ? "approved" : action === "reject" ? "rejected" : "draft";
}

export function applyOptimisticApprovalDecision<T extends ApprovalSubject>(item: T, action: ApprovalDecisionAction, note = ""): T {
  if (item.approvalStatus === null || item.approvalRevision === undefined) return item;
  return {
    ...item,
    approvalStatus: approvalStatusForAction(action),
    approvalRevision: item.approvalRevision + 1,
    decisionNote: note,
  };
}

export function applyPlanningItemApprovalPatch(
  data: PlanningShellState,
  itemPatch: Partial<Task> & Pick<Task, "id" | "approvalStatus">,
): PlanningShellState {
  const parentType = itemPatch.taskType || data.tasks.find(task => task.id === itemPatch.id)?.taskType;
  const childType = parentType === "initiative" ? "deliverable" : parentType === "deliverable" ? "sub_issue" : null;
  return {
    ...data,
    tasks: data.tasks.map((task) => {
      if (task.id === itemPatch.id) return { ...task, ...itemPatch };
      if (task.taskType === childType && task.parentTaskId === itemPatch.id) {
        return { ...task, parentApprovalStatus: itemPatch.approvalStatus };
      }
      return task;
    }),
  };
}

export function canDecideInitiativeApproval(initiative: { approvalStatus: ApprovalStatus | null }, profile?: Pick<Profile, "platformRole"> | null) {
  return initiative.approvalStatus === "proposed"
    && (profile?.platformRole === "ceo" || profile?.platformRole === "deputy");
}

export function canReturnInitiativeForRevision(
  initiative: { approvalStatus: ApprovalStatus | null },
  profile?: Pick<Profile, "platformRole"> | null,
) {
  return initiative.approvalStatus === "proposed"
    && (profile?.platformRole === "ceo" || profile?.platformRole === "deputy");
}

export function currentApprovalDecisionReason(
  item: Pick<ApprovalSubject, "approvalStatus" | "decisionNote">,
) {
  return item.decisionNote && (item.approvalStatus === "draft" || item.approvalStatus === "rejected")
    ? item.decisionNote
    : "";
}
