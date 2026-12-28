import { useEffect, useState, useSyncExternalStore } from "react";
import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { expect, fireEvent, userEvent, waitFor, within } from "storybook/test";
import { PlanningStateLifetimeContext } from "../model/internal/planning-state-lifetime-context";
import { createBrowserPlanningLifetime } from "../model/internal/browser-planning-lifetime";
import { usePlanningStateOwner } from "./use-planning-state-owner";
import { usePlanningBoardState } from "./use-planning-board-state";
import { PlanningTaskViewRenderer } from "../organisms/planning-task-view-renderer";
import type { PlanningAppController } from "./use-planning-app-controller";
import { createPlanningState } from "../model/internal/planning-state-owner";
import { useTaskUpdateCommand } from "@/features/tasks/hooks/use-task-update-command";
import { emptyPlanningShellState } from "../model/planning-shell-state";
import { emptyPlanningHeaderData } from "@/lib/planning-header-data";
import { taskDetailStoryTask } from "@/features/tasks/molecules/task-detail-story-fixtures";
import { getProtectedPlanningShellStateCache } from "@/features/planning/model/internal/planning-protected-cache";
import type { Profile, TaskComment } from "@/lib/types";
import type { BrowserApiClient, BrowserApiJsonResult } from "@/lib/browser-api-client";

const task = taskDetailStoryTask({ id: "owner-task", title: "Before", updatedAt: "r1" });
const storyProfile = { id: "story-profile", platformRole: "ceo" } as Profile;
const initial = { ...emptyPlanningShellState, tasks: [task], taskComments: [{ id: 1, taskId: task.id, profileId: "story-profile", comment: "Loaded discussion", githubDeliveryStatus: "not_applicable", githubCommentUrl: "", createdAt: "2026-10-28T00:00:00Z" } satisfies TaskComment] };
function PlanningOwnerStory() {
  const [lifetime]=useState(()=>createBrowserPlanningLifetime({current:async()=>({userId:"owner-story",revision:"owner-story-session",expiresAt:Math.floor(Date.now()/1000)+3600,user:{id:"owner-story"}}),subscribe:()=>()=>{}}));
  useEffect(()=>lifetime.connect(),[lifetime]);
  return <PlanningStateLifetimeContext.Provider value={lifetime}><PlanningOwnerContent/></PlanningStateLifetimeContext.Provider>;
}
function PlanningOwnerContent() {
  const owner = usePlanningStateOwner({ initialData: initial, initialHeaderData: emptyPlanningHeaderData, initialUserId: "owner-story", initialCurrentProfile: null, initialWorkspace: "planning" });
  const [network] = useState(() => {
    const pending = new Map<string, (result: BrowserApiJsonResult<unknown>) => void>();
    const client: BrowserApiClient = {
      requestJson: <T,>(input: Parameters<BrowserApiClient["requestJson"]>[0], options?: Parameters<BrowserApiClient["requestJson"]>[1]) => new Promise<BrowserApiJsonResult<T>>(resolve => { pending.set(options?.method === "PATCH" ? "save" : "read", result => resolve(result as BrowserApiJsonResult<T>)); }),
      requestForm: async () => { throw new Error("Unexpected upload"); },
      requestBlob: async () => { throw new Error("Unexpected blob"); },
    };
    return { client, pending };
  });
  useEffect(() => { owner.configure(network.client, "planning", null); }, [owner, network]);
  const [, setError] = useState("");
  const { updateTask } = useTaskUpdateCommand({
    planningState: owner.planningState, data: owner.data,
    currentProfile: storyProfile, canChangeTaskStatus: () => true,
    githubInstallationAvailable: false, setSaveError: setError,
    syncTaskToGitHub: () => {}, startTransition: operation => operation(),
  });
  return <main>
    <p>Task: {owner.data.tasks[0]?.title || "cleared"}</p>
    <p>Status: {owner.planningState.taskDetail(task.id).saveStatus}</p>
    <p>Cache: {getProtectedPlanningShellStateCache()?.data.tasks[0]?.title || "cleared"}</p>
    <p>Discussion: {owner.planningState.taskDetail(task.id).comments.map(comment => comment.comment).join(", ")}</p>
    <p>Workspace: {owner.planningState.workspace("planning").readStatus}</p>
    <p>Freshness: {owner.planningState.board().freshness}</p>
    <button onClick={() => { void owner.planningState.refreshWorkspace("planning"); }}>Refresh Board</button>
    <button onClick={() => { void updateTask(owner.data.tasks[0], { title: "Saved task" }); }}>Save task</button>
    <button onClick={() => network.pending.get("save")?.({ response: new Response(null), body: { task: { id: task.id, title: "Saved task", updatedAt: "r2" } } })}>Confirm save</button>
    <button onClick={() => network.pending.get("read")?.({ response: new Response(null), body: { model: { revision: "old", project: initial.project, items: initial.tasks, people: [], relationships: [], preferences: [] } } })}>Complete old refresh</button>
    <button onClick={() => owner.acceptProtectedData({ ...initial, tasks: [{ ...task, title: "Old page task" }], taskComments: [] }, "owner-story")}>Hydrate old page</button>
    <button onClick={owner.clearPlanningState}>End session</button>
  </main>;
}
const meta = { component: PlanningOwnerStory, title: "Planning/Hooks/TaskStateOwnership" } satisfies Meta<typeof PlanningOwnerStory>;
export default meta;
type Story = StoryObj<typeof meta>;
export const ConfirmedTaskSurvivesOlderRefresh: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(canvas.getByRole("button", { name: "Refresh Board" }));
    await userEvent.click(canvas.getByRole("button", { name: "Save task" }));
    await expect(canvas.getByText("Task: Saved task")).toBeVisible();
    await expect(canvas.getByText("Status: saving")).toBeVisible();
    await expect(canvas.getByText("Cache: Before")).toBeVisible();
    await userEvent.click(canvas.getByRole("button", { name: "Confirm save" }));
    await waitFor(() => expect(canvas.getByText("Status: saved")).toBeVisible());
    await expect(canvas.getByText("Cache: Saved task")).toBeVisible();
    await userEvent.click(canvas.getByRole("button", { name: "Complete old refresh" }));
    await expect(canvas.getByText("Task: Saved task")).toBeVisible();
    await expect(canvas.getByText("Cache: Saved task")).toBeVisible();
    await expect(canvas.getByText("Freshness: stale")).toBeVisible();
    await userEvent.click(canvas.getByRole("button", { name: "End session" }));
    await expect(canvas.getByText("Task: cleared")).toBeVisible();
    await expect(canvas.getByText("Cache: cleared")).toBeVisible();
  },
};

function BoardEditingStory({ loseResponse = false, missingEvidence = false }: { loseResponse?: boolean; missingEvidence?: boolean }) {
  const [attempts, setAttempts] = useState(0);
  const [server] = useState(() => {
    let current = taskDetailStoryTask({ id: "board-conflict", title: "Board-Konflikt", status: "Offen", placement: "board", approvalStatus: "approved", updatedAt: "opaque/r1" });
    return { read: () => current, replace: (next: typeof current) => { current = next; } };
  });
  const [owner] = useState(() => createPlanningState({ userId: "board-story", initialData: { ...emptyPlanningShellState, tasks: [server.read(), ...(loseResponse ? [{ ...server.read(), id: "independent", title: "Andere Aufgabe" }] : [])] }, adapter: {
    readWorkspace: async () => ({ data: { ...emptyPlanningShellState, tasks: [server.read()] } }),
    readTaskDetail: async () => ({ model: { revision: "detail", project: initial.project, item: server.read(), ancestors: [], children: [], relatedItems: [], people: [], discussion: { comments: [], externalComments: [] }, blockers: [], relationships: [], activity: [] } }),
    async saveTask(basis, patch) {
      setAttempts(count => count + 1);
      if (basis.id === "independent") return { task: { ...patch, updatedAt: "opaque/independent" } };
      if (missingEvidence && patch.status === "Erledigt") {
        throw Object.assign(new Error("Hinterlege einen Nachweis-Link."), { status: 409, code: "COMPLETION_EVIDENCE_REQUIRED" });
      }
      if (loseResponse) { server.replace({ ...server.read(), ...patch, updatedAt: "opaque/r2" }); throw new Error("Antwort verloren"); }
      if (basis.updatedAt !== server.read().updatedAt) throw Object.assign(new Error("Andere Version"), { status: 409, kind: "versionConflict" });
      server.replace({ ...server.read(), ...patch, updatedAt: "opaque/r3" });
      return { task: server.read() };
    },
  } }));
  const data = useSyncExternalStore(owner.planning.subscribe, owner.internal.getSnapshot, owner.internal.getSnapshot);
  useEffect(() => {
    const background = () => { server.replace({ ...server.read(), priority: "P1", updatedAt: "opaque/r2" }); void owner.planning.refreshWorkspace("planning"); };
    window.addEventListener("planning-story-background", background);
    return () => window.removeEventListener("planning-story-background", background);
  }, [owner, server]);
  const [error, setError] = useState("");
  const { updateTask } = useTaskUpdateCommand({ planningState: owner.planning, data, currentProfile: storyProfile, canChangeTaskStatus: () => true, githubInstallationAvailable: false, setSaveError: setError, syncTaskToGitHub: () => {}, startTransition: action => action() });
  const board = usePlanningBoardState({ planningState: owner.planning, data, canChangeTaskStatus: () => true, updateTask, setSaveError: setError });
  const openTaskPanel = () => {};
  const controller = { ...board, planningState: owner.planning, data, currentProfile: storyProfile, visibleTasks: data.tasks, canChangeTaskStatus: () => true, canManageFinalTaskStatus: true, canManageTaskMeta: true, filters: { initiativeId: "Alle" }, filtersAvailable: true, openTaskPanel, startTaskPanel: openTaskPanel, planningLevel: "deliverable", planningParentFilterId: "all", selectedTaskId: null, setFilters: () => {}, setTaskDialogDefaults: () => {}, setView: () => {}, viewerOpenSubIssueIdsByDeliverableId: {}, view: "board" } as unknown as PlanningAppController;
  return <>
    <output aria-label="Board write attempts">{attempts}</output>
    <output aria-label="Board read status">{owner.planning.board().readStatus}</output>
    {error && <p role="alert">{error}</p>}
    <PlanningTaskViewRenderer controller={controller} />
  </>;
}
export const BoardMenuKeepsItsOpeningBasis: Story = {
  render: () => <BoardEditingStory />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(canvas.getByRole("button", { name: "Status für Board-Konflikt ändern" }));
    window.dispatchEvent(new Event("planning-story-background"));
    await waitFor(() => expect(canvas.getByText("P1")).toBeVisible());
    await userEvent.click(within(document.body).getByRole("menuitem", { name: "Blockiert" }));
    await expect(await canvas.findByRole("button", { name: "Änderung erneut speichern" })).toBeEnabled();
    await expect(canvas.getByLabelText("Board write attempts")).toHaveTextContent("0");
    await userEvent.click(canvas.getByRole("button", { name: "Änderung erneut speichern" }));
    await waitFor(() => expect(canvas.getByLabelText("Board write attempts")).toHaveTextContent("1"));
    await waitFor(() => expect(canvas.queryByRole("button", { name: "Änderung erneut speichern" })).not.toBeInTheDocument());
    await expect(canvas.getByRole("button", { name: "Status für Board-Konflikt ändern" })).toHaveTextContent("Blockiert");
  },
};

export const UntrustedHydrationRequestsFreshWorkspace: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(canvas.getByRole("button", { name: "Save task" }));
    await userEvent.click(canvas.getByRole("button", { name: "Confirm save" }));
    await waitFor(() => expect(canvas.getByText("Status: saved")).toBeVisible());
    await userEvent.click(canvas.getByRole("button", { name: "Hydrate old page" }));
    await expect(canvas.getByText("Task: Saved task")).toBeVisible();
    await expect(canvas.getByText("Cache: Saved task")).toBeVisible();
    await expect(canvas.getByText("Discussion: Loaded discussion")).toBeVisible();
    await expect(canvas.getByText("Workspace: loading")).toBeVisible();
  },
};


export const BoardChecksUnconfirmedTaskAndAllowsIndependentEdit: Story = {
  render: () => <BoardEditingStory loseResponse />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(canvas.getByRole("button", { name: "Status für Board-Konflikt ändern" }));
    await userEvent.click(within(document.body).getByRole("menuitem", { name: "Blockiert" }));
    await expect(await canvas.findByText("Speicherung unklar")).toBeVisible();
    await expect(canvas.queryByRole("button", { name: "Status für Board-Konflikt ändern" })).not.toBeInTheDocument();
    await userEvent.click(canvas.getByRole("button", { name: "Speicherung prüfen" }));
    await expect(await canvas.findByText(/Aufgabe geladen.*Ob die Änderung vollständig gespeichert wurde, bleibt unklar/)).toBeVisible();
    await expect(canvas.getByLabelText("Board write attempts")).toHaveTextContent("1");
    await userEvent.click(canvas.getByRole("button", { name: "Status für Andere Aufgabe ändern" }));
    await userEvent.click(within(document.body).getByRole("menuitem", { name: "In Arbeit" }));
    await expect(canvas.getByRole("button", { name: "Status für Andere Aufgabe ändern" })).toHaveTextContent("In Arbeit");
    await expect(canvas.getByLabelText("Board write attempts")).toHaveTextContent("2");
    await expect(canvas.getByText("Speicherung unklar")).toBeVisible();
  },
};

export const NativeDragSurvivesPointerCancellationAndBackgroundRefresh: Story = {
  render: () => <BoardEditingStory />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const source = canvas.getByRole("article");
    const transfer = new DataTransfer();
    fireEvent.pointerDown(source);
    fireEvent.dragStart(source, { dataTransfer: transfer, clientX: 150, clientY: 100 });
    fireEvent.pointerCancel(source);
    await waitFor(() => expect(source).toHaveStyle({ opacity: "0.55" }));
    window.dispatchEvent(new Event("planning-story-background"));
    await waitFor(() => expect(canvas.getByLabelText("Board read status")).toHaveTextContent("stale"));
    await expect(within(source).getByText("P2")).toBeVisible();
    fireEvent.dragEnd(source, { dataTransfer: transfer });
    await expect(await canvas.findByText("P1")).toBeVisible();
    await expect(canvas.getByLabelText("Board write attempts")).toHaveTextContent("0");
  },
};

export const BoardDragKeepsOneSourceAndMovesTheExistingItemOnce: Story = {
  render: () => <BoardEditingStory />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const source = canvas.getByRole("article");
    const transfer = new DataTransfer();
    fireEvent.dragStart(source, { dataTransfer: transfer, clientX: 150, clientY: 100 });
    await waitFor(() => expect(source).toHaveStyle({ opacity: "0.55" }));
    await expect(within(document.body).getAllByRole("link", { name: "Board-Konflikt" })).toHaveLength(1);
    fireEvent.drop(canvas.getByRole("region", { name: "In Arbeit, 0 Deliverables, eingeklappt" }), { dataTransfer: transfer });
    fireEvent.dragEnd(source, { dataTransfer: transfer });
    await waitFor(() => expect(canvas.getByLabelText("Board write attempts")).toHaveTextContent("1"));
    await expect(canvas.getByRole("region", { name: "In Arbeit, 1 Deliverable" })).toContainElement(canvas.getByRole("article"));
    await expect(canvas.getAllByRole("article")).toHaveLength(1);
    await expect(canvas.getByRole("article")).toHaveStyle({ opacity: "1" });
  },
};

function BoardDragNavigationStory() {
  const [visible, setVisible] = useState(true);
  return <>
    <button onClick={() => setVisible(false)}>Board verlassen</button>
    {visible ? <BoardEditingStory /> : <p>Board geschlossen</p>}
  </>;
}

export const BoardDragCleansUpCancellationRepeatedDragsAndLeaving: Story = {
  render: () => <BoardDragNavigationStory />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const source = canvas.getByRole("article");
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const transfer = new DataTransfer();
      fireEvent.dragStart(source, { dataTransfer: transfer, clientX: 150, clientY: 100 });
      await waitFor(() => expect(source).toHaveStyle({ opacity: "0.55" }));
      fireEvent.dragLeave(canvas.getByRole("region", { name: "Board nach Status" }), { dataTransfer: transfer, relatedTarget: document.body });
      fireEvent.dragEnd(source, { dataTransfer: transfer });
      await waitFor(() => expect(source).toHaveStyle({ opacity: "1" }));
      await expect(within(document.body).getAllByRole("link", { name: "Board-Konflikt" })).toHaveLength(1);
      await expect(canvas.getByLabelText("Board write attempts")).toHaveTextContent("0");
    }
    const transfer = new DataTransfer();
    fireEvent.dragStart(source, { dataTransfer: transfer, clientX: 150, clientY: 100 });
    await waitFor(() => expect(source).toHaveStyle({ opacity: "0.55" }));
    await userEvent.click(canvas.getByRole("button", { name: "Board verlassen" }));
    await expect(canvas.getByText("Board geschlossen")).toBeVisible();
    await expect(within(document.body).queryByRole("link", { name: "Board-Konflikt" })).not.toBeInTheDocument();
  },
};

export const RejectedCompletionKeepsTheCardInItsColumn: Story = {
  render: () => <BoardEditingStory missingEvidence />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const card = canvas.getByRole("article");
    const transfer = new DataTransfer();
    fireEvent.dragStart(card, { dataTransfer: transfer, clientX: 150, clientY: 100 });
    await waitFor(() => expect(card).toHaveStyle({ opacity: "0.55" }));
    fireEvent.drop(canvas.getByRole("region", { name: /^Erledigt,/ }), { dataTransfer: transfer });
    fireEvent.dragEnd(card, { dataTransfer: transfer });

    await expect(await canvas.findByRole("alert")).toHaveTextContent("Hinterlege einen Nachweis-Link.");
    await expect(canvas.getByRole("region", { name: /^Offen,/ })).toContainElement(canvas.getByRole("article"));
    await expect(canvas.getByRole("region", { name: /^Erledigt,/ })).not.toContainElement(canvas.getByRole("article"));
    await expect(canvas.queryByRole("dialog")).not.toBeInTheDocument();
    await expect(canvas.getByLabelText("Board write attempts")).toHaveTextContent("1");
  },
};
