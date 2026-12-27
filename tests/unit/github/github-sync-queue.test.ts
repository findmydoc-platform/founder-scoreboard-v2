import { expect, test } from "vitest";
import { githubBulkSyncTasks, projectGitHubSyncQueue } from "@/features/tasks/model/github-sync-queue";
import { taskDetailStoryTask } from "@/features/tasks/molecules/task-detail-story-fixtures";

test("the issue queue includes unapproved Deliverables and their direct children, even in Backlog", () => {
  const parent = taskDetailStoryTask({ id: "parent", taskType: "deliverable", placement: "backlog", approvalStatus: null, parentApprovalStatus: "proposed" });
  const child = taskDetailStoryTask({ id: "child", taskType: "sub_issue", parentTaskId: parent.id, parentApprovalStatus: null });
  const initiative = taskDetailStoryTask({ id: "initiative", taskType: "initiative", approvalStatus: "approved" });
  const epic = taskDetailStoryTask({ id: "epic", taskType: "epic", approvalStatus: null });
  const queue = projectGitHubSyncQueue([initiative, child, epic, parent], []);
  expect(queue.tasks.map(item => item.id)).toEqual([parent.id, child.id]);
  expect(githubBulkSyncTasks(queue)).toEqual([parent, child]);
  const pending = { ...parent, githubIssueSyncStatus: "pending" as const, githubIssueSyncPendingSince: new Date().toISOString() };
  expect(githubBulkSyncTasks({ ...queue, tasks: [pending, child] })).toEqual([child]);
});
