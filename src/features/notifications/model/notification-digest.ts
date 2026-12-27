import { createNotificationPayload, initiativeNotificationKey } from "@/lib/notification-catalog";
import { normalizeStatus } from "@/lib/status";

type TaskRow = {
  id: string;
  title: string;
  description: string | null;
  status: string | null;
  priority: string | null;
  assignee: string | null;
  owner: string | null;
  fixed_date: string | null;
  task_type: string | null;
  approval_status: string | null;
  proposed_by: string | null;
  approval_revision: number;
};

type BlockerRow = {
  id: number;
  task_id: string;
  profile_id: string | null;
  reason: string;
  impact: string | null;
  status: string;
};

type FounderEventRow = {
  id: number;
  title: string;
  starts_at: string;
  location: string | null;
  description: string | null;
  reminder_revision: number;
  reminder_days_before: number;
  reminder_generated_at: string | null;
  status: string;
};

type NotificationDigestCandidate = {
  actorProfileId: string | null;
  recipientProfileId: string | null;
  entityId: string;
  title: string;
  body: string;
  dedupeKey: string;
} & (
  { type: "task.deadline_overdue" | "task.blocker_reported"; entityType: "task" }
  | { type: "initiative.proposed"; entityType: "initiative" }
);

const groupRecipient = "space";

function berlinDateKey(date = new Date()) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Berlin",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date);
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return `${values.year}-${values.month}-${values.day}`;
}

function isDueTodayOrOverdue(value: string | null, today: string) {
  if (!value) return false;
  return value.slice(0, 10) <= today;
}

function isReminderWindowReached(event: FounderEventRow, now: Date) {
  if (event.status !== "planned" || event.reminder_generated_at) return false;
  const startsAt = new Date(event.starts_at);
  if (Number.isNaN(startsAt.getTime())) return false;
  const reminderAt = startsAt.getTime() - event.reminder_days_before * 86_400_000;
  return reminderAt <= now.getTime() && startsAt.getTime() >= now.getTime();
}

function dedupeKey(type: string, entityType: string, entityId: string, dateKey: string, recipient = groupRecipient) {
  return `${type}:${entityType}:${entityId}:${recipient}:${dateKey}`;
}

function taskBody(task: TaskRow, fallback: string) {
  const assignee = task.assignee || task.owner;
  const assigneeText = assignee ? `Zuständig: ${assignee}. ` : "";
  const priority = task.priority ? `Priorität: ${task.priority}. ` : "";
  return `${assigneeText}${priority}${task.description || fallback}`.slice(0, 700);
}

function eventBody(event: FounderEventRow) {
  const startsAt = new Intl.DateTimeFormat("de-DE", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "Europe/Berlin",
  }).format(new Date(event.starts_at));
  const location = event.location ? ` Ort: ${event.location}.` : "";
  const description = event.description ? ` ${event.description}` : "";
  return `Start: ${startsAt}.${location}${description}`.slice(0, 700);
}

export function buildNotificationDigest(
  tasks: readonly TaskRow[],
  blockers: readonly BlockerRow[],
  events: readonly FounderEventRow[],
  now: Date,
) {
  const today = berlinDateKey(now);
  const tasksById = new Map(tasks.map((task) => [task.id, task]));

  const candidates: NotificationDigestCandidate[] = [];
  for (const task of tasks) {
    if (task.task_type === "initiative" && task.approval_status === "proposed") {
      candidates.push({
        type: "initiative.proposed",
        actorProfileId: task.proposed_by || null,
        recipientProfileId: null,
        entityType: "initiative",
        entityId: task.id,
        title: `Freigabe offen: ${task.title}`,
        body: "Diese Initiative wartet auf eine Freigabeentscheidung.",
        dedupeKey: initiativeNotificationKey("initiative.proposed", task.id, task.approval_revision),
      });
    }

    const assignee = task.assignee || task.owner;
    if (task.task_type === "deliverable" && assignee && normalizeStatus(task.status || "") !== "Erledigt" && isDueTodayOrOverdue(task.fixed_date, today)) {
      candidates.push({
        type: "task.deadline_overdue",
        actorProfileId: assignee,
        recipientProfileId: assignee,
        entityType: "task",
        entityId: task.id,
        title: `Überfällig: ${task.title}`,
        body: taskBody(task, `Der Fixtermin war am ${task.fixed_date}. Bitte prüfe den aktuellen Stand.`),
        dedupeKey: dedupeKey("task.deadline_overdue", "task", task.id, today, assignee),
      });
    }
  }

  for (const blocker of blockers) {
    const task = tasksById.get(blocker.task_id);
    if (!task) continue;
    candidates.push({
      type: "task.blocker_reported",
      actorProfileId: blocker.profile_id,
      recipientProfileId: null,
      entityType: "task",
      entityId: blocker.task_id,
      title: `Blocker offen: ${task?.title || blocker.task_id}`,
      body: `${blocker.reason}${blocker.impact ? ` Impact: ${blocker.impact}` : ""}`.slice(0, 700),
      dedupeKey: dedupeKey("task.blocker_reported", "task", blocker.task_id, today),
    });
  }

  // Keep each event compact. Storage checks its current revision and expands
  // the audience while deciding which recipients still need a reminder.
  const reminders = events.filter(event => isReminderWindowReached(event, now)).map(event => ({
    type: "event.upcoming",
    entity_type: "founder_event",
    entity_id: String(event.id),
    reminder_revision: event.reminder_revision,
    title: "Event steht bald an: " + event.title,
    body: eventBody(event),
  }));
  return {
    dateKey: today,
    entries: [...candidates.map(candidate => createNotificationPayload(candidate.type, candidate)), ...reminders],
  };
}
