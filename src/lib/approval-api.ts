import { apiError } from "@/lib/api-response";
import { validateApprovalDecisionNote } from "@/lib/approval-decision-policy";
import type { ApprovalDecisionAction } from "@/lib/types";

export type ApprovalDecisionPayload = {
  action?: ApprovalDecisionAction;
  expectedRevision?: number;
  note?: string;
};

const approvalActions = new Set<ApprovalDecisionAction>(["approve", "reject", "return_to_draft"]);

export function validateApprovalDecision(payload: ApprovalDecisionPayload) {
  if (!payload.action || !approvalActions.has(payload.action)) {
    return { ok: false as const, response: apiError("Ungültige Freigabeaktion.", 400) };
  }
  if (!Number.isInteger(payload.expectedRevision) || Number(payload.expectedRevision) < 1) {
    return { ok: false as const, response: apiError("Aktueller Freigabestand ist erforderlich.", 400) };
  }
  const note = validateApprovalDecisionNote(payload.action, payload.note);
  if (!note.ok) {
    return {
      ok: false as const,
      response: apiError(
        note.reason === "too_long"
          ? "Die Begründung darf höchstens 2.000 Zeichen lang sein."
          : "Für Ablehnung und Rückgabe ist eine Begründung erforderlich.",
        400,
      ),
    };
  }
  return {
    ok: true as const,
    action: payload.action,
    expectedRevision: Number(payload.expectedRevision),
    note: note.note,
  };
}
