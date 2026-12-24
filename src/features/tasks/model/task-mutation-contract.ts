import { taskAssigneePatch } from "@/features/planning/model/planning-app-model";
import { slugify } from "@/lib/slug";
import type { PlanningItemRaciAssignment, PlanningStrategy, Profile, Task, TaskPlacement } from "@/lib/types";

export type TaskUpdatePayload = {
  expectedUpdatedAt?: string;
  title?: string;
  description?: string;
  status?: string;
  placement?: TaskPlacement;
  ownerId?: string;
  priority?: string;
  problemStatement?: string;
  intendedOutcome?: string;
  scopeConstraints?: string;
  acceptanceCriteria?: string;
  fixedDate?: string;
  dependsOn?: string;
  evidenceLink?: string | null;
  evidenceLinks?: string[];
  note?: string;
  parentTaskId?: string;
  targetDate?: string | null;
  strategy?: Partial<PlanningStrategy>;
  raciAssignments?: PlanningItemRaciAssignment[];
};

const textFields = new Set([
  "expectedUpdatedAt", "title", "description", "status", "ownerId", "priority",
  "problemStatement", "intendedOutcome", "scopeConstraints", "acceptanceCriteria", "fixedDate",
  "dependsOn", "note", "parentTaskId",
]);

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

export function parseTaskUpdatePayload(raw: unknown): { ok: true; payload: TaskUpdatePayload } | { ok: false; error: string } {
  if (!record(raw)) return { ok: false, error: "Aufgabenänderung ist ungültig." };
  for (const [field, value] of Object.entries(raw)) {
    let valid: boolean;
    if (textFields.has(field)) valid = typeof value === "string";
    else if (field === "placement") valid = value === "backlog" || value === "board";
    else if (field === "evidenceLink" || field === "targetDate") valid = value === null || typeof value === "string";
    else if (field === "evidenceLinks") valid = Array.isArray(value);
    else if (field === "strategy") valid = record(value);
    else if (field === "raciAssignments") {
      valid = Array.isArray(value) && value.every((assignment) => record(assignment)
        && typeof assignment.profileId === "string" && typeof assignment.role === "string");
    }
    else return { ok: false, error: `Unbekanntes Feld: ${field}.` };
    if (!valid) return { ok: false, error: `Ungültiges Feld: ${field}.` };
  }
  if (Object.hasOwn(raw, "evidenceLink") && Object.hasOwn(raw, "evidenceLinks")) {
    return { ok: false, error: "Übergib entweder einen Nachweis-Link oder eine Nachweis-Linkliste." };
  }
  return { ok: true, payload: raw };
}

export type CurrentTaskForActivity = {
  title?: string | null;
  description?: string | null;
  task_type?: string | null;
  status?: string | null;
  assignee?: string | null;
  owner?: string | null;
  priority?: string | null;
  parent_task_id?: string | null;
  fixed_date?: string | null;
  evidence_link?: string | null;
};

export function profileId(value?: string) {
  return slugify(value || "");
}

export function taskAssignedToProfile(task: { assignee?: string | null; owner?: string | null }, profile?: { id?: string } | null) {
  const effectiveOwner = task.assignee?.trim() || task.owner?.trim();
  return Boolean(profile?.id && profile.id === effectiveOwner);
}

export function buildClientTaskUpdatePatch(patch: Partial<Task>, profiles: Profile[]): Partial<Task> {
  if (patch.assignee === undefined && patch.assigneeId === undefined && patch.owner === undefined && patch.ownerId === undefined) return patch;
  return { ...patch, ...taskAssigneePatch(patch.assigneeId || patch.assignee || patch.ownerId || patch.owner || "", profiles) };
}

export function taskUpdateRequestPayload(patch: Partial<Task>, expectedUpdatedAt: string): TaskUpdatePayload {
  return {
    expectedUpdatedAt,
    title: patch.title,
    description: patch.description,
    status: patch.status,
    placement: patch.placement,
    ownerId: patch.ownerId || patch.assigneeId || patch.owner || patch.assignee,
    priority: patch.priority,
    problemStatement: patch.problemStatement,
    intendedOutcome: patch.intendedOutcome,
    scopeConstraints: patch.scopeConstraints,
    acceptanceCriteria: patch.acceptanceCriteria,
    fixedDate: patch.fixedDate,
    note: patch.note,
    parentTaskId: patch.parentTaskId,
    targetDate: patch.targetDate,
    strategy: patch.strategy,
    raciAssignments: patch.raciAssignments,
    dependsOn: patch.dependsOn,
    evidenceLink: patch.evidenceLinks === undefined ? patch.evidenceLink : undefined,
    evidenceLinks: patch.evidenceLinks,
  };
}

function formatChange(previous?: string | null, next?: string | null) {
  return `${previous || "leer"} → ${next || "leer"}`;
}

export function activityMessages(payload: TaskUpdatePayload, currentTask?: CurrentTaskForActivity | null) {
  const messages: string[] = [];
  if (payload.title !== undefined && payload.title !== currentTask?.title) {
    messages.push(`Titel geändert: ${formatChange(currentTask?.title, payload.title)}`);
  }
  if (payload.description !== undefined && payload.description !== currentTask?.description) {
    messages.push("Kontext aktualisiert");
  }
  if (payload.status && currentTask?.status && payload.status !== currentTask.status) {
    messages.push(`Status geändert: ${currentTask.status} → ${payload.status}`);
  }
  const effectiveOwner = currentTask?.assignee || currentTask?.owner;
  if (payload.ownerId !== undefined && payload.ownerId !== effectiveOwner) messages.push(`Zuständigkeit geändert: ${formatChange(effectiveOwner, payload.ownerId)}`);
  if (payload.priority !== undefined && payload.priority !== currentTask?.priority) messages.push(`Priorität geändert: ${formatChange(currentTask?.priority, payload.priority)}`);
  if (payload.parentTaskId !== undefined && payload.parentTaskId !== currentTask?.parent_task_id) {
    messages.push(`${currentTask?.task_type === "sub_issue" ? "Parent-Deliverable" : "Übergeordnetes Planning Item"} geändert: ${formatChange(currentTask?.parent_task_id, payload.parentTaskId)}`);
  }
  if (payload.fixedDate !== undefined && payload.fixedDate !== currentTask?.fixed_date) {
    messages.push(`Fixtermin geändert: ${formatChange(currentTask?.fixed_date, payload.fixedDate)}`);
  }
  if (payload.problemStatement !== undefined || payload.intendedOutcome !== undefined || payload.scopeConstraints !== undefined || payload.acceptanceCriteria !== undefined) messages.push("Aufgabenbrief aktualisiert");
  if (payload.evidenceLinks !== undefined) messages.push("Nachweis-Links geändert");
  else if (payload.evidenceLink !== undefined && payload.evidenceLink !== currentTask?.evidence_link) messages.push("Nachweis-Link geändert");
  if (payload.note !== undefined) messages.push("Notiz aktualisiert");
  if (payload.dependsOn !== undefined) messages.push("Abhängigkeit aktualisiert");
  return messages;
}

export function buildTaskUpdateResponsePatch(id: string, update: Record<string, unknown>): Partial<Task> & { id: string } {
  const evidenceLinks = Array.isArray(update.evidence_links)
    ? update.evidence_links.filter((value): value is string => typeof value === "string")
    : undefined;
  return {
    id,
    ...(typeof update.assignee === "string" ? { assigneeId: update.assignee, assignee: update.assignee } : {}),
    ...(typeof update.owner === "string" ? { ownerId: update.owner, owner: update.owner } : {}),
    ...(typeof update.title === "string" ? { title: update.title } : {}),
    ...(typeof update.status === "string" ? { status: update.status } : {}),
    ...(update.placement === "backlog" || update.placement === "board" ? { placement: update.placement } : {}),
    ...(typeof update.priority === "string" ? { priority: update.priority } : {}),
    ...(update.description !== undefined ? { description: String(update.description ?? "") } : {}),
    ...(update.problem_statement !== undefined ? { problemStatement: String(update.problem_statement ?? "") } : {}),
    ...(update.intended_outcome !== undefined ? { intendedOutcome: String(update.intended_outcome ?? "") } : {}),
    ...(update.scope_constraints !== undefined ? { scopeConstraints: String(update.scope_constraints ?? "") } : {}),
    ...(update.acceptance_criteria !== undefined ? { acceptanceCriteria: String(update.acceptance_criteria ?? "") } : {}),
    ...(update.fixed_date !== undefined ? { fixedDate: String(update.fixed_date ?? "") } : {}),
    ...(evidenceLinks ? { evidenceLinks, evidenceLink: evidenceLinks[0] || "" } : {}),
  };
}
