export const notificationCatalog = {
  "google_chat.test": { lifecycle: "informational", label: "Test", eventLabel: "Google-Chat-Testnachricht", tone: "slate", digest: true, directDm: true },
  "platform_release.published": { lifecycle: "informational", label: "Platform-Release", eventLabel: "Platform-Release veröffentlicht", tone: "blue", digest: false, directDm: false },
  "initiative.proposed": { lifecycle: "actionable", label: "Freigabe offen", eventLabel: "Initiative zur Freigabe vorgeschlagen", tone: "amber", digest: true, directDm: false },
  "planning_item.approved": { lifecycle: "informational", label: "Freigegeben", eventLabel: "Initiative freigegeben", tone: "emerald", digest: true, directDm: true },
  "planning_item.returned": { lifecycle: "actionable", label: "Überarbeitung", eventLabel: "Initiative zur Überarbeitung zurückgegeben", tone: "amber", digest: true, directDm: true },
  "planning_item.rejected": { lifecycle: "informational", label: "Abgelehnt", eventLabel: "Initiative abgelehnt", tone: "red", digest: true, directDm: true },
  "task.blocker_reported": { lifecycle: "actionable", label: "Blocker", eventLabel: "Blocker gemeldet", tone: "red", digest: true, directDm: true },
  "task.comment": { lifecycle: "informational", label: "Kommentar", eventLabel: "Kommentar", tone: "slate", digest: false, directDm: false },
  "task.mention": { lifecycle: "informational", label: "Erwähnung", eventLabel: "Erwähnung", tone: "blue", digest: true, directDm: true },
  "task.deadline_overdue": { lifecycle: "actionable", label: "Überfällig", eventLabel: "Überfällig", tone: "red", digest: true, directDm: true },
  "event.upcoming": { lifecycle: "actionable", label: "Event", eventLabel: "Event-Erinnerung", tone: "blue", digest: true, directDm: true },
} as const;

export const initiativeNotificationStatuses: ReadonlyMap<string, string> = new Map([
  ["initiative.proposed", "proposed"],
  ["planning_item.returned", "draft"],
  ["planning_item.rejected", "rejected"],
  ["planning_item.approved", "approved"],
]);

export function initiativeNotificationKey(type: string, id: string, revision: number) {
  return `${type}:initiative:${id}:revision:${revision}`;
}

const retiredNotificationEntities = new Set(["meeting", "sprint", "sprint_commitment", "score_objection", "task_review"]);
const retiredNotificationPrefixes = ["task.review", "sprint.", "sprint_", "meeting.", "score.", "score_"];

// Apply before counting or limiting an inbox page. The SQL snapshot uses the same visibility rules.
export const visibleNotificationFilter = `and(${[
  "type.not.in.(task.proposed,google_chat.test)",
  `entity_type.not.in.(${[...retiredNotificationEntities, "google_chat_test"].join(",")})`,
  ...retiredNotificationPrefixes.map(prefix => `type.not.like.${prefix}*`),
  `or(type.not.in.(${[...initiativeNotificationStatuses.keys()].join(",")}),entity_type.eq.initiative)`,
].join(",")})`;

export function isRetiredNotification(type: string, entityType: string) {
  return retiredNotificationEntities.has(entityType)
    || retiredNotificationPrefixes.some(prefix => type.startsWith(prefix))
    || type === "task.proposed"
    || initiativeNotificationStatuses.has(type) && entityType !== "initiative"
    || (type === "google_chat.test") !== (entityType === "google_chat_test");
}

export function isVisibleNotification(type: string, entityType: string) {
  return type !== "google_chat.test" && !isRetiredNotification(type, entityType);
}

export type NotificationType = keyof typeof notificationCatalog;
export type NotificationLifecycleClass = (typeof notificationCatalog)[NotificationType]["lifecycle"];
export type NotificationBadgeTone = (typeof notificationCatalog)[NotificationType]["tone"] | "slate";

export type NotificationPayloadInput = {
  actorProfileId?: string | null;
  recipientProfileId?: string | null;
  entityType: string;
  entityId: string;
  title: string;
  body?: string;
  dedupeKey?: string | null;
  targetPath?: string | null;
};

export function isKnownNotificationType(type: string): type is NotificationType {
  return Object.prototype.hasOwnProperty.call(notificationCatalog, type);
}

export function notificationDefinition(type: string) {
  return isKnownNotificationType(type) ? notificationCatalog[type] : null;
}

export function createNotificationPayload(type: NotificationType, input: NotificationPayloadInput) {
  return {
    type,
    actor_profile_id: input.actorProfileId || null,
    recipient_profile_id: input.recipientProfileId || null,
    entity_type: input.entityType,
    entity_id: input.entityId,
    title: input.title,
    body: input.body || "",
    ...(input.dedupeKey ? { dedupe_key: input.dedupeKey } : {}),
    ...(input.targetPath ? { target_path: input.targetPath } : {}),
  };
}

export const googleChatDigestEventTypes = Object.entries(notificationCatalog)
  .filter(([type, definition]) => definition.digest && type !== "google_chat.test")
  .map(([type]) => type) as NotificationType[];

export const googleChatDirectDmEventTypes = Object.entries(notificationCatalog)
  .filter(([type, definition]) => definition.directDm && type !== "google_chat.test")
  .map(([type]) => type) as NotificationType[];

export function notificationEventLabel(type: string) {
  return notificationDefinition(type)?.eventLabel || type;
}

export function notificationTypeLabel(type: string) {
  return notificationDefinition(type)?.label || "Hinweis";
}

export function notificationBadgeTone(type: string): NotificationBadgeTone {
  return notificationDefinition(type)?.tone || "slate";
}

export function shouldSendToGoogleChatDigest(type: string) {
  return Boolean(notificationDefinition(type)?.digest);
}

export function canDeliverNotificationInGoogleChat(type: string, entityType: string) {
  return shouldSendToGoogleChatDigest(type) && !isRetiredNotification(type, entityType);
}

export function shouldSendToGoogleChatDm(type: string) {
  return Boolean(notificationDefinition(type)?.directDm);
}

export function notificationChannelLabel(type: string) {
  return shouldSendToGoogleChatDigest(type) ? "Sammelmeldung" : "Nur in der App";
}
