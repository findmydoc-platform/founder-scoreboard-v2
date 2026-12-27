import { codepointLength } from "@/lib/github-issue-content";
import type { TaskUpdatePayload } from "@/features/tasks/model/task-mutation-contract";

export type TaskRouteDbUpdate = Record<string, unknown>;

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
  currentTask: { task_type?: string | null },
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

export function markTaskGitHubSyncDirty(update: TaskRouteDbUpdate) {
  if (Object.keys(update).length) {
    update.github_issue_sync_status = "not_synced";
    update.github_issue_sync_error = null;
  }
}
