const PLANNING_TRASH_REASON_MAX_LENGTH = 2000;

export type PlanningTrashWithdrawPayload = {
  expectedRevision?: number;
  reason?: string;
};

export type PlanningTrashRestorePayload = {
  expectedTrashRevision?: number;
};

export function validatePlanningTrashRevision(value: unknown) {
  return Number.isInteger(value) && Number(value) >= 1;
}

export function validatePlanningTrashReason(value: unknown):
  | { ok: true; reason: string }
  | { ok: false; reason: "required" | "too_long" } {
  const reason = typeof value === "string" ? value.trim() : "";
  if (reason.length > PLANNING_TRASH_REASON_MAX_LENGTH) return { ok: false, reason: "too_long" };
  if (!reason) return { ok: false, reason: "required" };
  return { ok: true, reason };
}
