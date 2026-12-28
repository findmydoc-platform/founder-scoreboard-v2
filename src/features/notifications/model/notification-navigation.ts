import type { NotificationActionResult } from "@/features/planning/model/planning-notifications-state";

export async function navigateAfterNotificationStatusUpdate(
  updateStatus: () => Promise<NotificationActionResult>,
  navigate: () => void,
  isCurrent: () => boolean,
) {
  const result = await updateStatus();
  if (result.ok && result.phase === "saved" && isCurrent()) navigate();
}
