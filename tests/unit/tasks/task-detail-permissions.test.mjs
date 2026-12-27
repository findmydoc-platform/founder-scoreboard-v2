import assert from "node:assert/strict";
import { test } from "vitest";
import { taskDetailPermissions, taskStatusOptionsForPermissions } from "@/features/tasks/model/task-detail-permissions";

const task = {
  assignee: "founder-1",
  assigneeId: "founder-1",
  owner: "founder-1",
  ownerId: "founder-1",
  reviewOwnerProfileId: "reviewer-1",
  reviewStatus: "not_requested",
  scoreFinal: false,
  status: "In Arbeit",
  taskType: "sub_issue",
};

const deliverableTask = { ...task, taskType: "deliverable" };

test("CEO can record evidence without requiring it to complete a Sub-Issue", () => {
  const permissions = taskDetailPermissions({ task, profile: { id: "ceo", name: "CEO", platformRole: "ceo" } });
  assert.equal(permissions.canEditBrief, true);
  assert.equal(permissions.canCompleteSubIssue, true);
  assert.equal(permissions.canReopenSubIssue, true);
  assert.equal(permissions.canCreateSubIssue, false);
  assert.equal(permissions.canEditEvidence, true);
  assert.equal("canOpenReview" in permissions, false);
  assert.equal("canManageReviewOwner" in permissions, false);
});

test("Deputy keeps operational rights but not CEO-only controls", () => {
  const permissions = taskDetailPermissions({ task, profile: { id: "deputy", name: "Deputy", platformRole: "deputy" } });
  assert.equal(permissions.canManageTaskMeta, true);
  assert.equal("canOpenReview" in permissions, false);
  assert.equal(permissions.canManageFinalStatus, false);
  assert.equal("canManageReviewOwner" in permissions, false);
  assert.equal(permissions.canCompleteSubIssue, true);
  assert.equal(permissions.canReopenSubIssue, true);
  assert.equal(permissions.canUpdateWorkingStatus, true);
});

test("assigned Founder can work on own task but cannot change planning metadata", () => {
  const permissions = taskDetailPermissions({ task, profile: { id: "founder-1", name: "Founder One", platformRole: "founder" } });
  assert.equal(permissions.canEditBrief, true);
  assert.equal(permissions.canEditEvidence, true);
  assert.equal(permissions.canEditNotes, false);
  assert.equal(permissions.canReportBlocker, true);
  assert.equal(permissions.canUpdateStatus, true);
  assert.equal(permissions.canManageTaskMeta, false);
  assert.equal(permissions.canReparentSubIssue, true);
});

test("assigned Founder cannot reparent a Deliverable", () => {
  const permissions = taskDetailPermissions({
    task: { ...task, taskType: "deliverable" },
    profile: { id: "founder-1", name: "Founder One", platformRole: "founder" },
  });
  assert.equal(permissions.canReparentSubIssue, false);
});

test("unrelated Founder may comment but cannot edit or change a Sub-Issue", () => {
  const permissions = taskDetailPermissions({ task, profile: { id: "founder-2", name: "Founder Two", platformRole: "founder" } });
  assert.equal(permissions.canComment, true);
  assert.equal(permissions.canEditBrief, false);
  assert.equal(permissions.canEditEvidence, false);
  assert.equal(permissions.canEditNotes, false);
  assert.equal(permissions.canReportBlocker, false);
  assert.equal(permissions.canCompleteSubIssue, false);
  assert.equal(permissions.canReopenSubIssue, false);
  assert.equal(permissions.canUpdateStatus, false);
  assert.equal(permissions.canUpdateWorkingStatus, false);
  assert.equal(permissions.canReparentSubIssue, false);
});

test("unrelated Founder receives no status right for a Deliverable", () => {
  const permissions = taskDetailPermissions({
    task: { ...task, taskType: "deliverable" },
    profile: { id: "founder-2", name: "Founder Two", platformRole: "founder" },
  });
  assert.equal(permissions.canCompleteSubIssue, false);
  assert.equal(permissions.canReopenSubIssue, false);
  assert.equal(permissions.canUpdateStatus, false);
});

test("historical review ownership grants no task permissions", () => {
  const permissions = taskDetailPermissions({
    task: { ...deliverableTask, status: "Review", reviewStatus: "requested", scoreFinal: false },
    profile: { id: "reviewer-1", name: "Reviewer", platformRole: "founder" },
  });
  assert.equal("canOpenReview" in permissions, false);
  assert.equal(permissions.canEditBrief, false);
});

test("historical reviews do not lock active work", () => {
  for (const reviewTask of [
    { ...task, reviewStatus: "requested", scoreFinal: false },
    { ...task, reviewStatus: "accepted", scoreFinal: true },
  ]) {
    const permissions = taskDetailPermissions({ task: { ...reviewTask, taskType: "deliverable" }, profile: { id: "founder-1", name: "Founder One", platformRole: "founder" } });
    assert.equal(permissions.canComment, true);
    assert.equal(permissions.canEditBrief, true);
    assert.equal(permissions.canCreateSubIssue, true);
    assert.equal(permissions.canUpdateStatus, true);
  }
});

test("minor rework unlocks the issue for the assignee", () => {
  const permissions = taskDetailPermissions({
    task: { ...deliverableTask, reviewStatus: "partial", scoreFinal: false },
    profile: { id: "founder-1", name: "Founder One", platformRole: "founder" },
  });
  assert.equal(permissions.canEditBrief, true);
  assert.equal(permissions.canUpdateWorkingStatus, true);
});

test("completed items keep comments and the explicit reopen transition but lock every content mutation", () => {
  const permissions = taskDetailPermissions({
    task: { ...deliverableTask, status: "Erledigt", reviewStatus: "accepted", scoreFinal: true },
    profile: { id: "ceo", name: "CEO", platformRole: "ceo" },
  });
  assert.equal(permissions.canComment, true);
  assert.equal(permissions.canEditBrief, false);
  assert.equal(permissions.canEditEvidence, false);
  assert.equal(permissions.canEditNotes, false);
  assert.equal(permissions.canManageTaskMeta, false);
  assert.equal(permissions.canReportBlocker, false);
  assert.equal(permissions.canCreateSubIssue, false);
  assert.equal(permissions.canUpdateStatus, true);
  assert.deepEqual(taskStatusOptionsForPermissions("Erledigt", permissions, "deliverable"), ["Erledigt", "Offen"]);
});

test("Viewer remains fully read-only", () => {
  const permissions = taskDetailPermissions({ task, profile: { id: "reviewer-1", name: "Viewer", platformRole: "viewer" } });
  assert.equal(Object.values(permissions).some(Boolean), false);
});

test("active administrator can correct open work without final, review, or creation rights", () => {
  const permissions = taskDetailPermissions({
    task: deliverableTask,
    profile: { id: "admin-viewer", name: "Admin Viewer", platformRole: "viewer" },
    operationalCorrection: true,
  });

  assert.equal(permissions.canEditBrief, true);
  assert.equal(permissions.canManageTaskMeta, true);
  assert.equal(permissions.canUpdateWorkingStatus, false);
  assert.equal(permissions.canCreateSubIssue, false);
  assert.equal(permissions.canManageFinalStatus, false);
  assert.equal("canManageReviewOwner" in permissions, false);
  assert.equal("canOpenReview" in permissions, false);
  assert.equal(permissions.canReopenSubIssue, false);
});

test("status options expose only the role-allowed Sub-Issue transitions", () => {
  const foreignFounder = taskDetailPermissions({ task, profile: { id: "founder-2", name: "Founder Two", platformRole: "founder" } });
  assert.deepEqual(taskStatusOptionsForPermissions("In Arbeit", foreignFounder, "sub_issue"), ["In Arbeit"]);
  assert.deepEqual(taskStatusOptionsForPermissions("Erledigt", foreignFounder, "sub_issue"), ["Erledigt"]);

  const ownFounder = taskDetailPermissions({ task, profile: { id: "founder-1", name: "Founder One", platformRole: "founder" } });
  assert.deepEqual(taskStatusOptionsForPermissions("Nacharbeit", ownFounder, "sub_issue"), ["Offen", "In Arbeit", "Blockiert", "Erledigt"]);

  const viewer = taskDetailPermissions({ task, profile: { id: "viewer", name: "Viewer", platformRole: "viewer" } });
  assert.deepEqual(taskStatusOptionsForPermissions("Offen", viewer, "sub_issue"), ["Offen"]);
});

test("assigned Founder can schedule and close own Deliverable despite historical Review fields", () => {
  const permissions = taskDetailPermissions({
    task: { ...deliverableTask, status: "Review", reviewStatus: "requested", scoreFinal: true, placement: "backlog" },
    profile: { id: "founder-1", name: "Founder One", platformRole: "founder" },
  });
  assert.equal(permissions.canChangePlacement, true);
  assert.equal(permissions.canManageFinalStatus, true);
  assert.equal(permissions.canEditBrief, true);
  assert.equal(permissions.canPrioritize, false);
  assert.deepEqual(taskStatusOptionsForPermissions("Review", permissions, "deliverable"), ["Offen", "In Arbeit", "Blockiert", "Erledigt"]);
});

test("effective Owner rights use profile IDs and fall back only when the assignee is absent", () => {
  const profile = { id: "founder-2", name: "Founder Two", platformRole: "founder" };
  const owned = { ...deliverableTask, ownerId: profile.id, placement: "backlog" };
  assert.equal(taskDetailPermissions({ task: owned, profile }).canChangePlacement, false);
  assert.equal(taskDetailPermissions({ task: { ...owned, assigneeId: " " }, profile }).canChangePlacement, true);
  assert.equal(taskDetailPermissions({ task: { ...owned, assigneeId: "", ownerId: "", assignee: profile.name }, profile }).canChangePlacement, false);
});

test("a completed Deliverable locks updates on its Sub-Issues while discussion stays open", () => {
  const permissions = taskDetailPermissions({
    task,
    parentStatus: "Erledigt",
    profile: { id: "founder-1", platformRole: "founder" },
  });
  assert.equal(permissions.canComment, true);
  assert.equal(permissions.canEditEvidence, false);
  assert.equal(permissions.canCompleteSubIssue, false);
  assert.equal(permissions.canReopenSubIssue, false);
  assert.deepEqual(taskStatusOptionsForPermissions(task.status, permissions, "sub_issue"), ["In Arbeit"]);
});
