import { expect, test } from "vitest";
import { seedTasks } from "@/lib/seed/shared";

test("local planning examples never assign synthetic repositories or issue identities to GitHub sync", () => {
  const subIssues = seedTasks.filter(task => task.taskType === "sub_issue");
  expect(subIssues.length).toBeGreaterThan(0);
  for (const task of seedTasks) {
    expect(task.githubRepo).toBe("");
    expect(task.githubIssueNumber).toBeNull();
    expect(task.githubIssueUrl).toBe("");
    const hierarchy = task.taskType === "epic" || task.taskType === "initiative";
    expect(task.githubIssueSyncStatus).toBe(hierarchy ? "not_applicable" : "not_synced");
    expect(task.githubIssueLastSyncedAt).toBe("");
  }
});
