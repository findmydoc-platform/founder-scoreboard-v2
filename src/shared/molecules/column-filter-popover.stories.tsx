import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { expect, fn, userEvent, waitFor, within } from "storybook/test";
import { CustomSelect } from "@/shared/atoms/custom-select";
import { ColumnFilterPopover } from "./column-filter-popover";

const onReset = fn();

const meta = {
  component: ColumnFilterPopover,
  args: {
    activeCount: 1,
    children: (
      <CustomSelect
        aria-label="Priorität"
        value="P1"
        options={[{ value: "Alle", label: "Alle" }, { value: "P1", label: "P1" }]}
        onChange={fn()}
      />
    ),
    label: "Priorität filtern",
    onReset,
  },
  decorators: [(Story) => <div className="h-64 w-80"><Story /></div>],
  tags: ["layer:molecule", "status:stable"],
  title: "Shared/Molecules/ColumnFilterPopover",
} satisfies Meta<typeof ColumnFilterPopover>;

export default meta;
type Story = StoryObj<typeof meta>;

export const OpensAndResets: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const page = within(canvasElement.ownerDocument.body);
    await userEvent.click(canvas.getByRole("button", { name: "Priorität filtern" }));
    await expect(page.getByRole("dialog", { name: "Priorität filtern" })).toBeVisible();
    await userEvent.click(page.getByRole("button", { name: "Zurücksetzen" }));
    await expect(onReset).toHaveBeenCalledOnce();
  },
};

export const FilterRepositionKeepsTypingFocus: Story = {
  args: { children: <input aria-label="Suchtext" /> },
  play: async ({ canvasElement }) => {
    const trigger = within(canvasElement).getByRole("button", { name: "Priorität filtern" });
    await userEvent.click(trigger);
    const dialog = within(document.body).getByRole("dialog", { name: "Priorität filtern" });
    await waitFor(() => expect(within(dialog).getByRole("button", { name: "Zurücksetzen" })).toHaveFocus());
    const initialTop = dialog.getBoundingClientRect().top;
    const input = within(dialog).getByRole("textbox", { name: "Suchtext" });
    await userEvent.type(input, "A");
    trigger.parentElement!.style.paddingTop = "40px";
    window.dispatchEvent(new Event("resize"));
    await waitFor(() => {
      if (dialog.getBoundingClientRect().top === initialTop) throw new Error("The filter has not moved yet");
    });
    await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
    await userEvent.keyboard("B");
    await expect(input).toHaveValue("AB");
    await expect(input).toHaveFocus();
  },
};
