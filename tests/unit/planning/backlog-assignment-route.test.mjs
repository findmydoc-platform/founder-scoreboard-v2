import assert from "node:assert/strict";
import { afterEach, test, vi } from "vitest";
import { importTestModule } from "../../helpers/vitest-module.mjs";
import { planningRouteProtocol } from "../../helpers/planning-route-protocol.mjs";
const handler = await importTestModule("src/features/planning-items/model/planning-items-browser-task-update.ts", { "server-only": {} });
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });
const revision = "2026-10-28T00:00:00.000Z", sprintRevision = "2026-10-28T00:01:00.000Z";
function setup(admin) {
  return planningRouteProtocol({
    role: admin ? "viewer" : "ceo",
    snapshot: { eligible: admin, active: admin, expiresAt: admin ? new Date(Date.now() + 3600000).toISOString() : null },
  });
}
test.each([false,true])("single Browser update rejects retired Sprint assignment (administrator %s)", async admin => {
 const protocol = setup(admin); const response = await handler.handleBrowserTaskUpdate(protocol.request("/api/tasks/a", "PATCH", { expectedUpdatedAt: revision, sprintId: "sprint", expectedSprintUpdatedAt: sprintRevision }), { params: Promise.resolve({ id: "a" }) });
 assert.equal(response.status, 400); assert.equal(protocol.calls.some(call => call.name.endsWith("transaction_v2")), false);
});
