import { expect, test, vi } from "vitest";
import { useTaskUpdateCommand as taskUpdateCommands } from "@/features/tasks/hooks/use-task-update-command";
import type { TaskUpdateResult } from "@/features/tasks/hooks/task-mutation-command-types";
import { taskDetailStoryTask } from "@/features/tasks/molecules/task-detail-story-fixtures";
import type { Profile } from "@/lib/types";

const task = taskDetailStoryTask({
  status: "In Arbeit", assigneeId: "assigned", ownerId: "other",
  reviewStatus: "requested", scoreFinal: true,
  githubIssueUrl: "https://github.com/example/project/issues/42",
});

function command(profileId: string, result: TaskUpdateResult) {
  const save = vi.fn(async () => result);
  const setSaveError = vi.fn();
  const syncTaskToGitHub = vi.fn();
  const beginTaskEdit = vi.fn(() => ({ save }));
  const options = {
    currentProfile: { id: profileId, platformRole: "founder" } as Profile,
    canChangeTaskStatus: () => false, githubInstallationAvailable: true,
    planningState: { beginTaskEdit }, data: { profiles: [] },
    startTransition: (action: () => void) => action(), setSaveError,
    syncTaskToGitHub,
  } as unknown as Parameters<typeof taskUpdateCommands>[0];
  return { ...taskUpdateCommands(options), save, setSaveError, syncTaskToGitHub };
}

test("the assigned Founder can request completion and receives the server's evidence conflict", async () => {
  const rejected = {
    ok: false, status: 409, code: "COMPLETION_EVIDENCE_REQUIRED", error: "Hinterlege einen Nachweis-Link.",
  } as const;
  const { updateTask, save, setSaveError, syncTaskToGitHub } = command("assigned", rejected);
  expect(await updateTask(task, { status: "Erledigt" })).toEqual(rejected);
  expect(save).toHaveBeenCalledWith({ status: "Erledigt" });
  expect(setSaveError).toHaveBeenLastCalledWith(rejected.error);
  expect(syncTaskToGitHub).not.toHaveBeenCalled();
});

test("a fallback owner cannot change placement when another Founder is assigned", async () => {
  const { updateTask, save, setSaveError } = command("other", { ok: true, task: { placement: "board" } });
  const result = await updateTask(task, { placement: "board" });
  expect(result).toMatchObject({ ok: false, status: 403 });
  if (result.ok) throw new Error("Placement should be rejected");
  expect(setSaveError).toHaveBeenLastCalledWith(result.error);
  expect(save).not.toHaveBeenCalled();
});

test("a response from the replaced session cannot publish an inline error or start GitHub sync", async () => {
  const replaced = { ok: false, kind: "sessionSuperseded", status: 409, error: "Die Sitzung wurde ersetzt." } as const;
  const { updateTask, setSaveError, syncTaskToGitHub } = command("assigned", replaced);
  await expect(updateTask(task, { status: "Erledigt" })).resolves.toEqual(replaced);
  expect(setSaveError.mock.calls).toEqual([[""]]);
  expect(syncTaskToGitHub).not.toHaveBeenCalled();
});
