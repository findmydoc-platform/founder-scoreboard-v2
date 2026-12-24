import { expect, test } from "vitest";
import { normalizeBacklogSelection, type BacklogSelectionQuery } from "@/features/backlog/model/backlog-selection";
import { createPlanningState, type PlanningStateAdapter, type PlanningWorkspaceRead } from "@/features/planning/model/internal/planning-state-owner";
import { emptyPlanningShellState } from "@/features/planning/model/planning-shell-state";
import { taskDetailStoryTask } from "@/features/tasks/molecules/task-detail-story-fixtures";
import type { Task, TaskActivity } from "@/lib/types";

const blocked = taskDetailStoryTask({
  id: "workflow-task",
  title: "Assigned deliverable",
  status: "Blockiert",
  placement: "board",
  updatedAt: "r1",
  priority: "P1",
  order: 30,
});

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: Error) => void;
  const promise = new Promise<T>((accept, refuse) => { resolve = accept; reject = refuse; });
  return { promise, resolve, reject };
}

async function unexpectedWorkspaceRead(): Promise<never> {
  throw new Error("This operation should use its existing scoped demand");
}

test("a completion awaiting evidence verification leaves the card blocked before and after the rejection", async () => {
  const write = deferred<{ task: Partial<Task> }>();
  const { planning } = createPlanningState({
    userId: "founder",
    initialData: { ...emptyPlanningShellState, tasks: [blocked] },
    adapter: { saveTask: () => write.promise, readWorkspace: unexpectedWorkspaceRead },
  });

  const completion = planning.beginTaskEdit(blocked).save({ status: "Erledigt" });
  expect(planning.board().tasks).toMatchObject([{ id: blocked.id, status: "Blockiert" }]);
  expect(planning.taskDetail(blocked.id)).toMatchObject({ task: { status: "Blockiert" }, saveStatus: "saving" });
  write.reject(Object.assign(new Error("Hinterlege einen Nachweis-Link."), { status: 409, code: "COMPLETION_EVIDENCE_REQUIRED" }));
  await expect(completion).resolves.toMatchObject({ ok: false, code: "COMPLETION_EVIDENCE_REQUIRED", error: "Hinterlege einen Nachweis-Link." });
  expect(planning.board().tasks).toMatchObject([{ id: blocked.id, status: "Blockiert" }]);
  expect(planning.protectedCache("planning")?.tasks).toMatchObject([{ id: blocked.id, status: "Blockiert" }]);
  expect(planning.taskDetail(blocked.id)).toMatchObject({ activities: [], saveStatus: "rejected" });
});

test("parking keeps the live status and rejects a late Board response before Backlog re-entry", async () => {
  const lateBoard = deferred<PlanningWorkspaceRead>();
  let persisted = blocked;
  let boardRead = false;
  const { planning } = createPlanningState({
    userId: "founder",
    initialData: { ...emptyPlanningShellState, tasks: [blocked] },
    adapter: {
      saveTask: async (basis, patch) => {
        persisted = { ...basis, ...patch, updatedAt: basis.placement === "board" ? "r2" : "r3" };
        return { task: persisted };
      },
      readWorkspace: async workspace => {
        if (workspace === "planning" && !boardRead) {
          boardRead = true;
          return lateBoard.promise;
        }
        const placement = workspace === "planning" ? "board" : "backlog";
        return {
          data: { ...emptyPlanningShellState, tasks: persisted.placement === placement ? [persisted] : [] },
          taskCoverage: "complete",
        };
      },
    },
  });

  const previousRead = planning.refreshWorkspace("planning");
  await expect(planning.beginTaskEdit(blocked).save({ placement: "backlog" })).resolves.toMatchObject({ ok: true });
  expect(planning.board().tasks).toEqual([]);
  expect(planning.protectedCache("planning")?.tasks).toEqual([]);

  lateBoard.resolve({ data: { ...emptyPlanningShellState, tasks: [blocked] }, taskCoverage: "complete" });
  await expect(previousRead).resolves.toBe(false);
  expect(planning.board().tasks).toEqual([]);
  await expect(planning.refreshWorkspace("backlog")).resolves.toBe(true);
  const [parked] = planning.backlog().model.items;
  const parkedState = { id: blocked.id, placement: "backlog", status: "Blockiert", priority: "P1", order: 30 };
  expect(parked).toMatchObject(parkedState);
  const reopenedPage = createPlanningState({
    userId: "founder",
    initialWorkspace: "backlog",
    initialData: { ...emptyPlanningShellState, tasks: [persisted] },
    adapter: { saveTask: async () => ({ task: persisted }), readWorkspace: unexpectedWorkspaceRead },
  });
  expect(reopenedPage.planning.backlog().model.items).toMatchObject([parkedState]);
  expect(reopenedPage.planning.board().tasks).toEqual([]);

  await expect(planning.beginTaskEdit(parked).save({ placement: "board" })).resolves.toMatchObject({ ok: true });
  expect(planning.backlog().model.items).toEqual([]);
  expect(planning.protectedCache("backlog")?.tasks).toEqual([]);
  await expect(planning.refreshWorkspace("planning")).resolves.toBe(true);
  expect(planning.board().tasks).toMatchObject([{ id: blocked.id, placement: "board", status: "Blockiert", priority: "P1", order: 30 }]);
});

test("completion invalidates an in-flight Timeline and admits the durable evidence in the next scoped read", async () => {
  const startedAt = Date.parse("2026-12-24T05:30:00Z");
  const deadline = startedAt + 60_000;
  const completed = { ...blocked, status: "Erledigt", updatedAt: "r2" };
  const receipt: TaskActivity = {
    id: 17,
    taskId: blocked.id,
    action: "planning_item.completed",
    actorProfileId: "founder",
    message: "Aufgabe abgeschlossen.",
    beforeData: null,
    afterData: { completionEvidence: { url: "https://github.com/example/project/pull/42", sourceTaskId: "sub-issue" } },
    createdAt: "2026-12-24T05:30:01Z",
  };
  function timeline(item: Task, activity: TaskActivity[]) {
    return {
      readAuthority: { userId: "founder", deadline },
      model: {
        item, activity, readArea: "timeline" as const, revision: item.updatedAt!,
        sourceRevision: "source-" + item.updatedAt, observedAt: new Date(startedAt).toISOString(),
        validUntil: null, authorityDeadline: deadline, project: emptyPlanningShellState.project,
        ancestors: [], children: [], relatedItems: [], people: [], sprints: [], discussion: { comments: [], externalComments: [] },
        blockers: [], relationships: [], reviews: [], coverage: { timeline: "complete" as const },
      },
    };
  }
  type DetailRead = Awaited<ReturnType<NonNullable<PlanningStateAdapter["readTaskDetail"]>>>;
  const old = deferred<DetailRead>();
  let requests = 0;
  let previousSignal: AbortSignal | undefined;
  const { planning } = createPlanningState({
    userId: "founder",
    initialData: { ...emptyPlanningShellState, tasks: [blocked] },
    adapter: {
      now: () => startedAt,
      readWorkspace: unexpectedWorkspaceRead,
      saveTask: async () => ({ task: completed }),
      readTaskDetail: async (_, options) => {
        if (++requests === 1) {
          previousSignal = options?.signal;
          return old.promise;
        }
        return timeline(completed, [receipt]);
      },
    },
  });

  const previous = planning.loadTaskDetail(blocked.id, { area: "timeline" });
  await expect(planning.beginTaskEdit(blocked).save({ status: "Erledigt" })).resolves.toMatchObject({ ok: true });
  expect(requests).toBe(1);
  expect(previousSignal?.aborted).toBe(true);
  expect(planning.taskDetail(blocked.id).areaReadStatus?.timeline).toBe("stale");
  await expect(planning.loadTaskDetail(blocked.id, { area: "timeline" })).resolves.toMatchObject({ ok: true });
  old.resolve(timeline(blocked, []));
  await expect(previous).resolves.toMatchObject({ ok: false });
  expect(planning.taskDetail(blocked.id)).toMatchObject({
    activities: [receipt], areaReadStatus: { timeline: "current" }, task: { status: "Erledigt", updatedAt: "r2" },
  });
});

test("a canceled workflow write keeps the confirmed placement and blocks a dependent retry", async () => {
  const write = deferred<{ task: Partial<Task> }>();
  let attempts = 0;
  const { planning } = createPlanningState({
    userId: "founder",
    initialData: { ...emptyPlanningShellState, tasks: [blocked] },
    adapter: { saveTask: () => { attempts++; return write.promise; }, readWorkspace: unexpectedWorkspaceRead },
  });

  const parking = planning.beginTaskEdit(blocked).save({ placement: "backlog" });
  write.reject(new DOMException("The response was canceled", "AbortError"));
  await expect(parking).resolves.toMatchObject({ ok: false, kind: "unconfirmed" });
  expect(planning.board().tasks).toMatchObject([{ id: blocked.id, placement: "board", status: "Blockiert" }]);
  await expect(planning.beginTaskEdit(blocked).save({ status: "Offen" })).resolves.toMatchObject({ ok: false, code: "predecessor_unconfirmed" });
  expect(planning.taskDetail(blocked.id).task).toMatchObject({ placement: "board", status: "Blockiert" });
  expect(attempts).toBe(1);
});

test("a separate editor cannot park with the revision from before reopening", async () => {
  const done = { ...blocked, status: "Erledigt" };
  const write = deferred<{ task: Partial<Task> }>();
  const revisions: Array<string | undefined> = [];
  const { planning } = createPlanningState({
    userId: "founder",
    initialData: { ...emptyPlanningShellState, tasks: [done] },
    adapter: { saveTask: basis => { revisions.push(basis.updatedAt); return write.promise; }, readWorkspace: unexpectedWorkspaceRead },
  });

  const reopening = planning.beginTaskEdit(done).save({ status: "Offen" });
  const parking = planning.beginTaskEdit(done).save({ placement: "backlog" });
  write.resolve({ task: { status: "Offen", placement: "board", updatedAt: "r2" } });
  await expect(reopening).resolves.toMatchObject({ ok: true });
  await expect(parking).resolves.toMatchObject({ ok: false, kind: "versionConflict" });
  expect(revisions).toEqual(["r1"]);
  expect(planning.board().tasks).toMatchObject([{ id: done.id, placement: "board", status: "Offen", updatedAt: "r2" }]);
});

test("moving a Backlog card to Board invalidates the previously selected page and signed continuation", async () => {
  const startedAt = Date.parse("2026-12-24T05:30:00Z");
  const deadline = startedAt + 60_000;
  const actor = { id: "founder-profile", platformRole: "founder" as const, name: "Synthetic Founder", githubLogin: "founder-fixture" };
  const parked = { ...blocked, placement: "backlog" as const };
  const next = { ...parked, id: "next-backlog-task", order: 31 };
  const query = normalizeBacklogSelection({ view: "backlog", filters: { level: "deliverable" }, limit: 1 })!;
  const latePage = deferred<PlanningWorkspaceRead>();
  let oldContinuation: AbortSignal | undefined;
  let entered = false;
  function selection(scope: BacklogSelectionQuery, item: Task, partial: boolean): PlanningWorkspaceRead {
    return {
      data: { ...emptyPlanningShellState, tasks: [item] },
      taskCoverage: "partial",
      readActor: { profileId: actor.id, platformRole: actor.platformRole },
      readAuthority: { userId: "founder", deadline },
      backlogSelection: {
        query: scope, itemIds: [item.id], contextIds: [], rankById: { [item.id]: item.order },
        total: entered ? 1 : 2, coverage: partial ? "partial" : "complete", continuation: partial ? "next-page" : null,
        sourceRevision: entered ? "source-after-move" : "source-before-move", scopeRevision: "backlog-deliverables",
        observedAt: new Date(startedAt).toISOString(), validUntil: new Date(deadline).toISOString(),
      },
    };
  }
  const { planning } = createPlanningState({
    userId: "founder",
    initialSession: { userId: "founder", revision: "synthetic-session", expiresAt: deadline / 1000, user: { id: "founder" } },
    initialCurrentProfile: actor,
    initialWorkspace: "backlog",
    initialData: { ...emptyPlanningShellState, tasks: [] },
    adapter: {
      now: () => startedAt,
      readWorkspace: unexpectedWorkspaceRead,
      saveTask: async (basis, patch) => {
        entered = true;
        return { task: { ...basis, ...patch, updatedAt: "r2" } };
      },
      readBacklogSelection: async (scope, options) => {
        if (scope.continuation) {
          oldContinuation = options?.signal;
          return latePage.promise;
        }
        return entered ? selection(scope, next, false) : selection(scope, parked, true);
      },
    },
  });

  await expect(planning.loadBacklogSelection(query)).resolves.toBe(true);
  expect(planning.backlog().model.selection).toMatchObject({ total: 2, continuation: "next-page", itemIds: [parked.id] });
  const appendQuery = { ...query, continuation: "next-page" };
  const oldFrame = selection(appendQuery, next, false);
  const oldAppend = planning.loadBacklogSelection(appendQuery, { append: true });
  await expect(planning.beginTaskEdit(parked).save({ placement: "board" })).resolves.toMatchObject({ ok: true });
  expect(oldContinuation?.aborted).toBe(true);
  expect(planning.backlog().model.selection).toBeUndefined();
  expect(planning.backlog().model.items).toEqual([]);
  await expect(planning.loadBacklogSelection(appendQuery, { append: true })).resolves.toBe(false);

  await expect(planning.refreshWorkspace("backlog")).resolves.toBe(true);
  latePage.resolve(oldFrame);
  await expect(oldAppend).resolves.toBe(false);
  expect(planning.backlog().model.selection).toMatchObject({ total: 1, continuation: null, itemIds: [next.id] });
  expect(planning.protectedCache("backlog")?.tasks.map(task => task.id)).toEqual([next.id]);
  expect(planning.taskDetail(parked.id).task).toMatchObject({ placement: "board", status: "Blockiert", updatedAt: "r2" });
});

test("a child-evidence read cannot replace target fields or refresh after its source becomes stale", async () => {
  const startedAt = Date.parse("2026-12-24T05:30:00Z");
  const deadline = startedAt + 60_000;
  type DetailRead = Awaited<ReturnType<NonNullable<PlanningStateAdapter["readTaskDetail"]>>>;
  const old = deferred<DetailRead>();
  const source = { id: "proof-sub-issue", title: "Proof source" };
  const makeEvidence = (url: string): DetailRead => ({
    readAuthority: { userId: "founder", deadline },
    model: {
      readArea: "child-evidence", supportingData: "omitted", revision: "r1",
      sourceRevision: "source-1", observedAt: new Date(startedAt).toISOString(),
      validUntil: null, authorityDeadline: deadline,
      item: { ...blocked, title: "Summary must not replace target", detailAvailability: "summary" },
      children: [], ancestors: [], relatedItems: [], discussion: { comments: [], externalComments: [] },
      blockers: [], relationships: [], activity: [], reviews: [],
      childEvidence: { count: 1, groups: [{ source, entries: [{ url, sources: [source] }] }] },
    },
  });
  let calls = 0;
  let now = startedAt;
  const { planning } = createPlanningState({
    userId: "founder",
    initialData: { ...emptyPlanningShellState, tasks: [blocked] },
    adapter: {
      now: () => now,
      readWorkspace: unexpectedWorkspaceRead,
      saveTask: async (basis, patch) => ({ task: { ...basis, ...patch, updatedAt: "r2" } }),
      readTaskDetail: async (_, options) => {
        expect(options?.area).toBe("child-evidence");
        return ++calls === 1 ? old.promise : makeEvidence("https://proof.example/current");
      },
    },
  });

  const previous = planning.loadTaskDetail(blocked.id, { area: "child-evidence" });
  await expect(planning.beginTaskEdit(blocked).save({ title: "Updated target" })).resolves.toMatchObject({ ok: true });
  old.resolve(makeEvidence("https://proof.example/stale"));
  await expect(previous).resolves.toEqual({ ok: false });
  expect(planning.taskDetail(blocked.id).childEvidence).toEqual({ status: "stale" });

  await expect(planning.loadTaskDetail(blocked.id, { area: "child-evidence" })).resolves.toEqual({ ok: true });
  expect(planning.taskDetail(blocked.id)).toMatchObject({
    task: { title: "Updated target", updatedAt: "r2" },
    children: [],
    childEvidence: { status: "current", summary: { groups: [{ entries: [{ url: "https://proof.example/current" }] }] } },
  });
  now = deadline;
  expect(planning.taskDetail(blocked.id).childEvidence).toEqual({ status: "stale" });
  expect(planning.taskDetail(blocked.id).task?.title).toBe("Updated target");
});
