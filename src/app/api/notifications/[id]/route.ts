import { NextResponse, type NextRequest } from "next/server";
import { authorizeCredentialAction } from "@/lib/credentials";
import { apiError, authzError, readJsonPayload } from "@/lib/api-response";
import { canManageNotificationEvent, type NotificationUserAction } from "@/lib/notification-lifecycle";

type NotificationStatusPayload = {
  action?: NotificationUserAction;
};

export async function PATCH(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  const permission = await authorizeCredentialAction({ credential: { kind: "session-request", request }, action: "notification.status.write", targetId: id });
  if (!permission.ok) return authzError(permission);
  const payload = await readJsonPayload<NotificationStatusPayload>(request, {});
  const action = payload.action;
  if (!action || !["seen", "dismiss"].includes(action)) {
    return apiError("Ungültige Notification-Aktion.", 400);
  }

  const notificationId = Number(id);
  if (!Number.isInteger(notificationId) || notificationId <= 0) {
    return apiError("Ungültige Notification.", 400);
  }

  const { resource, profile } = permission;
  async function readEvent() {
    const { data: event, error } = await resource.readNotification();
    if (error || !event) return apiError("Notification wurde nicht gefunden.", 404);
    if (!canManageNotificationEvent(profile, event.recipient_profile_id)) {
      return apiError("Keine Berechtigung für diese Notification.", 403);
    }
    return event;
  }

  let event = await readEvent();
  if (event instanceof Response) return event;

  while (event.status === "pending" && (action === "dismiss" || !event.seen_at)) {
    const { error, status } = await resource.saveNotificationStatus(action);
    if (error) return apiError("Die Benachrichtigung konnte nicht aktualisiert werden.", 500);
    if (status) return NextResponse.json({ ok: true, action, status });

    // Only a concurrent first view can leave a pending event needing one more dismiss attempt.
    const latest = await readEvent();
    if (latest instanceof Response) return latest;
    if (latest.status === "pending" && (event.seen_at || !latest.seen_at || latest.recipient_profile_id !== event.recipient_profile_id)) {
      return apiError("Der Stand der Benachrichtigung konnte nicht bestätigt werden.", 409);
    }
    event = latest;
  }
  return NextResponse.json({ ok: true, action, status: event.status });
}
