import { useState, useSyncExternalStore } from "react";
import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { expect, fireEvent, userEvent, waitFor, within } from "storybook/test";
import { createPlanningState } from "@/features/planning/model/internal/planning-state-owner";
import { emptyPlanningShellState } from "@/features/planning/model/planning-shell-state";
import { taskDetailStoryTask } from "@/features/tasks/molecules/task-detail-story-fixtures";
import { EpicDialog } from "./epic-dialog";

function Fixture({ lostResponse = false }: { lostResponse?: boolean }) {
  const [open, setOpen] = useState(true);
  const [writes, setWrites] = useState(0);
  const [{ planning, internal }] = useState(() => createPlanningState({
    userId: "owner",
    initialData: emptyPlanningShellState,
    initialWorkspace: "backlog",
    adapter: {
      readWorkspace: async () => null,
      saveTask: async () => { throw new Error("Unexpected edit"); },
      async createTask(input) {
        setWrites(count => count + 1);
        if (lostResponse) throw new Error("Missing confirmation");
        return { task: taskDetailStoryTask({ id: "created", taskType: input.taskType, title: input.title, description: input.description, updatedAt: "confirmed" }) };
      },
    },
  }));
  const data = useSyncExternalStore(planning.subscribe, internal.getSnapshot, internal.getSnapshot);
  return <main>
    <output aria-label="Writes">{writes}</output>
    {open
      ? <EpicDialog planningState={planning} onClose={() => setOpen(false)} />
      : data.tasks.map(task => <article key={task.id}><h2>{task.title}</h2><p>{task.description}</p></article>)}
  </main>;
}

const meta = { title: "Features/Projects/Organisms/EpicDialog", component: Fixture, parameters: { layout: "fullscreen" } } satisfies Meta<typeof Fixture>;
export default meta;
type Story = StoryObj<typeof meta>;

async function createEpic(canvasElement: HTMLElement) {
  const canvas = within(canvasElement);
  await userEvent.type(canvas.getByRole("textbox", { name: /Titel/ }), "New milestone");
  await userEvent.click(canvas.getByRole("button", { name: "Meilenstein erstellen" }));
  return canvas;
}

export const ConfirmedCreation: Story = {
  play: async ({ canvasElement }) => {
    const canvas = await createEpic(canvasElement);
    await waitFor(() => expect(canvas.queryByRole("dialog")).not.toBeInTheDocument());
    await expect(canvas.getByText("New milestone")).toBeVisible();
    await expect(canvas.getByLabelText("Writes")).toHaveTextContent(/^1$/);
  },
};

export const MissingConfirmation: Story = {
  args: { lostResponse: true },
  play: async ({ canvasElement }) => {
    const canvas = await createEpic(canvasElement);
    await userEvent.click(await canvas.findByRole("button", { name: "Ergebnis prüfen" }));
    await expect(canvas.getByRole("textbox", { name: /Titel/ })).toHaveValue("New milestone");
    await expect(canvas.getByRole("button", { name: "Meilenstein erstellen" })).toBeDisabled();
    await expect(canvas.getByLabelText("Writes")).toHaveTextContent(/^1$/);
  },
};

export const OversizedContent: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const longDescription = "Kontext mit Umlauten äöü. ".repeat(2700);
    const description = canvas.getByRole("textbox", { name: "Gemeinsames Ziel" });
    fireEvent.change(description, { target: { value: longDescription } });
    await createEpic(canvasElement);
    await expect(canvas.getByRole("alert")).toHaveTextContent("maximal 65.536 Zeichen");
    await expect(description).toHaveValue(longDescription);
    await expect(canvas.getByLabelText("Writes")).toHaveTextContent(/^0$/);
    await userEvent.clear(description);
    await userEvent.type(description, "Vollständiger kurzer Kontext.");
    await userEvent.click(canvas.getByRole("button", { name: "Meilenstein erstellen" }));
    await expect(await canvas.findByText("Vollständiger kurzer Kontext.")).toBeVisible();
    await expect(canvas.getByLabelText("Writes")).toHaveTextContent(/^1$/);
  },
};
