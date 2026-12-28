import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { expect, fn, userEvent, within } from "storybook/test";
import { TaskDetailOperationalHeader } from "./task-detail-operational-header";
import { taskDetailStoryTask } from "./task-detail-story-fixtures";

const initiative = taskDetailStoryTask({
  id: "initiative-parent",
  title: "Parent Initiative",
  taskType: "initiative",
});
const deliverable = taskDetailStoryTask({
  id: "deliverable-child",
  title: "Child Deliverable",
  parentTaskId: initiative.id,
});

const meta = {
  component: TaskDetailOperationalHeader,
  decorators: [(Story) => <div className="w-[min(900px,90vw)] bg-white p-5"><Story /></div>],
  tags: ["domain:tasks", "layer:molecule", "status:stable"],
  title: "Features/Tasks/Molecules/TaskDetailOperationalHeader",
  args: {
    task: deliverable,
    initiative,
    profiles: [],
    subIssues: [],
    statusOptions: ["Offen"],
    canChangeStatus: false,
    canManageTaskMeta: false,
    onOpenTask: fn(),
    onUpdate: fn(),
  },
} satisfies Meta<typeof TaskDetailOperationalHeader>;

export default meta;
type Story = StoryObj<typeof meta>;

export const ParentHierarchy: Story = {
  play: async ({ args, canvasElement }) => {
    const canvas = within(canvasElement);
    const parentLink = canvas.getByRole("link", { name: initiative.title });
    await userEvent.click(parentLink);
    await expect(args.onOpenTask).toHaveBeenCalledWith(initiative.id);
  },
};

export const MissingParent: Story = {
  args: {
    task: taskDetailStoryTask({
      id: "deliverable-without-parent",
      title: "Unparented Deliverable",
    }),
    initiative: undefined,
    parentTask: undefined,
  },
};


const editableMetadata = {
  task: { ...deliverable, placement: "board" as const },
  canChangeStatus: true,
  canManageTaskMeta: true,
  canChangePlacement: true,
  onPlacementChange: fn(),
};

function metadataFields(canvasElement: HTMLElement) {
  const canvas = within(canvasElement);
  return [
    canvas.getByRole("combobox", { name: "Status ändern" }),
    canvas.getByRole("button", { name: "Ins Backlog" }),
    canvas.getByRole("combobox", { name: "Zuständige Person ändern" }),
    canvas.getByRole("combobox", { name: "Priorität ändern" }),
    canvas.getByLabelText("Fixtermin ändern"),
  ].map(field => field.getBoundingClientRect());
}

export const DetailPanelAlignsControls: Story = {
  args: editableMetadata,
  play: async ({ canvasElement }) => {
    const fields = metadataFields(canvasElement);
    for (const field of fields) {
      await expect(field.top).toBe(fields[0].top);
      await expect(field.bottom).toBe(fields[0].bottom);
    }
  },
};

export const PhoneAlignsControls: Story = {
  args: editableMetadata,
  globals: { viewport: { value: "phone" } },
  parameters: { layout: "fullscreen", viewport: { options: { phone: { name: "Phone", styles: { width: "320px", height: "568px" } } } } },
  play: async ({ canvasElement }) => {
    const fields = metadataFields(canvasElement);
    for (const field of fields) {
      await expect(field.height).toBeGreaterThanOrEqual(44);
      await expect(field.left).toBe(fields[0].left);
      await expect(field.right).toBe(fields[0].right);
    }
    await expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(window.innerWidth);
  },
};
