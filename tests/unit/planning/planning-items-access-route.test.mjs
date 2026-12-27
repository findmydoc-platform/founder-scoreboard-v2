import assert from "node:assert/strict";

import { test } from "vitest";

import { importTestModule } from "../../helpers/vitest-module.mjs";


const contract = await importTestModule(
  "src/features/planning-items/model/planning-items-contract.ts",
);



const basePermission = {
  ok: true,
  supabase: {},
  profile: { id: "profile-1", platformRole: "ceo" },
  tokenId: "token-1",
  tokenHint: "…a8F31x",
  scopes: ["read:planning-context", "write:planning-items:create"],
  scopeGranted: true,
  expiresAt: "2026-09-03T10:00:00Z",
  evaluatedAt: "2026-08-19T10:00:00Z",
  remainingSeconds: 1_296_000,
};

async function loadRoute(authResult) {
  return importTestModule(
    "src/features/planning-items/model/planning-items-route.ts",
    {
      "next/server": {
        NextResponse: {
          json: (body, init = {}) => Response.json(body, init),
        },
      },
      "@/features/planning-items/model/planning-items-contract": contract,
      "@/lib/credentials": {
        authorizeCredentialAction: async input => {
          if (!authResult.ok) return authResult;
          const base = input.operation === "planningContext.read" ? "read:planning-context" : input.operation === "planningItems.create" ? "write:planning-items:create" : "write:planning-items:update";
          return { ...authResult, requiredScopes: [base], missingScopes: authResult.scopes.includes(base) ? [] : [base], planningItems: { requireGitHubSync: () => {
            const requiredScopes = contract.TEAM_PLANNING_ITEM_SCOPES.filter(scope => scope === base || scope === "write:planning-items:github-sync");
            return { requiredScopes, missingScopes: requiredScopes.filter(scope => !authResult.scopes.includes(scope)) };
          } } };
        },
      },
    },
  );
}

test("Planning API decorates successful and domain-error responses after valid token access", async () => {
  const route = await loadRoute(basePermission);
  const accessRequest = {
    operation: "planningContext.read",
    mode: "read",
    requiredScopes: ["read:planning-context"],
  };
  const success = await route.handlePlanningItemsRequest(
    { headers: new Headers() },
    accessRequest,
    "fallback",
    async () => route.planningItemsJson({ ok: true, context: {} }),
  );
  assert.equal(success.status, 200);
  assert.equal(success.headers.get("cache-control"), "no-store");
  assert.deepEqual((await success.json())._meta, {
    operation: "planningContext.read",
    mode: "read",
    access: {
      evaluatedAt: "2026-08-19T10:00:00Z",
      decision: "allowed",
      token: {
        hint: "…a8F31x",
        grantedScopes: ["read:planning-context", "write:planning-items:create"],
        expiresAt: "2026-09-03T10:00:00Z",
        remainingSeconds: 1_296_000,
      },
      requiredScopes: ["read:planning-context"],
      missingScopes: [],
    },
  });

  const invalidPayload = await route.handlePlanningItemsRequest(
    { headers: new Headers() },
    accessRequest,
    "fallback",
    async () => route.planningItemsError("Payload ist ungültig.", 400),
  );
  assert.equal(invalidPayload.status, 400);
  assert.equal((await invalidPayload.json())._meta.access.decision, "allowed");
});

test("Planning API returns a structured denied preview before calling the handler", async () => {
  const route = await loadRoute({
    ...basePermission,
    scopes: ["write:planning-items:update"],
  });
  let handlerCalls = 0;
  let payloadChecks = 0;
  const response = await route.handlePlanningItemsRequest(
    { headers: new Headers() },
    {
      operation: "planningItems.update",
      mode: "preview",
      requiredScopes: ["write:planning-items:update"],
      requiresGitHubSync: async () => {
        payloadChecks += 1;
        return true;
      },
    },
    "fallback",
    async () => {
      handlerCalls += 1;
      return route.planningItemsJson({ ok: true });
    },
  );
  const body = await response.json();
  assert.equal(response.status, 403);
  assert.equal(handlerCalls, 0);
  assert.equal(payloadChecks, 1);
  assert.equal(body.code, "INSUFFICIENT_SCOPE");
  assert.match(body.error, /Preview wurde nicht ausgeführt/);
  assert.deepEqual(body._meta.access.requiredScopes, [
    "write:planning-items:update",
    "write:planning-items:github-sync",
  ]);
  assert.deepEqual(body._meta.access.missingScopes, [
    "write:planning-items:github-sync",
  ]);
  assert.equal(body._meta.access.decision, "denied");
  assert.equal(
    response.headers.get("www-authenticate"),
    'Bearer error="insufficient_scope"',
  );
});

test("Planning API denies the base scope before resolving payload-dependent scopes", async () => {
  const route = await loadRoute({
    ...basePermission,
    scopes: [],
    scopeGranted: false,
  });
  let payloadChecks = 0;
  const response = await route.handlePlanningItemsRequest(
    { headers: new Headers() },
    {
      operation: "planningItems.create",
      mode: "preview",
      requiredScopes: ["write:planning-items:create"],
      requiresGitHubSync: async () => {
        payloadChecks += 1;
        return true;
      },
    },
    "fallback",
    async () => route.planningItemsJson({ ok: true }),
  );
  const body = await response.json();
  assert.equal(response.status, 403);
  assert.equal(payloadChecks, 0);
  assert.deepEqual(body._meta.access.requiredScopes, ["write:planning-items:create"]);
  assert.deepEqual(body._meta.access.missingScopes, ["write:planning-items:create"]);
});

test("Planning API keeps inactive token responses generic and without access metadata", async () => {
  const route = await loadRoute({
    ok: false,
    status: 401,
    code: "TOKEN_INACTIVE",
    error: "Planning-API-Token ist ungültig oder abgelaufen.",
  });
  const response = await route.handlePlanningItemsRequest(
    { headers: new Headers() },
    {
      operation: "planningContext.read",
      mode: "read",
      requiredScopes: ["read:planning-context"],
    },
    "fallback",
    async () => {
      throw new Error("must not run");
    },
  );
  const body = await response.json();
  assert.equal(response.status, 401);
  assert.equal(body.code, "TOKEN_INACTIVE");
  assert.equal("_meta" in body, false);
  assert.equal(response.headers.get("www-authenticate"), 'Bearer error="invalid_token"');
});

test("Planning API omits stale access metadata after a late credential rejection", async () => {
  const route = await loadRoute(basePermission);
  const response = await route.handlePlanningItemsRequest(
    { headers: new Headers() },
    {
      operation: "planningItems.create",
      mode: "commit",
      requiredScopes: ["write:planning-items:create"],
    },
    "fallback",
    async () => route.planningItemsTokenInactiveError(),
  );
  const body = await response.json();
  assert.equal(response.status, 401);
  assert.equal(body.code, "TOKEN_INACTIVE");
  assert.equal("_meta" in body, false);
  assert.equal(response.headers.get("www-authenticate"), 'Bearer error="invalid_token"');
});

test.each([
  ["P0017", 409, "Hinterlege einen Nachweis-Link oder verknüpfe einen Pull Request, bevor du diese Aufgabe abschließt.", "COMPLETION_EVIDENCE_REQUIRED"],
  ["P0008", 409, "Planungselement kann im aktuellen Zustand nicht geändert werden."],
  ["P0009", 409, "Planungselement kann im aktuellen Zustand nicht geändert werden."],
  ["P0010", 409, "Planungselement kann im aktuellen Zustand nicht geändert werden."],
  ["P0001", 409, "Planungselement wurde zwischenzeitlich geändert. Bitte erneut laden."],
  ["P0003", 409, "Idempotency-Key wurde mit anderen Daten wiederverwendet."],
  ["P0002", 404, "Planungselement wurde nicht gefunden."],
  ["22023", 400, "Planning-Items-Anfrage ist ungültig."],
  ["PGRST202", 503, "Planning-API-Schema ist noch nicht verfügbar."],
  ["XX000", 500, "Planning-Items-Update konnte nicht gespeichert werden."],
])("Planning API reports provider failure %s with safe text", async (code, status, message, publicCode) => {
  const route = await loadRoute({ ...basePermission, scopes: ["write:planning-items:update"] });
  const response = await route.handlePlanningItemsRequest(
    { headers: new Headers() },
    { operation: "planningItems.update", mode: "commit" },
    "Planning-Items-Update konnte nicht gespeichert werden.",
    async () => {
      throw Object.assign(new Error("Private database detail"), { code });
    },
  );
  assert.equal(response.status, status);
  assert.equal(response.headers.get("cache-control"), "no-store");
  const { _meta, ...body } = await response.json();
  assert.deepEqual(body, { ok: false, error: message, ...(publicCode ? { code: publicCode } : {}) });
  assert.equal(_meta.access.decision, "allowed");
});
