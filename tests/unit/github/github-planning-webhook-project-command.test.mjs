import assert from "node:assert/strict";

import { test } from "vitest";

import { importTestModule } from "../../helpers/vitest-module.mjs";

let policyDecision = { kind: "update", patch: { title: "Changed title" } };

let domainAllowed = true;

const dispatched = [];

const domainRuns = [];

const relationshipRuns = [];

const processor = await importTestModule("src/lib/github-planning-webhook.ts", {
  "server-only": {},
  "@/features/planning-items/model/planning-item-revision": {
    createPlanningItemRevision: () => ({
      commitGitHubRevision: async (input) => {
        if (!domainAllowed) return { ok: false, error: { code: "rejected" } };
        domainRuns.push(input);
        return { ok: true, status: "committed" };
      },
    }),
  },
  "@/features/planning-items/model/planning-items-github-projection": {
    dispatchPlanningGitHubProjections: async ({ operationId }) => {
      dispatched.push(operationId);
      return { claimed: 1, completed: 1, retryScheduled: 0, failed: 0, results: new Map() };
    },
  },
  "@/features/planning-items/model/planning-items-reparent": {
    changePlanningParentCommand: (itemId, parentId, expectedRevision) => ({ kind: "reparent", itemId, parentId, expectedRevision }),
    createPlanningReparentPlanningItems: () => ({
      run: async (invocation) => {
        relationshipRuns.push(invocation);
        return { ok: true, status: "committed" };
      },
    }),
  },
  "@/features/planning-items/model/planning-items-relationships": {
    addPlanningRelationshipCommand: (itemId, input) => ({ kind: "add", itemId, input }),
    removePlanningRelationshipCommand: (itemId, input) => ({ kind: "remove", itemId, input }),
    createPlanningRelationshipPlanningItems: () => ({
      run: async (invocation) => {
        relationshipRuns.push(invocation);
        return { ok: true, status: "committed" };
      },
    }),
  },
  "./github": { getGitHubIssue: async () => ({}) },
  "./credentials": { authorizeCredentialAction: async () => ({ github: "token" }) },
  "./github-sync/project-observation": {
    loadGitHubPlanningIssueFieldObservation: async () => ({}),
    loadGitHubPlanningProjectObservation: async () => ({}),
  },
  "./github-sync/relationship-observation": {
    loadGitHubDependencyObservation: async () => false,
    loadGitHubSubIssueParentObservation: async () => null,
  },
  "./github-planning-webhook-policy": {
    decideGitHubIssueFieldPlanningChange: () => policyDecision,
    decideGitHubIssuePlanningChange: () => policyDecision,
    decideGitHubProjectPlanningChange: () => policyDecision,
    isFounderOpsManagedGitHubIssueField: (fieldName) => ["Priority", "Start date", "Target date"].includes(fieldName),
  },
});

function delivery(overrides = {}) {
  return {
    deliveryId: "delivery-one",
    eventName: "issues",
    action: "edited",
    repositoryFullName: "findmydoc-platform/management",
    issueId: 101,
    issueNodeId: "I_issue",
    issueNumber: 17,
    issueUpdatedAt: "2026-08-16T12:01:00.000Z",
    relatedRepositoryFullName: "",
    relatedIssueId: null,
    relatedIssueNodeId: "",
    relatedIssueNumber: null,
    relatedIssueUpdatedAt: "",
    projectNodeId: "",
    projectItemNodeId: "",
    projectItemUpdatedAt: "",
    projectContentNodeId: "",
    projectFieldNodeId: "",
    changedFields: ["title"],
    targetUserId: null,
    senderId: 42,
    senderType: "User",
    attempts: 1,
    ...overrides,
  };
}

function taskSnapshot() {
  return {
    id: "task-one",
    taskType: "deliverable",
    updatedAt: "2026-08-16T12:00:00.000Z",
    title: "Current title",
    description: "",
    problemStatement: "",
    intendedOutcome: "",
    scopeConstraints: "",
    acceptanceCriteria: "",
    evidenceRequired: "",
    definitionOfDone: "",
    status: "In Arbeit",
    priority: "P2",
    workstream: "Product",
    hours: 8,
    evidenceLink: "",
    evidenceLinks: [],
    fixedDate: "",
    sprintId: "sprint-one",
    ownerId: "founder-one",
    parentTaskId: "initiative-one",
    reviewStatus: "not_requested",
    scoreFinal: false,
  };
}

function fixture(options = {}) {
  const calls = { enqueued: [], finalized: [] };
  const store = {
    claim: async () => options.delivery || delivery(),
    resolveTask: async () => options.mapping || { kind: "found", taskId: "task-one" },
    resolveActor: async (githubUserId) => githubUserId && options.actor !== null
      ? { profileId: "founder-one", name: "Founder One", platformRole: "founder" }
      : null,
    loadTask: async () => ({ ...taskSnapshot(), ...options.task }),
    findBlockedByRelationship: async () => options.relationship || null,
    enqueueProjection: async (_deliveryId, _lockToken, taskId) => {
      calls.enqueued.push(taskId);
      return "github-webhook:delivery-one";
    },
    loadProjectionState: async () => options.projectionState || {
      total: new Set(calls.enqueued).size,
      completed: new Set(calls.enqueued).size,
      outstanding: 0,
      failed: 0,
      availableAt: null,
      lastError: null,
    },
    finalize: async (_deliveryId, _lockToken, input) => {
      calls.finalized.push(input);
      return true;
    },
  };
  return { store, calls };
}

test.beforeEach(() => {
  policyDecision = { kind: "update", patch: { title: "Changed title" } };
  domainAllowed = true;
  dispatched.length = 0;
  domainRuns.length = 0;
  relationshipRuns.length = 0;
});

test("Project field changes use the same FounderOps authorization and immediate writeback", async () => {
  policyDecision = { kind: "update", patch: { workstream: "Operations" } };
  const project = fixture({
    delivery: delivery({
      eventName: "projects_v2_item",
      action: "edited",
      repositoryFullName: "",
      issueId: null,
      issueNodeId: "",
      issueNumber: 0,
      issueUpdatedAt: "",
      projectNodeId: "PVT_project",
      projectItemNodeId: "PVTI_item",
      projectItemUpdatedAt: "2026-08-16T12:01:00.000Z",
      projectContentNodeId: "I_issue",
      projectFieldNodeId: "PVTF_workstream",
    }),
  });
  const result = await processor.processGitHubPlanningWebhookDelivery({
    deliveryId: "delivery-one",
    supabase: {},
    store: project.store,
    loadProject: async () => ({
      repositoryFullName: "findmydoc-platform/management",
      issueNumber: 17,
      projectNodeId: "PVT_project",
      projectItemNodeId: "PVTI_item",
      contentNodeId: "I_issue",
      projectItemActive: true,
      projectItemUpdatedAt: "2026-08-16T12:01:00.000Z",
      changedFieldName: "Workstream",
      changedFieldValue: "Operations",
    }),
  });
  assert.deepEqual(result, { kind: "processed", reason: "founderops_updated" });
  assert.equal(domainRuns.length, 1);
  assert.deepEqual(project.calls.enqueued, ["task-one"]);
  assert.equal(project.calls.finalized.at(-1).statusReason, "founderops_updated");
});

test("an unmapped Project actor cannot mutate FounderOps", async () => {
  policyDecision = { kind: "update", patch: { workstream: "Operations" } };
  const project = fixture({
    actor: null,
    delivery: delivery({
      eventName: "projects_v2_item",
      action: "edited",
      repositoryFullName: "",
      issueId: null,
      issueNodeId: "",
      issueNumber: 0,
      issueUpdatedAt: "",
      projectNodeId: "PVT_project",
      projectItemNodeId: "PVTI_item",
      projectItemUpdatedAt: "2026-08-16T12:01:00.000Z",
      projectContentNodeId: "I_issue",
      projectFieldNodeId: "PVTF_workstream",
    }),
  });
  const result = await processor.processGitHubPlanningWebhookDelivery({
    deliveryId: "delivery-one",
    supabase: {},
    store: project.store,
    loadProject: async () => ({
      repositoryFullName: "findmydoc-platform/management",
      issueNumber: 17,
      projectNodeId: "PVT_project",
      projectItemNodeId: "PVTI_item",
      contentNodeId: "I_issue",
      projectItemActive: true,
      projectItemUpdatedAt: "2026-08-16T12:01:00.000Z",
      changedFieldName: "Workstream",
      changedFieldValue: "Operations",
    }),
  });
  assert.deepEqual(result, { kind: "processed", reason: "corrected_in_github" });
  assert.equal(domainRuns.length, 0);
  assert.equal(project.calls.finalized.at(-1).statusReason, "actor_not_mapped");
});

test("a superseded Project edit leaves the current item to the newer delivery", async () => {
  policyDecision = { kind: "update", patch: { workstream: "Operations" } };
  for (const observation of [
    { projectItemActive: false, projectItemUpdatedAt: null },
    { projectItemActive: true, projectItemUpdatedAt: "2026-08-16T12:02:00.000Z" },
  ]) {
    const project = fixture({
      delivery: delivery({
        eventName: "projects_v2_item",
        action: "edited",
        repositoryFullName: "",
        issueId: null,
        issueNodeId: "",
        issueNumber: 0,
        issueUpdatedAt: "",
        projectNodeId: "PVT_project",
        projectItemNodeId: "PVTI_item",
        projectItemUpdatedAt: "2026-08-16T12:01:00.000Z",
        projectContentNodeId: "I_issue",
        projectFieldNodeId: "PVTF_workstream",
      }),
    });
    const result = await processor.processGitHubPlanningWebhookDelivery({
      deliveryId: "delivery-one",
      supabase: {},
      store: project.store,
      loadProject: async () => ({
        repositoryFullName: "findmydoc-platform/management",
        issueNumber: 17,
        projectNodeId: "PVT_project",
        projectItemNodeId: "PVTI_item",
        contentNodeId: "I_issue",
        ...observation,
        changedFieldName: null,
        changedFieldValue: null,
      }),
    });
    assert.deepEqual(result, { kind: "ignored", reason: "superseded" });
    assert.equal(project.calls.finalized.at(-1).statusReason, "superseded");
    assert.deepEqual(project.calls.enqueued, []);
  }
  assert.equal(domainRuns.length, 0);
});


test("only a verified project status transition can reach the mutation command", async () => {
  policyDecision = { kind: "update", patch: { placement: "board", status: "In Arbeit" } };
  const baseDelivery = delivery({
    eventName: "projects_v2_item", action: "edited", projectNodeId: "PVT_project", projectItemNodeId: "PVTI_item",
    projectContentNodeId: "I_issue", projectFieldNodeId: "PVTF_status", projectItemUpdatedAt: "2026-08-16T12:01:00Z",
    changedFields: ["field_value", "select_from:backlog-id", "select_to:progress-id"],
  });
  const source = {
    repositoryFullName: "findmydoc-platform/management", issueNumber: 17, projectNodeId: "PVT_project",
    projectItemNodeId: "PVTI_item", contentNodeId: "I_issue", projectItemActive: true,
    projectItemUpdatedAt: "2026-08-16T12:01:00Z", changedFieldName: "Status", changedFieldValue: "In Progress",
    changedFieldOptionId: "progress-id", changedFieldOptions: [
      { id: "backlog-id", name: "Backlog" }, { id: "progress-id", name: "In Progress" },
    ],
  };
  for (const [options, observation] of [
    [{ delivery: { ...baseDelivery, changedFields: ["field_value"] } }, source],
    [{ delivery: baseDelivery }, { ...source, changedFieldOptionId: "other-id" }],
    [{ delivery: baseDelivery, task: { updatedAt: "2026-08-16T12:01:00.001Z" } }, source],
    [{ delivery: baseDelivery }, { ...source, contentNodeId: "I_other" }],
    [{ delivery: { ...baseDelivery, senderType: "Bot" } }, source],
  ]) {
    const project = fixture({ task: { placement: "backlog" }, ...options });
    await processor.processGitHubPlanningWebhookDelivery({
      deliveryId: "delivery-one", supabase: {}, store: project.store, loadProject: async () => observation,
    });
  }
  assert.equal(domainRuns.length, 0);
  const project = fixture({ delivery: baseDelivery, task: { placement: "backlog" } });
  await processor.processGitHubPlanningWebhookDelivery({
    deliveryId: "delivery-one", supabase: {}, store: project.store, loadProject: async () => source,
  });
  assert.deepEqual(domainRuns.map(({ patch }) => patch), [{ placement: "board", status: "In Arbeit" }]);
});
