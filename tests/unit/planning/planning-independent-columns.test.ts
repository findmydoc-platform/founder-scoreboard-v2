import { expect, test } from "vitest";
import { createPlanningState, type PlanningWorkspaceRead } from "@/features/planning/model/internal/planning-state-owner";
import { normalizePlanningBoardQuery, planningBoardQueryKey, type PlanningBoardColumn } from "@/features/planning/model/planning-board-query";
import { emptyPlanningShellState } from "@/features/planning/model/planning-shell-state";
import type { TaskStatus } from "@/lib/types";
import { taskDetailStoryTask } from "@/features/tasks/molecules/task-detail-story-fixtures";

const query = normalizePlanningBoardQuery();
const open = taskDetailStoryTask({ id: "open", status: "Offen" });
const blocked = taskDetailStoryTask({ id: "blocked", status: "Blockiert" });
const data = { ...emptyPlanningShellState, tasks: [open] };
function response(column: TaskStatus): PlanningWorkspaceRead {
  const cards = column === "Offen" ? [open] : column === "Blockiert" ? [blocked] : [];
  const columns = Object.fromEntries(["Offen", "In Arbeit", "Blockiert", "Erledigt", "Pausiert"].map(status => [status, { total: status === column ? cards.length : null, loaded: status === column ? cards.length : 0, availability: status === column ? "ready" : "not-loaded", completeness: status === column ? "complete" : "partial", continuation: null } satisfies PlanningBoardColumn])) as Record<TaskStatus, PlanningBoardColumn>;
  return { data: { ...data, tasks: cards }, query, taskCoverage: "partial", coverage: { tasks: "partial" }, board: { query, column, queryKey: planningBoardQueryKey(query), revision: "source-1", observedAt: "2026-11-13T12:00:00Z", cardIds: cards.map(card => card.id), columns, childProgressById: Object.fromEntries(cards.map(card => [card.id, null])), attentionById: Object.fromEntries(cards.map(card => [card.id, null])), metrics: { total: 2, open: 2, done: 0, blocked: 1 }, viewerOpenSubIssueIdsByDeliverableId: {}, workspaceRevision: { activeTaskCount: 2, latestUpdatedAt: "source-1" } } };
}

test("an unloaded column has its own first-page demand and failure leaves the ready column usable", async () => {
  const reads: unknown[] = [];
  let failed = true;
  const state = createPlanningState({ userId: "reader", initialData: data, adapter: {
    saveTask: async task => ({ task }),
    readWorkspace: async (_workspace, input) => {
      reads.push(input);
      if (input?.column === "Blockiert" && failed) throw new Error("Blockiert unavailable");
      return response(input?.column || "Offen");
    },
  } }).planning;
  await state.ensureBoardQuery(query);
  expect(state.board().columnReadStatus?.Blockiert).toBe("not-loaded");
  expect(await state.loadBoardColumn("Blockiert")).toBe(false);
  expect(state.board().tasks.map(task => task.id)).toEqual(["open"]);
  expect(state.board().columnReadStatus?.Blockiert).toBe("unavailable");
  failed = false;
  expect(await state.refreshBoardColumn("Blockiert")).toBe(true);
  expect(state.board().tasks.map(task => task.id)).toEqual(["open", "blocked"]);
  expect(reads).toHaveLength(3);
  expect(state.board().result?.childProgressById.blocked).toBeNull();
});

test("returning resumes a cancelled refresh of a fully loaded column and ignores the earlier result", async () => {
  let finish!: (value: PlanningWorkspaceRead) => void;
  const interrupted = new Promise<PlanningWorkspaceRead>(resolve => { finish = resolve; });
  const reads: string[] = [];
  const { planning, internal } = createPlanningState({ userId: "reader", initialData: data, adapter: {
    saveTask: async task => ({ task }),
    readWorkspace: async (_workspace, input) => {
      reads.push(input?.column || "board");
      if (reads.length === 2) return interrupted;
      return input?.column ? { ...response("Offen"), data: { ...data, tasks: [{ ...open, title: "Current" }] } } : response("Offen");
    },
  } });
  let leave = planning.activatePlanningView();
  await planning.ensureBoardQuery(query);
  const old = planning.refreshBoardColumn("Offen");
  try {
    leave();
    leave = planning.activatePlanningView();
    await planning.checkPlanningSource();
    finish(response("Offen"));
    expect(await old).toBe(false);
    expect(reads).toEqual(["board", "Offen", "Offen"]);
    expect(planning.board().columnReadStatus?.Offen).toBe("current");
    expect(planning.board().tasks[0].title).toBe("Current");
  } finally { finish(response("Offen")); leave(); internal.dispose(); }
});

test("a newly proven empty earlier column waits until the active card interaction ends", async () => {
  let finish!: (result: PlanningWorkspaceRead) => void;
  const pending = new Promise<PlanningWorkspaceRead>(resolve => { finish = resolve; });
  const state = createPlanningState({ userId: "reader", initialData: data, adapter: {
    saveTask: async task => ({ task }),
    readWorkspace: async (_workspace, input) => input?.column === "In Arbeit" ? pending : response(input?.column || "Offen"),
  } }).planning;
  await state.ensureBoardQuery(query);
  await state.loadBoardColumn("Blockiert");
  const release = state.beginBoardInteraction();
  const earlier = state.loadBoardColumn("In Arbeit");
  finish(response("In Arbeit"));
  await new Promise(resolve => setTimeout(resolve, 0));
  expect(state.board().result?.columns["In Arbeit"].availability).toBe("not-loaded");
  expect(state.board().tasks.map(task => task.id)).toEqual(["open", "blocked"]);
  release();
  expect(await earlier).toBe(true);
  expect(state.board().result?.columns["In Arbeit"]).toMatchObject({ availability: "ready", total: 0 });
});

test.each(["before", "after"] as const)("a later column receipt delivered %s the first deadline and unchanged source evidence cannot renew earlier protected cards", async delivery => {
  const epoch = Date.parse("2026-11-13T12:00:00Z");
  let now = epoch, contentReads = 0, versionReads = 0;
  let finish!: (result: PlanningWorkspaceRead) => void;
  const later = new Promise<PlanningWorkspaceRead>(resolve => { finish = resolve; });
  const providerExpiresAt = Math.floor((epoch + 3_600_000) / 1000);
  const state = createPlanningState({ userId: "reader", initialData: data,
    initialSession: { userId: "reader", user: { id: "reader" }, revision: "same-provider-session", expiresAt: providerExpiresAt },
    initialCurrentProfile: { id: "reader", name: "Synthetic Reader", platformRole: "founder", githubLogin: "" },
    adapter: { now: () => now, saveTask: async task => ({ task }),
      readPlanningSourceVersion: async () => { versionReads++; return "42"; },
      readWorkspace: async (_workspace, input) => {
        contentReads++;
        return input?.column === "Blockiert" ? later : { ...response("Offen"), scopeRevision: "42", readAuthority: { userId: "reader", deadline: epoch + 1000 } };
      },
    },
  }).planning;
  expect(await state.ensureBoardQuery(query)).toBe(true);
  now = epoch + 100;
  const second = state.loadBoardColumn("Blockiert");
  if (delivery === "before") {
    now = epoch + 200;
    finish({ ...response("Blockiert"), scopeRevision: "42", readAuthority: { userId: "reader", deadline: epoch + 5000 } });
    expect(await second).toBe(true);
    expect(state.board().tasks.map(task => task.id)).toEqual(["open", "blocked"]);
  }
  now = epoch + 999;
  expect(await state.checkPlanningSource()).toBe("unchanged");
  expect(state.board().tasks.some(task => task.id === "open")).toBe(true);
  now = epoch + 1000;
  if (delivery === "after") {
    finish({ ...response("Blockiert"), scopeRevision: "42", readAuthority: { userId: "reader", deadline: epoch + 5000 } });
    expect(await second).toBe(false);
  }
  expect(state.board().tasks).toEqual([]);
  expect(state.workspace("planning").tasks).toEqual([]);
  expect(state.currentProfile()?.id).toBe("reader");
  expect(providerExpiresAt * 1000).toBeGreaterThan(now + 3_000_000);
  expect({ contentReads, versionReads }).toEqual({ contentReads: 2, versionReads: 1 });
});

test.each(["first page", "continuation"])("a card moved from an older column counts on the new column's %s", async page => {
  let failed = false;
  const { planning, internal } = createPlanningState({ userId: "reader", initialData: data, adapter: {
    saveTask: async task => ({ task }),
    readWorkspace: async (_workspace, input) => {
      if (!input?.column) return response("Offen");
      if (!failed) { failed = true; throw new Error("Column unavailable"); }
      const result = response("Blockiert");
      const moved = { ...open, status: "Blockiert" as const };
      const cards = page === "first page" ? [blocked, moved] : input.continuation ? [moved] : [blocked];
      result.data = { ...data, tasks: cards };
      const board = result.board!;
      const continued = page === "continuation" && !input.continuation;
      board.columns.Blockiert = { ...board.columns.Blockiert, loaded: cards.length, total: 2,
        completeness: continued ? "partial" : "complete", continuation: continued ? "next" : null };
      return { ...result, board: { ...board, revision: "source-2", cardIds: cards.map(task => task.id) } };
    },
  } });
  try {
    await planning.ensureBoardQuery(query);
    expect(await planning.loadBoardColumn("Blockiert")).toBe(false);
    expect(await planning.refreshBoardColumn("Blockiert")).toBe(true);
    if (page === "continuation") expect(await planning.loadBoardColumn("Blockiert")).toBe(true);
    expect(planning.board().tasks.filter(task => task.status === "Blockiert").map(task => task.id).sort()).toEqual(["blocked", "open"]);
    expect(planning.board().result?.columns.Blockiert).toMatchObject({ loaded: 2, total: 2, completeness: "complete" });
  } finally { internal.dispose(); }
});

test("an earlier column cannot issue page or retry requests for a pending or failed search", async () => {
  const calls: string[] = [];
  let fail!: (reason: Error) => void;
  const replacement = new Promise<PlanningWorkspaceRead>((_, reject) => { fail = reject; });
  const { planning, internal } = createPlanningState({ userId: "reader", initialData: data, adapter: {
    saveTask: async task => ({ task }),
    readWorkspace: async (_workspace, input) => {
      calls.push(input?.column || "board");
      if (input?.column) return null;
      if (input?.filters?.query) return replacement;
      const first = response("Offen");
      first.board!.columns.Offen = { ...first.board!.columns.Offen, total: 2, completeness: "partial", continuation: "original" };
      return first;
    },
  } });
  try {
    await planning.ensureBoardQuery(query);
    const second = planning.ensureBoardQuery(normalizePlanningBoardQuery({ filters: { query: "second" } }));
    expect(await planning.loadBoardColumn("Offen")).toBe(false);
    fail(new Error("Search unavailable"));
    expect(await second).toBe(false);
    expect(await planning.refreshBoardColumn("Offen")).toBe(false);
    expect(calls).toEqual(["board", "board"]);
    expect(planning.board().tasks.map(task => task.id)).toEqual(["open"]);
  } finally { internal.dispose(); }
});

test("a replacement page that still has other cards waits until the current drag ends", async () => {
  const initial = response("Offen");
  initial.data = { ...data, tasks: [open, { ...open, id: "dragged" }] };
  initial.board = { ...initial.board!, cardIds: ["open", "dragged"] };
  initial.board!.columns.Offen = { ...initial.board!.columns.Offen, total: 2, loaded: 2 };
  const { planning, internal } = createPlanningState({ userId: "reader", initialData: data, adapter: {
    saveTask: async task => ({ task }),
    readWorkspace: async (_workspace, input) => input?.column ? response("Offen") : initial,
  } });
  try {
    await planning.ensureBoardQuery(query);
    const refresh = planning.refreshBoardColumn("Offen");
    const release = planning.beginBoardInteraction();
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(planning.board().tasks.map(task => task.id)).toEqual(["open", "dragged"]);
    release();
    expect(await refresh).toBe(true);
    expect(planning.board().tasks.map(task => task.id)).toEqual(["open"]);
  } finally { internal.dispose(); }
});

test("a card cannot move to a previously empty column during a drag", async () => {
  const initial = response("Offen");
  initial.board!.columns.Blockiert = { availability: "ready", total: 0, loaded: 0, completeness: "complete", continuation: null };
  const changed = response("Blockiert");
  changed.data = { ...data, tasks: [{ ...open, status: "Blockiert" }] };
  changed.board = { ...changed.board!, revision: "source-2", cardIds: [open.id] };
  const { planning, internal } = createPlanningState({ userId: "reader", initialData: data, adapter: {
    saveTask: async task => ({ task }),
    readWorkspace: async (_workspace, input) => input?.column ? changed : initial,
  } });
  try {
    await planning.ensureBoardQuery(query);
    const refresh = planning.refreshBoardColumn("Blockiert");
    const release = planning.beginBoardInteraction();
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(planning.board().tasks[0].status).toBe("Offen");
    release();
    expect(await refresh).toBe(true);
    expect(planning.board().tasks[0].status).toBe("Blockiert");
  } finally { internal.dispose(); }
});
