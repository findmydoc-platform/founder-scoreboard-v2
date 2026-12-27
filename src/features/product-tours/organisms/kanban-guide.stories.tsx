import { useEffect, useState } from "react";
import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { getRouter, usePathname } from "@storybook/nextjs-vite/navigation.mock";
import { expect, userEvent, waitFor, within } from "storybook/test";
import type { User } from "@supabase/supabase-js";
import { normalizeBacklogSelection } from "@/features/backlog/model/backlog-selection";
import { PlanningApp } from "@/features/planning/PlanningApp";
import { PlanningStateProvider } from "@/features/planning/organisms/planning-state-provider";
import { emptyPlanningShellState } from "@/features/planning/model/planning-shell-state";
import { planningWorkspaceHydration } from "@/features/planning/model/planning-workspace-hydration";
import { planningBoardStoryResponse } from "@/features/planning/model/planning-board-story-stream";
import { taskDetailStoryTask } from "@/features/tasks/molecules/task-detail-story-fixtures";
import { emptyPlanningHeaderData, readyHeaderSlot } from "@/lib/planning-header-data";
import type { Profile, TaskStatus } from "@/lib/types";
import { mockAccountLifecycle } from "../../../../tests/helpers/account-lifecycle-browser-fixture";
import { setAdvancingStoryDate } from "../../../../tests/helpers/story-date";

const profile: Profile = { id: "tour", name: "Team", platformRole: "founder", orgRole: "Produkt", githubLogin: "", color: "#2563eb" };
const editorial = { ...profile, id: "editorial", name: "Redaktion", color: "#0d9488" };
const product = { ...profile, id: "product", name: "Produkt", color: "#7c3aed" };
const user: User = {
  id: "tour-user", user_metadata: { full_name: "Team" }, app_metadata: {},
  aud: "authenticated", created_at: "2026-12-01T12:00:00Z",
};
const header = {
  ...emptyPlanningHeaderData,
  notifications: readyHeaderSlot({ unreadCount: 0, items: [] }),
  quickLinks: readyHeaderSlot([]),
  calendarEvents: readyHeaderSlot([]),
};
const parent = taskDetailStoryTask({ id: "guide", title: "Hilfebereich überarbeiten", taskType: "initiative" });
const waiting = taskDetailStoryTask({ id: "index", title: "Suchbegriffe ergänzen", placement: "backlog", parentTaskId: parent.id, assigneeId: profile.id });
const cards = ([
  ["Offen", "Erste Schritte erklären", profile],
  ["Offen", "Beispiele für die Suche sammeln", editorial],
  ["In Arbeit", "Kurzanleitung für das Team schreiben", editorial],
  ["In Arbeit", "Hilfetexte auf dem Smartphone prüfen", product],
  ["Blockiert", "Neue Symbole einbauen", product],
  ["Erledigt", "Veraltete Links entfernen", profile],
  ["Erledigt", "Häufige Fragen sortieren", editorial],
] satisfies [TaskStatus, string, Profile][]).map(([status, title, assignee], index) => taskDetailStoryTask({
  id: `card-${index}`, status, title, placement: "board", order: index,
  acceptanceCriteria: "Der Hilfetext ist geprüft.", priority: index % 2 ? "P2" : "P1",
  assigneeId: assignee.id, assignee: assignee.name, workstream: "Produkt",
  githubIssueNumber: 4100 + index, githubIssueSyncStatus: "synced",
}));

const board = {
  revision: "tour-v1", scopeRevision: "tour-v1", project: emptyPlanningShellState.project,
  relationships: [], preferences: [],
  blockers: [{
    id: 1, taskId: cards.find(task => task.status === "Blockiert")!.id, profileId: product.id,
    reason: "Symbole fehlen", impact: "Einbau verzögert sich", needsHelpFrom: "Design", status: "open" as const,
    createdAt: "2026-12-20T12:00:00Z", resolvedAt: "",
  }],
  coverage: { items: "complete", people: "complete", relationships: "complete", blockers: "complete", preferences: "complete" } as const,
};

function KanbanGuide({ readOnly = false, empty = false, preview = false }) {
  const [workspace, setWorkspace] = useState<"backlog" | "planning">(preview ? "planning" : "backlog");
  const [ready, setReady] = useState(false);
  const [writes, setWrites] = useState(0);
  const [actor] = useState(() => readOnly ? { ...profile, platformRole: "viewer" as const } : profile);
  const [session] = useState(() => ({ user, userId: user.id, revision: "guide", expiresAt: Math.floor(Date.now() / 1000) + 3600 }));
  const [readAuthority] = useState(() => ({ userId: user.id, deadline: session.expiresAt * 1000 }));
  const [model] = useState(() => ({ ...board, people: [actor, editorial, product], items: empty ? [] : cards, blockers: empty ? [] : board.blockers }));

  useEffect(() => {
    const key = `founderops.product-updates.seen.${actor.id}`;
    const previous = localStorage.getItem(key);
    localStorage.setItem(key, preview ? JSON.stringify(["2026-12-24-kanban"]) : "[]");
    const push = getRouter().push;
    usePathname.mockReturnValue(preview ? "/planning" : "/backlog");
    push.mockImplementation((href: string) => {
      if (href === "/planning" || href === "/backlog") {
        usePathname.mockReturnValue(href);
        setWorkspace(href === "/planning" ? "planning" : "backlog");
      }
    });
    const restore = mockAccountLifecycle("google", { linked: true }, (input, init) => {
      const url = new URL(String(input), window.location.origin);
      if (url.pathname === "/api/auth/session") return Response.json({ session });
      if (url.pathname === "/api/github-app/status") return Response.json({ installation: { available: true }, user: { connected: true } });
      if (url.pathname === "/api/planning-header-data") return Response.json({ headerData: header, readAuthority });
      if (url.pathname === "/api/notifications-data") return Response.json({
        readAuthority, readActor: { profileId: actor.id, platformRole: actor.platformRole },
        sourceRevision: "guide-notifications", observedAt: new Date().toISOString(),
        validUntil: new Date(Date.now() + 60_000).toISOString(), unreadCount: 0,
      });
      if (url.pathname === "/api/profile-feature-tours/seen") {
        const { tourId } = JSON.parse(String(init?.body));
        return Response.json({ acknowledgement: { profileId: actor.id, tourId, seenAt: new Date().toISOString() } });
      }
      if (url.pathname === "/api/planning-board-data") return planningBoardStoryResponse(input, init, { model, currentProfile: actor, readAuthority });
      if (url.pathname === "/api/planning-source-version") return Response.json({ version: board.revision });
      if (url.pathname === "/api/backlog-data") {
        const scope = JSON.parse(url.searchParams.get("scope") || "{}");
        const query = normalizeBacklogSelection(scope);
        const total = empty ? 0 : 1;
        const receipt = { sourceRevision: "guide", scopeRevision: scope.area || "selected", observedAt: new Date().toISOString(), validUntil: new Date(readAuthority.deadline).toISOString(), coverage: "complete" };
        const selection = {
          ...receipt, query, itemIds: empty ? [] : [waiting.id], contextIds: empty ? [] : [parent.id],
          parentProgressById: empty ? {} : { [parent.id]: { total, completed: 0, unfinished: total, percentage: 0 } },
          total, rankById: empty ? {} : { [waiting.id]: 1 }, continuation: null,
        };
        const controls = { ...receipt, levelTotals: { epic: 0, initiative: total, deliverable: total }, scopeCounts: { all: total, proposals: 0, ready: 0, unscheduled: total },
          statuses: { epic: [], initiative: [], deliverable: ["Offen"] }, assignees: [], epics: [], initiatives: [] };
        const backlog = { revision: "guide", items: scope.area || empty ? [] : [waiting, parent], people: [actor],
          coverage: { items: "partial", people: "partial" }, ...(scope.area ? { controls } : { selection }) };
        return Response.json({ model: backlog, readActor: { profileId: actor.id, platformRole: actor.platformRole }, readAuthority });
      }
      if (url.pathname.startsWith("/api/tasks/") && init?.method === "PATCH") setWrites(value => value + 1);
      return Response.json({ error: "No further story data" }, { status: 503 });
    });
    queueMicrotask(() => setReady(true));
    return () => {
      restore();
      push.mockReset();
      if (previous === null) localStorage.removeItem(key);
      else localStorage.setItem(key, previous);
    };
  }, [actor, empty, model, preview, readAuthority, session]);

  return ready && <PlanningStateProvider key={workspace}>
    <PlanningApp initialWorkspace={workspace} initialData={{ ...emptyPlanningShellState, profiles: model.people, tasks: workspace === "planning" ? model.items : [], taskBlockers: workspace === "planning" ? model.blockers : [] }}
      initialWorkspaceRead={workspace === "planning" ? planningWorkspaceHydration("planning", model, session, readAuthority) : undefined}
      initialBacklogModel={workspace === "backlog" ? { revision: "", people: [actor], items: [] } : undefined}
      initialHeaderData={header} initialAuthUser={user} initialCurrentProfile={actor} authRequired initialProtectedDataLoaded source="supabase" />
    {!preview && <output aria-label="Aufgabenänderungen">{writes}</output>}
  </PlanningStateProvider>;
}

const meta = {
  title: "Product updates/Kanban",
  component: KanbanGuide,
  beforeEach: () => setAdvancingStoryDate("2026-12-27T12:00:00Z"),
  parameters: { layout: "fullscreen", nextjs: { appDirectory: true, navigation: { pathname: "/backlog" } } },
} satisfies Meta<typeof KanbanGuide>;
export default meta;
type Story = StoryObj<typeof meta>;

export const GalleryGuidesPlacementWithoutMovingCards: Story = {
  play: async ({ canvasElement }) => {
    const page = within(canvasElement.ownerDocument.body);
    const gallery = await page.findByRole("dialog", { name: "Dein Kanban-Board" }, { timeout: 5000 });
    const move = await page.findByRole("button", { name: `Aufs Board: ${waiting.title}` });
    await userEvent.click(within(gallery).getByRole("button", { name: "Lass dich leiten" }));
    const first = await page.findByRole("dialog", { name: "Aufs Board" });
    await expect(move).toHaveClass("driver-active-element");
    await expect(first).toHaveTextContent("1 von 3");
    await userEvent.click(within(first).getByRole("button", { name: "Zum Kanban" }));
    const second = await page.findByRole("dialog", { name: "Ins Backlog" }, { timeout: 5000 });
    await expect(page.getByRole("button", { name: `${cards[0].title} ins Backlog verschieben` })).toHaveClass("driver-active-element");
    await userEvent.click(within(second).getByRole("button", { name: "Weiter" }));
    const last = await page.findByRole("dialog", { name: "Mit Nachweis abschließen" });
    await expect(last).toHaveTextContent("3 von 3");
    await expect(last).toHaveTextContent("Sub-Issue");
    await userEvent.click(within(last).getByRole("button", { name: "Fertig" }));
    await waitFor(() => expect(last).not.toBeInTheDocument());
    await expect(page.getByLabelText("Aufgabenänderungen")).toHaveTextContent("0");
  },
};

export const BacklogHelpUsesTheCurrentLevelAndRankingControls: Story = {
  play: async ({ canvasElement }) => {
    const page = within(canvasElement.ownerDocument.body);
    const gallery = await page.findByRole("dialog", { name: "Dein Kanban-Board" }, { timeout: 5000 });
    await userEvent.click(within(gallery).getByRole("button", { name: "Fertig" }));
    await expect(await page.findByRole("button", { name: /Hilfebereich überarbeiten: 0 von 1 Deliverables erledigt/ })).toBeVisible();

    async function openGuide() {
      const more = page.queryByRole("button", { name: "Mehr" });
      if (more) await userEvent.click(more);
      await userEvent.click(page.getByRole(more ? "menuitem" : "button", { name: "Hilfe öffnen" }));
      await userEvent.click(page.getByRole("button", { name: /Geführte Hilfe/ }));
    }

    await openGuide();
    const current = await page.findByRole("dialog", { name: "Aufs Board" });
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(current).not.toBeInTheDocument());
    await openGuide();
    const overview = await page.findByRole("dialog", { name: "Backlog priorisieren" });
    await userEvent.click(within(overview).getByRole("button", { name: "Weiter" }));
    const level = await page.findByRole("dialog", { name: "Aufgaben auswählen" });
    await expect(page.getByRole("combobox", { name: "Planungsebene im Backlog" }).closest(".driver-active-element")).toBeVisible();
    await userEvent.click(within(level).getByRole("button", { name: "Weiter" }));
    const ranking = await page.findByRole("dialog", { name: "Deliverables sortieren" });
    const rankingToggle = page.getByText("Deliverable-Rangfolge");
    await expect(rankingToggle).toBeVisible();
    await expect(rankingToggle.closest("details")).toHaveClass("driver-active-element");
    await userEvent.click(within(ranking).getByRole("button", { name: "Fertig" }));
    await waitFor(() => expect(ranking).not.toBeInTheDocument());
    await expect(page.getByLabelText("Aufgabenänderungen")).toHaveTextContent("0");
  },
};

export const ViewerWithNoEditableCards: Story = {
  args: { readOnly: true },
  play: async ({ canvasElement }) => {
    const page = within(canvasElement.ownerDocument.body);
    const gallery = await page.findByRole("dialog", { name: "Dein Kanban-Board" }, { timeout: 5000 });
    await page.findAllByRole("link", { name: waiting.title });
    await userEvent.click(within(gallery).getByRole("button", { name: "Lass dich leiten" }));
    const first = await page.findByRole("dialog", { name: "Aufs Board" });
    await expect(page.queryByRole("button", { name: /Aufs Board:/ })).not.toBeInTheDocument();
    await expect(first).toHaveTextContent("zuständig");
    await userEvent.click(within(first).getByRole("button", { name: "Zum Kanban" }));
    const next = await page.findByRole("dialog", { name: "Ins Backlog" }, { timeout: 5000 });
    await expect(page.queryByRole("button", { name: /ins Backlog verschieben/ })).not.toBeInTheDocument();
    await expect(next).toHaveTextContent("Status");
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(next).not.toBeInTheDocument());
  },
};

export const EmptyBacklog: Story = {
  args: { empty: true },
  play: async ({ canvasElement }) => {
    const page = within(canvasElement.ownerDocument.body);
    const gallery = await page.findByRole("dialog", { name: "Dein Kanban-Board" }, { timeout: 5000 });
    await userEvent.click(within(gallery).getByRole("button", { name: "Lass dich leiten" }));
    const first = await page.findByRole("dialog", { name: "Aufs Board" }, { timeout: 5000 });
    await expect(first).toHaveTextContent("Deliverables");
    await userEvent.click(within(first).getByRole("button", { name: "Zum Kanban" }));
    const second = await page.findByRole("dialog", { name: "Ins Backlog" }, { timeout: 5000 });
    await expect(page.queryByRole("article")).not.toBeInTheDocument();
    await userEvent.click(within(second).getByRole("button", { name: "Weiter" }));
    const last = await page.findByRole("dialog", { name: "Mit Nachweis abschließen" });
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(last).not.toBeInTheDocument());
  },
};

export const BoardPreview: Story = {
  args: { preview: true },
  parameters: { nextjs: { navigation: { pathname: "/planning" } } },
  play: async ({ canvasElement }) => {
    await expect(await within(canvasElement).findByRole("link", { name: new RegExp(cards[0].title) }, { timeout: 5000 })).toBeVisible();
  },
};
