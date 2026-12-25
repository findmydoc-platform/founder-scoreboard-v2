import assert from "node:assert/strict";
import { NextRequest, NextResponse } from "next/server";
import { test } from "vitest";
import { importTestModule } from "../../helpers/vitest-module.mjs";

const apiResponse = {
  apiError: (message, status) => NextResponse.json({ error: message }, { status }),
  authzError: () => NextResponse.json({ error: "Unauthorized" }, { status: 401 }),
};

test("the Backlog API rejects retired Sprint support and retains independent controls", async () => {
  const calls = [];
  const support = await importTestModule("src/features/backlog/model/backlog-support.ts");
  const { GET } = await importTestModule("src/app/api/backlog-data/route.ts", {
    "@/features/backlog/model/backlog-rank-target": { normalizeBacklogRank: () => null },
    "@/features/backlog/model/backlog-selection": { normalizeBacklogSelection: () => null },
    "@/features/backlog/model/backlog-support": support,
    "@/lib/api-response": apiResponse,
    "@/features/planning/server/planning-api-context": {
      requirePlanningContext: async () => ({
        ok: true,
        permission: { profile: { id: "founder", platformRole: "founder" } },
        planning: {
          loadBacklog: async (query) => {
            calls.push(query);
            return { status: "ready", model: { controls: { levelTotals: { deliverable: 42 } } }, readAuthority: { deadline: Date.now() + 60_000 } };
          },
        },
      }),
    },
  });
  const request = (area) => {
    const scope = JSON.stringify({ view: "backlog-support", area, day: "2026-12-24" });
    return new NextRequest(`https://founderops.example/api/backlog-data?scope=${encodeURIComponent(scope)}`);
  };

  assert.equal((await GET(request("sprints"))).status, 400);
  assert.deepEqual(calls, []);

  const controls = await GET(request("controls"));
  assert.equal(controls.status, 200);
  assert.equal((await controls.json()).model.controls.levelTotals.deliverable, 42);
  assert.deepEqual(calls, [{ view: "backlog-support", area: "controls", day: "2026-12-24" }]);
});

test("Team defaults to people, and authorizes before rejecting unsupported scopes", async () => {
  let allowed = true;
  const calls = [];
  const { GET } = await importTestModule("src/app/api/team-data/route.ts", {
    "@/lib/api-response": apiResponse,
    "@/lib/credentials": {
      authorizeCredentialAction: async ({ action }) => {
        assert.equal(action, "team.read");
        return allowed ? {
          ok: true,
          profile: { id: "founder" },
          resource: {
            loadTeamPeople: async () => {
              calls.push("people");
              return { status: "ready", model: { people: [{ id: "founder" }] } };
            },
            loadTeamMetrics: async () => {
              calls.push("metrics");
              return { status: "ready", model: {} };
            },
          },
        } : { ok: false };
      },
    },
    "@/app/api/supporting-workspace-route": {
      supportingWorkspaceGet: async () => NextResponse.json({ model: { people: [], items: [] } }),
    },
  });
  const request = (suffix = "") => new NextRequest(`https://founderops.example/api/team-data${suffix}`);

  assert.equal((await GET(request("?area=unknown"))).status, 400);
  assert.deepEqual(calls, []);
  allowed = false;
  assert.equal((await GET(request("?area=unknown"))).status, 401);
  assert.deepEqual(calls, []);
  allowed = true;
  for (const suffix of ["", "?area=people"]) {
    const response = await GET(request(suffix));
    assert.equal(response.status, 200);
    assert.deepEqual((await response.json()).model, { people: [{ id: "founder" }] });
  }
  assert.equal((await GET(request("?area=metrics"))).status, 200);
  assert.deepEqual(calls, ["people", "people", "metrics"]);
});
