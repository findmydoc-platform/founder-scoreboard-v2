import { expect, test } from "vitest";
import { importTestModule } from "../../helpers/vitest-module.mjs";

const { loadPlanningTeamMetrics } = await importTestModule(
  "src/features/planning-items/server/planning-team-metrics-read-source.ts",
  { "server-only": {} },
);

test.each([{}, { loadHours: 19 }])("Team publishes only complete open and high-priority counts", async extra => {
  const metrics = { openTasks: 5, highPriorityTasks: 2, ...extra };
  const client = {
    rpc: async () => ({ data: { status: "ready", metrics_by_profile_id: { actor: metrics },
      coverage: "complete", source_revision: "source", evaluated_at: "2026-12-24T11:00:00Z", valid_until: null } }),
  };
  const result = await loadPlanningTeamMetrics(client, {
    authorized: true, actorProfileId: "actor", actorUserId: "user", authorityDeadline: Date.now() + 30_000,
    publicationSource: { read: async () => ({ status: "ready", revision: "source" }) },
  });
  expect(result.status).toBe("ready");
  expect(result.model.metricsByProfileId).toEqual({ actor: { openTasks: 5, highPriorityTasks: 2 } });
});
