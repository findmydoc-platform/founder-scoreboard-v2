import { Children, isValidElement, type ComponentProps, type ReactElement } from "react";
import { afterEach, expect, test, vi } from "vitest";
import type { PlanningWorkspaceModel } from "@/features/planning-items/model/planning-workspace-model";
import type { PlanningBoardColumnOutcome, PlanningBoardDelivery, PlanningBoardSummaryOutcome } from "@/features/planning/model/planning-board-delivery";
import { normalizePlanningBoardQuery, planningBoardQueryKey, type PlanningBoardColumn } from "@/features/planning/model/planning-board-query";
import { emptyPlanningShellState } from "@/features/planning/model/planning-shell-state";
import { taskDetailStoryTask } from "@/features/tasks/molecules/task-detail-story-fixtures";
import type { Profile, TaskStatus } from "@/lib/types";

const ports = vi.hoisted(() => ({
  authorize: vi.fn(),
  afterCallbacks: [] as Array<() => void>,
  cleanup: undefined as (() => void) | undefined,
}));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/credentials", () => ({ authorizeCredentialAction: ports.authorize }));
vi.mock("@/lib/supabase-configuration", () => ({ requiresSupabaseAuth: () => true }));
vi.mock("next/server", () => ({ after: (callback: () => void) => ports.afterCallbacks.push(callback) }));
vi.mock("@/features/planning/PlanningApp", () => ({ PlanningApp: () => null }));

import PlanningPage from "@/app/(workspaces)/planning/page";
import { PlanningApp } from "@/features/planning/PlanningApp";
import { WorkspaceDataUnavailablePage } from "@/features/planning/templates/workspace-data-unavailable-page";

type Page = ReactElement<ComponentProps<typeof PlanningApp>>;
const statuses: TaskStatus[] = ["Offen", "In Arbeit", "Blockiert", "Erledigt"];
const query = normalizePlanningBoardQuery({ view: "board", level: "deliverable", parentId: "all", filters: { query: "receipt" } });
const session = { userId: "ssr-user", revision: "original-session", expiresAt: 3_500_000_000, user: { id: "ssr-user" } };
const authority = { userId: session.userId, deadline: 3_000_000_000_000 };
const person: Profile = { id: "ssr-profile", name: "Synthetic reader", platformRole: "ceo", orgRole: "", githubLogin: "" };
const readId = "original-ssr-query";
const observedAt = "2026-11-13T12:00:00.000Z";

function deferred<T>() {
  let resolve!: (value: T) => void, reject!: (error: Error) => void;
  let settled = false;
  const promise = new Promise<T>((accept, fail) => {
    resolve = value => { settled = true; accept(value); };
    reject = error => { settled = true; fail(error); };
  });
  return { promise, resolve, reject, settled: () => settled };
}

function unavailable(column: TaskStatus): PlanningBoardColumnOutcome {
  return { kind: "failure", readId, column, status: 503, error: "Synthetic column unavailable" };
}

function ready(column: "Offen" | "Blockiert"): Extract<PlanningBoardColumnOutcome, { kind: "column" }> {
  const id = column === "Blockiert" ? "selected-blocked-card" : "selected-open-card";
  return {
    kind: "column", readId, column, scopeRevision: "selected-source", queryRevision: "selected-query",
    observedAt, validUntil: null, cardIds: [id],
    items: [taskDetailStoryTask({ id, title: `Synthetic receipt ${column}`, status: column, detailAvailability: "summary" })],
    relationships: [], personalChildren: {}, taskOmittedFields: ["description", "acceptanceCriteria"],
    columnState: { total: 1, loaded: 1, availability: "ready", completeness: "complete", continuation: null },
  };
}

function fixture(empty = false, protectedBasis = false, summaryOnly = false) {
  const selectedQuery = query;
  const primaryColumn = "Blockiert";
  const primaryId = "selected-blocked-card";
  const open = deferred<PlanningBoardColumnOutcome>(), review = deferred<PlanningBoardColumnOutcome>();
  const summaries = deferred<PlanningBoardSummaryOutcome>();
  const entered = deferred<void>();
  const columns = Object.fromEntries(statuses.map(column => {
    const total = !empty && (column === primaryColumn || !summaryOnly && column === "Offen") ? 1 : 0;
    return [column, { total, loaded: 0, availability: total ? "not-loaded" : "ready", completeness: total ? "partial" : "complete", continuation: null } satisfies PlanningBoardColumn];
  })) as Record<TaskStatus, PlanningBoardColumn>;
  const model: PlanningWorkspaceModel = {
    revision: "workspace-revision", scopeRevision: "selected-source", query: selectedQuery, queryRevision: "selected-query",
    project: { ...emptyPlanningShellState.project, id: "ssr-project", name: "Synthetic SSR Planning" },
    items: [], relationships: [],
    people: protectedBasis ? [person, { ...person, id: "protected-directory-marker", name: "Synthetic private directory entry" }] : [person],
    preferences: protectedBasis ? [{ profileId: person.id, defaultWorkspace: "planning", planningFilters: { ...query.filters, query: "protected-preference-marker" }, createdAt: observedAt, updatedAt: observedAt }] : [],
    taskOmittedFields: ["description", "acceptanceCriteria"],
    coverage: { items: "partial", people: "complete", preferences: "complete", relationships: "partial" },
    board: {
      query: selectedQuery, queryKey: planningBoardQueryKey(selectedQuery), revision: "selected-query", observedAt, validUntil: null,
      delivery: { id: readId, columns: empty ? [] : summaryOnly ? [primaryColumn] : ["Offen", "Blockiert"] }, columns, cardIds: [],
      ...(summaryOnly ? { summaryRequests: [{ token: "native-summary-batch", cardIds: [primaryId], status: "loading" as const }] } : {}),
      metrics: { total: empty ? 0 : summaryOnly ? 1 : 2, open: empty ? 0 : summaryOnly ? 1 : 2, done: 0, blocked: null },
      childProgressById: {}, attentionById: {}, viewerOpenSubIssueIdsByDeliverableId: {},
      ...(protectedBasis ? { workstreams: ["protected-workstream-marker"], initiativeOptions: [{ id: "protected-option-marker", title: "Synthetic private Initiative option" }] } : {}),
      workspaceRevision: { activeTaskCount: empty ? 0 : 2, latestUpdatedAt: "workspace-revision" },
    },
  };
  let signal: AbortSignal | undefined;
  const checkPublication = vi.fn(async (outcome: PlanningBoardColumnOutcome) => outcome);
  const abort = vi.fn();
  const loadBoard = vi.fn(() => { throw new Error("Unexpected legacy initial Board read"); });
  const startBoardQuery = vi.fn(async (_query: unknown, options?: { signal?: AbortSignal }) => {
    signal = options?.signal;
    entered.resolve();
    return { status: "ready" as const, model, delivery: {
      id: readId, abort, checkPublication: checkPublication as PlanningBoardDelivery["checkPublication"],
      columns: empty ? {} : summaryOnly ? { [primaryColumn]: review.promise } : { Offen: open.promise, Blockiert: review.promise },
      ...(summaryOnly ? { summaries: summaries.promise } : {}),
    } satisfies PlanningBoardDelivery };
  });
  ports.authorize.mockImplementation(async ({ action }: { action: string }) => {
    if (action === "session.kanban") return { ok: true, user: session.user, profile: person, session, authority: null, loadAdministratorAccess: async () => ({ eligible: false, active: false, expiresAt: null }) };
    if (action === "planning.board.read") return { ok: true, profile: person, readAuthority: authority, readSession: session,
      planning: { startBoardQuery, loadBoard } };
    throw new Error("Unexpected credential action");
  });
  ports.cleanup = () => { open.resolve(unavailable("Offen")); review.resolve(unavailable("Blockiert")); summaries.resolve({ kind: "failure", readId, area: "summaries", token: "native-summary-batch", status: 503, error: "Synthetic summary unavailable" }); };
  return { open, review, summaries, entered: entered.promise, model, checkPublication, abort, loadBoard, startBoardQuery, signal: () => signal };
}

async function planningPage(level: "deliverable" | "epic" | "initiative" = "deliverable"): Promise<Page> {
  const result = await PlanningPage({ searchParams: Promise.resolve({ "board.level": level, "board.parentId": "all", "tasks.query": "receipt" }) });
  expect(result.type).toBe(PlanningApp);
  return result as Page;
}

function pendingDelivery(page: Page) {
  const child = Children.toArray(page.props.children).find(candidate =>
    isValidElement<{ delivery?: PlanningBoardDelivery }>(candidate) && candidate.props.delivery);
  expect(isValidElement(child), "The public page must retain its deferred server column child").toBe(true);
  return (child as ReactElement<{ delivery: PlanningBoardDelivery }>).props.delivery;
}

afterEach(() => {
  ports.cleanup?.();
  for (const callback of ports.afterCallbacks.splice(0)) callback();
  ports.cleanup = undefined;
  vi.clearAllMocks();
});

// These cases observe the public page's hydration and deferred-delivery props.
// Actual Next transport, React hydration and browser operation have separate gates.
test("Planning SSR seeds the first ready Blockiert card while Offen remains pending on the original read", async () => {
  const controlled = fixture();
  const rendering = planningPage();
  await controlled.entered;
  expect(controlled.open.settled()).toBe(false);
  controlled.review.resolve(ready("Blockiert"));
  const page = await rendering;

  expect(page.props.initialData.tasks.map(task => task.id)).toEqual(["selected-blocked-card"]);
  expect(page.props.initialData.profiles).toEqual([person]);
  expect(page.props.initialWorkspaceRead).toMatchObject({
    workspace: "planning", session, readAuthority: authority, scopeRevision: "selected-source",
    board: { cardIds: ["selected-blocked-card"], metrics: { total: 2, open: 2 },
      columns: { Blockiert: { total: 1, loaded: 1, availability: "ready", completeness: "complete" }, Offen: { total: 1, loaded: 0, availability: "not-loaded" } },
      delivery: { id: readId, columns: ["Offen"] } },
  });
  const delivery = pendingDelivery(page);
  expect(Object.keys(delivery.columns)).toEqual(["Offen"]);
  expect(controlled.open.settled()).toBe(false);
  expect(controlled.checkPublication).toHaveBeenCalledWith(expect.objectContaining({ column: "Blockiert", cardIds: ["selected-blocked-card"] }));
  expect(controlled.startBoardQuery).toHaveBeenCalledWith({ filters: { query: "receipt" } }, {
    signal: controlled.signal(), beforePublication: expect.any(Promise),
  });
  expect(controlled.loadBoard).not.toHaveBeenCalled();
  expect(ports.afterCallbacks).toHaveLength(1);
  expect(controlled.signal()?.aborted).toBe(false);
  controlled.open.resolve(ready("Offen"));
  await expect(delivery.columns.Offen).resolves.toMatchObject({ kind: "column", cardIds: ["selected-open-card"] });
  ports.afterCallbacks[0]();
  expect(controlled.signal()?.aborted).toBe(true);
});

test("Planning SSR retains its independent summary delivery after the final selected column is ready", async () => {
  const controlled = fixture(false, false, true);
  const rendering = planningPage();
  await controlled.entered;
  controlled.review.resolve(ready("Blockiert"));
  const page = await rendering;
  expect(page.props.initialData.tasks.map(task => task.id)).toEqual(["selected-blocked-card"]);
  expect(controlled.summaries.settled()).toBe(false);
  expect(page.props.initialWorkspaceRead?.board?.delivery).toEqual({ id: readId, columns: [] });
  expect(page.props.initialWorkspaceRead?.board?.summaryRequests).toEqual([{ token: "native-summary-batch", cardIds: ["selected-blocked-card"], status: "loading" }]);
  const delivery = pendingDelivery(page);
  expect(Object.keys(delivery.columns)).toEqual([]);
  controlled.summaries.resolve({ kind: "summaries", readId, token: "native-summary-batch", cardIds: ["selected-blocked-card"],
    scopeRevision: "selected-source", queryRevision: "selected-query", observedAt, validUntil: null,
    childProgressById: { "selected-blocked-card": { completed: 1, total: 2, unfinished: 1, percentage: 50 } } });
  await expect(delivery.summaries).resolves.toMatchObject({ kind: "summaries", childProgressById: { "selected-blocked-card": { total: 2, percentage: 50 } } });
  expect(page.props.initialWorkspaceRead?.readAuthority).toEqual(authority);
  expect(controlled.loadBoard).not.toHaveBeenCalled();
});

test("an early rejected column returns the Planning basis and retains its independently pending sibling", async () => {
  const controlled = fixture();
  const rendering = planningPage();
  await controlled.entered;
  controlled.open.reject(new Error("Synthetic earlier hydration rejected"));
  const page = await rendering;

  expect(page.props.initialData.tasks).toEqual([]);
  expect(page.props.initialProtectedDataLoaded).toBe(true);
  expect(page.props.initialWorkspaceRead?.board?.metrics.total).toBe(2);
  expect(page.props.initialWorkspaceRead?.board?.columns.Blockiert).toMatchObject({ total: 1, loaded: 0, availability: "not-loaded", completeness: "partial" });
  expect(controlled.review.settled()).toBe(false);
  const delivery = pendingDelivery(page);
  expect(Object.keys(delivery.columns)).toEqual(["Offen", "Blockiert"]);
  await expect(delivery.columns.Offen).resolves.toMatchObject({ kind: "failure", column: "Offen", status: 503 });
  controlled.review.resolve(ready("Blockiert"));
  await expect(delivery.columns.Blockiert).resolves.toMatchObject({ kind: "column", column: "Blockiert", cardIds: ["selected-blocked-card"] });
  expect(controlled.loadBoard).not.toHaveBeenCalled();
});

test("a proven empty Planning query returns complete zero-count columns without awaiting a column", async () => {
  const controlled = fixture(true);
  const page = await planningPage();

  expect(page.props.initialData.tasks).toEqual([]);
  expect(page.props.initialProtectedDataLoaded).toBe(true);
  expect(page.props.initialWorkspaceRead?.board?.cardIds).toEqual([]);
  expect(page.props.initialWorkspaceRead?.board?.metrics).toEqual({ total: 0, open: 0, done: 0, blocked: null });
  for (const status of statuses) expect(page.props.initialWorkspaceRead?.board?.columns[status]).toEqual({
    total: 0, loaded: 0, availability: "ready", completeness: "complete", continuation: null,
  });
  expect(page.props.initialWorkspaceRead?.board?.delivery).toBeUndefined();
  expect(Children.toArray(page.props.children).filter(child => isValidElement<{ delivery?: PlanningBoardDelivery }>(child) && child.props.delivery)).toEqual([]);
  expect(controlled.checkPublication).not.toHaveBeenCalled();
  expect(controlled.loadBoard).not.toHaveBeenCalled();
});

test("rejection of every selected column returns the Planning basis and handled independent failure outcomes", async () => {
  const controlled = fixture();
  const rendering = planningPage();
  await controlled.entered;
  controlled.open.reject(new Error("Synthetic Offen unavailable"));
  controlled.review.reject(new Error("Synthetic Blockiert unavailable"));
  const page = await rendering;

  expect(page.props.initialProtectedDataLoaded).toBe(true);
  expect(page.props.initialData.tasks).toEqual([]);
  expect(page.props.initialWorkspaceRead?.board?.metrics.total).toBe(2);
  expect(page.props.initialWorkspaceRead?.board?.columns.Offen.total).toBe(1);
  expect(page.props.initialWorkspaceRead?.board?.columns.Blockiert.total).toBe(1);
  const delivery = pendingDelivery(page);
  await expect(Promise.all([delivery.columns.Offen, delivery.columns.Blockiert])).resolves.toEqual([
    expect.objectContaining({ kind: "failure", readId, column: "Offen", status: 503 }),
    expect.objectContaining({ kind: "failure", readId, column: "Blockiert", status: 503 }),
  ]);
  expect(controlled.loadBoard).not.toHaveBeenCalled();
});

test.each([403, 409] as const)("Planning SSR withholds its private basis when the first publication guard returns %s", async status => {
  const controlled = fixture(false, true);
  const checking = deferred<void>(), publication = deferred<PlanningBoardColumnOutcome>();
  controlled.checkPublication.mockImplementationOnce(async () => { checking.resolve(); return publication.promise; });
  const rendering = PlanningPage({ searchParams: Promise.resolve({ "board.level": "deliverable", "board.parentId": "all", "tasks.query": "receipt" }) });
  await controlled.entered;
  const privateMarkers = ["protected-directory-marker", "protected-preference-marker", "protected-workstream-marker", "protected-option-marker"];
  for (const marker of privateMarkers) expect(JSON.stringify(controlled.model)).toContain(marker);

  const first = ready("Blockiert");
  const item = { ...first.items[0], id: "protected-item-marker", title: "Synthetic private selected Item" };
  controlled.review.resolve({ ...first, cardIds: [item.id], items: [item] });
  await checking.promise;
  expect(controlled.open.settled()).toBe(false);
  publication.resolve({ kind: "failure", readId, column: "Blockiert", status,
    error: status === 403 ? "Synthetic authority revoked before publication" : "Synthetic source changed before publication",
    ...(status === 409 ? { code: "stale_continuation" } : {}),
  });
  const page = await rendering;

  expect(page.type).toBe(WorkspaceDataUnavailablePage);
  expect(page.props).toMatchObject({ workspace: "planning" });
  expect(page.props).not.toHaveProperty("initialData");
  expect(page.props).not.toHaveProperty("initialWorkspaceRead");
  expect(page.props).not.toHaveProperty("children");
  for (const marker of [...privateMarkers, "protected-item-marker"]) expect(JSON.stringify(page.props)).not.toContain(marker);
  expect(controlled.abort).toHaveBeenCalledOnce();
  expect(controlled.loadBoard).not.toHaveBeenCalled();
});

test("the Board checks access while the page session is pending but reads no cards before both succeed", async () => {
  const controlled = fixture(true);
  const gate = deferred<void>();
  const authorize = ports.authorize.getMockImplementation()!;
  const started = vi.fn();
  ports.authorize.mockImplementation(async input => {
    if (input.action === "session.kanban") await gate.promise;
    if (input.action === "planning.board.read") started();
    return authorize(input);
  });
  const page = planningPage();
  try {
    await vi.waitFor(() => expect(started).toHaveBeenCalledOnce());
    expect(controlled.startBoardQuery).not.toHaveBeenCalled();
  } finally {
    gate.resolve();
    await page;
  }
  expect(controlled.startBoardQuery).toHaveBeenCalledOnce();
});

test.each([
  ["a denied Board", { ok: false, status: 403 }],
  ["a missing profile", { profile: null }],
  ["a different profile", { profile: { ...person, id: "another-profile" } }],
  ["a changed role", { profile: { ...person, platformRole: "viewer" } }],
  ["a missing authority", { readAuthority: undefined }],
  ["a non-finite deadline", { readAuthority: { ...authority, deadline: Infinity } }],
  ["a missing session", { readSession: undefined }],
  ["a replaced session", { readSession: { ...session, revision: "replacement" } }],
  ["a different expiry", { readSession: { ...session, expiresAt: session.expiresAt - 1 } }],
  ["a different user", { readSession: { ...session, userId: "another-user" } }],
  ["a different authority", { readAuthority: { ...authority, userId: "another-user" } }],
  ["an expired authority", { readAuthority: { ...authority, deadline: 1 } }],
] as const)("Kanban refuses %s before starting Board or header reads", async (_, change) => {
  const controlled = fixture(true);
  const authorize = ports.authorize.getMockImplementation()!;
  const startServerHeaderSlots = vi.fn();
  ports.authorize.mockImplementation(async input => {
    const permission = await authorize(input);
    if (input.action !== "planning.board.read") return permission;
    return { ...permission, serverHeaderRead: {}, planning: { ...permission.planning, startServerHeaderSlots }, ...change };
  });
  const page = await PlanningPage({ searchParams: Promise.resolve({}) });
  expect(page.type).toBe(WorkspaceDataUnavailablePage);
  expect(controlled.startBoardQuery).not.toHaveBeenCalled();
  expect(controlled.loadBoard).not.toHaveBeenCalled();
  expect(startServerHeaderSlots).not.toHaveBeenCalled();
});

test("the login page wins when the page session fails despite Board admission", async () => {
  const controlled = fixture(true);
  const authorize = ports.authorize.getMockImplementation()!;
  ports.authorize.mockImplementation(async input => input.action === "session.kanban"
    ? { ok: false, status: 401, error: "Anmeldung erforderlich.", user: null }
    : authorize(input));
  const page = await planningPage();
  expect(page.props.initialAuthError).toBe("Anmeldung erforderlich.");
  expect(page.props.initialWorkspaceRead).toBeUndefined();
  expect(controlled.startBoardQuery).not.toHaveBeenCalled();
});
