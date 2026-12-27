import { GitHubContentLengthError } from "../../../src/lib/github-issue-content";
import { allowedGitHubRepositories } from "../../../src/lib/github-repositories";
import assert from "node:assert/strict";
import { test, vi } from "vitest";
import { importTestModule } from "../../helpers/vitest-module.mjs";

const contract = await importTestModule("src/lib/github-sync/contract.ts");
const issueReferences = await importTestModule("src/lib/github-issue-reference.ts");

function baseTask(overrides = {}) {
  return {
    id: "task-1",
    title: "Project task",
    taskType: "deliverable",
    status: "Offen",
    priority: "P2",
    approvalStatus: "approved",
    parentApprovalStatus: null,
    parentTaskId: "",
    githubRepo: "findmydoc-platform/management",
    githubIssueNumber: 42,
    githubIssueUrl: "https://github.com/findmydoc-platform/management/issues/42",
    issueNumber: "42",
    issueUrl: "https://github.com/findmydoc-platform/management/issues/42",
    githubIssueSyncStatus: "not_synced",
    githubIssueSyncError: "",
    githubIssueLastSyncedAt: "",
    linkedPullRequests: [],
    sprintId: "",
    updatedAt: "revision-1",
    ...overrides,
  };
}

function taskQuery(tasks, loadIndexRef) {
  const builder = {
    select: () => builder,
    eq: () => builder,
    single: async () => {
      const task = tasks[Math.min(loadIndexRef.value, tasks.length - 1)];
      loadIndexRef.value += 1;
      return { data: { task, assignee: null, owner: null }, error: null };
    },
    maybeSingle: async () => ({
      data: {
        approval_status: tasks[Math.max(0, loadIndexRef.value - 1)].parentApprovalStatus,
      },
      error: null,
    }),
  };
  return builder;
}

async function projectionFixture(options = {}) {
  const calls = [];
  const tasks = options.tasks || [baseTask(), baseTask()];
  const loadIndexRef = { value: 0 };
  const rpcResults = {
    try_acquire_github_issue_sync_lock: { data: options.locked === false ? null : "lock-token", error: options.lockError || null },
    begin_github_issue_sync_transaction_v2: options.begin || { data: { updated_at: "pending-revision" }, error: null },
    finalize_github_issue_sync_with_pull_requests_v1: options.finalize || { data: { updated_at: "final-revision" }, error: null },
    release_github_issue_sync_lock: options.release || { data: true, error: null },
  };
  const supabase = {
    from(table) {
      if (table === "active_tasks") return taskQuery(tasks, loadIndexRef);
      if (table === "task_links") {
        const builder = { select: () => builder, eq: () => builder, then: (resolve) => resolve({ data: [], error: null }) };
        return builder;
      }
      if (table === "profiles") {
        const builder = {
          select: () => builder,
          in: async () => ({ data: [], error: null }),
        };
        return builder;
      }
      throw new Error(`Unexpected table: ${table}`);
    },
    async rpc(name, params) {
      if (name === "try_acquire_github_issue_sync_lock") calls.push("lock");
      if (name === "begin_github_issue_sync_transaction_v2") calls.push("begin");
      if (name === "finalize_github_issue_sync_with_pull_requests_v1") calls.push("finalize");
      if (name === "release_github_issue_sync_lock") calls.push("release");
      if (name === "release_github_issue_sync_lock" && options.releaseThrows) {
        throw options.releaseThrows;
      }
      const result = rpcResults[name];
      if (!result) throw new Error(`Unexpected RPC: ${name} ${JSON.stringify(params)}`);
      return result;
    },
  };
  let activeCheck = 0;
  let failurePersistenceCalls = 0;
  const issuePayloads = [];
  const issueReads = [];
  const realRepositories = options.realContent ? await importTestModule("src/lib/github-repositories.ts") : undefined;
  const realIssueProjection = options.realContent ? await importTestModule("src/lib/github-sync/issue-projection.ts", {
    "../github-repositories": realRepositories,
    "../github-http": {
      GitHubApiError: class GitHubApiError extends Error {},
      githubRequest: async () => { throw new Error("Unexpected GitHub request"); },
      githubJson: async (url, request) => {
        if (request.method === "PATCH") {
          issuePayloads.push(request.body);
          return { number: 42, html_url: "https://github.com/findmydoc-platform/management/issues/42" };
        }
        issueReads.push(url);
        return { number: 42, html_url: "https://github.com/findmydoc-platform/management/issues/42", title: "[Deliverable] Project task", labels: [], body: "<!-- founderops-task-id:task-1 -->" };
      },
    },
  }) : undefined;
  const taskProjectionModule = await importTestModule("src/lib/github-sync/task-projection.ts", {
    "../github-mention-team-config": { loadGitHubMentionTeam: async () => undefined },
    "../github-comment-delivery": {
      deliverPendingGitHubComments: async () => {
        calls.push("comments");
        if (options.commentError) throw options.commentError;
        return {
          delivered: 1,
          reconciled: 0,
          created: 1,
          waitingForAuthorConnection: 0,
          waitingForIssue: 0,
          retryScheduled: 0,
          failed: 0,
        };
      },
    },
    "../github": {
      connectGitHubSubIssue: async () => {
        calls.push("subIssue");
        if (options.relationshipError) throw options.relationshipError;
      },
      listGitHubIssueLinkedPullRequests: async () => {
        calls.push("pullRequests");
        if (options.pullRequestError) throw options.pullRequestError;
        return [{ title: "PR", repository: "repo", number: 1, url: "url", status: "open" }];
      },
    },
    "../github-sync-failure-persistence": {
      githubSyncStatePersistFailedMessage: "failure state unavailable",
      persistGitHubSyncFailure: async () => {
        calls.push("persistFailure");
        failurePersistenceCalls += 1;
        return options.failurePersistence || {
          ok: true,
          data: { updated_at: "failed-revision" },
        };
      },
    },
    "../github-issue-reference": issueReferences,
    "../github-repositories": options.realContent ? realRepositories : {
      resolveTaskGitHubRepository: () => (
        options.invalidTarget
          ? { ok: false, error: "invalid repository" }
          : { ok: true, repository: "findmydoc-platform/management" }
      ),
    },
    "../github-sub-issue-parent": {
      preflightGitHubSubIssueParent: async () => {
        calls.push("parentPreflight");
        if (options.parentPreflightError) throw options.parentPreflightError;
        return { repository: "findmydoc-platform/management", issueNumber: 41 };
      },
    },
    "../planning-task-mappers": {
      mapTaskRow: (row) => row.task,
    },
    "../planning-read-model": {
      ACTIVE_TASKS_TABLE: "active_tasks",
    },
    "../planning-trash-mutation-guard": {
      requireActivePlanningItem: async () => {
        calls.push(activeCheck === 0 ? "activeInitial" : "activeReload");
        const result = options.activeResults?.[activeCheck] || { ok: true };
        activeCheck += 1;
        return result;
      },
    },
    "./contract": contract,
    "./dependency-projection": {
      projectTaskGitHubDependencies: async () => {
        calls.push("dependencies");
        if (options.relationshipError) throw options.relationshipError;
        return { added: 0, removed: 0 };
      },
    },
    "./issue-projection": realIssueProjection || {
      projectTaskGitHubIssue: async () => {
        calls.push("issue");
        if (options.issueError) throw options.issueError;
        return {
          repository: "findmydoc-platform/management",
          number: 42,
          url: "https://github.com/findmydoc-platform/management/issues/42",
          warnings: [],
          recovered: false,
          recreated: false,
        };
      },
    },
    "./project-projection": {
      projectTaskToFounderOpsGitHubProject: async () => {
        calls.push("project");
        if (options.projectError) throw options.projectError;
        return { changes: [], warnings: options.projectWarnings || [] };
      },
    },
  });
  return {
    calls,
    issuePayloads,
    issueReads,
    failurePersistenceCalls: () => failurePersistenceCalls,
    project: (createIfMissing = false, correctionSourceRevision) => taskProjectionModule.projectTaskToGitHub({
      supabase,
      installationToken: "installation-token",
      taskId: "task-1",
      actorProfileId: "profile-1",
      createIfMissing,
      correctionSourceRevision,
    }),
    preflight: (createIfMissing = false) => taskProjectionModule.projectTaskToGitHub({
      supabase,
      taskId: "task-1",
      actorProfileId: "profile-1",
      createIfMissing,
      preflightOnly: true,
    }),
  };
}

test("task projection preflight validates local eligibility without locking or mutating", async () => {
  const fixture = await projectionFixture();
  const result = await fixture.preflight();

  assert.deepEqual(result, {
    ok: true,
    code: "github_sync_ready",
    target: {
      repository: "findmydoc-platform/management",
      issueNumber: 42,
    },
  });
  assert.deepEqual(fixture.calls, ["activeInitial"]);
});

test("task projection executes hard projections before warning-only projections and finalizes once", async () => {
  const fixture = await projectionFixture();
  const result = await fixture.project();

  assert.equal(result.ok, true);
  assert.equal(result.code, "github_sync_succeeded");
  assert.deepEqual(fixture.calls, [
    "activeInitial",
    "lock",
    "activeReload",
    "begin",
    "issue",
    "dependencies",
    "project",
    "pullRequests",
    "finalize",
    "comments",
    "release",
  ]);
});

test("task projection reports a held lock as retryable without starting a transaction", async () => {
  const fixture = await projectionFixture({ locked: false });
  const result = await fixture.project();
  assert.deepEqual(
    { code: result.code, retryable: result.retryable },
    { code: "github_sync_locked", retryable: true },
  );
  assert.deepEqual(fixture.calls, ["activeInitial", "lock"]);
});

test("task projection does not treat a lookalike GitHub hostname as an existing issue", async () => {
  const task = baseTask({
    githubIssueNumber: null,
    githubIssueUrl: "",
    issueNumber: "",
    issueUrl: "https://github.com.attacker.example/findmydoc-platform/management/issues/42",
  });
  const fixture = await projectionFixture({ tasks: [task, task] });
  const result = await fixture.project();
  assert.equal(result.code, "github_sync_invalid_target");
  assert.deepEqual(fixture.calls, ["activeInitial"]);
});

test("task projection requires explicit creation when no local issue reference exists", async () => {
  const task = baseTask({
    githubIssueNumber: null,
    githubIssueUrl: "",
    issueNumber: "",
    issueUrl: "",
  });
  const fixture = await projectionFixture({ tasks: [task, task] });
  const result = await fixture.project();
  assert.equal(result.code, "github_sync_creation_required");
  assert.deepEqual(fixture.calls, ["activeInitial"]);
});

test("task projection rejects contradictory local references before locking", async () => {
  const task = baseTask({
    githubIssueUrl: "https://github.com/findmydoc-platform/management/issues/43",
  });
  const fixture = await projectionFixture({ tasks: [task, task] });
  const result = await fixture.project();
  assert.equal(result.code, "github_sync_invalid_target");
  assert.equal(result.retryable, false);
  assert.deepEqual(fixture.calls, ["activeInitial"]);
});

test("task projection rejects contradictory references found during the locked reload", async () => {
  const fixture = await projectionFixture({
    tasks: [
      baseTask(),
      baseTask({
        githubIssueUrl: "https://github.com/findmydoc-platform/management/issues/43",
      }),
    ],
  });
  const result = await fixture.project();
  assert.equal(result.code, "github_sync_invalid_target");
  assert.deepEqual(fixture.calls, ["activeInitial", "lock", "activeReload", "release"]);
});

test("a Deliverable without approval projects its linked issue", async () => {
  const fixture = await projectionFixture({
    tasks: [baseTask(), baseTask({ approvalStatus: "proposed" })],
  });
  const result = await fixture.project();
  assert.equal(result.ok, true);
  assert.equal(fixture.calls.includes("issue"), true);
  assert.equal(fixture.calls.at(-1), "release");
});

test("a corrective projection claimed before a local edit asks for a retry without mutating either side", async () => {
  const fixture = await projectionFixture({ tasks: [baseTask(), baseTask({ updatedAt: "2026-12-24T11:00:00.000002Z" })] });
  const result = await fixture.project(false, "2026-12-24T11:00:00.000001Z");
  assert.equal(result.code, "github_sync_stale");
  assert.equal(result.retryable, true);
  assert.deepEqual(fixture.calls, ["activeInitial", "lock", "activeReload", "release"]);
});

test("task projection treats a changed resource identity after reload as stale", async () => {
  const fixture = await projectionFixture({
    tasks: [baseTask(), baseTask({
      githubIssueNumber: 43,
      githubIssueUrl: "https://github.com/findmydoc-platform/management/issues/43",
      issueNumber: "43",
      issueUrl: "https://github.com/findmydoc-platform/management/issues/43",
    })],
  });
  const result = await fixture.project();
  assert.equal(result.code, "github_sync_stale");
  assert.equal(result.retryable, true);
  assert.deepEqual(fixture.calls, ["activeInitial", "lock", "activeReload", "release"]);
});

test("Sub-Issue parent preflight still runs for a Deliverable without approval", async () => {
  const fixture = await projectionFixture({
    tasks: [
      baseTask({
        taskType: "sub_issue",
        parentTaskId: "parent-1",
        parentApprovalStatus: "approved",
      }),
      baseTask({
        taskType: "sub_issue",
        parentTaskId: "parent-1",
        parentApprovalStatus: "proposed",
      }),
    ],
  });
  const result = await fixture.project();
  assert.equal(result.ok, true);
  assert.equal(fixture.calls.includes("parentPreflight"), true);
  assert.equal(fixture.calls.at(-1), "release");
});

for (const [name, options] of [
  ["begin", { begin: { data: null, error: { code: "P0001", message: "stale" } } }],
  ["finalize", { finalize: { data: null, error: { code: "P0001", message: "stale" } } }],
]) {
  test(`${name} CAS conflict stays retryable and is not persisted as failed`, async () => {
    const fixture = await projectionFixture(options);
    const result = await fixture.project();
    assert.equal(result.code, "github_sync_stale");
    assert.equal(result.retryable, true);
    assert.equal(fixture.failurePersistenceCalls(), 0);
    assert.equal(fixture.calls.at(-1), "release");
  });
}

test("hard projection errors persist a failed state and release the lock", async () => {
  const fixture = await projectionFixture({
    relationshipError: new Error("dependency write failed"),
  });
  const result = await fixture.project();
  assert.equal(result.code, "github_sync_failed");
  assert.equal(result.task.githubIssueSyncStatus, "failed");
  assert.deepEqual(fixture.calls.slice(-2), ["persistFailure", "release"]);
});

test("warning-only Project, Pull Request, and comment failures keep the core sync successful", async () => {
  const fixture = await projectionFixture({
    projectWarnings: ["field warning"],
    pullRequestError: new Error("pull request read failed"),
    commentError: new Error("comment delivery failed"),
  });
  const result = await fixture.project();
  assert.equal(result.ok, true);
  assert.equal(result.warnings.some((warning) => warning.includes("field warning")), true);
  assert.equal(result.warnings.some((warning) => warning.includes("pull request read failed")), true);
  assert.equal(result.commentDelivery.failed, 1);
  assert.equal(fixture.failurePersistenceCalls(), 0);
});

test("failed error-state persistence returns the explicit unavailable state", async () => {
  const fixture = await projectionFixture({
    issueError: new Error("issue failed"),
    failurePersistence: { ok: false, error: "database unavailable" },
  });
  const result = await fixture.project();
  assert.equal(result.code, "github_sync_state_persist_failed");
  assert.equal(result.retryable, true);
  assert.equal(fixture.calls.at(-1), "release");
});

for (const [name, options] of [
  ["returned RPC error", { release: { data: null, error: { message: "release unavailable" } } }],
  ["unconfirmed RPC result", { release: { data: false, error: null } }],
  ["thrown RPC error", { releaseThrows: new Error("release network failed") }],
]) {
  test(`lock release ${name} overrides success with a retryable unavailable result`, async () => {
    const fixture = await projectionFixture(options);
    const result = await fixture.project();
    assert.equal(result.code, "github_sync_unavailable");
    assert.equal(result.retryable, true);
    assert.equal(result.task.githubIssueSyncStatus, "synced");
    assert.match(result.error, /freigegeben|release network failed/);
    assert.equal(fixture.calls.at(-1), "release");
  });
}

test("content length errors stop projection without retrying or applying later projections", async () => {
  const fixture = await projectionFixture({ issueError: new GitHubContentLengthError([{ field: "githubBody", actual: 65_537, maximum: 65_536, excess: 1, message: "Body too long" }]) });
  const result = await fixture.project();
  assert.equal(result.code, "github_content_too_long");
  assert.deepEqual(result.lengthErrors, [{ field: "githubBody", actual: 65_537, maximum: 65_536, excess: 1, message: "Body too long" }]);
  assert.equal(result.retryable, false);
  assert.equal(fixture.calls.includes("dependencies"), false);
  assert.equal(fixture.calls.includes("project"), false);
  assert.deepEqual(fixture.calls.slice(-2), ["persistFailure", "release"]);
});


test("task projection sends linked full references through real issue rendering and retains authored brief", async () => {
  const text = "Änderung other-org/outside-repo#123; `other-org/code#9`; [fixed](https://github.com/other-org/outside-repo/issues/2#issuecomment-3)";
  const task = baseTask({ title: "other-org/title#4", problemStatement: text });
  const fixture = await projectionFixture({ tasks: [task, task], realContent: true });
  const result = await fixture.project();
  assert.equal(result.ok, true);
  assert.equal(fixture.issuePayloads.length, 1);
  assert.match(fixture.issuePayloads[0].body, /Änderung \[other-org\/outside-repo#123\]\(https:\/\/github.com\/other-org\/outside-repo\/issues\/123\)/);
  assert.ok(fixture.issuePayloads[0].body.includes("`other-org/code#9`; [fixed](https://github.com/other-org/outside-repo/issues/2#issuecomment-3)"));
  assert.equal(fixture.issuePayloads[0].title, "[Deliverable] other-org/title#4");
  assert.equal(task.problemStatement, text);
  assert.deepEqual(fixture.issueReads, ["https://api.github.com/repos/findmydoc-platform/management/issues/42"]);
});


test("task projection checks final linked body at the existing codepoint limit without truncating", async ({ onTestFinished }) => {
  vi.stubEnv("APP_URL", "");
  onTestFinished(() => vi.unstubAllEnvs());
  // The real renderer adds 551 codepoints for these fixed sections, source and marker.
  const reference = "other-org/outside-repo#123";
  const task = baseTask({ problemStatement: `${"x".repeat(65_536 - 551 - 83)} ${reference}` });
  const exact = await projectionFixture({ tasks: [task, task], realContent: true });
  const accepted = await exact.project();
  assert.equal(accepted.ok, true);
  assert.equal(Array.from(exact.issuePayloads[0].body).length, 65_536);
  assert.ok(exact.issuePayloads[0].body.includes("[other-org/outside-repo#123](https://github.com/other-org/outside-repo/issues/123)"));
  const oversizedTask = { ...task, problemStatement: `ä${task.problemStatement}` };
  const oversized = await projectionFixture({ tasks: [oversizedTask, oversizedTask], realContent: true });
  const rejected = await oversized.project();
  assert.equal(rejected.ok, false);
  assert.equal(rejected.code, "github_content_too_long");
  assert.equal(oversized.issuePayloads.length, 0);
  assert.deepEqual(rejected.lengthErrors.map(({ field, actual, maximum, excess }) => ({ field, actual, maximum, excess })), [{ field: "githubBody", actual: 65_537, maximum: 65_536, excess: 1 }]);
});


test("task projection uses approved repository references and preserves protected or ambiguous tokens", async () => {
  const protectedText = "`management#9`; [management#10](https://example.com/fixed#comment); https://github.com/findmydoc-platform/management/issues/11#issuecomment-12; " + String.raw`\management#13`;
  const text = `Änderung management#361 und website#12; unknown#361; other-org/outside-repo#123; ${protectedText}`;
  const task = baseTask({ title: "management#4", problemStatement: text });
  const unique = await projectionFixture({ tasks: [task, task], realContent: true });
  const result = await unique.project();
  assert.equal(result.ok, true);
  assert.ok(unique.issuePayloads[0].body.includes("Änderung [management#361](https://github.com/findmydoc-platform/management/issues/361) und [website#12](https://github.com/findmydoc-platform/website/issues/12); unknown#361; [other-org/outside-repo#123](https://github.com/other-org/outside-repo/issues/123)"));
  assert.ok(unique.issuePayloads[0].body.includes(protectedText));
  assert.equal(unique.issuePayloads[0].title, "[Deliverable] management#4");
  assert.deepEqual(unique.issueReads, ["https://api.github.com/repos/findmydoc-platform/management/issues/42"]);
  allowedGitHubRepositories.add("another-owner/management");
  try {
    const ambiguous = await projectionFixture({ tasks: [task, task], realContent: true });
    const ambiguousResult = await ambiguous.project();
    assert.equal(ambiguousResult.ok, true);
    assert.deepEqual(ambiguousResult.warnings, result.warnings);
    assert.ok(ambiguous.issuePayloads[0].body.includes("Änderung management#361 und [website#12](https://github.com/findmydoc-platform/website/issues/12); unknown#361"));
    assert.ok(ambiguous.issuePayloads[0].body.includes(protectedText));
    assert.deepEqual(ambiguous.issueReads, ["https://api.github.com/repos/findmydoc-platform/management/issues/42"]);
  } finally {
    allowedGitHubRepositories.delete("another-owner/management");
  }
  assert.equal(task.problemStatement, text);
});

test("task projection resolves relative references from the reloaded repository with fixed links unchanged", async () => {
  const text = "Änderung #123 und other-org/outside-repo#123; `#9`; [fixed #7](https://github.com/owner/repo/issues/2#issuecomment-3)";
  const initial = baseTask({ title: "Relative #4", problemStatement: "Alter Brief #5" });
  const current = baseTask({ title: "Relative #4", problemStatement: text });
  const fixture = await projectionFixture({ tasks: [initial, current], realContent: true });
  const result = await fixture.project();
  assert.equal(result.ok, true);
  assert.ok(fixture.issuePayloads[0].body.includes("Änderung [#123](https://github.com/findmydoc-platform/management/issues/123) und [other-org/outside-repo#123](https://github.com/other-org/outside-repo/issues/123); `#9`; [fixed #7](https://github.com/owner/repo/issues/2#issuecomment-3)"));
  assert.equal(fixture.issuePayloads[0].title, "[Deliverable] Relative #4");
  assert.equal(current.problemStatement, text);
  assert.deepEqual(fixture.issueReads, ["https://api.github.com/repos/findmydoc-platform/management/issues/42"]);
});

test("task projection counts expanded relative references at the final body limit", async ({ onTestFinished }) => {
  vi.stubEnv("APP_URL", "");
  onTestFinished(() => vi.unstubAllEnvs());
  // The fixed sections, source and marker add 551 codepoints; the linked reference plus its space add 68.
  const task = baseTask({ problemStatement: `${"x".repeat(65_536 - 551 - 68)} #123` });
  const exact = await projectionFixture({ tasks: [task, task], realContent: true });
  const accepted = await exact.project();
  assert.equal(accepted.ok, true);
  assert.equal(Array.from(exact.issuePayloads[0].body).length, 65_536);
  assert.ok(exact.issuePayloads[0].body.includes("[#123](https://github.com/findmydoc-platform/management/issues/123)"));
  const oversizedTask = { ...task, problemStatement: `ä${task.problemStatement}` };
  const oversized = await projectionFixture({ tasks: [oversizedTask, oversizedTask], realContent: true });
  const rejected = await oversized.project();
  assert.equal(rejected.ok, false);
  assert.equal(rejected.code, "github_content_too_long");
  assert.equal(oversized.issuePayloads.length, 0);
  assert.deepEqual(rejected.lengthErrors.map(({ field, actual, maximum, excess }) => ({ field, actual, maximum, excess })), [{ field: "githubBody", actual: 65_537, maximum: 65_536, excess: 1 }]);
});
