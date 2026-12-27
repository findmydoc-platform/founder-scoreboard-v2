import type { SupabaseClient } from "@supabase/supabase-js";
import { initiativeNotificationKey, initiativeNotificationStatuses, isRetiredNotification, notificationDefinition } from "./notification-catalog";
import { ACTIVE_TASKS_TABLE } from "./planning-read-model";
import { isOperationalLeadRole } from "./platform";
import { notificationLeadRecipientFilter } from "./notification-recipient-filter";
import { normalizeStatus } from "./status";
import type { FounderEvent, NotificationEvent, PlanningShellState, PlatformRole, Task, TaskBlocker } from "./types";

type ResolutionTask = Pick<Task, "id" | "status" | "assignee" | "owner" | "taskType" | "approvalStatus" | "approvalRevision" | "proposedById" | "fixedDate">;
type ResolutionEvent = Pick<FounderEvent, "id" | "status" | "startsAt" | "audienceMode" | "participantProfileIds" | "reminderDaysBefore">;

export type NotificationResolutionContext = {
  tasks?: Map<string, ResolutionTask>;
  blockers?: Map<string, TaskBlocker[]>;
  events?: Map<string, ResolutionEvent>;
  profileRoles?: Map<string, PlatformRole>;
};

export type NotificationResolution = {
  reason: string;
} | null | undefined;

const taskInformationalTypes = new Set([
  "task.comment",
  "task.mention",
]);

function dateKey(value: Date) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Berlin",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(value);
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return `${values.year}-${values.month}-${values.day}`;
}

function isDueTodayOrOverdue(value: string, now: Date) {
  return Boolean(value) && value.slice(0, 10) <= dateKey(now);
}

function isTaskDone(task: ResolutionTask) {
  return normalizeStatus(task.status) === "Erledigt";
}

function taskFor(event: NotificationEvent, context: NotificationResolutionContext) {
  if (!context.tasks) return undefined;
  return context.tasks.get(event.entityId) || null;
}

export function initiativeNotificationResolution(
  type: string,
  recipientProfileId: string | null,
  dedupeKey: string | null | undefined,
  task: Pick<ResolutionTask, "id" | "taskType" | "approvalStatus" | "approvalRevision" | "proposedById"> | null,
) {
  if (!task || task.taskType !== "initiative") return { reason: "source_deleted" };
  if (task.approvalRevision === undefined || task.approvalStatus !== initiativeNotificationStatuses.get(type)) return { reason: "proposal_closed" };
  if (dedupeKey && dedupeKey !== initiativeNotificationKey(type, task.id, task.approvalRevision)) return { reason: "proposal_closed" };
  if (type !== "initiative.proposed" && (!recipientProfileId || recipientProfileId !== task.proposedById)) return { reason: "recipient_changed" };
  return null;
}

export function notificationResolution(
  event: NotificationEvent & { dedupeKey?: string },
  context: NotificationResolutionContext,
  now = new Date(),
): NotificationResolution {
  if (event.status !== "pending") return null;
  if (isRetiredNotification(event.type, event.entityType)) return { reason: "notification_retired" };
  const definition = notificationDefinition(event.type);
  if (!definition) return undefined;

  if (taskInformationalTypes.has(event.type)) {
    const task = taskFor(event, context);
    if (task === undefined) return undefined;
    return task ? null : { reason: "source_deleted" };
  }

  if (event.type === "task.blocker_reported") {
    const task = taskFor(event, context);
    if (task === undefined || !context.blockers) return undefined;
    if (!task) return { reason: "source_deleted" };
    if (!(context.blockers.get(event.entityId) || []).some((blocker) => blocker.status === "open")) {
      return { reason: "blocker_resolved" };
    }
    if (!event.recipientProfileId) return null;
    if (!context.profileRoles) return undefined;
    const role = context.profileRoles.get(event.recipientProfileId);
    return role && isOperationalLeadRole(role) ? null : { reason: "recipient_changed" };
  }

  if (event.type === "task.deadline_overdue") {
    const task = taskFor(event, context);
    if (task === undefined) return undefined;
    if (!task) return { reason: "source_deleted" };
    if (isTaskDone(task) || task.taskType !== "deliverable") return { reason: "deadline_completed" };
    const assignee = task.assignee || task.owner;
    if (!assignee || assignee !== event.recipientProfileId) return { reason: "recipient_changed" };
    return isDueTodayOrOverdue(task.fixedDate, now) ? null : { reason: "deadline_changed" };
  }

  if (initiativeNotificationStatuses.has(event.type)) {
    const task = taskFor(event, context);
    if (task === undefined) return undefined;
    const resolution = initiativeNotificationResolution(event.type, event.recipientProfileId, event.dedupeKey, task);
    if (resolution || event.type !== "initiative.proposed" || !event.recipientProfileId) return resolution;
    if (!context.profileRoles) return undefined;
    const role = context.profileRoles.get(event.recipientProfileId);
    return role && isOperationalLeadRole(role) ? null : { reason: "recipient_changed" };
  }

  if (event.type === "event.upcoming") {
    if (!context.events) return undefined;
    const founderEvent = context.events.get(event.entityId);
    if (!founderEvent) return { reason: "source_deleted" };
    if (founderEvent.status !== "planned") return { reason: "event_closed" };
    const startsAt = new Date(founderEvent.startsAt);
    if (Number.isNaN(startsAt.getTime())) return undefined;
    const windowStartsAt = startsAt.getTime() - Math.max(0, founderEvent.reminderDaysBefore) * 86_400_000;
    if (now.getTime() < windowStartsAt || now.getTime() > startsAt.getTime()) {
      return { reason: "event_outside_reminder_window" };
    }
    if (!event.recipientProfileId) return null;
    if (!context.profileRoles) return undefined;
    if (!context.profileRoles.has(event.recipientProfileId)) return { reason: "recipient_changed" };
    if (founderEvent.audienceMode === "selected" && !founderEvent.participantProfileIds.includes(event.recipientProfileId)) {
      return { reason: "recipient_changed" };
    }
    return null;
  }

  return definition.lifecycle === "informational" ? null : undefined;
}

export function resolveNotificationEvents(data: PlanningShellState, now = new Date()) {
  const context: NotificationResolutionContext = {
    tasks: new Map(data.tasks.map((task) => [task.id, { ...task, assignee: task.assigneeId || task.assignee, owner: task.ownerId || task.owner }])),
    blockers: new Map(data.tasks.map((task) => [task.id, data.taskBlockers.filter((blocker) => blocker.taskId === task.id)])),
    events: new Map(data.events.map((event) => [String(event.id), event])),
    profileRoles: new Map(data.profiles.map((profile) => [profile.id, profile.platformRole])),
  };
  const resolvedEventIds: number[] = [];
  const resolvedAt = now.toISOString();
  const notificationEvents = data.notificationEvents.map((event) => {
    const resolution = notificationResolution(event, context, now);
    if (!resolution) return event;
    resolvedEventIds.push(event.id);
    return { ...event, status: "resolved" as const, resolvedAt, resolutionReason: resolution.reason };
  });
  return { data: resolvedEventIds.length ? { ...data, notificationEvents } : data, resolvedEventIds };
}

type ReconciliationOptions = {
  currentProfileId?: string | null;
  platformRole?: PlatformRole | null;
  pageSize?: number;
  now?: Date;
  requireCompleteBasis?: boolean;
  readOnlyShared?: boolean;
  signal?: AbortSignal;
};

type NotificationRow = {
  id: number;
  type: string;
  actor_profile_id: string | null;
  actor_label: string | null;
  recipient_profile_id: string | null;
  entity_type: string;
  entity_id: string;
  title: string;
  body: string | null;
  target_path: string | null;
  status: NotificationEvent["status"];
  seen_at: string | null;
  dismissed_at: string | null;
  resolved_at: string | null;
  resolution_reason: string | null;
  created_at: string;
  dedupe_key?: string | null;
};

function mapRow(row: NotificationRow): NotificationEvent & { dedupeKey?: string } {
  return {
    id: row.id,
    type: row.type,
    dedupeKey: row.dedupe_key || undefined,
    actorProfileId: row.actor_profile_id || "",
    actorLabel: row.actor_label || "",
    recipientProfileId: row.recipient_profile_id || "",
    entityType: row.entity_type,
    entityId: row.entity_id,
    title: row.title,
    body: row.body || "",
    targetPath: row.target_path || "",
    status: row.status,
    seenAt: row.seen_at || "",
    dismissedAt: row.dismissed_at || "",
    resolvedAt: row.resolved_at || "",
    resolutionReason: row.resolution_reason || "",
    createdAt: row.created_at,
  };
}

function requiresTask(event: NotificationEvent) {
  return event.entityType === "task" || initiativeNotificationStatuses.has(event.type);
}

function requiresRole(event: NotificationEvent) {
  return Boolean(event.recipientProfileId) && ["task.blocker_reported", "initiative.proposed", "event.upcoming"].includes(event.type);
}

async function loadResolutionContext(supabase: SupabaseClient, events: NotificationEvent[], signal?: AbortSignal): Promise<NotificationResolutionContext> {
  const taskIds = [...new Set(events.filter(requiresTask).map((event) => event.entityId))];
  const blockerTaskIds = [...new Set(events.filter((event) => event.entityType === "task" && event.type === "task.blocker_reported").map((event) => event.entityId))];
  const founderEventIds = [...new Set(events.filter((event) => event.entityType === "founder_event").map((event) => Number(event.entityId)).filter(Number.isInteger))];
  const profileIds = [...new Set(events.filter((event) => requiresRole(event)).map((event) => event.recipientProfileId).filter(Boolean))];

  const cancellable = <T extends { abortSignal(signal: AbortSignal): T }>(query: T) => signal ? query.abortSignal(signal) : query;
  const [tasks, blockers, founderEvents, profiles] = await Promise.all([
    taskIds.length ? cancellable(supabase.from(ACTIVE_TASKS_TABLE).select("id,status,assignee,owner,task_type,approval_status,approval_revision,proposed_by,fixed_date").in("id", taskIds)) : Promise.resolve({ data: [], error: null }),
    blockerTaskIds.length ? cancellable(supabase.from("task_blockers").select("id,task_id,profile_id,reason,impact,needs_help_from,status,created_at,resolved_at").in("id", blockerTaskIds)) : Promise.resolve({ data: [], error: null }),
    founderEventIds.length ? cancellable(supabase.from("founder_events").select("id,status,starts_at,audience_mode,participant_profile_ids,reminder_days_before").in("id", founderEventIds)) : Promise.resolve({ data: [], error: null }),
    profileIds.length ? cancellable(supabase.from("profiles").select("id,platform_role").in("id", profileIds)) : Promise.resolve({ data: [], error: null }),
  ]);

  const taskRows = tasks.error || !Array.isArray(tasks.data) ? undefined : new Map(tasks.data.map((row) => [row.id, {
    id: row.id,
    status: row.status,
    assignee: row.assignee || "",
    owner: row.owner || "",
    taskType: row.task_type,
    approvalStatus: row.approval_status,
    approvalRevision: row.approval_revision,
    proposedById: row.proposed_by || "",
    fixedDate: row.fixed_date || "",
  }]));
  const blockerMap = blockers.error || !Array.isArray(blockers.data) ? undefined : new Map<string, TaskBlocker[]>();
  if (blockerMap) {
    for (const row of blockers.data || []) {
      const current = blockerMap.get(row.task_id) || [];
      current.push({ id: row.id, taskId: row.task_id, profileId: row.profile_id || "", reason: row.reason, impact: row.impact || "", needsHelpFrom: row.needs_help_from || "", status: row.status, createdAt: row.created_at, resolvedAt: row.resolved_at || "" });
      blockerMap.set(row.task_id, current);
    }
  }

  return {
    tasks: taskRows,
    blockers: blockerMap,
    events: founderEvents.error || !Array.isArray(founderEvents.data) ? undefined : new Map(founderEvents.data.map((row) => [String(row.id), { id: row.id, status: row.status, startsAt: row.starts_at, audienceMode: row.audience_mode, participantProfileIds: row.participant_profile_ids || [], reminderDaysBefore: Number(row.reminder_days_before || 0) }])),
    profileRoles: profiles.error || !Array.isArray(profiles.data) ? undefined : new Map(profiles.data.map((row) => [row.id, row.platform_role as PlatformRole])),
  };
}

export async function reconcileNotificationEvents(supabase: SupabaseClient, options: ReconciliationOptions = {}) {
  const pageSize = Math.min(Math.max(options.pageSize || 200, 1), 500);
  const now = options.now || new Date();
  let cursor = 0;
  let checked = 0;
  let resolved = 0;
  let durable = false;
  // Berlin day transitions occur on UTC hour boundaries. Expiring each hour is
  // conservative and also bounds results that have no time-sensitive rows.
  let validUntil = (Math.floor(now.getTime() / 3_600_000) + 1) * 3_600_000;
  const success = () => ({ ok: true as const, checked, resolved, error: "", ...(options.requireCompleteBasis ? { observedAt: now.toISOString(), validUntil: new Date(validUntil).toISOString() } : {}) });

  while (true) {
    if (!durable && options.signal?.aborted) return { ok: false, checked, resolved, error: "Notification reconciliation was cancelled." };
    let query = supabase
      .from("notification_events")
      .select("id,type,actor_profile_id,actor_label,recipient_profile_id,entity_type,entity_id,title,body,target_path,status,seen_at,dismissed_at,resolved_at,resolution_reason,created_at,dedupe_key")
      .eq("status", "pending")
      .gt("id", cursor)
      .order("id", { ascending: true })
      .limit(pageSize);
    if (options.currentProfileId) {
      query = options.platformRole && isOperationalLeadRole(options.platformRole)
        ? query.or(notificationLeadRecipientFilter(options.currentProfileId))
        : query.eq("recipient_profile_id", options.currentProfileId);
    }
    if (!durable && options.signal) query = query.abortSignal(options.signal);

    const result = await query;
    if (result.error) return { ok: false, checked, resolved, error: result.error.message };
    if (!durable && options.signal?.aborted) return { ok: false, checked, resolved, error: "Notification reconciliation was cancelled." };
    const rows = (result.data || []) as NotificationRow[];
    if (!rows.length) return success();
    cursor = rows[rows.length - 1].id;
    const events = rows.map(mapRow);
    checked += events.length;
    const current = events.filter(event => !isRetiredNotification(event.type, event.entityType));
    const context = await loadResolutionContext(supabase, current, durable ? undefined : options.signal);
    if (!durable && options.signal?.aborted) return { ok: false, checked, resolved, error: "Notification reconciliation was cancelled." };
    if (options.requireCompleteBasis && current.some(event =>
      requiresTask(event) && !context.tasks
      || event.type === "task.blocker_reported" && !context.blockers
      || event.type === "event.upcoming" && !context.events
      || requiresRole(event) && !context.profileRoles
    )) return { ok: false, checked, resolved, error: "Notification resolution basis is unavailable." };
    if (options.requireCompleteBasis) {
      for (const event of events) {
        if (event.type !== "event.upcoming") continue;
        const source = context.events?.get(event.entityId);
        if (!source) continue;
        const boundary = Date.parse(source.startsAt);
        if (!Number.isFinite(boundary)) return { ok: false, checked, resolved, error: "Notification temporal basis is unavailable." };
        if (boundary >= now.getTime()) validUntil = Math.min(validUntil, boundary);
      }
    }
    const byReason = new Map<string, number[]>();
    for (const event of events) {
      const resolution = notificationResolution(event, context, now);
      if (!resolution) continue;
      byReason.set(resolution.reason, [...(byReason.get(resolution.reason) || []), event.id]);
    }

    if (options.readOnlyShared && byReason.size) return { ok: false as const, checked, resolved, error: "Independent reconciliation required." };

    for (const [reason, ids] of byReason) {
      if (!durable && options.signal?.aborted) return { ok: false, checked, resolved, error: "Notification reconciliation was cancelled." };
      durable = true;
      const update = await supabase
        .from("notification_events")
        .update({ status: "resolved", resolved_at: now.toISOString(), resolution_reason: reason })
        .in("id", ids)
        .eq("status", "pending");
      if (update.error) return { ok: false, checked, resolved, error: update.error.message };
      resolved += ids.length;
    }
    if (rows.length < pageSize) return success();
  }
}

export async function persistResolvedNotificationEvents(supabase: SupabaseClient, data: PlanningShellState) {
  const result = await reconcileNotificationEvents(supabase);
  return result.ok ? resolveNotificationEvents(data).data : data;
}
