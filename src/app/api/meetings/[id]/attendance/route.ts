import { NextResponse, type NextRequest } from "next/server";
import { requirePlanningContext } from "@/features/planning/server/planning-api-context";
import { mapMeetingAttendance } from "@/lib/planning-meeting-mappers";
import { apiError } from "@/lib/api-response";

export async function GET(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  const apiContext = await requirePlanningContext(request, "planning.attendance.read", id);
  if (!apiContext.ok) return apiContext.response;
  const { planning, permission } = apiContext;
  const profileId = request.nextUrl.searchParams.get("profileId") || permission.profile?.id || "";
  if (!Number.isSafeInteger(Number(id)) || Number(id) <= 0 || !profileId) return apiError("Ungültiges Meeting oder Profil.", 400);
  const isLead = permission.profile?.platformRole === "ceo" || permission.profile?.platformRole === "deputy";
  if (!isLead && profileId !== permission.profile?.id) return apiError("Founder können nur ihre eigene Weekly-Rückmeldung prüfen.", 403);
  const meeting = await planning.readAttendanceMeeting();
  if (meeting.error || !meeting.data) return apiError("Meeting wurde nicht gefunden.", 404);
  const result = await planning.readAttendance(profileId);
  if (result.error) return apiError("Weekly-Rückmeldung konnte nicht geladen werden.", result.error.code === "42501" ? 403 : 503);
  return NextResponse.json({ attendance: result.data ? mapMeetingAttendance(result.data) : null });
}
