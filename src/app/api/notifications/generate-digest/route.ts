import { NextResponse, type NextRequest } from "next/server";
import { authorizeCredentialAction } from "@/lib/credentials";
import { apiError, authzError, supabaseUnavailable } from "@/lib/api-response";
import type { NotificationDigestCandidate } from "@/lib/credentials/notification-delivery-types";
import { initiativeNotificationKey } from "@/lib/notification-catalog";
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
  category: string;
  starts_at: string;
  ends_at: string | null;
  location: string | null;
  description: string | null;
  audience_mode: "all" | "selected";
  participant_profile_ids: string[] | null;
  reminder_days_before: number;
  reminder_generated_at: string | null;
  status: string;
};

type ProfileRow = {
  id: string;
  platform_role: string | null;
};

const groupRecipient = "space";

function safeLimit(value: unknown) {
  const limit = Number(value || 20);
  if (!Number.isFinite(limit)) return 20;
  return Math.max(1, Math.min(50, Math.round(limit)));
}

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
  const reminderAt = new Date(startsAt);
  reminderAt.setDate(reminderAt.getDate() - event.reminder_days_before);
  return reminderAt.getTime() <= now.getTime() && startsAt.getTime() >= now.getTime();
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

async function generateDigest(request: NextRequest) {
  const payload = (await request.json().catch(() => ({}))) as {limit?:number;dryRun?:boolean};
  const limit = safeLimit(payload.limit), dryRun = Boolean(payload.dryRun);
  const permission = await authorizeCredentialAction({credential:{kind:"notification-delivery-request",request},action:"notifications.digest.generate",limit,dryRun});
  if (!permission.ok) return permission.status === 501 ? supabaseUnavailable() : authzError(permission);
  const digest = permission.digest;
  const today = berlinDateKey();
  const now = new Date();

  const [
    taskResult,
    blockerResult,
    eventResult,
    profileResult,
  ] = await digest.sources();

  const firstError = [taskResult, blockerResult, eventResult, profileResult].find((result) => result.error)?.error;
  if (firstError) return apiError(firstError.message, 500);

  const tasks = (taskResult.data || []) as TaskRow[];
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

  for (const blocker of (blockerResult.data || []) as BlockerRow[]) {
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

  const activeProfileIds = ((profileResult.data || []) as ProfileRow[]).map((profile) => profile.id);
  for (const event of (eventResult.data || []) as FounderEventRow[]) {
    if (!isReminderWindowReached(event, now)) continue;
    const recipientProfileIds = event.audience_mode === "selected"
      ? (event.participant_profile_ids || []).filter(Boolean)
      : activeProfileIds;
    if (!recipientProfileIds.length) continue;
    for (const profileId of recipientProfileIds) {
      candidates.push({
        type: "event.upcoming",
        actorProfileId: null,
        recipientProfileId: profileId,
        entityType: "founder_event",
        entityId: String(event.id),
        title: `Event steht bald an: ${event.title}`,
        body: eventBody(event),
        dedupeKey: dedupeKey("event.upcoming", "founder_event", String(event.id), today, profileId),
      });
    }
  }

  const limitedCandidates = candidates.slice(0, limit);
  const candidateKeys = limitedCandidates.map((candidate) => candidate.dedupeKey);
  const existingResult = candidateKeys.length
    ? await digest.existing(candidateKeys)
    : { data: [] };

  if ("error" in existingResult && existingResult.error) {
    return apiError(existingResult.error.message, 500);
  }

  const existingKeys = new Set((existingResult.data || []).map((row: { dedupe_key: string | null }) => row.dedupe_key).filter(Boolean));
  const toCreate = limitedCandidates.filter((candidate) => !existingKeys.has(candidate.dedupeKey));
  const generatedReminderEventIds = new Set(
    toCreate
      .filter((candidate) => candidate.type === "event.upcoming" && candidate.entityType === "founder_event")
      .map((candidate) => Number(candidate.entityId))
      .filter((id) => Number.isFinite(id)),
  );

  if (!dryRun && toCreate.length) {
    const insertResult = await digest.create(toCreate);
    if (insertResult.error) return apiError(insertResult.error.message, 500);
  }

  if (!dryRun && generatedReminderEventIds.size) {
    const updateResult = await digest.markReminders(now.toISOString());
    if (updateResult.error) return apiError(updateResult.error.message, 500);
  }

  return NextResponse.json({
    ok: true,
    dryRun,
    dateKey: today,
    checked: candidates.length,
    considered: limitedCandidates.length,
    created: dryRun ? 0 : toCreate.length,
    skippedDedupe: limitedCandidates.length - toCreate.length,
    candidates: dryRun ? limitedCandidates.map((candidate) => ({
      type: candidate.type,
      entityType: candidate.entityType,
      entityId: candidate.entityId,
      title: candidate.title,
      dedupeKey: candidate.dedupeKey,
    })) : [],
  });
}

export async function POST(request:NextRequest) {
  try { return await generateDigest(request); }
  catch (error) {
    if (error instanceof Error && "status" in error && typeof error.status === "number") return NextResponse.json({error:error.message,...("code" in error && error.code ? {code:error.code}:{})},{status:error.status});
    return apiError("Erinnerungen konnten nicht erstellt werden.",500);
  }
}
