import { afterEach, expect, test, vi } from "vitest";
import { importTestModule } from "../../helpers/vitest-module.mjs";
import { planningRouteProtocol } from "../../helpers/planning-route-protocol.mjs";

afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

test.each([
  ["founder", "synthetic-profile", 200],
  ["founder", "other-profile", 403],
  ["deputy", "other-profile", 200],
  ["viewer", "synthetic-profile", 403],
])("%s can read attendance for %s only when authorized", async (role, requestedProfile, status) => {
  const readAttendance = vi.fn((request, url) => {
    expect(request.method).toBe("GET");
    expect(url.searchParams.get("meeting_id")).toBe("eq.7");
    expect(url.searchParams.get("profile_id")).toBe(`eq.${requestedProfile}`);
    return { id: 8, meeting_id: 7, profile_id: requestedProfile, status: "present", points: 2 };
  });
  const protocol = planningRouteProtocol({ role, tables: { meetings: { id: 7, title: "Weekly" }, meeting_attendance: readAttendance } });
  const { GET } = await importTestModule("src/app/api/meetings/[id]/attendance/route.ts", { "server-only": {} });
  const response = await GET(protocol.request(`/api/meetings/7/attendance?profileId=${requestedProfile}`), { params: Promise.resolve({ id: "7" }) });
  expect(response.status).toBe(status);
  if (status === 200) {
    expect(await response.json()).toMatchObject({ attendance: { profileId: requestedProfile, meetingId: 7, points: 2 } });
    expect(readAttendance).toHaveBeenCalledOnce();
  } else {
    expect(await response.json()).not.toHaveProperty("attendance");
    expect(readAttendance).not.toHaveBeenCalled();
  }
});
