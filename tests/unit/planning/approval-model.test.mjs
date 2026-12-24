import assert from "node:assert/strict";
import { test } from "vitest";
import { importTestModule } from "../../helpers/vitest-module.mjs";

test("approval domain keeps client affordances and optimistic state aligned", async () => {
  const approval = await importTestModule("src/features/planning/model/approval-domain.ts");
  const initiative = { approvalStatus: "proposed", approvalRevision: 2 };
  const deliverable = { approvalStatus: null };
  assert.deepEqual(approval.applyOptimisticApprovalDecision(deliverable, "approve"), { approvalStatus: null });
  const unversioned = { approvalStatus: "proposed" };
  assert.deepEqual(approval.applyOptimisticApprovalDecision(unversioned, "approve"), { approvalStatus: "proposed" });
  assert.equal(approval.approvalStatusForAction("approve"), "approved");
  assert.equal(approval.approvalStatusForAction("return_to_draft"), "draft");
  assert.deepEqual(approval.applyOptimisticApprovalDecision(initiative, "reject", "Nicht jetzt"), {
    approvalStatus: "rejected",
    approvalRevision: 3,
    decisionNote: "Nicht jetzt",
  });
  const data = { tasks: [
    { ...initiative, id: "initiative-1", taskType: "initiative" },
    { id: "child-1", taskType: "deliverable", parentTaskId: "initiative-1", parentApprovalStatus: "proposed" },
    { id: "child-2", taskType: "deliverable", parentTaskId: "initiative-2", parentApprovalStatus: "draft" },
  ] };
  const updated = approval.applyPlanningItemApprovalPatch(data, { id: "initiative-1", approvalStatus: "approved", approvalRevision: 3 });
  assert.equal(updated.tasks[0].approvalRevision, 3);
  assert.equal(updated.tasks[1].parentApprovalStatus, "approved");
  assert.equal(updated.tasks[2].parentApprovalStatus, "draft");
  assert.equal(data.tasks[1].parentApprovalStatus, "proposed");
});

test("github issue references preserve repository matching before reuse", async () => {
  const references = await importTestModule("src/lib/github-issue-reference.ts");

  assert.deepEqual(references.parseGitHubIssueUrl("https://github.com/findmydoc-platform/management/issues/42"), {
    repository: "findmydoc-platform/management",
    number: 42,
  });
  assert.equal(references.resolveGitHubIssueNumber({ issue_url: "https://github.com/findmydoc-platform/website/issues/7" }, {
    repository: "findmydoc-platform/management",
  }), null);
  assert.equal(references.resolveGitHubIssueNumber({ github_issue_number: 12 }, {
    repository: "findmydoc-platform/management",
  }), 12);
});

test("deliverables always use management while sub issues may choose an allowed repository", async () => {
  const repositories = await importTestModule("src/lib/github-repositories.ts");

  assert.deepEqual(repositories.resolveTaskGitHubRepository("deliverable", "findmydoc-platform/management"), {
    ok: true,
    repository: "findmydoc-platform/management",
  });
  assert.deepEqual(repositories.resolveTaskGitHubRepository("sub_issue", "findmydoc-platform/website"), {
    ok: true,
    repository: "findmydoc-platform/website",
  });
  assert.deepEqual(repositories.resolveTaskGitHubRepository("deliverable", "findmydoc-platform/website"), {
    ok: false,
    error: "Deliverables werden ausschließlich nach findmydoc-platform/management projiziert.",
  });
});
