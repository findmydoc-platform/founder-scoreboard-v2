import { codepointLength } from "@/lib/github-issue-content";
import { taskAssignedToProfile, type TaskUpdatePayload } from "@/features/tasks/model/task-mutation-contract";
import { isSubIssueStatus, normalizeStatus, taskStatuses } from "@/lib/status";
import type { AuthenticatedProfile } from "@/lib/types";

export type TaskRouteDbUpdate = Record<string, unknown>;

type CurrentTaskForRoute = {
  assignee?: string | null;
  owner?: string | null;
  status?: string | null;
  task_type?: string | null;
};

type RouteGuardResult = { ok: true } | { ok: false; error: string; status: number };

const priorities = new Set(["P0", "P1", "P2", "P3", "P4"]);
const subIssueAllowedUpdateFields = new Set([
  "expectedUpdatedAt",
  "title",
  "description",
  "problemStatement",
  "intendedOutcome",
  "scopeConstraints",
  "acceptanceCriteria",
  "status",
  "ownerId",
]);
const deliverableAllowedUpdateFields = new Set([
  ...subIssueAllowedUpdateFields,
  "placement", "priority", "fixedDate", "dependsOn", "evidenceLink", "evidenceLinks", "note",
]);

export function validateTaskTypeUpdateFields(
  currentTask: Pick<CurrentTaskForRoute, "task_type">,
  payload: TaskUpdatePayload,
): RouteGuardResult {
  const isSubIssue = currentTask.task_type === "sub_issue";
  const allowedFields = isSubIssue ? subIssueAllowedUpdateFields : deliverableAllowedUpdateFields;
  const forbiddenField = Object.keys(payload).find((field) => !allowedFields.has(field));
  if (!forbiddenField) return { ok: true };
  return {
    ok: false,
    error: `Das Feld ${forbiddenField} ist für ${isSubIssue ? "Sub-Issues" : "Deliverables"} nicht zulässig.`,
    status: 400,
  };
}

export function rejectClientGitHubSyncStatusUpdate(payload: unknown): RouteGuardResult {
  if (
    typeof payload === "object"
    && payload !== null
    && Object.prototype.hasOwnProperty.call(payload, "githubIssueSyncStatus")
  ) {
    return {
      ok: false,
      error: "Der GitHub-Sync-Status wird ausschließlich vom Server verwaltet.",
      status: 403,
    };
  }
  return { ok: true };
}

export function founderOwnedTaskUpdateFields(payload: TaskUpdatePayload) {
  return [
    payload.title !== undefined || payload.description !== undefined || payload.problemStatement !== undefined || payload.intendedOutcome !== undefined || payload.scopeConstraints !== undefined
      || payload.acceptanceCriteria !== undefined ? "Aufgabenbrief" : "",
    payload.evidenceLinks !== undefined || payload.evidenceLink !== undefined ? "Nachweis-Links" : "",
    payload.note !== undefined ? "Notiz" : "",
    payload.dependsOn !== undefined ? "Abhängigkeit" : "",
  ].filter(Boolean);
}

export function validateTaskStatusUpdate({
  canCompleteSubIssue = false,
  canReopenSubIssue = false,
  currentTask,
  isOperationalLead,
  isCeo,
  payload,
  profile,
}: {
  canCompleteSubIssue?: boolean;
  canReopenSubIssue?: boolean;
  currentTask: CurrentTaskForRoute;
  isOperationalLead: boolean;
  isCeo: boolean;
  payload: TaskUpdatePayload;
  profile?: AuthenticatedProfile | null;
}): RouteGuardResult {
  if (!payload.status) return { ok: true };
  if (currentTask.task_type === "sub_issue" && !isSubIssueStatus(payload.status)) {
    return {
      ok: false,
      error: "Sub-Issues unterstützen nur Offen, In Arbeit, Blockiert oder Erledigt.",
      status: 400,
    };
  }
  if (!taskStatuses.includes(payload.status as (typeof taskStatuses)[number])) {
    return { ok: false, error: "Ungültiger Status.", status: 400 };
  }
  const currentStatus = normalizeStatus(currentTask.status || "");
  const completesSubIssue = currentTask.task_type === "sub_issue"
    && currentStatus !== "Erledigt"
    && payload.status === "Erledigt"
    && canCompleteSubIssue;
  const reopensSubIssue = currentTask.task_type === "sub_issue"
    && currentStatus === "Erledigt"
    && payload.status === "Offen"
    && canReopenSubIssue;
  const roleBasedFinalTransition = completesSubIssue || reopensSubIssue;

  if (!isOperationalLead && !roleBasedFinalTransition && !taskAssignedToProfile(currentTask, profile)) {
    return { ok: false, error: "Founder können nur den Status ihrer eigenen Aufgaben ändern.", status: 403 };
  }
  if (!isCeo && currentStatus === "Erledigt" && payload.status !== "Erledigt" && !reopensSubIssue) {
    return { ok: false, error: "Diese Aufgabe ist final erledigt. Nur CEO kann sie wieder öffnen.", status: 403 };
  }
  if (!isCeo && payload.status === "Erledigt" && !completesSubIssue) {
    return { ok: false, error: "Founder können Aufgaben nur in Review geben. Final erledigt wird im CEO-Review gesetzt.", status: 403 };
  }
  if (!isOperationalLead && !roleBasedFinalTransition && currentTask.status === "Nacharbeit" && !["In Arbeit", "Review", "Blockiert"].includes(payload.status)) {
    return { ok: false, error: "Nacharbeit kann nur wieder bearbeitet, blockiert oder erneut in Review gegeben werden.", status: 403 };
  }
  return { ok: true };
}

export function validateSubIssueStatusParentApproval({
  currentTask,
  parentApprovalStatus,
  payload,
}: {
  currentTask: Pick<CurrentTaskForRoute, "task_type">;
  parentApprovalStatus?: string | null;
  payload: TaskUpdatePayload;
}): RouteGuardResult {
  if (!payload.status || currentTask.task_type !== "sub_issue") return { ok: true };
  if (parentApprovalStatus === "approved") return { ok: true };
  return {
    ok: false,
    error: "Unter einem nicht freigegebenen Deliverable bleibt dieses Sub-Issue inaktiv.",
    status: 409,
  };
}

export function applyFinalStatusReopen(
  update: TaskRouteDbUpdate,
  currentTask: CurrentTaskForRoute,
  payload: TaskUpdatePayload,
  isCeo: boolean,
  canReopenSubIssue = false,
) {
  if (!payload.status) return;
  if (normalizeStatus(currentTask.status || "") !== "Erledigt" || payload.status === "Erledigt") return;
  const reopensSubIssue = currentTask.task_type === "sub_issue"
    && payload.status === "Offen"
    && canReopenSubIssue;
  if (reopensSubIssue) return;
  if (!isCeo) return;
  update.score_final = false;
  if (payload.status === "Review") {
    update.review_status = "requested";
    update.review_requested_at = new Date().toISOString();
    return;
  }
  update.review_status = "not_requested";
  update.review_requested_at = null;
}

export function applyTaskPriorityUpdate(update: TaskRouteDbUpdate, payload: TaskUpdatePayload): RouteGuardResult {
  if (payload.priority === undefined) return { ok: true };
  if (!priorities.has(payload.priority)) {
    return { ok: false, error: "Ungültige Priorität.", status: 400 };
  }
  update.priority = payload.priority;
  return { ok: true };
}

export function applyTaskTitleUpdate(update: TaskRouteDbUpdate, payload: TaskUpdatePayload): RouteGuardResult {
  if (payload.title === undefined) return { ok: true };
  const title = payload.title.trim();
  if (codepointLength(title) < 3) return { ok: false, error: "Titel ist erforderlich.", status: 400 };
  update.title = title;
  return { ok: true };
}

export function applyTaskBriefUpdateFields(update: TaskRouteDbUpdate, payload: TaskUpdatePayload) {
  if (payload.description !== undefined) update.description = payload.description.trim() || null;
  if (payload.fixedDate !== undefined) update.fixed_date = payload.fixedDate || null;
  if (payload.problemStatement !== undefined) update.problem_statement = payload.problemStatement.trim() || null;
  if (payload.intendedOutcome !== undefined) update.intended_outcome = payload.intendedOutcome.trim() || null;
  if (payload.scopeConstraints !== undefined) update.scope_constraints = payload.scopeConstraints.trim() || null;
  if (payload.acceptanceCriteria !== undefined) update.acceptance_criteria = payload.acceptanceCriteria.trim() || null;
}

export function startsTaskReviewRequest(payload: { status?: string; reviewStatus?: string }) {
  return payload.status === "Review" || payload.reviewStatus === "requested";
}

export function markTaskGitHubSyncDirty(update: TaskRouteDbUpdate) {
  if (Object.keys(update).length) {
    update.github_issue_sync_status = "not_synced";
    update.github_issue_sync_error = null;
  }
}
