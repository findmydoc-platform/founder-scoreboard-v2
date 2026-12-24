import { taskManualEvidenceLinks } from "./task-evidence-links";
import { isReviewDecisionActivity, isUsefulActivity } from "./task-comment-timeline-policy";
import { normalizeStatus } from "@/lib/status";
import type {
  Task,
  TaskActivity,
  TaskComment,
  TaskExternalComment,
  TaskRelation,
} from "@/lib/types";

export type TaskDetailTabId = "overview" | "relationships" | "activity";

export type TaskOverviewDraft = {
  title: string;
  description: string;
  problemStatement: string;
  intendedOutcome: string;
  scopeConstraints: string;
  acceptanceCriteria: string;
  evidenceLinks: string[];
  note: string;
  strategyGoal: string;
  strategySuccessCriteria: string;
  strategyScopeConstraints: string;
};

export type TaskOverviewEditPermissions = {
  canEditBrief: boolean;
  canEditEvidence: boolean;
  canEditNotes: boolean;
};

export type QuickSubIssueDraft = {
  assignee: string;
  title: string;
};

function normalizedDraftValue(value?: string) {
  return (value || "").replaceAll("\r\n", "\n").trimEnd();
}

function normalizedEvidenceLinks(values: string[]) {
  return values.map((value) => value.trim()).filter(Boolean);
}

export function buildTaskOverviewDraft(task: Task): TaskOverviewDraft {
  return {
    title: task.title,
    description: task.description || "",
    problemStatement: task.problemStatement || (task.taskType === "deliverable" ? task.description || "" : ""),
    intendedOutcome: task.intendedOutcome || "",
    scopeConstraints: task.scopeConstraints || "",
    acceptanceCriteria: task.acceptanceCriteria || "",
    evidenceLinks: taskManualEvidenceLinks(task),
    note: task.note || "",
    strategyGoal: task.strategy?.goal || "",
    strategySuccessCriteria: task.strategy?.successCriteria || "",
    strategyScopeConstraints: task.strategy?.scopeConstraints || "",
  };
}

export function taskOverviewPatch(
  task: Task,
  draft: TaskOverviewDraft,
  permissions: TaskOverviewEditPermissions,
): Partial<Task> {
  const baseline = buildTaskOverviewDraft(task);
  const patch: Partial<Task> = {};

  const assignWhenChanged = <Key extends Exclude<keyof TaskOverviewDraft, "evidenceLinks">>(key: Key) => {
    if (normalizedDraftValue(draft[key]) !== normalizedDraftValue(baseline[key])) {
      Object.assign(patch, { [key]: draft[key] });
    }
  };

  if (permissions.canEditBrief) {
    assignWhenChanged("title");
    if (task.taskType === "epic") {
      assignWhenChanged("description");
    } else if (task.taskType === "initiative") {
      assignWhenChanged("description");
      const baselineStrategy = buildTaskOverviewDraft(task);
      if (
        normalizedDraftValue(draft.strategyGoal) !== normalizedDraftValue(baselineStrategy.strategyGoal)
        || normalizedDraftValue(draft.strategySuccessCriteria) !== normalizedDraftValue(baselineStrategy.strategySuccessCriteria)
        || normalizedDraftValue(draft.strategyScopeConstraints) !== normalizedDraftValue(baselineStrategy.strategyScopeConstraints)
      ) {
        patch.strategy = {
          goal: draft.strategyGoal,
          successCriteria: draft.strategySuccessCriteria,
          scopeConstraints: draft.strategyScopeConstraints,
        };
      }
    } else {
      if (task.taskType === "sub_issue") assignWhenChanged("description");
      assignWhenChanged("problemStatement");
      assignWhenChanged("intendedOutcome");
      assignWhenChanged("scopeConstraints");
      assignWhenChanged("acceptanceCriteria");
    }
  }
  if (permissions.canEditEvidence && (task.taskType === "deliverable" || task.taskType === "sub_issue")) {
    const nextEvidenceLinks = normalizedEvidenceLinks(draft.evidenceLinks);
    const baselineEvidenceLinks = normalizedEvidenceLinks(baseline.evidenceLinks);
    if (JSON.stringify(nextEvidenceLinks) !== JSON.stringify(baselineEvidenceLinks)) {
      patch.evidenceLinks = nextEvidenceLinks;
    }
  }
  if (permissions.canEditNotes && task.taskType === "deliverable") assignWhenChanged("note");

  return patch;
}

export function taskOverviewIsDirty(
  task: Task,
  draft: TaskOverviewDraft,
  permissions: TaskOverviewEditPermissions,
) {
  return Object.keys(taskOverviewPatch(task, draft, permissions)).length > 0;
}

export function partitionSubIssues(subIssues: Task[]) {
  const open: Task[] = [];
  const completed: Task[] = [];

  subIssues.forEach((task) => {
    if (normalizeStatus(task.status) === "Erledigt") completed.push(task);
    else open.push(task);
  });

  return { open, completed };
}

export function uniqueRelationshipCount(
  groups: {
    waitsOn: Array<{ relation: TaskRelation; linkedTaskId: string; task?: Task }>;
    blocks: Array<{ relation: TaskRelation; linkedTaskId: string; task?: Task }>;
    related: Array<{ relation: TaskRelation; linkedTaskId: string; task?: Task }>;
  },
) {
  return groups.waitsOn.length + groups.blocks.length + groups.related.length;
}

export function visibleTaskActivityCount({
  activities,
  comments,
  externalComments,
}: {
  activities: TaskActivity[];
  comments: TaskComment[];
  externalComments: TaskExternalComment[];
}) {
  return comments.length
    + externalComments.length
    + activities.filter(activity => isUsefulActivity(activity) && !isReviewDecisionActivity(activity)).length;
}

export function safeEvidenceHost(value: string) {
  try {
    const url = new URL(value);
    if (url.protocol !== "http:" && url.protocol !== "https:") return "";
    return url.hostname.replace(/^www\./u, "");
  } catch {
    return "";
  }
}

export function buildQuickSubIssueCreationDraft({
  assignee,
  creationRequestId,
  parent,
  title,
}: QuickSubIssueDraft & {
  creationRequestId: string;
  parent: Task;
}) {
  return {
    creationRequestId,
    title: title.trim(),
    description: "",
    problemStatement: "",
    intendedOutcome: "",
    scopeConstraints: "",
    acceptanceCriteria: "",
    evidenceLinks: [],
    taskType: "sub_issue" as const,
    parentTaskId: parent.id,
    assignee,
    priority: "P2",
    status: "Offen",
    workstream: "",
    fixedDate: "",
    targetDate: "",
    createGitHubIssue: false,
    githubRepo: parent.githubRepo || "",
    relationType: "blocked_by" as const,
    relatedTaskId: "",
    relationNote: "",
  };
}
