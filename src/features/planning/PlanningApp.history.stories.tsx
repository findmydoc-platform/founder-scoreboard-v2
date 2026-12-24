import type { User } from "@supabase/supabase-js";
import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { useEffect, useState } from "react";
import { expect, fireEvent, userEvent, waitFor, within } from "storybook/test";
import { productUpdates } from "@/features/product-updates/model/product-update-registry";
import { taskDetailStoryTask } from "@/features/tasks/molecules/task-detail-story-fixtures";
import { emptyPlanningHeaderData } from "@/lib/planning-header-data";
import { DELIVERY_STATUSES } from "@/lib/status";
import type { Profile, TaskStatus } from "@/lib/types";
import { mockAccountLifecycle } from "../../../tests/helpers/account-lifecycle-browser-fixture";
import { PlanningApp } from "./PlanningApp";
import { normalizePlanningBoardQuery, planningBoardQueryKey, type PlanningBoardColumn, type PlanningBoardQueryInput } from "./model/planning-board-query";
import { planningBoardStoryResponse } from "./model/planning-board-story-stream";
import { emptyPlanningShellState } from "./model/planning-shell-state";
import { planningWorkspaceHydration } from "./model/planning-workspace-hydration";
import { PlanningStateProvider } from "./organisms/planning-state-provider";

const profile: Profile = { id: "history-person", name: "Mara Beispiel", platformRole: "ceo", orgRole: "CEO", githubLogin: "history-person", weeklyCapacity: 40 };
const user = { id: "history-user", email: "history@example.com" } as User;
const session = { user, userId: user.id, revision: "history-session", expiresAt: Math.floor(Date.now() / 1000) + 3600 };
const active = taskDetailStoryTask({ id: "history-active", title: "Anforderungen für den Launch klären", status: "Offen", placement: "board", assigneeId: profile.id, assignee: profile.name, workstream: "Produkt", fixedDate: "2027-01-15", acceptanceCriteria: "Anforderungen abgestimmt" });
const completed = Array.from({ length: 123 }, (_, index) => taskDetailStoryTask({
  id: `history-${index + 1}`,
  title: `Abgeschlossene Aufgabe ${index + 1}`,
  status: "Erledigt",
  placement: "board",
  updatedAt: "2026-11-01T00:00:00Z",
  order: 123 - index,
  assigneeId: profile.id,
  assignee: profile.name,
  acceptanceCriteria: "Ergebnis dokumentiert",
}));
const allCards = [active, ...completed];

function page(input: PlanningBoardQueryInput = {}) {
  const query = normalizePlanningBoardQuery(input);
  const matches = allCards.filter(task => task.title.toLocaleLowerCase("de").includes(query.filters.query));
  const offset = Number(input.continuation || 0);
  const cards = matches.filter(task => task.status !== "Erledigt" && !input.column);
  const matchingCompleted = matches.filter(task => task.status === "Erledigt");
  cards.push(...matchingCompleted.slice(offset, offset + 20));
  const columns = Object.fromEntries(DELIVERY_STATUSES.map(status => {
    const total = matches.filter(task => task.status === status).length;
    const loaded = cards.filter(task => task.status === status).length;
    const next = offset + loaded;
    const continuation = status === "Erledigt" && next < total ? String(next) : null;
    return [status, { total, loaded, completeness: continuation ? "partial" : "complete", continuation } satisfies PlanningBoardColumn];
  })) as Record<TaskStatus, PlanningBoardColumn>;
  return {
    revision: "history-r1", scopeRevision: "history-source", queryRevision: "history-r1", query,
    project: emptyPlanningShellState.project, items: cards, people: [profile], sprints: [], relationships: [], blockers: [], preferences: [],
    coverage: { items: "partial", people: "complete", strategies: "complete", raci: "complete", links: "complete", sprints: "complete", relationships: "complete", blockers: "complete", preferences: "complete" } as const,
    board: {
      query, column: input.column, queryKey: planningBoardQueryKey(query), revision: "history-r1", observedAt: "2026-11-07T00:00:00Z",
      cardIds: cards.map(task => task.id), childProgressById: {}, columns, levelTotals: { deliverable: 124, epic: 0, initiative: 0 },
      metrics: { total: matches.length, open: matches.length - matchingCompleted.length, blocked: 0, done: matchingCompleted.length },
      viewerOpenSubIssueIdsByDeliverableId: {}, workspaceRevision: { activeTaskCount: 124, latestUpdatedAt: "history-r1" },
    },
  };
}

const initial = page();
function CompletedHistoryFlow({ failFirstPage = false }: { failFirstPage?: boolean }) {
  const [ready, setReady] = useState(false);
  const [pageReads, setPageReads] = useState(0);
  const [searchReads, setSearchReads] = useState(0);
  useEffect(() => {
    const seenKey = `founderops.product-updates.seen.${profile.id}`;
    const previous = localStorage.getItem(seenKey);
    localStorage.setItem(seenKey, JSON.stringify(productUpdates.map(update => update.id)));
    let failed = false;
    const restore = mockAccountLifecycle("google", { linked: true }, (input, init) => {
      const url = new URL(String(input), "http://localhost:3000");
      if (url.pathname === "/api/auth/session") return Response.json({ session });
      if (url.pathname === "/api/planning-board-data") {
        const query = JSON.parse(url.searchParams.get("scope") || "{}");
        if (query.view !== "board" || query.level !== "deliverable") return Response.json({ error: "Expected Deliverable Board scope" }, { status: 400 });
        if (query.continuation) {
          setPageReads(count => count + 1);
          if (failFirstPage && !failed) {
            failed = true;
            return Response.json({ error: "History unavailable" }, { status: 503 });
          }
        } else if (query.filters?.query) setSearchReads(count => count + 1);
        return planningBoardStoryResponse(input, init, { readAuthority: { userId: session.userId, deadline: session.expiresAt * 1000 }, model: page(query), currentProfile: profile });
      }
      if (url.pathname === "/api/planning-revision") return Response.json({ revision: initial.board.workspaceRevision });
      if (url.pathname === "/api/planning-source-version") return Response.json({ version: "history-source" });
      if (url.pathname === "/api/github-app/status") return Response.json({ installation: { available: false }, user: { connected: false } });
      if (url.pathname === "/api/team/platform-releases/v1/releases") return Response.json({ releases: [] });
      return Response.json({ error: "Optional data unavailable" }, { status: 503 });
    });
    queueMicrotask(() => setReady(true));
    return () => { restore(); if (previous === null) localStorage.removeItem(seenKey); else localStorage.setItem(seenKey, previous); };
  }, [failFirstPage]);
  return <>
    <output className="sr-only" aria-label="History page reads">{pageReads}</output>
    <output className="sr-only" aria-label="History search reads">{searchReads}</output>
    {ready ? <PlanningStateProvider><PlanningApp initialWorkspace="planning"
      initialWorkspaceRead={planningWorkspaceHydration("planning", initial, session, { userId: session.userId, deadline: session.expiresAt * 1000 })}
      initialData={{ ...emptyPlanningShellState, tasks: initial.items, profiles: [profile] }} initialHeaderData={emptyPlanningHeaderData}
      initialAuthUser={user} initialCurrentProfile={profile} initialProtectedDataLoaded authRequired source="supabase" />
    </PlanningStateProvider> : null}
  </>;
}

const meta = {
  title: "Planning/Completed history flow",
  component: CompletedHistoryFlow,
  parameters: { layout: "fullscreen", nextjs: { appDirectory: true, navigation: { pathname: "/planning" } } },
} satisfies Meta<typeof CompletedHistoryFlow>;
export default meta;
type Story = StoryObj<typeof meta>;

export const InitialCompletedHistory: Story = {};

export const HistoryLoadsAndRetriesWithinItsColumn: Story = {
  args: { failFirstPage: true },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const board = within(await canvas.findByRole("region", { name: "Board nach Status" }));
    const done = within(board.getByRole("region", { name: "Erledigt, 123 Deliverables" }));
    await expect(done.getByText("20 von 123 geladen")).toBeVisible();
    await expect(canvas.getByLabelText("History page reads")).toHaveTextContent("0");
    const loadMore = done.getByRole("button", { name: "Weitere erledigte laden" });
    loadMore.focus();
    await userEvent.keyboard("[Enter]");
    const retry = await done.findByRole("button", { name: "Erledigte erneut laden" });
    await expect(retry).toHaveFocus();
    await expect(board.getByRole("link", { name: active.title })).toBeVisible();
    await userEvent.click(retry);
    await expect(await done.findByText("40 von 123 geladen")).toBeVisible();
    for (const count of [60, 80, 100, 120]) {
      await userEvent.click(done.getByRole("button", { name: "Weitere erledigte laden" }));
      await expect(await done.findByText(`${count} von 123 geladen`)).toBeVisible();
    }
    await userEvent.click(done.getByRole("button", { name: "Weitere erledigte laden" }));
    await expect(await done.findByText("123 von 123 geladen")).toBeInTheDocument();
    await expect(done.getAllByRole("link").map(link => link.getAttribute("href"))).toEqual(completed.map(task => `/tasks/${task.id}`));
    await expect(done.queryByRole("button", { name: "Weitere erledigte laden" })).not.toBeInTheDocument();
    await expect(canvas.getByLabelText("History page reads")).toHaveTextContent("7");
  },
};

export const SearchFindsUnloadedCompletedCard: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await canvas.findByText("20 von 123 geladen");
    await expect(canvas.queryByRole("link", { name: "Abgeschlossene Aufgabe 123" })).not.toBeInTheDocument();
    const search = canvas.getByRole("searchbox", { name: "Aufgaben durchsuchen" });
    fireEvent.change(search, { target: { value: "Abgeschlossene Aufgabe 123" } });
    const match = await canvas.findByRole("region", { name: "Erledigt, 1 Deliverable" });
    await expect(within(match).getByRole("link", { name: "Abgeschlossene Aufgabe 123" })).toBeVisible();
    await expect(within(match).queryByRole("button", { name: "Weitere erledigte laden" })).not.toBeInTheDocument();
    await expect(canvas.getByLabelText("History search reads")).toHaveTextContent("1");
    await expect(canvas.getByLabelText("History page reads")).toHaveTextContent("0");
    await userEvent.clear(search);
    await waitFor(() => expect(canvas.getByText("20 von 123 geladen")).toBeVisible());
  },
};
