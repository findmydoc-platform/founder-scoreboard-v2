import type { User } from "@supabase/supabase-js";
import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { getRouter, usePathname } from "@storybook/nextjs-vite/navigation.mock";
import { useEffect, useState } from "react";
import { expect, userEvent, within } from "storybook/test";
import { PlanningApp } from "./PlanningApp";
import { PlanningStateProvider } from "./organisms/planning-state-provider";
import { PlanningServerBoardReceipt } from "./organisms/planning-server-board-receipt";
import { usePlanningBusinessState } from "./hooks/use-planning-business-state";
import { emptyPlanningShellState } from "./model/planning-shell-state";
import { planningWorkspaceHydration, supportingWorkspaceHydration } from "./model/planning-workspace-hydration";
import { normalizePlanningBoardQuery, planningBoardQueryKey, type PlanningBoardColumn } from "./model/planning-board-query";
import type { PlanningBoardSummaryFrame } from "./model/planning-board-summaries";
import type { PlanningWorkspaceModel } from "@/features/planning-items/model/planning-workspace-model";
import { taskDetailStoryTask } from "@/features/tasks/molecules/task-detail-story-fixtures";
import { emptyPlanningHeaderData } from "@/lib/planning-header-data";
import { productUpdates } from "@/features/product-updates/model/product-update-registry";
import type { Profile, TaskStatus } from "@/lib/types";
import { DELIVERY_STATUSES } from "@/lib/status";
import { mockAccountLifecycle } from "../../../tests/helpers/account-lifecycle-browser-fixture";

const profile: Profile = { id: "summary-reader", name: "Synthetic reader", platformRole: "ceo", orgRole: "CEO", githubLogin: "" };
const user = { id: "summary-user", email: "summary@example.test" } as User;
const session = { user, userId: user.id, revision: "summary-session", expiresAt: Math.floor(Date.now() / 1000) + 3600 };
const cards = [
  taskDetailStoryTask({ id: "summary-outgoing", placement: "board", title: "Outgoing waiting parent", status: "Offen", assigneeId: profile.id, ownerId: profile.id }),
  taskDetailStoryTask({ id: "summary-incoming", placement: "board", title: "Incoming waiting parent", status: "Offen", assigneeId: profile.id, ownerId: profile.id }),
];
const query = normalizePlanningBoardQuery({ view: "board", filters: {} });
const columns = Object.fromEntries([...DELIVERY_STATUSES, "Pausiert"].map(status => [status, {
  total: status === "Offen" ? 2 : 0, loaded: status === "Offen" ? 2 : 0, availability: "ready", completeness: "complete", continuation: null,
} satisfies PlanningBoardColumn])) as Record<TaskStatus, PlanningBoardColumn>;
const model: PlanningWorkspaceModel = {
  revision: "summary-source", scopeRevision: "42", query, project: emptyPlanningShellState.project, items: cards,
  people: [profile], relationships: [], blockers: [], preferences: [],
  coverage: { items: "partial", people: "complete", relationships: "partial", blockers: "partial", preferences: "complete" },
  board: { query, queryKey: planningBoardQueryKey(query), revision: "summary-query", observedAt: "2026-11-13T12:00:00Z", validUntil: null,
    cardIds: cards.map(card => card.id), columns, metrics: { total: 2, open: 2, done: 0, blocked: 2 },
    childProgressById: Object.fromEntries(cards.map(card => [card.id, null])), attentionById: Object.fromEntries(cards.map(card => [card.id, null])),
    viewerOpenSubIssueIdsByDeliverableId: {}, workspaceRevision: { activeTaskCount: 3, latestUpdatedAt: "summary-source" },
    delivery: { id: "native-summary", columns: [] }, summaryRequests: [{ token: "native-summary-token", cardIds: cards.map(card => card.id), status: "loading" }],
  },
};
const frame: PlanningBoardSummaryFrame = {
  kind: "summaries", readId: "native-summary", token: "native-summary-token", cardIds: cards.map(card => card.id),
  scopeRevision: "42", queryRevision: "summary-query", observedAt: model.board!.observedAt, validUntil: null,
  childProgressById: Object.fromEntries(cards.map(card => [card.id, { completed: 0, total: 0, unfinished: 0, percentage: 0 }])),
  attentionById: Object.fromEntries(cards.map(card => [card.id, [{ id: "waiting", label: "Wartet", kind: "critical" }]])),
};

// The first column is in the page. The second arrives alongside the summary.
const navigationModel: PlanningWorkspaceModel = {
  ...model, items: [cards[0]],
  board: {
    ...model.board!, cardIds: [cards[0].id], delivery: { id: frame.readId, columns: ["In Arbeit"] },
    childProgressById: { [cards[0].id]: null }, attentionById: { [cards[0].id]: null },
    columns: { ...columns, Offen: { ...columns.Offen, loaded: 1, total: 1 },
      "In Arbeit": { total: 1, loaded: 0, availability: "not-loaded", completeness: "partial", continuation: null } },
  },
};

// The input contains neither endpoint Item nor relationship rows. Real SQL
// direction parity is verified separately; this story checks presentation.
function ConfirmCardWrite() {
  const owner = usePlanningBusinessState();
  return <button type="button" className="min-h-11 px-3" disabled={!owner}
    onClick={() => { void owner?.saveTask(cards[0], { title: "Confirmed outgoing parent" }); }}>Bestätigte Kartenänderung</button>;
}

function SummarySignalsFlow({ confirmWrite = false, navigation }: { confirmWrite?: boolean; navigation?: "ready" | "denied" }) {
  const fromTools = Boolean(navigation);
  const [ready, setReady] = useState(false), [delivered, setDelivered] = useState(fromTools), [boardReads, setBoardReads] = useState(0);
  const [tools, setTools] = useState(fromTools);
  const [writes, setWrites] = useState(0);
  useEffect(() => {
    const key = `founderops.product-updates.seen.${profile.id}`, previous = localStorage.getItem(key);
    localStorage.setItem(key, JSON.stringify(productUpdates.map(update => update.id)));
    let confirmed = false;
    const restore = mockAccountLifecycle("google", { linked: true }, (input, init) => {
      const url = new URL(String(input), "http://localhost:3000");
      if (url.pathname === "/api/auth/session") return Response.json({ session });
      if (url.pathname === "/api/planning-source-version") return Response.json({ version: "42" });
      if (url.pathname === `/api/tasks/${cards[0].id}` && init?.method === "PATCH") {
        confirmed = true; setWrites(count => count + 1);
        return Response.json({ task: { ...cards[0], title: "Confirmed outgoing parent", updatedAt: "confirmed" } });
      }
      if (url.pathname === "/api/planning-board-data") {
        setBoardReads(count => count + 1);
        return confirmed ? Response.json({ error: "Synthetic replacement basis unavailable" }, { status: 503 })
          : Response.json({ model, readAuthority: { userId: user.id, deadline: session.expiresAt * 1000 }, currentProfile: profile });
      }
      if (url.pathname === "/api/github-app/status") return Response.json({ installation: { available: false }, user: { connected: false } });
      if (url.pathname === "/api/team/platform-releases/v1/releases") return Response.json({ releases: [] });
      return Response.json({ error: "Synthetic optional area unavailable" }, { status: 503 });
    });
    const push = getRouter().push;
    if (fromTools) {
      usePathname.mockReturnValue("/tools");
      push.mockImplementation((href: string) => {
        if (href !== "/planning") return;
        usePathname.mockReturnValue(href);
        setTools(false);
      });
    }
    queueMicrotask(() => setReady(true));
    return () => {
      restore();
      if (fromTools) { push.mockReset(); usePathname.mockReturnValue("/planning"); }
      if (previous === null) localStorage.removeItem(key); else localStorage.setItem(key, previous);
    };
  }, [fromTools]);
  const readAuthority = { userId: user.id, deadline: session.expiresAt * 1000 };
  const page = fromTools ? navigationModel : model;
  return <><button type="button" className="min-h-11 px-3" disabled={delivered} onClick={() => setDelivered(true)}>Signale liefern</button><output aria-label="Summary Board reads">{boardReads}</output><output aria-label="Summary writes">{writes}</output>
    {ready ? <PlanningStateProvider><PlanningApp key={tools ? "tools" : "planning"} initialWorkspace={tools ? "tools" : "planning"}
      initialWorkspaceRead={tools ? supportingWorkspaceHydration("tools", {
        model: { revision: "tools", tools: [], people: [profile], coverage: "complete" }, headerData: emptyPlanningHeaderData,
      }, { profile, readSession: session, readAuthority }) : planningWorkspaceHydration("planning", page, session, readAuthority)}
      initialData={{ ...emptyPlanningShellState, tasks: tools ? [] : [...page.items], profiles: [profile] }} initialHeaderData={emptyPlanningHeaderData}
      initialAuthUser={user} initialCurrentProfile={profile} initialProtectedDataLoaded authRequired source="supabase">
      {!tools && delivered ? <PlanningServerBoardReceipt readId="native-summary" outcome={navigation === "denied"
        ? { kind: "failure", readId: "native-summary", area: "summaries", status: 403, error: "Planung darf nicht geladen werden." }
        : frame} /> : null}
      {!tools && fromTools ? <PlanningServerBoardReceipt readId={frame.readId} outcome={{
        kind: "column", readId: frame.readId, column: "In Arbeit", scopeRevision: frame.scopeRevision,
        queryRevision: frame.queryRevision, observedAt: frame.observedAt, validUntil: null,
        cardIds: [cards[1].id], items: [{ ...cards[1], status: "In Arbeit" }], relationships: [], personalChildren: {}, taskOmittedFields: [],
        columnState: { total: 1, loaded: 1, availability: "ready", completeness: "complete", continuation: null },
      }} /> : null}
      {confirmWrite && delivered ? <ConfirmCardWrite /> : null}
    </PlanningApp></PlanningStateProvider> : null}
  </>;
}

const meta = { title: "Planning/Independent summary signals", component: SummarySignalsFlow, parameters: { layout: "fullscreen", nextjs: { appDirectory: true, navigation: { pathname: "/planning" } } } } satisfies Meta<typeof SummarySignalsFlow>;
export default meta;
type Story = StoryObj<typeof meta>;

export const SummaryArrivesWithNavigation: Story = { args: { navigation: "ready" }, play: async ({ canvasElement }) => {
  const canvas = within(canvasElement);
  await canvas.findByRole("heading", { name: "Links & Tools", level: 1 });
  await userEvent.click(canvas.getByRole("link", { name: "Kanban" }));
  for (const card of cards) await expect(await canvas.findByRole("link", { name: card.title })).toBeVisible();
  await expect(await canvas.findByRole("status", { name: "Fortschritt und Signale aktuell." })).toBeVisible();
  await expect(canvas.getAllByText("Wartet", { exact: true })).toHaveLength(2);
  await expect(canvas.getByLabelText("Summary Board reads")).toHaveTextContent("0");
} };

export const SummaryDenialArrivesWithNavigation: Story = { args: { navigation: "denied" }, play: async ({ canvasElement }) => {
  const canvas = within(canvasElement);
  await canvas.findByRole("heading", { name: "Links & Tools", level: 1 });
  await userEvent.click(canvas.getByRole("link", { name: "Kanban" }));
  await expect(await canvas.findByText("Planung darf nicht geladen werden.")).toBeVisible();
  for (const card of cards) await expect(canvas.queryByRole("link", { name: card.title })).not.toBeInTheDocument();
  await expect(canvas.queryByText("Wartet", { exact: true })).not.toBeInTheDocument();
  await expect(canvas.getByLabelText("Summary Board reads")).toHaveTextContent("0");
} };

export const NativeWaitingSignalsNeedNoEndpointPayload: Story = { play: async ({ canvasElement }) => {
  const canvas = within(canvasElement);
  const articles = await Promise.all(cards.map(async card => (await canvas.findByRole("link", { name: card.title })).closest("article")!));
  for (const article of articles) await expect(within(article).getByText("Signale unbekannt")).toBeVisible();
  const secondTop = articles[1].getBoundingClientRect().top;
  await userEvent.click(canvas.getByRole("button", { name: "Signale liefern" }));
  for (const article of articles) {
    await expect(await within(article).findByText("Wartet", { exact: true })).toBeVisible();
    await expect(within(article).queryByText("Signale unbekannt")).not.toBeInTheDocument();
  }
  await expect(articles[1].getBoundingClientRect().top).toBe(secondTop);
  await expect(canvas.getByRole("region", { name: "Board nach Status" }).querySelectorAll("article")).toHaveLength(2);
  await expect(canvas.getByLabelText("Summary Board reads")).toHaveTextContent("0");
  await expect(canvas.queryByText("Synthetic supporting endpoint")).not.toBeInTheDocument();
} };

export const ConfirmedWriteMarksKnownSummariesStale: Story = { args: { confirmWrite: true }, play: async ({ canvasElement }) => {
  const canvas = within(canvasElement);
  await canvas.findByRole("link", { name: cards[0].title });
  await userEvent.click(canvas.getByRole("button", { name: "Signale liefern" }));
  await expect(await canvas.findByRole("status", { name: "Fortschritt und Signale aktuell." })).toBeVisible();
  await userEvent.click(canvas.getByRole("button", { name: "Bestätigte Kartenänderung" }));
  await expect(await canvas.findByRole("link", { name: "Confirmed outgoing parent" })).toBeVisible();
  await expect(canvas.getByLabelText("Summary writes")).toHaveTextContent("1");
  await expect(await canvas.findByRole("status", { name: "Fortschritt und Signale veraltet." })).toBeVisible();
  await expect(canvas.queryByRole("status", { name: "Fortschritt und Signale aktuell." })).not.toBeInTheDocument();
  await expect(canvas.queryByRole("button", { name: "Fortschritt und Signale erneut laden" })).not.toBeInTheDocument();
} };
