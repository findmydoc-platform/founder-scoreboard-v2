"use client";

import { BadgeCheck } from "lucide-react";
import { useState } from "react";
import { ApprovalDecisionDialog } from "@/features/planning/molecules/approval-decision-dialog";
import { currentApprovalDecisionReason } from "@/features/planning/model/approval-domain";
import type { ApprovalReasonAction } from "@/lib/approval-decision-policy";
import type { ApprovalDecisionAction, Task } from "@/lib/types";
import { UiButton } from "@/shared/atoms/ui-primitives";

type Props = {
  task: Task;
  canApprove: boolean;
  canReject: boolean;
  canReturnToDraft: boolean;
  pending: boolean;
  onDecideApproval: (action: ApprovalDecisionAction, note?: string, basis?: Task) => void;
};

function approvalTitle(task: Task) {
  if (task.approvalStatus === "rejected") return "Initiative abgelehnt";
  return task.parentTaskId ? "Initiative wartet auf Freigabe" : "Parent-Epic für Freigabe ergänzen";
}

export function TaskDetailWorkflowStrips({
  task,
  canApprove,
  canReject,
  canReturnToDraft,
  pending,
  onDecideApproval,
}: Props) {
  const [decisionAction, setDecisionAction] = useState<{action:ApprovalReasonAction;task:Task} | null>(null);
  const showApproval = task.approvalStatus !== "approved";
  const decisionReason = currentApprovalDecisionReason(task);

  if (task.taskType !== "initiative" || (!showApproval && !canReturnToDraft && !decisionAction)) return null;

  return (
    <div className="mt-4 overflow-hidden rounded-lg border border-slate-200" aria-label="Workflow-Status">
      {showApproval || canReturnToDraft ? (
        <section className="flex flex-wrap items-center justify-between gap-3 bg-blue-50/55 px-4 py-3" aria-label="Freigabe">
          <div className="flex min-w-0 items-center gap-3">
            <BadgeCheck size={18} className="shrink-0 text-blue-600" aria-hidden="true" />
            <div className="min-w-0">
              <div className="text-sm font-semibold text-blue-950">{showApproval ? approvalTitle(task) : "Initiative freigegeben"}</div>
              <div className="mt-0.5 text-xs text-slate-600">
                {`Revision ${task.approvalRevision || 1}`}
                {decisionReason ? ` · ${decisionReason}` : ""}
              </div>
            </div>
          </div>
          {canApprove || canReject || canReturnToDraft ? (
            <div className="flex flex-wrap items-center gap-2">
              {canApprove ? <UiButton size="sm" variant="primary" disabled={pending} onClick={() => onDecideApproval("approve")}>Freigeben</UiButton> : null}
              {canReject ? <UiButton size="sm" disabled={pending} onClick={() => setDecisionAction({action:"reject",task})}>Ablehnen</UiButton> : null}
              {canReturnToDraft ? <UiButton size="sm" disabled={pending} onClick={() => setDecisionAction({action:"return_to_draft",task})}>Zur Überarbeitung</UiButton> : null}
            </div>
          ) : null}
        </section>
      ) : null}

      {decisionAction ? (
        <ApprovalDecisionDialog
          action={decisionAction.action}
          entityLabel="Initiative"
          pending={pending}
          onClose={() => setDecisionAction(null)}
          onConfirm={(note) => {
            const action = decisionAction;
            setDecisionAction(null);
            onDecideApproval(action.action, note, action.task);
          }}
        />
      ) : null}
    </div>
  );
}
