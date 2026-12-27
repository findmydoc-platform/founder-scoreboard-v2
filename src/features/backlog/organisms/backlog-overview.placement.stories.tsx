import { backlogStoryReads } from "../../../../tests/helpers/backlog-story-reads";
import { useState, useSyncExternalStore } from "react";
import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { expect, userEvent, within } from "storybook/test";
import { createPlanningState } from "@/features/planning/model/internal/planning-state-owner";
import { createBrowserPlanningState } from "@/features/planning/model/internal/browser-planning-state";
import { emptyPlanningShellState } from "@/features/planning/model/planning-shell-state";
import { taskDetailStoryTask } from "@/features/tasks/molecules/task-detail-story-fixtures";
import { emptyPlanningHeaderData } from "@/lib/planning-header-data";
import type { BrowserApiClient } from "@/lib/browser-api-client";
import type { AuthenticatedProfile } from "@/lib/types";
import type { BacklogModel } from "../model/backlog-read-model";
import { BacklogOverview } from "./backlog-overview";

const founder: AuthenticatedProfile = { id: "founder", name: "Mara Weber", platformRole: "founder", githubLogin: "" };
const people = [
  { ...founder, orgRole: "Founder" },
  { ...founder, id: "other", name: "Noah Fischer", orgRole: "Founder" },
];
const tasks = [
  taskDetailStoryTask({ id: "open", title: "Offen ohne Initiative", placement: "backlog", approvalStatus: "proposed", ownerId: founder.id, updatedAt: "open-r1", order: 10 }),
  taskDetailStoryTask({ id: "blocked", title: "Zurückgestellt und blockiert", placement: "backlog", status: "Blockiert", parentTaskId: "initiative", approvalStatus: "proposed", assigneeId: founder.id, ownerId: "other", updatedAt: "blocked-r2", priority: "P1", order: 20 }),
  taskDetailStoryTask({ id: "assigned", title: "Fremde Aufgabe", placement: "backlog", parentTaskId: "initiative", assigneeId: "other", ownerId: founder.id, updatedAt: "assigned-r3", order: 30 }),
  taskDetailStoryTask({ id: "done", title: "Erledigt im Backlog", placement: "backlog", status: "Erledigt", ownerId: founder.id, updatedAt: "done-r1", order: 0 }),
  taskDetailStoryTask({ id: "initiative", title: "Vorgeschlagene Initiative", taskType: "initiative", approvalStatus: "proposed", updatedAt: "initiative-r1" }),
];

function BacklogPlacementStory({ role = "founder", rejected = false }: { role?: AuthenticatedProfile["platformRole"]; rejected?: boolean }) {
  const profile = { ...founder, platformRole: role };
  const [lastWrite, setLastWrite] = useState("");
  const [browser] = useState(() => {
    const browser = createBrowserPlanningState({
      initialData: { ...emptyPlanningShellState, tasks, profiles: people },
      initialWorkspace: "backlog",
      initialUserId: "placement-story",
      initialHeaderData: emptyPlanningHeaderData,
      initialCurrentProfile: profile,
    });
    const model: BacklogModel = {
      revision: "placement-story-revision", items: tasks, people,
      coverage: { items: "complete", people: "complete", strategies: "complete", raci: "complete", links: "complete" },
    };
    const reads = backlogStoryReads("placement-story", profile, model);
    browser.runtime.session = reads.session;
    browser.owner.internal.bindSession(reads.session);
    const client: BrowserApiClient = {
      async requestJson<T>(input: Parameters<BrowserApiClient["requestJson"]>[0]) {
        return reads.response(input) as { response: Response; body: T };
      },
      async requestForm() { throw new Error("Unexpected form request"); },
      async requestBlob() { throw new Error("Unexpected blob request"); },
    };
    browser.runtime.apiClient = client;
    return browser;
  });
  const { planning, internal } = browser.owner;
  useSyncExternalStore(planning.subscribe, internal.getSnapshot, internal.getSnapshot);
  return <main>
    <output aria-label="Letzte Aufgabenänderung">{lastWrite}</output>
    <BacklogOverview
      planningState={planning}
      currentProfile={profile}
      updateTask={async (task, patch) => {
        setLastWrite(JSON.stringify({ revision: task.updatedAt, status: task.status, rank: task.order, priority: task.priority, patch }));
        return rejected ? { ok: false, error: "Die Aufgabe wurde inzwischen geändert." } : { ok: true, task: { ...task, ...patch } };
      }}
      onOpenTask={() => {}}
      onCreatePlanningItem={() => {}}
    />
  </main>;
}

const meta = { title: "Planning/Backlog/Placement", component: BacklogPlacementStory } satisfies Meta<typeof BacklogPlacementStory>;
export default meta;
type Story = StoryObj<typeof meta>;

export const FounderCanPlaceOnlyEffectiveOwnTasks: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const ownOpen = await canvas.findByRole("button", { name: "Aufs Board: Offen ohne Initiative" });
    ownOpen.focus();
    await userEvent.keyboard("{Enter}");
    await expect(canvas.getByLabelText("Letzte Aufgabenänderung")).toHaveTextContent('{"revision":"open-r1","status":"Offen","rank":10,"priority":"P2","patch":{"placement":"board"}}');
    await userEvent.click(canvas.getByRole("button", { name: "Aufs Board: Zurückgestellt und blockiert" }));
    await expect(canvas.getByLabelText("Letzte Aufgabenänderung")).toHaveTextContent('{"revision":"blocked-r2","status":"Blockiert","rank":20,"priority":"P1","patch":{"placement":"board"}}');
    await expect(canvas.queryByRole("button", { name: "Aufs Board: Fremde Aufgabe" })).not.toBeInTheDocument();
    await expect(canvas.queryByRole("combobox", { name: "Priorität ändern für Offen ohne Initiative" })).not.toBeInTheDocument();
    await userEvent.click(canvas.getByText("Deliverable-Rangfolge"));
    await expect(canvas.queryByRole("button", { name: "Backlog-Aktionen für Offen ohne Initiative" })).not.toBeInTheDocument();
  },
};

export const DeputyCanPrioritizeAndPlaceAnotherFoundersTask: Story = {
  args: { role: "deputy" },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const group = within(await canvas.findByRole("region", { name: "Vorgeschlagene Initiative" }));
    const row = within(group.getByRole("link", { name: "Fremde Aufgabe" }).closest("li")!);
    await expect(row.getByText("Noah Fischer")).toBeVisible();
    const orphanGroup = within(canvas.getByRole("region", { name: "Ohne Initiative" }));
    const ownerOnlyRow = within(orphanGroup.getByRole("link", { name: "Offen ohne Initiative" }).closest("li")!);
    await expect(ownerOnlyRow.getByText("Mara Weber")).toBeVisible();
    await userEvent.click(row.getByRole("combobox", { name: "Priorität ändern für Fremde Aufgabe" }));
    await userEvent.click(await within(document.body).findByRole("option", { name: "P0" }));
    await expect(canvas.getByLabelText("Letzte Aufgabenänderung")).toHaveTextContent('{"revision":"assigned-r3","status":"Offen","rank":30,"priority":"P2","patch":{"priority":"P0"}}');
    await userEvent.click(row.getByRole("button", { name: "Aufs Board: Fremde Aufgabe" }));
    await expect(canvas.getByLabelText("Letzte Aufgabenänderung")).toHaveTextContent('{"revision":"assigned-r3","status":"Offen","rank":30,"priority":"P2","patch":{"placement":"board"}}');
    await userEvent.click(canvas.getByText("Deliverable-Rangfolge"));
    await expect(canvas.getAllByRole("button", { name: "Backlog-Aktionen für Fremde Aufgabe" }).some(button => button.getClientRects().length > 0)).toBe(true);
    const rank = within(canvas.getByText("Deliverable-Rangfolge").closest("details")!);
    const ownerOnlyRankRow = rank.getAllByRole("link", { name: "Offen ohne Initiative" }).find(link => link.getClientRects().length)?.closest<HTMLElement>("article, tr");
    await expect(within(ownerOnlyRankRow!).getByText(/Mara Weber/)).toBeVisible();
    await expect(canvas.queryByRole("button", { name: "Backlog-Aktionen für Erledigt im Backlog" })).not.toBeInTheDocument();
  },
};

export const FailedPlacementKeepsTheTaskWithAnInlineError: Story = {
  args: { rejected: true },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(await canvas.findByRole("button", { name: "Aufs Board: Zurückgestellt und blockiert" }));
    const group = within(canvas.getByRole("region", { name: "Vorgeschlagene Initiative" }));
    const row = within(group.getByRole("link", { name: "Zurückgestellt und blockiert" }).closest("li")!);
    await expect(row.getByRole("alert")).toHaveTextContent("Die Aufgabe wurde inzwischen geändert.");
    await expect(row.getByText("Blockiert", { exact: true })).toBeVisible();
    await expect(row.getByRole("button", { name: "Aufs Board: Zurückgestellt und blockiert" })).toBeEnabled();
  },
};

export const ViewerCannotChangePlacementPriorityOrRanking: Story = {
  args: { role: "viewer" },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const group = within(await canvas.findByRole("region", { name: "Ohne Initiative" }));
    await expect(group.getByRole("link", { name: "Offen ohne Initiative" })).toBeVisible();
    await expect(canvas.queryByRole("button", { name: /Aufs Board/ })).not.toBeInTheDocument();
    await expect(canvas.queryByRole("combobox", { name: /Priorität ändern/ })).not.toBeInTheDocument();
    await userEvent.click(canvas.getByText("Deliverable-Rangfolge"));
    await expect(canvas.queryByRole("button", { name: /Backlog-Aktionen/ })).not.toBeInTheDocument();
  },
};

function UnconfirmedPlacementStory() {
  const [writes, setWrites] = useState(0);
  const [checks, setChecks] = useState(0);
  const profile: AuthenticatedProfile = { ...founder, platformRole: "ceo" };
  const task = tasks[0];
  const [owner] = useState(() => {
    const data = { ...emptyPlanningShellState, tasks: [task] };
    const reads = backlogStoryReads("unconfirmed-backlog", profile, { revision: "placement", items: data.tasks, people: [] });
    const envelope = { readActor: reads.readActor, readAuthority: reads.readAuthority };
    return createPlanningState({ userId: "unconfirmed-backlog", initialData: data, initialWorkspace: "backlog", initialCurrentProfile: profile, initialSession: reads.session, adapter: {
      readWorkspace: async () => { throw new Error("Unexpected workspace read"); },
      readBacklogSelection: async query => ({ ...envelope, data, taskCoverage: "partial", coverage: { tasks: "partial" }, backlogSelection: reads.selection(query) }),
      readBacklogSupport: async () => ({ ...envelope, data: emptyPlanningShellState, taskCoverage: "none", backlogControls: reads.controls }),
      readTaskDetail: async () => {
        setChecks(count => count + 1);
        return { model: { revision: "detail", project: data.project, item: task, ancestors: [], children: [], relatedItems: [], people: [], discussion: { comments: [], externalComments: [] }, blockers: [], relationships: [], activity: [] } };
      },
      saveTask: async () => { setWrites(count => count + 1); throw new Error("Antwort verloren"); },
    } });
  });
  useSyncExternalStore(owner.planning.subscribe, owner.internal.getSnapshot, owner.internal.getSnapshot);
  return <main>
    <output aria-label="Schreibversuche">{writes}</output>
    <output aria-label="Prüfversuche">{checks}</output>
    <BacklogOverview planningState={owner.planning} currentProfile={profile}
      updateTask={(item, patch) => owner.planning.beginTaskEdit(item).save(patch)} onOpenTask={() => {}} onCreatePlanningItem={() => {}} />
  </main>;
}

export const UnconfirmedWriteBlocksPlacementAndPriorityUntilChecked: Story = {
  render: () => <UnconfirmedPlacementStory />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const placement = await canvas.findByRole("button", { name: "Aufs Board: Offen ohne Initiative" });
    await userEvent.click(placement);
    await expect(canvas.getByLabelText("Schreibversuche")).toHaveTextContent("1");
    await expect(placement).toBeDisabled();
    await expect(canvas.getByRole("combobox", { name: "Priorität ändern für Offen ohne Initiative" })).toBeDisabled();
    await userEvent.click(canvas.getByRole("button", { name: "Speicherung prüfen" }));
    await expect(canvas.getByLabelText("Prüfversuche")).toHaveTextContent("1");
    await expect(canvas.getByLabelText("Schreibversuche")).toHaveTextContent("1");
    await expect(placement).toBeDisabled();
  },
};
