import assert from "node:assert/strict";
import { test } from "vitest";
import { importTestModule } from "../../helpers/vitest-module.mjs";
import { isDeliverablePlacement } from "../../../src/features/planning-items/model/planning-item-domain";
import { normalizePatchTaskStatus } from "../../../src/features/planning-items/model/planning-item-normalization";

const actors = await importTestModule(
  "src/features/planning-items/model/planning-actor-context-server.ts",
  {
    "server-only": {},
    "./actor-context": await importTestModule(
      "src/features/planning-items/model/actor-context.ts",
    ),
  },
);

test("work updates accept delivery statuses and the two explicit placements", () => {
  for (const status of ["Offen", "In Arbeit", "Blockiert", "Erledigt"]) {
    assert.deepEqual(normalizePatchTaskStatus(status), { ok: true, value: status });
  }
  for (const status of ["Review", "Pausiert", "Nacharbeit"]) {
    assert.equal(normalizePatchTaskStatus(status).ok, false);
  }
  for (const value of ["backlog", "board"]) assert.equal(isDeliverablePlacement(value), true);
  for (const value of [null, "", "sprint"]) assert.equal(isDeliverablePlacement(value), false);
});

test("trusted server adapters create the three actor credential variants", () => {
  assert.deepEqual(
    actors.actorContextFromSessionAuth({
      ok: true,
      profile: { id: "profile-1", platformRole: "founder", name: "Ignored" },
    }),
    {
      ok: true,
      actor: {
        profileId: "profile-1",
        platformRole: "founder",
        credential: { kind: "session" },
        capabilities: { operationalCorrection: false },
      },
    },
  );

  assert.deepEqual(
    actors.actorContextFromPlanningTokenAuth({
      ok: true,
      profile: { id: "profile-2", platformRole: "deputy" },
      tokenId: "token-1",
      scopes: ["read:planning-context", "write:planning-items:update"],
      canApprove: true,
    }),
    {
      ok: true,
      actor: {
        profileId: "profile-2",
        platformRole: "deputy",
        credential: {
          kind: "planningToken",
          tokenId: "token-1",
          scopes: ["read:planning-context", "write:planning-items:update"],
        },
      },
    },
  );

  assert.deepEqual(
    actors.actorContextFromLocalDevelopmentProfile({ id: "profile-3", platformRole: "ceo" }),
    {
      ok: true,
      actor: {
        profileId: "profile-3",
        platformRole: "ceo",
        credential: { kind: "localDevelopment" },
      },
    },
  );
});

test("actor adapters fail closed and ignore caller capability metadata", () => {
  assert.deepEqual(
    actors.actorContextFromSessionAuth({ ok: false, profile: { id: "injected", platformRole: "ceo" } }),
    { ok: false, reason: "authenticationRejected" },
  );
  assert.deepEqual(
    actors.actorContextFromSessionAuth({ ok: true, profile: null }),
    { ok: false, reason: "profileMissing" },
  );
  assert.deepEqual(
    actors.actorContextFromLocalDevelopmentProfile({ id: "", platformRole: "ceo" }),
    { ok: false, reason: "invalidProfile" },
  );
  assert.deepEqual(
    actors.actorContextFromPlanningTokenAuth({
      ok: true,
      profile: { id: "profile-2", platformRole: "founder" },
      tokenId: "token-1",
      scopes: ["write:anything"],
    }),
    { ok: false, reason: "invalidCredential" },
  );
});
