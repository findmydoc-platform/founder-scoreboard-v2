import { afterEach, expect, test, vi } from "vitest";
import { NextRequest } from "next/server";
import { importTestModule } from "../../helpers/vitest-module.mjs";

afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

async function fixture({ error, receipt = {}, workspace = { mode: "legacy" }, onData, onAuthenticate } = {}) {
  for (const name of ["NEXT_PUBLIC_SUPABASE_URL", "SUPABASE_URL"]) vi.stubEnv(name, "https://personal-planning.example.test");
  for (const name of ["NEXT_PUBLIC_SUPABASE_ANON_KEY", "NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "SUPABASE_ANON_KEY", "SUPABASE_PUBLISHABLE_KEY"]) vi.stubEnv(name, "synthetic-anon");
  for (const name of ["SUPABASE_SERVICE_ROLE_KEY", "SUPABASE_SECRET_KEY"]) vi.stubEnv(name, "synthetic-service");
  let authenticationRequests = 0;
  vi.stubGlobal("fetch", async (input, init) => {
    const request = new Request(input, init), url = new URL(request.url);
    if (url.pathname === "/rest/v1/rpc/authenticate_team_planning_items_token") {
      authenticationRequests++;
      const currentError = onAuthenticate?.();
      if (currentError) return Response.json(currentError, { status: 400 });
      if (error) return Response.json(error, { status: 400 });
      return Response.json({ tokenId: "token-1", tokenHint: "…a8F31x", scopes: ["read:planning-context"], scopeGranted: true,
        expiresAt: new Date(Date.now() + 3600000).toISOString(), evaluatedAt: new Date().toISOString(), remainingSeconds: 12.9,
        profile: { id: "profile-1", platformRole: "ceo" }, ...receipt });
    }
    if (url.pathname === "/rest/v1/rpc/workspace_access_context") return Response.json(workspace);
    if (onData) return onData(request);
    throw new Error("Unexpected external protocol in personal planning test");
  });
  const { authorizeCredentialAction } = await importTestModule("src/lib/credentials/index.ts", { "server-only": {} });
  return {
    authorize: (authorization = "Bearer fmd_ti_synthetic", operation = "planningContext.read", mode = "read") => authorizeCredentialAction({
      credential: { kind: "personal-planning-token", request: { headers: new Headers(authorization ? { authorization } : {}) } },
      action: "planning-items.access", operation, mode, itemId: "bound-item",
    }),
    authenticationRequests: () => authenticationRequests,
  };
}

test("personal token authorization preserves the safe database receipt without a service client", async () => {
  const token = await fixture();
  const result = await token.authorize();
  expect(result).toMatchObject({ ok: true, tokenHint: "…a8F31x", remainingSeconds: 12, profile: { id: "profile-1" }, requiredScopes: ["read:planning-context"], missingScopes: [] });
  expect("supabase" in result).toBe(false);
  expect("token" in result).toBe(false);
  await token.authorize();
  expect(token.authenticationRequests()).toBe(2);
});

test.each([
  ["P0004", 401, "TOKEN_INACTIVE"], ["P0005", 403, "INSUFFICIENT_SCOPE"],
  ["P0006", 403, "TOKEN_PROFILE_FORBIDDEN"], ["PGRST202", 503, "AUTHORIZATION_UNAVAILABLE"],
  ["42883", 503, "AUTHORIZATION_UNAVAILABLE"], ["unexpected", 500, "AUTHORIZATION_UNAVAILABLE"],
])("personal token authorization classifies database failure %s safely", async (providerCode, status, code) => {
  const token = await fixture({ error: { code: providerCode, message: "Sensitive upstream detail" } });
  const result = await token.authorize();
  expect(result).toMatchObject({ ok: false, status, code });
  expect("scopes" in result).toBe(false);
  expect(JSON.stringify(result)).not.toContain("Sensitive upstream detail");
});

test("personal token authorization rejects malformed and inconsistent receipts", async () => {
  for (const receipt of [{ tokenId: null }, { scopes: ["unknown:scope"] }, { scopeGranted: false }, { remainingSeconds: null }, { expiresAt: "invalid-date" }, { evaluatedAt: "invalid-date" }]) {
    const token = await fixture({ receipt });
    expect(await token.authorize()).toMatchObject({ ok: false, code: "AUTHORIZATION_UNAVAILABLE" });
  }
});

test("missing and unknown credentials retain separate codes without a token RPC", async () => {
  const token = await fixture();
  expect(await token.authorize("")).toMatchObject({ ok: false, code: "TOKEN_REQUIRED" });
  expect(await token.authorize("Basic malformed")).toMatchObject({ ok: false, code: "TOKEN_REQUIRED" });
  expect(await token.authorize("Bearer unknown-token")).toMatchObject({ ok: false, code: "TOKEN_INACTIVE" });
  expect(token.authenticationRequests()).toBe(0);
});

test("personal token access still denies an owner without Workspace admission", async () => {
  const token = await fixture({ workspace: { mode: "google", profileId: "profile-1", linked: false } });
  expect(await token.authorize()).toMatchObject({ ok: false, status: 403, code: "AUTHORIZATION_UNAVAILABLE" });
});

test("a context read capability cannot commit or dispatch a foreign projection", async () => {
  const token = await fixture();
  const result = await token.authorize();
  expect(result.ok).toBe(true);
  await expect(result.planningItems.commitUpdate({ parsed: {} }, () => {})).rejects.toMatchObject({ code: "P0007" });
  await expect(result.planningItems.dispatchGitHubProjection("foreign-operation")).rejects.toMatchObject({ code: "P0007" });
});

test("a preview capability cannot commit or borrow browser activation", async () => {
  const token = await fixture({ receipt: { scopes: ["write:planning-items:update"], profile: { id: "profile-1", platformRole: "founder" }, authority: { capabilities: { operationalCorrection: true } } } });
  const result = await token.authorize(undefined, "planningItems.update", "preview");
  expect(result.ok).toBe(true);
  expect("authority" in result).toBe(false);
  await expect(result.planningItems.commitUpdate({ parsed: {} }, () => {})).rejects.toMatchObject({ code: "P0007" });
});

function planningReadResponse(request, target) {
  const url = new URL(request.url);
  if (request.method !== "GET") throw new Error("Unexpected planning mutation");
  if (url.pathname === "/rest/v1/active_tasks") {
    if (url.searchParams.get("select").includes("problem_statement")) {
      expect(url.searchParams.get("id")).toBe("eq.bound-item");
      return Response.json(target);
    }
    return Response.json([]);
  }
  if (url.pathname === "/rest/v1/profiles") return Response.json([{ id: "profile-1", platform_role: "ceo" }]);
  if (url.pathname === "/rest/v1/team_planning_item_update_requests") return Response.json(null);
  if (["/rest/v1/sprints", "/rest/v1/planning_item_raci_assignments"].includes(url.pathname)) return Response.json([]);
  throw new Error("Unexpected planning read");
}

const planningTarget = () => ({ id: "bound-item", task_type: "epic", title: "Current", status: "Offen", owner: "profile-1", updated_at: "2026-07-22T09:30:00.000Z" });

test.each(["token", "role", "scope"])("prepared preview rejects %s loss after preparation even with invalid fields", async (loss) => {
  let revoked = false;
  const receipt = { scopes: ["write:planning-items:update"], profile: { id: "profile-1", platformRole: "ceo" } };
  const updatedAt = "2026-07-22T09:30:00.000Z";
  const token = await fixture({ receipt, onAuthenticate: () => revoked ? { code: "P0004" } : null, onData: request => planningReadResponse(request, planningTarget()) });
  const permission = await token.authorize(undefined, "planningItems.update", "preview");
  const { parsePlanningItemPatchPayload } = await importTestModule("src/features/planning-items/model/planning-item-update.ts", { "server-only": {} });
  const prepared = await permission.planningItems.buildUpdatePreview({ parsed: parsePlanningItemPatchPayload({ expectedUpdatedAt: updatedAt, title: "" }) });
  expect(prepared.ok).toBe(true);
  expect(prepared.preview.errors.length).toBeGreaterThan(0);
  if (loss === "token") revoked = true;
  if (loss === "role") receipt.profile = { id: "profile-1", platformRole: "founder" };
  if (loss === "scope") { receipt.scopes = ["read:planning-context"]; receipt.scopeGranted = false; }
  await expect(prepared.validate()).rejects.toMatchObject({ code: loss === "token" ? "P0004" : "P0007" });
});

test.each([
  ["Synthetic Owner", 403],
  ["profile-1", 200],
])("HTTP preview resolves assignment %s by profile ID", async (assignee, expectedStatus) => {
  const target = { ...planningTarget(), task_type: "deliverable", owner: "profile-1", assignee, problem_statement: "other-org/outside-repo#123" };
  await fixture({ receipt: { scopes: ["write:planning-items:update"], profile: { id: "profile-1", name: "Synthetic Owner", platformRole: "founder" } }, onData: request => {
    if (new URL(request.url).pathname === "/rest/v1/rpc/preview_planning_delivery_evidence") {
      return Response.json({ current: [], effective: [], hasEvidence: false });
    }
    return planningReadResponse(request, target);
  } });
  const { POST } = await importTestModule("src/app/api/team/planning-items/v2/items/[id]/preview/route.ts", { "server-only": {} });
  const response = await POST(new NextRequest("https://app.example.test/api/team/planning-items/v2/items/bound-item/preview", {
    method: "POST", headers: { authorization: "Bearer fmd_ti_synthetic", "content-type": "application/json" },
    body: JSON.stringify({ expectedUpdatedAt: target.updated_at, title: "Updated" }),
  }), { params: Promise.resolve({ id: "bound-item" }) });
  expect(response.status).toBe(expectedStatus);
  if (expectedStatus === 200) {
    expect(await response.json()).toMatchObject({ valid: true, errors: [], resultingItem: { title: "Updated", evidenceLinks: [], problemStatement: "other-org/outside-repo#123" }, linkedBrief: { problemStatement: "[other-org/outside-repo#123](https://github.com/other-org/outside-repo/issues/123)" } });
  }
});

test("HTTP preview rechecks authority even when the requested fields are invalid", async () => {
  let revoked = false;
  await fixture({ receipt: { scopes: ["write:planning-items:update"] }, onAuthenticate: () => revoked ? { code: "P0004" } : null, onData: request => {
    const response = planningReadResponse(request, planningTarget());
    if (new URL(request.url).pathname === "/rest/v1/active_tasks") revoked = true;
    return response;
  } });
  const { POST } = await importTestModule("src/app/api/team/planning-items/v2/items/[id]/preview/route.ts", { "server-only": {} });
  const response = await POST(new NextRequest("https://app.example.test/api/team/planning-items/v2/items/bound-item/preview", {
    method: "POST", headers: { authorization: "Bearer fmd_ti_synthetic", "content-type": "application/json" },
    body: JSON.stringify({ expectedUpdatedAt: planningTarget().updated_at, title: "" }),
  }), { params: Promise.resolve({ id: "bound-item" }) });
  expect(response.status).toBe(401);
  expect(await response.json()).toMatchObject({ ok: false, code: "TOKEN_INACTIVE" });
});

test("HTTP save rebuilds the preview from a new request and rejects intervening changes", async () => {
  const target = planningTarget();
  await fixture({ receipt: { scopes: ["write:planning-items:update"] }, onData: request => planningReadResponse(request, target) });
  const previewRoute = await importTestModule("src/app/api/team/planning-items/v2/items/[id]/preview/route.ts", { "server-only": {} });
  const updateRoute = await importTestModule("src/app/api/team/planning-items/v2/items/[id]/route.ts", { "server-only": {} });
  const body = JSON.stringify({ expectedUpdatedAt: target.updated_at, title: "Updated" });
  const headers = { authorization: "Bearer fmd_ti_synthetic", "content-type": "application/json", "idempotency-key": "00000000-0000-4000-8000-000000000307" };
  const context = { params: Promise.resolve({ id: "bound-item" }) };
  const preview = await previewRoute.POST(new NextRequest("https://app.example.test/api/team/planning-items/v2/items/bound-item/preview", { method: "POST", headers, body }), context);
  expect(preview.status).toBe(200);
  const previewBody = await preview.json();
  expect(previewBody).toMatchObject({ valid: true, normalizedPatch: { title: "Updated" }, resultingItem: { title: "Updated" } });
  expect(previewBody).not.toHaveProperty("dbPatch");
  expect(previewBody).not.toHaveProperty("validate");
  target.updated_at = "2026-07-22T10:00:00.000Z";
  const saved = await updateRoute.PATCH(new NextRequest("https://app.example.test/api/team/planning-items/v2/items/bound-item", { method: "PATCH", headers, body }), context);
  expect(saved.status).toBe(409);
  expect(await saved.json()).toMatchObject({ ok: false, error: expect.stringContaining("zwischenzeitlich") });
});

test("HTTP save reports a Sub-Issue's unavailable Deliverable after a successful preview", async () => {
  const target = { ...planningTarget(), task_type: "sub_issue", parent_task_id: "parent-deliverable", assignee: "profile-1" };
  await fixture({
    receipt: { scopes: ["write:planning-items:update"], profile: { id: "profile-1", platformRole: "founder" } },
    onData: request => {
      const url = new URL(request.url);
      if (url.pathname === "/rest/v1/active_tasks" && url.searchParams.get("id") === "eq.parent-deliverable") {
        return Response.json({ id: "parent-deliverable", task_type: "deliverable", status: "Offen" });
      }
      if (url.pathname === "/rest/v1/rpc/preview_planning_delivery_evidence") {
        return Response.json({ current: [], effective: [], hasEvidence: false });
      }
      if (url.pathname === "/rest/v1/rpc/update_team_planning_item_with_projection_transaction") {
        return Response.json({ code: "P0008", message: "Sub-Issue parent must be an active Deliverable" }, { status: 400 });
      }
      return planningReadResponse(request, target);
    },
  });
  const { PATCH } = await importTestModule("src/app/api/team/planning-items/v2/items/[id]/route.ts", { "server-only": {} });
  const response = await PATCH(new NextRequest("https://app.example.test/api/team/planning-items/v2/items/bound-item", {
    method: "PATCH",
    headers: { authorization: "Bearer fmd_ti_synthetic", "content-type": "application/json", "idempotency-key": "00000000-0000-4000-8000-000000000307" },
    body: JSON.stringify({ expectedUpdatedAt: target.updated_at, status: "Erledigt" }),
  }), { params: Promise.resolve({ id: "bound-item" }) });
  expect(response.status).toBe(409);
  expect(await response.json()).toMatchObject({
    ok: false,
    error: "Das übergeordnete Deliverable ist nicht mehr verfügbar. Bitte Kontext erneut laden.",
  });
});

test("HTTP create reports a Deliverable completed while its Sub-Issue is being created", async () => {
  await fixture({
    receipt: { scopes: ["write:planning-items:create"], profile: { id: "profile-1", platformRole: "founder" } },
    onData: request => {
      switch (new URL(request.url).pathname) {
        case "/rest/v1/team_task_intake_batches": return Response.json(null);
        case "/rest/v1/active_tasks": return Response.json([{ id: "parent-deliverable", task_type: "deliverable", status: "Offen" }]);
        case "/rest/v1/rpc/create_team_planning_items_with_projection_transaction":
          return Response.json({ code: "P0016", message: "completed parent planning item is locked" }, { status: 400 });
        default: return planningReadResponse(request, planningTarget());
      }
    },
  });
  const { POST } = await importTestModule("src/app/api/team/planning-items/v2/items/route.ts", { "server-only": {} });
  const response = await POST(new NextRequest("https://app.example.test/api/team/planning-items/v2/items", {
    method: "POST",
    headers: { authorization: "Bearer fmd_ti_synthetic", "content-type": "application/json", "idempotency-key": "00000000-0000-4000-8000-000000000307" },
    body: JSON.stringify({ items: [{ itemType: "sub_issue", title: "Synthetic Sub-Issue", parentTaskId: "parent-deliverable" }] }),
  }));
  expect(response.status).toBe(409);
  expect(await response.json()).toMatchObject({ ok: false, error: "Öffne das übergeordnete Deliverable wieder, bevor du das Sub-Issue anlegst." });
});

test("HTTP approval rejects revisions outside the PostgreSQL integer range before mutation", async () => {
  let mutationRequests = 0;
  await fixture({ onData: () => { mutationRequests++; return Response.json({ code: "22003" }, { status: 400 }); } });
  const { POST } = await importTestModule("src/app/api/team/planning-items/v2/items/[id]/approval/route.ts", { "server-only": {} });
  const response = await POST(new NextRequest("https://app.example.test/api/team/planning-items/v2/items/bound-item/approval", {
    method: "POST", headers: { authorization: "Bearer fmd_ti_synthetic", "content-type": "application/json", "idempotency-key": "00000000-0000-4000-8000-000000000307" },
    body: JSON.stringify({ expectedApprovalRevision: 2147483648 }),
  }), { params: Promise.resolve({ id: "bound-item" }) });
  expect(response.status).toBe(400);
  expect(mutationRequests).toBe(0);
});

test("HTTP Initiative approval rejects a legacy Deliverable receipt", async () => {
  await fixture({ onData: request => {
    if (new URL(request.url).pathname !== "/rest/v1/rpc/approve_team_planning_item_transaction") {
      throw new Error("Approval must not trigger the Deliverable lifecycle");
    }
    return Response.json({ task: { id: "bound-item", task_type: "deliverable", approval_status: "approved" }, replayed: true });
  } });
  const { POST } = await importTestModule("src/app/api/team/planning-items/v2/items/[id]/approval/route.ts", { "server-only": {} });
  const response = await POST(new NextRequest("https://app.example.test/api/team/planning-items/v2/items/bound-item/approval", {
    method: "POST", headers: { authorization: "Bearer fmd_ti_synthetic", "content-type": "application/json", "idempotency-key": "00000000-0000-4000-8000-000000000307" },
    body: JSON.stringify({ expectedApprovalRevision: 1 }),
  }), { params: Promise.resolve({ id: "bound-item" }) });
  expect(response.status).toBe(404);
  expect(await response.json()).toMatchObject({ ok: false });
});

test.each([
  ["23514", "approved planning item requires a parent", "Für die Freigabe ist ein übergeordnetes Element erforderlich."],
  ["23514", "Private database detail", "Freigabevoraussetzungen sind nicht erfüllt."],
  ["P0020", "idempotency key conflict", "Idempotency-Key wurde mit anderen Daten wiederverwendet."],
])("HTTP Initiative approval maps conflict %s without provider details", async (code, providerMessage, error) => {
  await fixture({ onData: request => {
    if (new URL(request.url).pathname !== "/rest/v1/rpc/approve_team_planning_item_transaction") {
      throw new Error("Unexpected approval operation");
    }
    return Response.json({ code, message: providerMessage }, { status: 400 });
  } });
  const { POST } = await importTestModule("src/app/api/team/planning-items/v2/items/[id]/approval/route.ts", { "server-only": {} });
  const response = await POST(new NextRequest("https://app.example.test/api/team/planning-items/v2/items/bound-item/approval", {
    method: "POST",
    headers: { authorization: "Bearer fmd_ti_synthetic", "content-type": "application/json", "idempotency-key": "00000000-0000-4000-8000-000000000307" },
    body: JSON.stringify({ expectedApprovalRevision: 1 }),
  }), { params: Promise.resolve({ id: "bound-item" }) });
  expect(response.status).toBe(409);
  expect(await response.json()).toMatchObject({ ok: false, error });
});

test("scope metadata cannot be mutated to grant a GitHub-sync capability", async () => {
  const token = await fixture({ receipt: { scopes: ["write:planning-items:create"] } });
  const result = await token.authorize(undefined, "planningItems.create", "preview");
  expect(() => result.scopes.push("write:planning-items:github-sync")).toThrow();
  expect(result.planningItems.requireGitHubSync()).toEqual({ requiredScopes: ["write:planning-items:create", "write:planning-items:github-sync"], missingScopes: ["write:planning-items:github-sync"] });
  await expect(result.planningItems.create({ githubSyncMode: "wait" }, { command: { kind: "createItems", items: [] } })).rejects.toMatchObject({ code: "P0007" });
});

test("Workspace evidence expires 900 seconds after verification starts and never renews on reads", async () => {
  let now = Date.parse("2026-10-17T10:00:00Z");
  const clock = vi.spyOn(Date, "now").mockImplementation(() => now);
  const previousFetch = globalThis.fetch;
  let membershipRequests = 0, tokenRequests = 0, contextRequests = 0, unavailable = false;
  const profileId = "fixed-deadline-profile";
  const workspace = { mode: "google", linkingEnforced: false, userId: "synthetic-user", profileId, linked: true,
    identity: { sub: "fixed-deadline-subject", iss: "https://accounts.google.com", email_verified: true, email: "synthetic@findmydoc.eu", custom_claims: { hd: "findmydoc.eu" } } };
  try {
    await fixture();
    for (const [name, value] of Object.entries({ GOOGLE_WORKLOAD_IDENTITY_AUDIENCE: "synthetic-pat-audience", GOOGLE_WORKSPACE_SERVICE_ACCOUNT: "synthetic@example.test", GOOGLE_AUTHORIZED_GROUP: "internal-tool-founder-ops-access@findmydoc.eu", VERCEL_OIDC_TOKEN: `e30.${Buffer.from(JSON.stringify({ exp: Math.floor(now / 1000) + 86400 })).toString("base64url")}.synthetic` })) vi.stubEnv(name, value);
    vi.stubGlobal("fetch", async (input, init) => {
      const url = new URL(new Request(input, init).url);
      if (url.pathname === "/rest/v1/rpc/authenticate_team_planning_items_token") {
        tokenRequests++;
        return Response.json({ tokenId: "fixed-deadline-token", tokenHint: "…abcdef", scopes: ["read:planning-context"], scopeGranted: true,
          expiresAt: "2026-10-18T10:00:00Z", evaluatedAt: new Date(now).toISOString(), remainingSeconds: 86400,
          profile: { id: profileId, platformRole: "founder" } });
      }
      if (url.pathname === "/rest/v1/rpc/workspace_access_context") { contextRequests++; return Response.json(workspace); }
      if (url.hostname === "sts.googleapis.com") return Response.json({ access_token: "synthetic-sts" });
      if (url.hostname === "iamcredentials.googleapis.com") return Response.json({ accessToken: "synthetic-reader", expireTime: "2026-10-18T10:00:00Z" });
      if (url.hostname === "admin.googleapis.com") {
        membershipRequests++;
        now += 2000;
        return unavailable ? Response.json({}, { status: 503 }) : Response.json({ isMember: true });
      }
      throw new Error("Unexpected external protocol in personal planning freshness test");
    });
    const { authorizeCredentialAction } = await importTestModule("src/lib/credentials/index.ts", { "server-only": {} });
    const authorize = () => authorizeCredentialAction({ credential: { kind: "personal-planning-token", request: { headers: new Headers({ authorization: "Bearer fmd_ti_fixed-deadline" }) } }, action: "planning-items.access", operation: "planningContext.read", mode: "read" });
    expect(await authorize()).toMatchObject({ ok: true });
    now = Date.parse("2026-10-17T10:14:59Z");
    expect(await authorize()).toMatchObject({ ok: true });
    expect(membershipRequests).toBe(1);
    unavailable = true;
    now = Date.parse("2026-10-17T10:15:00Z");
    expect(await authorize()).toMatchObject({ ok: false, status: 503 });
    expect(membershipRequests).toBe(2);
    expect(tokenRequests).toBe(3);
    expect(contextRequests).toBe(3);
  } finally { clock.mockRestore(); vi.stubGlobal("fetch", previousFetch); }
});


test("a planning capability binds data targets to its authorized item and actor", async () => {
  const requests = [];
  const token = await fixture({ receipt: { scopes: ["write:planning-items:update"] }, onData: async request => {
    requests.push(new URL(request.url));
    return Response.json({ id: "bound-item" });
  } });
  const result = await token.authorize(undefined, "planningItems.update", "preview");
  expect(await result.planningItems.hasCanonicalItem("foreign-item")).toBe(true);
  expect(requests).toHaveLength(1);
  expect(requests[0].pathname).toBe("/rest/v1/active_tasks");
  expect(requests[0].searchParams.get("id")).toBe("eq.bound-item");
  expect(token.authenticationRequests()).toBe(2);
});

test("a GitHub capability accepts only its actor's enqueued projection ID", async () => {
  const token = await fixture({ receipt: { scopes: ["write:planning-items:github-sync"] }, onData: async request => {
    const body = await request.json();
    expect(body).toMatchObject({ p_token_id: "token-1", p_profile_id: "profile-1", p_item_id: "bound-item" });
    return Response.json({ operationId: "accepted-operation", itemType: "deliverable" });
  } });
  const result = await token.authorize(undefined, "planningItems.githubSync", "commit");
  const accepted = await result.planningItems.enqueueGitHubProjection({ tokenId: "foreign-token", actorProfileId: "foreign-owner", itemId: "foreign-item", idempotencyKey: "synthetic-key", command: { createIfMissing: false } });
  expect(accepted).toMatchObject({ ok: true, value: { operationId: "accepted-operation" } });
  await expect(result.planningItems.dispatchGitHubProjection("foreign-operation")).rejects.toMatchObject({ code: "P0007" });
});


test("a known token deadline is enforced even if its authentication receipt arrives late", async () => {
  const token = await fixture({ receipt: { expiresAt: new Date(Date.now() - 1).toISOString() } });
  expect(await token.authorize()).toMatchObject({ ok: false, status: 401, code: "TOKEN_INACTIVE" });
});
