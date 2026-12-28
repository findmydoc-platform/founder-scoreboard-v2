import type { User } from "@supabase/supabase-js";
import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { useEffect, useState } from "react";
import { expect, fireEvent, userEvent, waitFor, within } from "storybook/test";
import { WorkspaceLoadingShell } from "./templates/workspace-loading-shell";
import { PlanningApp } from "./PlanningApp";
import { PlanningStateProvider } from "./organisms/planning-state-provider";
import { emptyPlanningShellState } from "./model/planning-shell-state";
import { emptyPlanningHeaderData } from "@/lib/planning-header-data";
import { taskDetailStoryTask } from "@/features/tasks/molecules/task-detail-story-fixtures";
import type { Profile, TaskStatus } from "@/lib/types";
import { productUpdates } from "@/features/product-updates/model/product-update-registry";
import { mockAccountLifecycle } from "../../../tests/helpers/account-lifecycle-browser-fixture";
import { planningWorkspaceHydration } from "./model/planning-workspace-hydration";
import { normalizePlanningBoardQuery, planningBoardQueryKey, type PlanningBoardColumn, type PlanningBoardQueryInput } from "./model/planning-board-query";
import { DELIVERY_STATUSES } from "@/lib/status";
import { planningBoardStoryResponse } from "./model/planning-board-story-stream";

const profile: Profile = { id: "history-person", name: "History Person", platformRole: "ceo", orgRole: "CEO", githubLogin: "history-person" };
const user = { id: "history-user", email: "history@example.com" } as User;
const session = { user, userId: user.id, revision: "history-session", expiresAt: Math.floor(Date.now() / 1000) + 3600 };
const active = taskDetailStoryTask({ id: "history-active", placement: "board", title: "Active work stays visible", status: "Blockiert", priority: "P0", order: 10, assigneeId: profile.id, ownerId: profile.id });
const completed = ["Offen", "In Arbeit", "Erledigt"].flatMap(status => Array.from({ length: 25 }, (_, index) => taskDetailStoryTask({ id: `${status}-${index}`, placement: "board", title: `${status} work ${index + 1}`, status: status as TaskStatus, updatedAt: "2026-11-01T00:00:00Z", order: index, assigneeId: profile.id, ownerId: profile.id })));
completed.forEach(task => { task.priority = task.order === 1 ? "P0" : "P2"; });
completed.find(task => task.id === "Offen-24")!.workstream = "Unloaded workstream";
function page(input: PlanningBoardQueryInput = {}, currentActive = active) {
  const query = normalizePlanningBoardQuery(input);
  const matches = [currentActive, ...completed].filter(task =>
    (query.filters.workstream === "Alle" || task.workstream === query.filters.workstream) && task.title.includes(query.filters.query)
  );
  const cards = [...DELIVERY_STATUSES, "Pausiert"].flatMap(status => !input.column || input.column === status ? matches.filter(task => task.status === status).slice(input.continuation ? 20 : 0, input.continuation ? 40 : 20) : []);
  const columns = Object.fromEntries([...DELIVERY_STATUSES, "Pausiert"].map(status => {
    const total = matches.filter(task => task.status === status).length;
    const loaded = cards.filter(task => task.status === status).length;
    const partial = (input.column === status && input.continuation ? 20 : 0) + loaded < total;
    return [status, { total, loaded, completeness: partial ? "partial" : "complete", continuation: partial ? `next-${status}` : null } satisfies PlanningBoardColumn];
  })) as Record<TaskStatus, PlanningBoardColumn>;
  return { revision: "history-r1", query, project: emptyPlanningShellState.project, items: cards, people: [profile], relationships: [], preferences: [], coverage: { items: "partial", people: "complete", strategies: "complete", raci: "complete", links: "complete", relationships: "complete", preferences: "complete" } as const,
    board: { query, column: input.column, queryKey: planningBoardQueryKey(query), revision: "history-r1", observedAt: "2026-11-07T00:00:00Z", cardIds: [...cards].sort((left, right) => left.priority.localeCompare(right.priority) || left.order - right.order || left.id.localeCompare(right.id)).map(task => task.id), initiativeOptions: [{ id: "history-parent", title: "Website veröffentlichen" }], levelTotals: { deliverable: 130 }, workstreams: ["Unloaded workstream"], childProgressById: {}, columns, metrics: { total: matches.length, open: matches.filter(task => task.status !== "Erledigt").length, blocked: matches.filter(task => task.status === "Blockiert").length, done: matches.filter(task => task.status === "Erledigt").length }, viewerOpenSubIssueIdsByDeliverableId: {}, workspaceRevision: { activeTaskCount: 76, latestUpdatedAt: "history-r1" } },
  };
}
const initial = page();
let quietRefreshClock: { advance(milliseconds: number): void };
function controlQuietRefreshClock() {
  const originalNow = Date.now;
  const originalSet = window.setTimeout;
  const originalClear = window.clearTimeout;
  const timers = new Map<number, { callback: () => void; due: number }>();
  let now = originalNow(), sequence = 1_000_000;
  Date.now = () => now;
  // Control the agreed quiet window without slowing browser interactions or request completion.
  window.setTimeout = ((callback: (...args: unknown[]) => void, delay: number, ...args: unknown[]) => {
    if (delay !== 500 && delay !== 180) return originalSet(callback, delay, ...args);
    const id = ++sequence;
    timers.set(id, { callback: () => callback(...args), due: now + delay });
    return id;
  }) as typeof window.setTimeout;
  window.clearTimeout = ((id: number) => { if (!timers.delete(id)) originalClear(id); }) as typeof window.clearTimeout;
  quietRefreshClock = { advance: milliseconds => {
    now += milliseconds;
    for (const [id, timer] of timers) if (timer.due <= now) { timers.delete(id); timer.callback(); }
  } };
  return () => { Date.now = originalNow; window.setTimeout = originalSet; window.clearTimeout = originalClear; };
}
function ActiveColumnsFlow({ holdColumnPage = false, failRefresh = false, holdRefresh = false }: { holdColumnPage?: boolean; failRefresh?: boolean; holdRefresh?: boolean }) {
  const [releasePage, setReleasePage] = useState<(() => void) | null>(null);
  const [ready, setReady] = useState(false);
  const [reads, setReads] = useState<PlanningBoardQueryInput[]>([]);
  useEffect(() => {
    const seenKey = `founderops.product-updates.seen.${profile.id}`;
    const previous = localStorage.getItem(seenKey);
    localStorage.setItem(seenKey, JSON.stringify(productUpdates.map(update => update.id)));
    let attempts = 0;
    let refreshAttempts = 0;
    let currentActive = active;
    const restore = mockAccountLifecycle("google", { linked: true }, (input, init) => {
      const url = new URL(String(input), "http://localhost:3000");
      if (url.pathname === "/api/auth/session") return Response.json({ session });
      if (url.pathname === "/api/planning-board-data") {
        const query: PlanningBoardQueryInput = JSON.parse(url.searchParams.get("scope") || "{}");
        setReads(value => [...value, query]);
        if (failRefresh && query.column && !query.continuation && ++refreshAttempts === 1) return Response.json({ error: "Refresh unavailable" }, { status: 503 });
        if (query.column === "Offen" && query.continuation && ++attempts === 1) return Response.json({ error: "History unavailable" }, { status: 503 });
        if (holdColumnPage && query.column === "In Arbeit" && query.continuation) return new Promise<Response>(resolve => setReleasePage(() => () => { resolve(Response.json({ readAuthority: { userId: session.userId, deadline: session.expiresAt * 1000 }, model: page(query, currentActive), currentProfile: profile })); setReleasePage(null); }));
        const response = planningBoardStoryResponse(input, init, { readAuthority: { userId: session.userId, deadline: session.expiresAt * 1000 }, model: page(query, currentActive), currentProfile: profile });
        if (!holdRefresh || query.column || !response.body) return response;
        const resume = new Promise<void>(resolve => setReleasePage(() => () => { resolve(); setReleasePage(null); }));
        return new Response(response.body.pipeThrough(new TransformStream({
          async transform(frame, controller) { controller.enqueue(frame); await resume; },
        })), { headers: response.headers });
      }
      if (url.pathname === `/api/tasks/${active.id}` && init?.method === "PATCH") {
        currentActive = { ...currentActive, ...JSON.parse(String(init.body)), updatedAt: "saved-status-r2" };
        return Response.json({ task: currentActive });
      }
      if (url.pathname === "/api/planning-revision") return Response.json({ revision: initial.board.workspaceRevision });
      if (url.pathname === "/api/github-app/status") return Response.json({ installation: { available: false }, user: { connected: false } });
      if (url.pathname === "/api/team/platform-releases/v1/releases") return Response.json({ releases: [] });
      return Response.json({ error: "Optional data unavailable" }, { status: 503 });
    });
    queueMicrotask(() => setReady(true));
    return () => { restore(); if (previous === null) localStorage.removeItem(seenKey); else localStorage.setItem(seenKey, previous); };
  }, [holdColumnPage, failRefresh, holdRefresh]);
  return <>{releasePage ? <button type="button" onClick={releasePage}>Seitenantwort fortsetzen</button> : null}<output aria-label="Column reads">{reads.filter(query => query.column).length}</output><output aria-label="Board reads">{reads.filter(query => !query.column && query.view === "board").length}</output><output aria-label="Board views">{reads.filter(query => !query.column).map(query => query.view).join(",")}</output><output aria-label="Complete reads">{reads.filter(query => (query.view as string | undefined) === "complete").length}</output><output aria-label="Column continuations">{reads.filter(query => query.column).map(query => query.continuation || "start").join(",")}</output>{ready ? <PlanningStateProvider><PlanningApp initialWorkspace="planning" initialWorkspaceRead={planningWorkspaceHydration("planning", initial, session, { userId: session.userId, deadline: session.expiresAt * 1000 })} initialData={{ ...emptyPlanningShellState, tasks: initial.items, profiles: [profile] }} initialHeaderData={emptyPlanningHeaderData} initialAuthUser={user} initialCurrentProfile={profile} initialProtectedDataLoaded authRequired source="supabase" /></PlanningStateProvider> : null}</>;
}
const meta = { title: "Planning/Active columns flow", component: ActiveColumnsFlow, parameters: { layout: "fullscreen", nextjs: { appDirectory: true, navigation: { pathname: "/planning" } } } } satisfies Meta<typeof ActiveColumnsFlow>;
export default meta;
type Story = StoryObj<typeof meta>;
export const InitialActiveColumns: Story = {};

function BoardStartup() {
  const [loaded, setLoaded] = useState(false);
  return loaded ? <ActiveColumnsFlow /> : <>
    <button type="button" className="fixed bottom-0 right-0 z-50" onClick={() => setLoaded(true)}>Finish loading</button>
    <WorkspaceLoadingShell workspace="planning" />
  </>;
}

export const LoadingReservesBoardSpace: Story = {
  render: () => <BoardStartup />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const loading = canvas.getByRole("status", { name: "Kanban wird geladen" });
    const before = loading.getBoundingClientRect();
    await expect(canvas.getByRole("heading", { name: "Kanban", level: 1 })).toBeVisible();
    await userEvent.click(canvas.getByRole("button", { name: "Finish loading" }));
    const board = await canvas.findByRole("region", { name: "Board nach Status" });
    const after = board.getBoundingClientRect();
    await expect(after.left).toBe(before.left);
    await expect(after.width).toBe(before.width);
    await expect(after.top - canvas.getByRole("main").getBoundingClientRect().top).toBe(before.top);
  },
};

export const PhoneLoadingReservesBoardSpace: Story = {
  ...LoadingReservesBoardSpace,
  globals: { viewport: { value: "phone" } },
  parameters: { viewport: { options: { phone: { name: "Phone", styles: { width: "320px", height: "568px" } } } } },
};

export const WrappedToolbarReservesBoardSpace: Story = {
  ...LoadingReservesBoardSpace,
  globals: { viewport: { value: "landscape" } },
  parameters: { viewport: { options: { landscape: { name: "Landscape", styles: { width: "510px", height: "640px" } } } } },
};

function expectSearchHintToFit(search: HTMLInputElement) {
  const style = getComputedStyle(search);
  const context = document.createElement("canvas").getContext("2d")!;
  context.font = style.font;
  const usableWidth = search.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
  return expect(context.measureText(search.placeholder).width).toBeLessThanOrEqual(usableWidth);
}

export const DesktopWithExpandedNavigation: Story = {
  globals: { viewport: { value: "desktop" } },
  parameters: { viewport: { options: { desktop: { name: "Desktop", styles: { width: "1440px", height: "900px" } } } } },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const board = await canvas.findByRole("region", { name: "Board nach Status" });
    const expand = canvas.queryByRole("button", { name: "Navigation ausklappen" });
    if (expand) await userEvent.click(expand);
    const navigation = canvas.getByRole("navigation", { name: "Hauptnavigation" });
    await waitFor(() => expect(navigation.getBoundingClientRect().width).toBeGreaterThan(200));
    const search = canvas.getByRole("searchbox", { name: "Aufgaben durchsuchen" }) as HTMLInputElement;
    const initiative = canvas.getByRole("combobox", { name: "Nach Initiative filtern" });
    await expect(search.clientWidth).toBeGreaterThan(initiative.clientWidth);
    const center = (control: HTMLElement) => control.getBoundingClientRect().top + control.getBoundingClientRect().height / 2;
    await expect(center(search)).toBe(center(initiative));
    await expect(center(search)).toBe(center(canvas.getByRole("button", { name: "Filter" })));
    await expect(canvas.getByRole("button", { name: "Fokusmodus" }).getBoundingClientRect().right).toBe(board.getBoundingClientRect().right);
    await expectSearchHintToFit(search);
    await expect(board.scrollWidth).toBe(board.clientWidth);
    await expect(within(board).getAllByRole("region")).toHaveLength(4);
    const status = canvas.getByRole("button", { name: `Status für ${active.title} ändern` });
    const park = canvas.getByRole("button", { name: `${active.title} ins Backlog verschieben` });
    const card = park.closest("article")!;
    const label = within(status).getByText(active.status);
    const expectActionsToFit = async () => {
      const statusBox = status.getBoundingClientRect();
      const parkBox = park.getBoundingClientRect();
      await expect(statusBox.bottom).toBeGreaterThan(parkBox.top);
      await expect(statusBox.right).toBeLessThanOrEqual(parkBox.left);
      await expect(parkBox.right).toBeLessThanOrEqual(card.getBoundingClientRect().right);
      await expect(label.scrollWidth).toBeLessThanOrEqual(label.clientWidth);
      await expect(park.scrollWidth).toBeLessThanOrEqual(park.clientWidth);
      await expect(park.scrollHeight).toBeLessThanOrEqual(park.clientHeight);
    };
    await expectActionsToFit();
    // Exercise wider fallback glyphs even on systems with a narrow default UI font.
    const originalFont = board.style.fontFamily;
    const originalPadding = board.style.paddingRight;
    try {
      board.style.fontFamily = "Verdana, DejaVu Sans, sans-serif";
      await expectActionsToFit();
      // Reserve room for a classic scrollbar with wide glyphs on every platform.
      board.style.paddingRight = "20px";
      board.style.fontFamily = "monospace";
      await expect(board.scrollWidth).toBe(board.clientWidth);
      await expectActionsToFit();
    } finally {
      board.style.fontFamily = originalFont;
      board.style.paddingRight = originalPadding;
    }
  },
};

export const PhoneScopeKeepsFilterButtonInPlace: Story = {
  globals: { viewport: { value: "phone" } },
  parameters: { viewport: { options: { phone: { name: "Phone", styles: { width: "320px", height: "568px" } } } } },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const filter = await canvas.findByRole("button", { name: "Filter" });
    const before = filter.getBoundingClientRect();
    await userEvent.click(canvas.getByRole("button", { name: "Alle" }));
    await expect(await canvas.findByRole("button", { name: "Meine" })).toHaveAttribute("aria-pressed", "true");
    await expect(filter.getBoundingClientRect().left).toBe(before.left);
    await expect(filter.getBoundingClientRect().top).toBe(before.top);
  },
};

export const PhoneKeepsScrollingInsideTheBoard: Story = {
  globals: { viewport: { value: "phone" } },
  parameters: { viewport: { options: { phone: { name: "Phone", styles: { width: "320px", height: "568px" } } } } },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const board = await canvas.findByRole("region", { name: "Board nach Status" });
    await expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(window.innerWidth);
    await expect(board.scrollWidth).toBeGreaterThan(board.clientWidth);
    board.focus();
    await userEvent.keyboard("[End]");
    await expect(board).toHaveFocus();
    await expect(board.scrollLeft).toBeGreaterThan(0);
    const done = within(board).getByRole("region", { name: /^Erledigt,/ });
    // The column uses fractional viewport units while Chromium snaps its scroll offset to pixels.
    await waitFor(() => expect(Math.round(done.getBoundingClientRect().right)).toBeLessThanOrEqual(Math.round(board.getBoundingClientRect().right)));
    // A reserved scrollbar gutter can make scrollWidth - clientWidth exceed the reachable offset.
    const end = board.scrollLeft;
    board.scrollBy({ left: board.clientWidth, behavior: "instant" });
    await expect(board.scrollLeft).toBe(end);
    await expect(board).toHaveFocus();
    await userEvent.keyboard("[Home]");
    await waitFor(() => expect(board.scrollLeft).toBe(0));
    await expect(board).toHaveFocus();
    const open = within(board).getByRole("region", { name: /^Offen,/ });
    await expect(open.getBoundingClientRect().left).toBeGreaterThanOrEqual(board.getBoundingClientRect().left);
    await expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(window.innerWidth);
    await userEvent.click(canvas.getByRole("button", { name: "Filter" }));
    const search = await canvas.findByRole("searchbox", { name: "Aufgaben durchsuchen" }) as HTMLInputElement;
    await expectSearchHintToFit(search);
    await userEvent.keyboard("[Escape]");
    await expect(canvas.queryByRole("dialog", { name: "Planung filtern" })).not.toBeInTheDocument();
  },
};

export const PhoneFiltersKeepTheirPositionOnSelection: Story = {
  globals: { viewport: { value: "phone" } },
  parameters: { viewport: { options: { phone: { name: "Phone", styles: { width: "390px", height: "844px" } } } } },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(await canvas.findByRole("button", { name: "Filter" }));
    const sheet = within(await canvas.findByRole("dialog", { name: "Planung filtern" }));
    const status = sheet.getByRole("combobox", { name: "Nach Status filtern" });
    const results = sheet.getByRole("button", { name: /^\d+ anzeigen$/ });
    const top = status.getBoundingClientRect().top;
    const left = results.getBoundingClientRect().left;
    await userEvent.click(status);
    await userEvent.click(await within(document.body).findByRole("option", { name: "Offen" }));
    await expect(status.getBoundingClientRect().top).toBe(top);
    await expect(results.getBoundingClientRect().left).toBe(left);
    await expect(status).toHaveFocus();
    const search = sheet.getByRole("searchbox", { name: "Aufgaben durchsuchen" });
    await userEvent.type(search, "work");
    await userEvent.click(sheet.getByRole("button", { name: "Suche löschen" }));
    await expect(search).toHaveFocus();
    await userEvent.click(sheet.getByRole("button", { name: "Zurücksetzen" }));
    await expect(status.getBoundingClientRect().top).toBe(top);
    await expect(results.getBoundingClientRect().left).toBe(left);
  },
};

export const HistoryNavigationCancelsAPendingSearchReplacement: Story = {
  beforeEach: controlQuietRefreshClock,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await canvas.findByRole("region", { name: "Board nach Status" });
    const search = canvas.getByRole("searchbox", { name: "Aufgaben durchsuchen" });
    const initialUrl = window.location.href;
    const initialState = window.history.state;
    try {
      fireEvent.change(search, { target: { value: "temporary" } });
      await expect(search).toHaveValue("temporary");
      const restored = new URL(initialUrl);
      restored.searchParams.set("tasks.query", "work");
      restored.searchParams.set("other.keep", "yes");
      window.history.replaceState(null, "", restored);
      window.dispatchEvent(new PopStateEvent("popstate"));
      quietRefreshClock.advance(180);
      await expect(new URL(window.location.href).searchParams.get("tasks.query")).toBe("work");
      await expect(search).toHaveValue("work");
      await expect(new URL(window.location.href).searchParams.get("other.keep")).toBe("yes");
    } finally { window.history.replaceState(initialState, "", initialUrl); }
  },
};

export const NoMatchesKeepTheBoardInPlace: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const board = await canvas.findByRole("region", { name: "Board nach Status" });
    const top = board.getBoundingClientRect().top + window.scrollY;
    const search = canvas.getByRole("searchbox", { name: "Aufgaben durchsuchen" });
    const more = within(board).getByRole("button", { name: "Weitere Karten in Offen laden" });
    fireEvent.change(search, { target: { value: "zz" } });
    await expect(more).toHaveAttribute("aria-disabled", "true");
    fireEvent.click(more);
    await expect(canvas.getByLabelText("Column reads")).toHaveTextContent("0");
    await userEvent.type(search, "-empty{Enter}");
    await expect(await canvas.findByText("Keine Aufgaben für diese Auswahl.")).toBeVisible();
    const empty = canvas.getByRole("region", { name: "Board nach Status" });
    await expect(within(empty).queryAllByRole("article")).toHaveLength(0);
    await expect(empty.getBoundingClientRect().top + window.scrollY).toBe(top);
    await userEvent.click(canvas.getByRole("button", { name: "Suche löschen" }));
    await canvas.findByRole("link", { name: "Offen work 1" });
    await expect(search).toHaveFocus();
    await expect(canvas.queryByText("Keine Aufgaben für diese Auswahl.")).not.toBeInTheDocument();
  },
};

export const DesktopFiltersPreserveResultsPosition: Story = {
  globals: { viewport: { value: "desktop" } },
  parameters: { viewport: { options: { desktop: { name: "Desktop", styles: { width: "1234px", height: "900px" } } } } },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const results = await canvas.findByRole("region", { name: "Planungsergebnisse" });
    const search = canvas.getByRole("searchbox", { name: "Aufgaben durchsuchen" }) as HTMLInputElement;
    const toggle = canvas.getByRole("button", { name: "Filter" });
    const boardTop = () => within(results).getByRole("region", { name: "Board nach Status" }).getBoundingClientRect().top + window.scrollY;
    const top = boardTop();
    const searchWidth = search.getBoundingClientRect().width;
    toggle.focus();
    await userEvent.keyboard("{Enter}");
    await userEvent.tab();
    const assignee = canvas.getByRole("combobox", { name: "Nach Zuständigkeit filtern" });
    await expect(assignee).toHaveFocus();
    await expect(boardTop()).toBe(top);
    await expect(toggle.getBoundingClientRect().height).toBe(search.getBoundingClientRect().height);
    const filter = canvas.getByRole("combobox", { name: "Nach Bereich filtern" });
    await expect(filter.getBoundingClientRect().top).toBe(assignee.getBoundingClientRect().top);
    await expect(getComputedStyle(search).fontSize).toBe(getComputedStyle(filter).fontSize);
    await userEvent.click(filter);
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(filter).toHaveFocus());
    await userEvent.click(filter);
    await userEvent.click(await within(document.body).findByRole("option", { name: "Unloaded workstream" }));
    await canvas.findByRole("link", { name: "Offen work 25" });
    await expect(boardTop()).toBe(top);
    await expect(search.getBoundingClientRect().width).toBe(searchWidth);
    await expectSearchHintToFit(search);
    await waitFor(() => expect(filter).toHaveFocus());
    await userEvent.keyboard("{Escape}");
    await expect(toggle).toHaveFocus();
    await expect(toggle).toHaveAttribute("aria-expanded", "false");
    await expect(canvas.getByRole("button", { name: "Bereich: Unloaded workstream entfernen" })).toBeVisible();
    await userEvent.click(canvas.getByRole("button", { name: "Filter zurücksetzen" }));
    await expect(await canvas.findByRole("link", { name: "Offen work 1" })).toBeVisible();
    await expect(boardTop()).toBe(top);
    await userEvent.click(toggle);
    await userEvent.click(search);
    await expect(toggle).toHaveAttribute("aria-expanded", "false");
    await expect(search).toHaveFocus();
  },
};

export const UnloadedWorkstreamCanBeSelectedBeforeLoadingMore: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await canvas.findByRole("region", { name: "Board nach Status" });
    await expect(canvas.queryByText("Offen work 25")).not.toBeInTheDocument();
    await userEvent.click(canvas.getByRole("button", { name: "Filter" }));
    await userEvent.click(canvas.getByRole("combobox", { name: "Nach Bereich filtern" }));
    await userEvent.click(within(document.body).getByRole("option", { name: "Unloaded workstream" }));
    await expect(await canvas.findByRole("link", { name: "Offen work 25" })).toBeVisible();
    await expect(canvas.getByLabelText("Column reads")).toHaveTextContent("0");
    await expect(canvas.getByLabelText("Board reads")).toHaveTextContent("1");
    await expect(canvas.queryByRole("link", { name: "Offen work 1" })).not.toBeInTheDocument();
  },
};
export const PriorityOrderSurvivesConfirmedStatusMove: Story = {
  args: { holdRefresh: true },
  beforeEach: controlQuietRefreshClock,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const board = await canvas.findByRole("region", { name: "Board nach Status" });
    const open = within(board).getByRole("region", { name: /Offen, 25/ });
    const titles = () => within(open).getAllByRole("article").map(card => within(card).getAllByRole("link")[0].textContent);
    await expect(titles().slice(0, 2)).toEqual(["Offen work 2", "Offen work 1"]);
    const card = within(board).getByRole("link", { name: active.title }).closest("article")!;
    const transfer = new DataTransfer();
    fireEvent.dragStart(card, { dataTransfer: transfer });
    fireEvent.dragOver(open, { dataTransfer: transfer });
    fireEvent.drop(open, { dataTransfer: transfer });
    fireEvent.dragEnd(card, { dataTransfer: transfer });
    await waitFor(() => expect(titles().slice(0, 3)).toEqual(["Offen work 2", active.title, "Offen work 1"]));
    const inProgress = within(within(board).getByRole("region", { name: /In Arbeit,/ }));
    const retained = inProgress.getByRole("link", { name: "In Arbeit work 1" });
    await expect(inProgress.getByRole("button", { name: "In Arbeit aktualisieren" })).toBeVisible();
    quietRefreshClock.advance(500);
    const resume = await canvas.findByRole("button", { name: "Seitenantwort fortsetzen" });
    await waitFor(() => expect(inProgress.queryByRole("button", { name: "In Arbeit aktualisieren" })).not.toBeInTheDocument());
    await expect(retained).toBeVisible();
    await expect(inProgress.queryByText("0 von 25 geladen")).not.toBeInTheDocument();
    await expect(within(open).getByRole("link", { name: active.title })).toBeVisible();
    await userEvent.click(resume);
    await expect(await inProgress.findByText("20 von 25 geladen")).toBeVisible();
    await expect(retained).toBeVisible();
    await expect(canvas.getByLabelText("Board reads")).toHaveTextContent(/^1$/);
  },
};

async function retryStaleColumn(canvasElement: HTMLElement, column: "Offen" | "Blockiert") {
  const canvas = within(canvasElement);
  const board = await canvas.findByRole("region", { name: "Board nach Status" });
  const card = within(board).getByRole("link", { name: active.title }).closest("article")!;
  const target = within(board).getByRole("region", { name: /Offen, 25/ });
  const transfer = new DataTransfer();
  fireEvent.dragStart(card, { dataTransfer: transfer });
  fireEvent.dragOver(target, { dataTransfer: transfer });
  fireEvent.drop(target, { dataTransfer: transfer });
  fireEvent.dragEnd(card, { dataTransfer: transfer });
  const region = within(board).getByRole("region", { name: new RegExp(`${column},`) });
  await userEvent.click(await within(region).findByRole("button", { name: `${column} aktualisieren` }));
  const retry = await within(region).findByRole("button", { name: `${column} erneut laden` });
  await expect(retry).toHaveAttribute("aria-disabled", "false");
  await expect(canvas.getByLabelText("Column reads")).toHaveTextContent(/^1$/);
  await userEvent.click(retry);
  await waitFor(() => expect(canvas.getByLabelText("Column reads")).toHaveTextContent(/^2$/));
  await waitFor(() => expect(within(region).queryByRole("alert")).not.toBeInTheDocument());
  await expect(canvas.getByLabelText("Column continuations")).toHaveTextContent(/^start,start$/);
  await expect(canvas.getByLabelText("Board reads")).toHaveTextContent(/^0$/);
  const inProgress = within(board).getByRole("region", { name: /In Arbeit,/ });
  await expect(within(inProgress).getByRole("button", { name: "In Arbeit aktualisieren" })).toBeVisible();
  const search = canvas.getByRole("searchbox", { name: "Aufgaben durchsuchen" });
  // The last blocked card moves away on either the column retry or the later board refresh.
  const blocked = within(board).getByRole("region", { name: /^Blockiert,/ });
  const finishCollapse = () => Promise.all(blocked.getAnimations().map(animation => animation.finished));
  await finishCollapse();
  search.focus();
  const scroll = 80;
  board.scrollLeft = scroll;
  await expect(board.scrollLeft).toBe(scroll);
  quietRefreshClock.advance(499);
  await expect(canvas.getByLabelText("Board reads")).toHaveTextContent(/^0$/);
  quietRefreshClock.advance(1);
  await waitFor(() => expect(canvas.getByLabelText("Board reads")).toHaveTextContent(/^1$/));
  await waitFor(() => expect(within(inProgress).queryByRole("button", { name: "In Arbeit aktualisieren" })).not.toBeInTheDocument());
  await expect(within(target).getByRole("link", { name: active.title })).toBeVisible();
  await finishCollapse();
  await expect(search).toHaveFocus();
  await expect(board.scrollLeft).toBe(scroll);
  quietRefreshClock.advance(10_000);
  await expect(canvas.getByLabelText("Column reads")).toHaveTextContent(/^2$/);
  await expect(canvas.getByLabelText("Column continuations")).toHaveTextContent(/^start,start$/);
  await expect(canvas.getByLabelText("Board reads")).toHaveTextContent(/^1$/);
  await expect(canvas.getByLabelText("Board views")).toHaveTextContent(/^board$/);
  await expect(canvas.getByLabelText("Complete reads")).toHaveTextContent(/^0$/);
}
// Keep the search visible and allow horizontal scrolling after the last blocked card moves away.
const scrollableRefreshBoard: Story["decorators"] = [Story => <div style={{ maxWidth: 1100 }}><Story /></div>];

export const FailedPartialRefreshRetriesFromStart: Story = {
  decorators: scrollableRefreshBoard,
  args: { failRefresh: true },
  beforeEach: controlQuietRefreshClock,
  play: async ({ canvasElement }) => retryStaleColumn(canvasElement, "Offen"),
};
export const FailedCompleteRefreshRetriesFromStart: Story = {
  decorators: scrollableRefreshBoard,
  args: { failRefresh: true },
  beforeEach: controlQuietRefreshClock,
  play: async ({ canvasElement }) => retryStaleColumn(canvasElement, "Blockiert"),
};
export const ColumnsLoadAndRetryIndependently: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const board = await canvas.findByRole("region", { name: "Board nach Status" });
    const open = within(board).getByRole("region", { name: /Offen, 25/ });
    const inProgress = within(board).getByRole("region", { name: /In Arbeit, 25/ });
    await expect(within(open).getByText("20 von 25 geladen")).toBeVisible();
    await expect(within(inProgress).getByText("20 von 25 geladen")).toBeVisible();
    await expect(canvas.getByLabelText("Column reads")).toHaveTextContent("0");
    const more = within(open).getByRole("button", { name: "Weitere Karten in Offen laden" });
    more.focus();
    await userEvent.keyboard("[Enter]");
    await waitFor(() => expect(within(open).getByRole("button", { name: "Offen erneut laden" })).toBeVisible());
    await expect(within(open).getByRole("button", { name: "Offen erneut laden" })).toHaveFocus();
    await userEvent.click(within(inProgress).getByRole("button", { name: "Weitere Karten in In Arbeit laden" }));
    const inProgressScroll = board.scrollLeft;
    await waitFor(() => expect(within(inProgress).getByText("25 von 25 geladen")).toBeInTheDocument());
    await expect(board.scrollLeft).toBe(inProgressScroll);
    await expect(within(open).getByText("20 von 25 geladen")).toBeVisible();
    await expect(within(board).getByText("Active work stays visible")).toBeVisible();
    await userEvent.click(within(open).getByRole("button", { name: "Offen erneut laden" }));
    await waitFor(() => expect(within(open).getByText("25 von 25 geladen")).toBeInTheDocument());
    await expect(open).toHaveFocus();
    await expect(within(open).getByText("Offen work 25")).toBeVisible();
    await expect(canvas.getByLabelText("Column reads")).toHaveTextContent("3");
  },
};

export const StatusDragRemainsAvailableWhileAnotherColumnLoads: Story = {
  args: { holdColumnPage: true },
  beforeEach: controlQuietRefreshClock,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const board = await canvas.findByRole("region", { name: "Board nach Status" });
    const inProgress = within(board).getByRole("region", { name: /In Arbeit, 25/ });
    await userEvent.click(within(inProgress).getByRole("button", { name: "Weitere Karten in In Arbeit laden" }));
    await expect(within(inProgress).getByRole("button", { name: "In Arbeit wird geladen …" })).toHaveAttribute("aria-disabled", "true");
    const card = within(board).getByRole("link", { name: active.title }).closest("article")!;
    const target = within(board).getByRole("region", { name: /Offen, 25/ });
    const transfer = new DataTransfer();
    fireEvent.dragStart(card, { dataTransfer: transfer });
    fireEvent.dragOver(target, { dataTransfer: transfer });
    fireEvent.drop(target, { dataTransfer: transfer });
    fireEvent.dragEnd(card, { dataTransfer: transfer });
    await waitFor(() => expect(within(target).getByRole("link", { name: active.title })).toBeVisible());
    const scroll = board.scrollLeft;
    await userEvent.click(canvas.getByRole("button", { name: "Seitenantwort fortsetzen" }));
    await waitFor(() => expect(within(inProgress).getByRole("button", { name: "In Arbeit aktualisieren" })).toBeVisible());
    await expect(within(inProgress).getByText("20 von 25 geladen")).toBeVisible();
    await expect(within(inProgress).queryByText("In Arbeit work 25")).not.toBeInTheDocument();
    await expect(board.scrollLeft).toBe(scroll);
    await expect(within(target).getByRole("link", { name: active.title })).toBeVisible();
    await expect(canvas.getByLabelText("Column reads")).toHaveTextContent("1");
  },
};
