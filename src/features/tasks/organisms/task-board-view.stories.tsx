import { useState } from "react";
import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { expect, userEvent, waitFor, within } from "storybook/test";
import { taskDetailStoryTask } from "@/features/tasks/molecules/task-detail-story-fixtures";
import type { TaskStatus } from "@/lib/types";
import { TaskBoardView } from "./task-board-view";

const initiative = taskDetailStoryTask({ id: "launch", title: "Produktstart vorbereiten", taskType: "initiative" });
const openCard = taskDetailStoryTask({ id: "open", title: "Neue Website planen", placement: "board", status: "Offen", parentTaskId: initiative.id });
const parkedCard = taskDetailStoryTask({ id: "parked", title: "Zurückgestellte Website", placement: "backlog", status: "Offen" });
const completed = Array.from({ length: 123 }, (_, index) => taskDetailStoryTask({
  id: `completed-${index + 1}`,
  title: `Abgeschlossene Aufgabe ${index + 1}`,
  status: "Erledigt",
  placement: "board",
  order: index + 1,
}));

function completeColumn(total: number) {
  return { total, loaded: total, completeness: "complete" as const, continuation: null, readStatus: "current" as const,
    onLoadMore: () => undefined, onRefresh: () => undefined };
}

function SelectedBoard({ completedTotal = 123, editable = false }: { completedTotal?: number; editable?: boolean }) {
  const [limit, setLimit] = useState(20);
  const [open, setOpen] = useState(openCard);
  const [done, setDone] = useState(completed[0]);
  const [lastAction, setLastAction] = useState("");
  const updateStatus = (taskId: string, status: TaskStatus) => {
    const update = taskId === open.id ? setOpen : setDone;
    update(task => ({ ...task, status }));
    setLastAction(status);
  };
  const total = completedTotal - (completedTotal > 0 && done.status !== "Erledigt" ? 1 : 0);
  const loaded = Math.min(limit, total);
  const hasMore = loaded < total;
  const visibleTasks = [open, parkedCard, ...(completedTotal ? [done, ...completed.slice(1, Math.min(limit, completedTotal))] : [])];
  return <><output aria-label="Ausgeführte Aktion">{lastAction}</output><TaskBoardView
    columns={{
      Offen: completeColumn(visibleTasks.filter(task => task.placement === "board" && task.status === "Offen").length),
      "In Arbeit": completeColumn(0),
      Erledigt: {
        total,
        loaded,
        completeness: hasMore ? "partial" : "complete",
        continuation: hasMore ? "next-page" : null,
        readStatus: "current",
        onLoadMore: () => setLimit(value => value + 20),
        onRefresh: () => undefined,
      },
    }}
    visibleTasks={visibleTasks}
    allTasks={[initiative, ...visibleTasks]}
    showParentContext
    relations={[]}
    blockers={[]}
    draggedTaskId={null}
    dragOverStatus={null}
    canChangeTaskStatus={task => editable && task.id === done.id}
    assigneeProfileForTask={() => undefined}
    onOpenTask={() => undefined}
    onChangeTaskStatus={(task, status) => updateStatus(task.id, status)}
    onMoveToBacklog={() => {
      setDone(task => ({ ...task, placement: "backlog" }));
      setLastAction("Ins Backlog");
    }}
    onDragOverStatus={() => undefined}
    onDropTask={() => undefined}
    onDragEnd={() => undefined}
    viewerOpenSubIssueIdsByDeliverableId={{}}
  /></>;
}

const meta = {
  component: SelectedBoard,
  title: "Features/Tasks/Organisms/TaskBoardView",
  tags: ["domain:tasks", "layer:organism", "status:stable"],
} satisfies Meta<typeof SelectedBoard>;

export default meta;
type Story = StoryObj<typeof meta>;

export const FourOperationalColumnsAndCompleteHistory: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const board = within(canvas.getByRole("region", { name: "Board nach Status" }));
    await expect(board.getAllByRole("region").map(column => column.getAttribute("aria-label")?.split(",")[0]))
      .toEqual(["Offen", "In Arbeit", "Blockiert", "Erledigt"]);
    await expect(board.getByRole("link", { name: openCard.title })).toBeVisible();
    await expect(board.queryByRole("link", { name: parkedCard.title })).not.toBeInTheDocument();
    await expect(board.getByText(initiative.title)).toBeVisible();
    await expect(board.queryAllByText("Ohne Initiative")).toHaveLength(0);
    const open = within(board.getByRole("region", { name: "Offen, 1 Deliverable" }));
    const empty = within(board.getByRole("region", { name: /In Arbeit, 0 Deliverables/ }));
    const countTops = board.getAllByRole("region").map(column => within(column).getByText(/^\(\d+\)$/u).getBoundingClientRect().top);
    await expect(new Set(countTops).size).toBe(1);
    const openProgress = open.getByRole("status");
    const emptyProgress = empty.getByRole("status");
    await expect(openProgress).toHaveTextContent("1 von 1 geladen");
    await expect(emptyProgress).toHaveTextContent("0 von 0 geladen");
    await expect(openProgress.getBoundingClientRect().width).toBeLessThanOrEqual(1);
    await expect(emptyProgress.getBoundingClientRect().width).toBeLessThanOrEqual(1);
    const done = within(board.getByRole("region", { name: "Erledigt, 123 Deliverables" }));
    await expect(done.getAllByRole("article")).toHaveLength(20);
    await expect(done.getByText("20 von 123 geladen")).toBeVisible();
    for (let page = 0; page < 6; page++) {
      await userEvent.click(done.getByRole("button", { name: "Weitere erledigte laden" }));
    }
    await expect(done.getAllByRole("link").map(link => link.textContent?.trim())).toEqual(completed.map(task => task.title));
    await expect(done.queryByRole("button", { name: "Weitere erledigte laden" })).not.toBeInTheDocument();
  },
};

export const FirstPageHasNoContinuation: Story = {
  args: { completedTotal: 20 },
  play: async ({ canvasElement }) => {
    const done = within(within(canvasElement).getByRole("region", { name: "Erledigt, 20 Deliverables" }));
    await expect(done.getAllByRole("article")).toHaveLength(20);
    await expect(done.queryByRole("button", { name: "Weitere erledigte laden" })).not.toBeInTheDocument();
  },
};

export const OneCardOnTheNextPage: Story = {
  args: { completedTotal: 21 },
  play: async ({ canvasElement }) => {
    const done = within(within(canvasElement).getByRole("region", { name: "Erledigt, 21 Deliverables" }));
    await expect(done.getAllByRole("article")).toHaveLength(20);
    await userEvent.click(done.getByRole("button", { name: "Weitere erledigte laden" }));
    await expect(done.getAllByRole("article")).toHaveLength(21);
    const progress = done.getByRole("status");
    await expect(progress).toHaveTextContent("21 von 21 geladen");
    await expect(progress.getBoundingClientRect().width).toBeLessThanOrEqual(1);
    await expect(done.getByRole("link", { name: "Abgeschlossene Aufgabe 21" })).toBeVisible();
    await expect(done.queryByRole("button", { name: "Weitere erledigte laden" })).not.toBeInTheDocument();
  },
};

export const ReopenWithKeyboardAndMoveWithTouch: Story = {
  args: { completedTotal: 1, editable: true },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const done = within(canvas.getByRole("region", { name: "Erledigt, 1 Deliverable" }));
    const changeStatus = done.getByRole("button", { name: "Status für Abgeschlossene Aufgabe 1 ändern" });
    await expect(done.queryByRole("button", { name: /Ins Backlog/ })).not.toBeInTheDocument();
    changeStatus.focus();
    await userEvent.keyboard("[Enter]");
    const reopen = await within(document.body).findByRole("menuitem", { name: "Offen" });
    await waitFor(() => expect(reopen).toHaveFocus());
    await userEvent.keyboard("[Enter]");
    await expect(canvas.getByLabelText("Ausgeführte Aktion")).toHaveTextContent("Offen");
    const open = within(canvas.getByRole("region", { name: "Offen, 2 Deliverables" }));
    const move = open.getByRole("button", { name: "Abgeschlossene Aufgabe 1 ins Backlog verschieben" });
    await userEvent.pointer({ keys: "[TouchA]", target: move });
    await expect(canvas.getByLabelText("Ausgeführte Aktion")).toHaveTextContent("Ins Backlog");
    await expect(open.queryByRole("link", { name: "Abgeschlossene Aufgabe 1" })).not.toBeInTheDocument();
    await expect(open.queryByRole("button", { name: "Neue Website planen ins Backlog verschieben" })).not.toBeInTheDocument();
  },
};
