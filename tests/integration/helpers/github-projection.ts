import { generateKeyPairSync } from "node:crypto";
import { expect, vi } from "vitest";

export const projectObservation = {
  projectId: "PVT_fixture",
  projectItemId: "PVTI_fixture",
  contentId: "I_fixture",
  statusFieldId: "PVTF_status",
};

export function syntheticGitHubProjection(taskId: string, repository: string, number: number, currentStatus = "todo") {
  const { projectId, projectItemId, contentId, statusFieldId } = projectObservation;
  const url = `https://github.com/${repository}/issues/${number}`;
  const issuePath = `/repos/${repository}/issues/${number}`;
  const privateKey = generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey.export({ type: "pkcs8", format: "pem" });
  vi.stubEnv("GITHUB_APP_ID", "123");
  vi.stubEnv("GITHUB_APP_INSTALLATION_ID", "42");
  vi.stubEnv("GITHUB_APP_PRIVATE_KEY", privateKey.toString());
  const fixtureFetch = globalThis.fetch;
  const providerWrites: string[] = [];
  const issueTitles: string[] = [];
  const statusOptions: string[] = [];
  const handle = async (request: Request) => {
    const target = new URL(request.url);
    if (target.origin !== "https://api.github.com") return fixtureFetch(request);
    if (target.pathname === "/app/installations/42/access_tokens" && request.method === "POST") {
      return Response.json({ token: "synthetic-installation", expires_at: "2099-01-01T00:00:00Z" });
    }
    if (target.pathname === issuePath && request.method === "GET") {
      return Response.json({ number, html_url: url, title: "Synthetic projected Issue", body: `<!-- founderops-task-id:${taskId} -->`, labels: [], state: "open", assignees: [] });
    }
    if (target.pathname === issuePath && request.method === "PATCH") {
      providerWrites.push("issue");
      const body = await request.json();
      issueTitles.push(body.title);
      expect(body.body).toContain(`<!-- founderops-task-id:${taskId} -->`);
      return Response.json({ number, html_url: url });
    }
    if (target.pathname.startsWith(`${issuePath}/dependencies/`) && request.method === "GET") return Response.json([]);
    if (target.pathname === "/graphql" && request.method === "POST") {
      const { query, variables } = await request.json();
      if (query.includes("UpdateFounderOpsProjectField")) {
        expect(variables).toMatchObject({ projectId, itemId: projectItemId, fieldId: statusFieldId });
        providerWrites.push("status");
        statusOptions.push(variables.value.singleSelectOptionId);
        return Response.json({ data: { updateProjectV2ItemFieldValue: { projectV2Item: { id: projectItemId } } } });
      }
      if (query.includes("FounderOpsProjectMembership") || query.includes("FounderOpsProjectFields") || query.includes("closedByPullRequestsReferences")) {
        const project = { id: projectId, closed: false, fields: { nodes: [
          { id: statusFieldId, name: "Status", dataType: "SINGLE_SELECT", options: [{ id: "done", name: "Done" }, { id: "todo", name: "Todo" }, { id: "progress", name: "In Progress" }] },
        ] } };
        const item = { id: projectItemId, isArchived: false, project: { id: project.id } };
        return Response.json({ data: {
          organization: { projectV2: project, issueFields: { nodes: [] } },
          repository: { issue: { id: contentId, projectItems: { nodes: [item] }, closedByPullRequestsReferences: { nodes: [] } } },
          node: { ...item, content: { id: contentId, issueFieldValues: { nodes: [] } }, fieldValues: { nodes: [{ field: { id: statusFieldId, name: "Status" }, optionId: currentStatus }] } },
        } });
      }
    }
    throw new Error("Unscripted synthetic GitHub projection request");
  };
  return { providerWrites, issueTitles, statusOptions, handle };
}
