import type { Task } from "@/lib/types";
import { subIssueEvidenceSummary, type SubIssueEvidenceReadContext } from "@/features/tasks/model/sub-issue-evidence";

export type ReviewEvidenceSubmission = Readonly<{
  evidenceLink?: string;
  evidenceExceptionNote?: string;
}>;

export function taskReviewEvidenceStatus(
  task: Pick<Task, "evidenceLinks" | "linkedPullRequests"> & Partial<Pick<Task, "id" | "taskType" | "detailAvailability">>,
  tasks: readonly Task[] = [],
  context: SubIssueEvidenceReadContext = {},
): "present" | "absent" | "unknown" {
  const current = task.detailAvailability !== "summary" && task.detailAvailability !== "stale";
  const hasLinks = Array.isArray(task.evidenceLinks), hasPullRequests = Array.isArray(task.linkedPullRequests);
  if (current && (hasLinks && task.evidenceLinks.length > 0 || hasPullRequests && task.linkedPullRequests.length > 0)) return "present";
  const inherited = task.id && task.taskType ? subIssueEvidenceSummary({ id: task.id, taskType: task.taskType }, tasks, context) : { count: 0, groups: [] };
  if (inherited.count === null ? inherited.knownCount > 0 : inherited.count > 0) return "present";
  return !current || !hasLinks || !hasPullRequests || inherited.count === null ? "unknown" : "absent";
}

export function taskHasValidReviewEvidence(
  task: Pick<Task, "evidenceLinks" | "linkedPullRequests"> & Partial<Pick<Task, "id" | "taskType" | "detailAvailability">>,
  tasks: readonly Task[] = [],
) {
  return taskReviewEvidenceStatus(task, tasks) === "present";
}
