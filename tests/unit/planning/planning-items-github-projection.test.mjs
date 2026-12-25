import assert from "node:assert/strict";
import { test } from "vitest";
import { importTestModule } from "../../helpers/vitest-module.mjs";

const finalized = [];
const executions = [];
const revision = {
  baseTaskRevision: "2026-12-24T05:30:00.123456+00:00",
  taskRevision: "2026-12-24T05:30:02.567890+00:00",
};
let executionResult = {
  status: "synced",
  code: "github_sync_succeeded",
  issue: {
    repository: "findmydoc-platform/management",
    number: 42,
    url: "https://github.com/findmydoc-platform/management/issues/42",
    recovered: false,
    recreated: false,
  },
  warnings: [],
};

const projection = await importTestModule(
  "src/features/planning-items/model/planning-items-github-projection.ts",
  {
    "server-only": {},
    "@/features/planning-items/model/planning-items-github-sync": {
      executeClaimedPlanningItemGitHubSyncs: async ({ targets, claim }) => {
        executions.push({ targets, claim });
        return new Map(targets.map((target) => [target.itemId, { result: executionResult, revision: executionResult.status === "synced" ? revision : undefined }]));
      },
    },
  },
);

function claimedRequest(overrides = {}) {
  return {
    id: "request-1",
    planning_operation_id: "team-update:token:key",
    task_id: "task-1",
    actor_profile_id: "profile-1",
    create_if_missing: true,
    status: "processing",
    result: null,
    ...overrides,
  };
}

test("dispatcher claims and finalizes the durable request instead of bypassing the queue", async () => {
  finalized.length = 0;
  executionResult = { ...executionResult, status: "synced" };
  const calls = [];
  const supabase = {
    rpc: async (name, params) => {
      calls.push({ name, params });
      if (name === "claim_planning_github_projection_requests") {
        return { data: [claimedRequest()], error: null };
      }
      if (name === "finalize_planning_github_projection_request") {
        finalized.push(params);
        return { data: { ...claimedRequest(), status: "completed", result: executionResult }, error: null };
      }
      throw new Error(`unexpected rpc ${name}`);
    },
  };

  const result = await projection.dispatchPlanningGitHubProjections({
    supabase,
    operationId: "team-update:token:key",
  });

  assert.equal(calls[0].name, "claim_planning_github_projection_requests");
  assert.equal(calls[0].params.p_operation_id, "team-update:token:key");
  assert.deepEqual(executions.at(-1).claim, { family: "planning-projection", id: "request-1", lockToken: calls[0].params.p_lock_token });
  assert.equal(finalized.length, 1);
  assert.equal(finalized[0].p_succeeded, true);
  assert.deepEqual(finalized[0].p_result, { ...executionResult, ...revision });
  assert.deepEqual(result.results.get("task-1"), executionResult);
  assert.equal(result.completed, 1);
});

test("GitHub failure is finalized as retryable without changing the Planning commit", async () => {
  executionResult = {
    status: "failed",
    code: "github_sync_unavailable",
    error: "GitHub unavailable",
    retryable: true,
  };
  const calls = [];
  const supabase = {
    rpc: async (name, params) => {
      calls.push({ name, params });
      if (name === "claim_planning_github_projection_requests") {
        return { data: [claimedRequest()], error: null };
      }
      return { data: { ...claimedRequest(), status: "retry_scheduled" }, error: null };
    },
  };

  const result = await projection.dispatchPlanningGitHubProjections({ supabase });
  const finalize = calls.find((call) => call.name === "finalize_planning_github_projection_request");
  assert.equal(finalize.params.p_succeeded, false);
  assert.equal(finalize.params.p_result.status, "failed");
  assert.equal(result.retryScheduled, 1);
});

test("dispatcher reports a failed finalization instead of claiming completion", async () => {
  executionResult = { ...executionResult, status: "synced" };
  const supabase = {
    rpc: async (name) => {
      if (name === "claim_planning_github_projection_requests") {
        return { data: [claimedRequest()], error: null };
      }
      if (name === "finalize_planning_github_projection_request") {
        return { data: null, error: new Error("finalization unavailable") };
      }
      throw new Error(`unexpected rpc ${name}`);
    },
  };

  const result = await projection.dispatchPlanningGitHubProjections({ supabase });

  assert.equal(result.claimed, 1);
  assert.equal(result.completed, 0);
  assert.equal(result.retryScheduled, 0);
  assert.equal(result.failed, 1);
  assert.equal(result.results.get("task-1").status, "failed");
});


test("outbox persists and reloads nonretryable content diagnostics without loss", async () => {
  executionResult = {
    status: "notEligible", code: "github_content_too_long", error: "Body too long", retryable: false,
    lengthErrors: [{ field: "githubBody", actual: 65_537, maximum: 65_536, excess: 1, message: "Body too long" }],
  };
  let stored;
  const supabase = {
    async rpc(name, params) {
      if (name === "claim_planning_github_projection_requests") return { data: [claimedRequest()], error: null };
      assert.equal(params.p_succeeded, true);
      stored = structuredClone(params.p_result);
      return { data: { ...claimedRequest(), status: "completed", result: stored }, error: null };
    },
    from() { return { select() { return this; }, eq() { return this; }, async order() { return { data: [{ task_id: "task-1", result: stored }], error: null }; } }; },
  };
  const dispatched = await projection.dispatchPlanningGitHubProjections({ supabase });
  assert.equal(dispatched.retryScheduled, 0);
  const reloaded = await projection.loadPlanningGitHubProjectionResults(supabase, "team-update:token:key");
  assert.deepEqual(reloaded.get("task-1"), executionResult);
});


test("a webhook correction without a sync cannot be acknowledged as delivered", async () => {
  executionResult = { status: "notEligible", code: "github_sync_invalid_target", error: "Target changed", retryable: false };
  const request = claimedRequest({ source_kind: "github_webhook", source_revision_token: revision.baseTaskRevision });
  const supabase = { async rpc(name, params) {
    if (name === "claim_planning_github_projection_requests") return { data: [request], error: null };
    assert.equal(params.p_succeeded, false);
    assert.equal(params.p_error_message, "Target changed");
    return { data: { ...request, status: "retry_scheduled", result: params.p_result }, error: null };
  } };
  const report = await projection.dispatchPlanningGitHubProjections({ supabase });
  assert.equal(report.completed, 0);
  assert.equal(report.retryScheduled, 1);
});

test("a reclaimed request finalizes staged CAS success without another provider attempt", async () => {
  const previous = executions.length;
  const stagedResult = { status: "synced", code: "github_sync_succeeded", warnings: ["Synthetic warning"] };
  const request = claimedRequest({ source_kind: "github_webhook", persisted_projection_result: { result: stagedResult, revision } });
  const supabase = { async rpc(name, params) {
    if (name === "claim_planning_github_projection_requests") return { data: [request], error: null };
    assert.deepEqual(params.p_result, { ...stagedResult, ...revision });
    return { data: { ...request, status: "completed", result: stagedResult }, error: null };
  } };
  const report = await projection.dispatchPlanningGitHubProjections({ supabase });
  assert.equal(executions.length, previous);
  assert.equal(report.completed, 1);
  assert.deepEqual(report.results.get("task-1"), stagedResult);
});
