import { generateKeyPairSync } from "node:crypto";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { administratorProtocol } from "../../helpers/administrator-protocol.mjs";
import { importTestModule } from "../../helpers/vitest-module.mjs";

const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
let protocol;
let providerCalls;
let githubOrganization;

function projectConfiguration() {
  return {
    projectV2: {
      id: "synthetic-project",
      number: 22,
      title: "FounderOps",
      closed: false,
      url: "https://github.com/orgs/findmydoc-platform/projects/22",
      repositories: {
        totalCount: 3,
        nodes: [
          { nameWithOwner: "findmydoc-platform/management" },
          { nameWithOwner: "findmydoc-platform/website" },
          { nameWithOwner: "findmydoc-platform/clinic-dashboard" },
        ],
      },
      fields: { nodes: [
        { name: "Status", dataType: "SINGLE_SELECT", options: ["Backlog", "Todo", "In Progress", "Blocked", "Done"].map((name) => ({ name })) },
        { name: "Workstream", dataType: "SINGLE_SELECT", options: [{ name: "Platform" }] },
        { name: "Evidence URL", dataType: "TEXT" },
      ] },
    },
    issueFields: { nodes: [
      { id: "new-priority", name: "Priority", dataType: "SINGLE_SELECT", options: ["Urgent", "High", "Medium", "Low"].map((name) => ({ name })) },
      { id: "new-date", name: "Target date", dataType: "DATE" },
    ] },
  };
}
beforeEach(() => {
  vi.resetModules();
  protocol = administratorProtocol();
  providerCalls = [];
  githubOrganization = projectConfiguration();
  for (const [key, value] of Object.entries({ GITHUB_APP_ID: "123", GITHUB_APP_INSTALLATION_ID: "456", GITHUB_APP_PRIVATE_KEY: privateKey.export({ type: "pkcs8", format: "pem" }), GITHUB_APP_PRIVATE_KEY_PATH: "" })) vi.stubEnv(key, value);
  const authFetch = globalThis.fetch;
  vi.stubGlobal("fetch", async (input, init) => {
    const request = new Request(input, init), url = new URL(request.url);
    if (url.hostname !== "api.github.com") return authFetch(request);
    providerCalls.push(url.pathname);
    if (url.pathname === "/app/installations/456/access_tokens") return Response.json({ token: "synthetic-installation", expires_at: new Date(Date.now() + 3600000).toISOString() });
    if (url.pathname === "/graphql") {
      if (protocol.state.providerDenied) return Response.json({ message: "Forbidden" }, { status: 403 });
      const { query } = await request.json();
      const { projectV2, issueFields } = githubOrganization;
      return Response.json({ data: { organization: { projectV2, ...(query.includes("issueFields(") ? { issueFields } : {}) } } });
    }
    if (url.pathname === "/orgs/findmydoc-platform/teams/founderops") return Response.json({ slug: "founderops", name: "FounderOps", notification_setting: "notifications_enabled" });
    throw new Error("Unexpected synthetic GitHub protocol");
  });
});
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });
const payload = { expectedGithubProjectOwner: "findmydoc-platform", expectedGithubProjectNumber: 21, githubProjectOwner: "findmydoc-platform", githubProjectNumber: 22 };
const savedProject = { id: "findmydoc-founder-execution", githubProjectOwner: "findmydoc-platform", githubProjectNumber: 22, githubMentionTeamSlug: null };

async function patch(body = payload) {
  const route = await importTestModule("src/app/api/founderops-settings/github-project/route.ts", { "server-only": {} });
  return route.PATCH(protocol.request("/api/founderops-settings/github-project", "PATCH", body));
}

test("GitHub Project preserves post-guard expiry classification through actual provider and user-RPC protocols", async () => {
  protocol.state.responses.update_administration_github_project_transaction_v2 = () => {
    protocol.state.snapshot = { eligible: true, active: false, expiresAt: null };
    return Response.json({ code: "42501" }, { status: 403 });
  };
  const response = await patch({ ...payload, expectedGithubMentionTeamSlug: "founderops", githubMentionTeamSlug: "founderops" });
  expect(response.status).toBe(403);
  expect(await response.json()).toEqual({ code: "administrator_access_expired", error: "Der Adminzugang ist abgelaufen." });
  expect(protocol.calls[0].name).toBe("update_administration_github_project_transaction_v2");
});

test("GitHub Project preserves the legacy payload without a mention team", async () => {
  protocol.state.responses.update_administration_github_project_transaction_v2 = { project: savedProject };
  const response = await patch();
  expect(response.status).toBe(200);
  expect(protocol.calls[0].body).toMatchObject({ p_expected_team_slug: "", p_github_mention_team_slug: null });
  expect((await response.json()).mentionTeam).toBeNull();
});

test("an inactive administrator cannot start project validation", async () => {
  protocol.state.snapshot = { eligible: true, active: false, expiresAt: null };
  expect((await patch()).status).toBe(403);
  expect(providerCalls).toEqual([]);
  expect(protocol.calls).toEqual([]);
});

test("project provider denial preserves 422 and never starts the settings transaction", async () => {
  protocol.state.providerDenied = true;
  expect((await patch()).status).toBe(422);
  expect(protocol.calls).toEqual([]);
});

test.each([["P0001", 409], ["P0002", 404], ["22023", 400], ["unexpected", 500]])("project transaction %s keeps its existing response contract", async (code, status) => {
  protocol.state.responses.update_administration_github_project_transaction_v2 = () => Response.json({ code, message: "Sensitive upstream detail" }, { status: 400 });
  const response = await patch();
  expect(response.status).toBe(status);
  const body=await response.json();
  if(code==="P0001")expect(body.code).toBe("administration_project_conflict");
  expect(JSON.stringify(body)).not.toContain("Sensitive upstream detail");
});


test("saves Kanban project settings with unrelated fields and status options present", async () => {
  const fields = githubOrganization.projectV2.fields.nodes;
  fields.push(
    { name: "Sprint", dataType: "ITERATION" },
    { name: "Estimate hours", dataType: "NUMBER" },
    { name: "Priority", dataType: "TEXT" },
  );
  fields[0].options.push({ name: "Review" }, { name: "Waiting for partner" });
  protocol.state.responses.update_administration_github_project_transaction_v2 = { project: savedProject };

  const response = await patch();

  expect(response.status).toBe(200);
  const body = await response.json();
  expect(body).toMatchObject({
    ok: true,
    project: { githubProjectOwner: "findmydoc-platform", githubProjectNumber: 22 },
    validation: { fields: expect.arrayContaining([
      { name: "Status", dataType: "SINGLE_SELECT" },
      { name: "Workstream", dataType: "SINGLE_SELECT" },
      { name: "Evidence URL", dataType: "TEXT" },
      { name: "Priority", dataType: "SINGLE_SELECT" },
      { name: "Target date", dataType: "DATE" },
    ]) },
  });
  expect(body.validation.fields.filter((field) => field.name === "Priority")).toEqual([
    { name: "Priority", dataType: "SINGLE_SELECT" },
  ]);
  expect(protocol.calls).toHaveLength(1);
});

test.each(["Backlog", "Todo", "In Progress", "Blocked", "Done"])("requires the current Status option %s before saving", async (missing) => {
  const status = githubOrganization.projectV2.fields.nodes[0];
  status.options = status.options.filter(({ name }) => name !== missing);

  const response = await patch();

  expect(response.status).toBe(422);
  expect((await response.json()).error).toContain(`Statusoptionen: ${missing}.`);
  expect(protocol.calls).toEqual([]);
});

test("requires an unambiguous Backlog option before saving", async () => {
  githubOrganization.projectV2.fields.nodes[0].options.push({ name: "Backlog" });

  const response = await patch();

  expect(response.status).toBe(422);
  expect((await response.json()).error).toContain("Statusoptionen: Backlog.");
  expect(protocol.calls).toEqual([]);
});

test.each(["Workstream", "Evidence URL"])("requires the current Project field %s with its actual type", async (name) => {
  githubOrganization.projectV2.fields.nodes.find((field) => field.name === name).dataType = "NUMBER";

  const response = await patch();

  expect(response.status).toBe(422);
  expect((await response.json()).error).toContain(`Felder: ${name} (`);
  expect(protocol.calls).toEqual([]);
});

test.each(["Priority", "Target date"])("rejects a project custom field as a substitute for the organization Issue field %s", async (name) => {
  const { projectV2, issueFields } = githubOrganization;
  const organizationField = issueFields.nodes.find((field) => field.name === name);
  projectV2.fields.nodes.push({ name, dataType: organizationField.dataType });
  issueFields.nodes = issueFields.nodes.filter((field) => field !== organizationField);

  const response = await patch();

  expect(response.status).toBe(422);
  expect((await response.json()).error).toContain(`Issue-Felder: ${name} (`);
  expect(protocol.calls).toEqual([]);
});
