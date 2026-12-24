import { githubIssueBriefHeadings, githubIssueBriefSections, githubIssueManagedBody } from "./github-issue-content";
import type { TaskPlacement } from "./types";
import {
  githubIssuePriorityToFounderOps,
  githubProjectStatusToFounderOps,
} from "./github-sync/project-field-context";

export {
  githubIssuePriorityToFounderOps,
  githubProjectStatusToFounderOps,
};

export type GitHubPlanningTaskSnapshot = Readonly<{
  id: string;
  taskType: "deliverable" | "sub_issue";
  updatedAt: string;
  title: string;
  description: string;
  problemStatement: string;
  intendedOutcome: string;
  scopeConstraints: string;
  acceptanceCriteria: string;
  placement: TaskPlacement | null;
  status: string;
  priority: string;
  workstream: string;
  evidenceLink: string;
  fixedDate: string;
  ownerId: string;
  parentTaskId: string;
}>;

export type GitHubPlanningIssueSnapshot = Readonly<{
  id: number;
  nodeId: string;
  number: number;
  title: string;
  body: string;
  state: "open" | "closed";
  labels: readonly string[];
  assigneeUserIds: readonly number[];
  updatedAt: string;
}>;

export type GitHubPlanningIssueDelivery = Readonly<{
  action: string;
  changedFields: readonly string[];
  targetUserId: number | null;
}>;

export type GitHubPlanningProjectDelivery = Readonly<{
  action: string;
}>;

export type GitHubPlanningProjectSnapshot = Readonly<{
  changedFieldName: string | null;
  changedFieldValue: string | number | Readonly<{ title: string; startDate: string }> | null;
}>;

export type GitHubPlanningChangeDecision =
  | Readonly<{ kind: "ignored"; reason: "unowned_change" | "already_aligned" }>
  | Readonly<{ kind: "reconcile"; reason: string }>
  | Readonly<{ kind: "update"; patch: Readonly<Record<string, unknown>> }>;

const managedLabels = new Set([
  "task",
  "deliverable",
  "sub-issue",
  "review:ready",
  "changes-requested",
  "blocked",
  "p0-urgent",
  "p1-high",
  "p2-medium",
  "p3-low",
]);

const priorityByLabel = new Map([
  ["p0-urgent", "P0"],
  ["p1-high", "P1"],
  ["p2-medium", "P2"],
  ["p3-low", "P3"],
]);

const managedIssueFieldNames = new Set([
  "Priority",
  "Target date",
]);

function normalizedText(value: string) {
  const text = value.trim();
  return text === "_Nicht gesetzt._" ? "" : text;
}

function normalizedList(value: string) {
  const text = normalizedText(value);
  if (!text) return "";
  return text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => line.replace(/^[-*]\s+/, ""))
    .join("\n");
}

export function parseFounderOpsGitHubIssueTitle(
  title: string,
  taskType: GitHubPlanningTaskSnapshot["taskType"],
) {
  const prefix = taskType === "sub_issue" ? "[Sub-Issue] " : "[Deliverable] ";
  if (!title.startsWith(prefix)) return { ok: false as const, reason: "managed_title_prefix" };
  const value = title.slice(prefix.length).trim();
  if (value.length < 3 || value.length > 240) {
    return { ok: false as const, reason: "managed_title_invalid" };
  }
  return { ok: true as const, value };
}

export function parseFounderOpsGitHubIssueBody(
  body: string,
  task: Pick<GitHubPlanningTaskSnapshot, "id" | "taskType">,
) {
  const managed = githubIssueManagedBody(body, task.id);
  if (!managed) return { ok: false as const, reason: "managed_body_invalid" };
  const brief = githubIssueBriefSections(managed.sections, managed.legacy);
  if (brief.prefix) return { ok: false as const, reason: "managed_body_has_free_text" };
  const headings = new Set<string>(githubIssueBriefHeadings);
  const sections = new Map<string, string>();
  for (const { name, value, hasHeading } of brief.sections) {
    if (managed.legacy && (name === "Evidence Required" || name === "Definition of Done")) continue;
    if (!hasHeading || !headings.has(name) || sections.has(name)) return { ok: false as const, reason: "managed_body_section_invalid" };
    sections.set(name, value);
  }
  const patch: Record<string, string> = {};
  for (const [heading, field, normalize] of [
    ["Context", "description", normalizedText],
    ["Problem Statement", "problemStatement", normalizedText],
    ["Intended Outcome", "intendedOutcome", normalizedText],
    ["Scope & Constraints", "scopeConstraints", normalizedList],
    ["Acceptance Criteria", "acceptanceCriteria", normalizedList],
  ] as const) {
    const value = sections.get(heading);
    if (value !== undefined) patch[field] = normalize(value);
  }
  return { ok: true as const, patch };
}

function changedLabel(delivery: GitHubPlanningIssueDelivery) {
  const field = delivery.changedFields.find((candidate) => candidate.startsWith("label:"));
  return field?.slice("label:".length).trim().toLowerCase() || "";
}

function samePatch(task: GitHubPlanningTaskSnapshot, patch: Readonly<Record<string, unknown>>) {
  return Object.entries(patch).every(([field, value]) => task[field as keyof GitHubPlanningTaskSnapshot] === value);
}

export function decideGitHubIssuePlanningChange({
  delivery,
  issue,
  task,
  targetProfileId,
}: {
  delivery: GitHubPlanningIssueDelivery;
  issue: GitHubPlanningIssueSnapshot;
  task: GitHubPlanningTaskSnapshot;
  targetProfileId?: string | null;
}): GitHubPlanningChangeDecision {
  if (delivery.action === "milestoned" || delivery.action === "demilestoned") {
    return { kind: "ignored", reason: "unowned_change" };
  }

  if (delivery.action === "edited") {
    const patch: Record<string, unknown> = {};
    if (delivery.changedFields.includes("title")) {
      const title = parseFounderOpsGitHubIssueTitle(issue.title, task.taskType);
      if (!title.ok) return { kind: "reconcile", reason: title.reason };
      patch.title = title.value;
    }
    if (delivery.changedFields.includes("body")) {
      const body = parseFounderOpsGitHubIssueBody(issue.body, task);
      if (!body.ok) return { kind: "reconcile", reason: body.reason };
      Object.assign(patch, body.patch);
    }
    if (!Object.keys(patch).length) return { kind: "ignored", reason: "unowned_change" };
    return samePatch(task, patch)
      ? { kind: "ignored", reason: "already_aligned" }
      : { kind: "update", patch };
  }

  if (delivery.action === "assigned") {
    if (
      !delivery.targetUserId
      || !issue.assigneeUserIds.includes(delivery.targetUserId)
      || !targetProfileId
    ) {
      return { kind: "reconcile", reason: "assignee_not_mapped" };
    }
    return task.ownerId === targetProfileId
      ? { kind: "ignored", reason: "already_aligned" }
      : { kind: "update", patch: { ownerId: targetProfileId } };
  }
  if (delivery.action === "unassigned") {
    return { kind: "reconcile", reason: "assignee_removal_has_no_desired_owner" };
  }

  if (delivery.action === "closed" || delivery.action === "reopened") {
    if (issue.state !== (delivery.action === "closed" ? "closed" : "open")) {
      return { kind: "reconcile", reason: "issue_state_transition_mismatch" };
    }
    const status = delivery.action === "closed" ? "Erledigt" : "Offen";
    return task.status === status
      ? { kind: "ignored", reason: "already_aligned" }
      : { kind: "update", patch: { status } };
  }

  if (delivery.action === "labeled" || delivery.action === "unlabeled") {
    const label = changedLabel(delivery);
    if (!managedLabels.has(label)) return { kind: "ignored", reason: "unowned_change" };
    if (!issue.labels.some((candidate) => candidate.trim().toLowerCase() === label)) {
      return { kind: "reconcile", reason: "managed_label_removed" };
    }
    const priority = priorityByLabel.get(label);
    if (priority) {
      return task.taskType === "sub_issue"
        ? { kind: "reconcile", reason: "sub_issue_has_no_priority" }
        : task.priority === priority
          ? { kind: "ignored", reason: "already_aligned" }
          : { kind: "update", patch: { priority } };
    }
    if (label === "blocked") {
      return task.status === "Blockiert"
        ? { kind: "ignored", reason: "already_aligned" }
        : { kind: "update", patch: { status: "Blockiert" } };
    }
    if (label === "review:ready") return { kind: "reconcile", reason: "review_retired" };
    return { kind: "reconcile", reason: "projection_only_label" };
  }

  if (delivery.action === "field_added" || delivery.action === "field_removed") {
    return { kind: "reconcile", reason: "issue_field_requires_project_snapshot" };
  }

  return { kind: "reconcile", reason: "managed_issue_action_not_supported" };
}

export function isFounderOpsManagedGitHubIssueField(fieldName: string) {
  return managedIssueFieldNames.has(fieldName);
}

export function decideGitHubIssueFieldPlanningChange({
  fieldName,
  fieldValue,
  task,
}: {
  fieldName: string;
  fieldValue: GitHubPlanningProjectSnapshot["changedFieldValue"];
  task: GitHubPlanningTaskSnapshot;
}) {
  return decideGitHubProjectPlanningChange({
    delivery: { action: "edited" },
    project: { changedFieldName: fieldName, changedFieldValue: fieldValue },
    task,
  });
}

function validEvidenceUrl(value: string) {
  if (!value) return true;
  try {
    const url = new URL(value);
    return url.protocol === "https:" || url.protocol === "http:";
  } catch {
    return false;
  }
}

export function decideGitHubProjectPlanningChange({
  delivery,
  project,
  task,
}: {
  delivery: GitHubPlanningProjectDelivery;
  project: GitHubPlanningProjectSnapshot;
  task: GitHubPlanningTaskSnapshot;
}): GitHubPlanningChangeDecision {
  if (delivery.action === "reordered") return { kind: "ignored", reason: "unowned_change" };
  if (delivery.action !== "edited") {
    return { kind: "reconcile", reason: "project_membership_is_founderops_owned" };
  }

  const field = project.changedFieldName;
  const value = project.changedFieldValue;
  if (!field || ![
    "Status",
    "Workstream",
    "Evidence URL",
    "Priority",
      "Target date",
  ].includes(field)) {
    return { kind: "ignored", reason: "unowned_change" };
  }

  if (field === "Status") {
    if (value === "Backlog" && task.taskType === "deliverable") {
      if (task.placement === "backlog") return { kind: "ignored", reason: "already_aligned" };
      if (task.status === "Erledigt") return { kind: "reconcile", reason: "completed_backlog_conflict" };
      return { kind: "update", patch: { placement: "backlog" } };
    }
    const status = typeof value === "string" ? githubProjectStatusToFounderOps(value) : null;
    if (!status) return { kind: "reconcile", reason: "project_status_invalid" };
    const patch = task.taskType === "deliverable" ? { status, placement: "board" } : { status };
    return samePatch(task, patch)
      ? { kind: "ignored", reason: "already_aligned" }
      : { kind: "update", patch };
  }

  if (task.taskType !== "deliverable") {
    return { kind: "reconcile", reason: "project_field_not_supported_for_sub_issue" };
  }
  if (field === "Workstream") {
    const workstream = typeof value === "string" ? value.trim() : "";
    return task.workstream === workstream
      ? { kind: "ignored", reason: "already_aligned" }
      : { kind: "update", patch: { workstream } };
  }
  if (field === "Evidence URL") {
    const evidenceLink = typeof value === "string" ? value.trim() : "";
    if (!evidenceLink && task.evidenceLink) return { kind: "reconcile", reason: "project_evidence_cannot_clear_founderops_links" };
    if (!validEvidenceUrl(evidenceLink)) return { kind: "reconcile", reason: "project_evidence_url_invalid" };
    return task.evidenceLink === evidenceLink
      ? { kind: "ignored", reason: "already_aligned" }
      : { kind: "update", patch: { evidenceLink } };
  }
  if (field === "Priority") {
    const priority = typeof value === "string" ? githubIssuePriorityToFounderOps(value) : null;
    if (!priority) return { kind: "reconcile", reason: "project_priority_ambiguous_or_invalid" };
    return task.priority === priority
      ? { kind: "ignored", reason: "already_aligned" }
      : { kind: "update", patch: { priority } };
  }
  const fixedDate = typeof value === "string" ? value : "";
  return task.fixedDate === fixedDate
    ? { kind: "ignored", reason: "already_aligned" }
    : { kind: "update", patch: { fixedDate } };
}
