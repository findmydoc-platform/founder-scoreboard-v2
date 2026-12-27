import { expect, test } from "vitest";
import source from "@/lib/seed/source.json";

test("local planning examples never assign synthetic repositories or issue identities to GitHub sync", () => {
  const seedTasks = source.tasks.map(task => ({ ...source.taskDefaults, ...task }));
  const subIssues = seedTasks.filter(task => task.taskType === "sub_issue");
  expect(subIssues.length).toBeGreaterThan(0);
  for (const task of seedTasks) {
    expect(task.githubRepo).toBe("");
    expect(task.githubIssueNumber).toBeNull();
    expect(task.githubIssueUrl).toBe("");
    expect(task.githubIssueSyncStatus).toBe("not_synced");
    expect(task.githubIssueLastSyncedAt).toBe("");
  }
});
