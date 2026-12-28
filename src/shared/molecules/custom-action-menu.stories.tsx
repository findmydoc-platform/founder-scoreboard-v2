import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { expect, fn, userEvent, within } from "storybook/test";
import { CustomActionMenu } from "./custom-action-menu";

const onArchive = fn();

const meta = {
  component: CustomActionMenu,
  args: {
    label: "Aufgabenaktionen",
    triggerLabel: "Aktionen",
    groups: [{
      id: "task",
      label: "Aufgabe",
      items: [
        { id: "archive", label: "Archivieren", onSelect: onArchive },
        { id: "delete", label: "Endgültig löschen", disabled: true, disabledReason: "Nur im Papierkorb verfügbar.", onSelect: fn(), tone: "danger" },
      ],
    }],
  },
  decorators: [(Story) => <div className="h-64 w-80"><Story /></div>],
  tags: ["layer:molecule", "status:stable"],
  title: "Shared/Molecules/CustomActionMenu",
} satisfies Meta<typeof CustomActionMenu>;

export default meta;
type Story = StoryObj<typeof meta>;

export const SelectsAnAction: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const page = within(canvasElement.ownerDocument.body);
    await userEvent.click(canvas.getByRole("button", { name: "Aufgabenaktionen" }));
    await userEvent.click(page.getByRole("menuitem", { name: "Archivieren" }));
    await expect(onArchive).toHaveBeenCalledOnce();
  },
};


export const MenuUsesAvailableSpaceFromTheFirstFrame: Story = {
  decorators: [(Story) => <div className="fixed bottom-4 right-4"><Story /></div>],
  play: async ({ canvasElement }) => {
    const trigger = within(canvasElement).getByRole("button", { name: "Aufgabenaktionen" });
    const page = within(document.body);
    const frames: DOMRect[] = [];
    let frame = 0;
    const measure = () => {
      const menu = page.queryByRole("menu", { name: "Aufgabenaktionen" });
      if (menu) frames.push(menu.getBoundingClientRect());
      frame = requestAnimationFrame(measure);
    };
    measure();
    try {
      await userEvent.click(trigger);
      await page.findByRole("menuitem", { name: "Archivieren" });
      await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
      await expect(frames.length).toBeGreaterThan(0);
      for (const rect of frames) {
        await expect(rect.bottom).toBeLessThanOrEqual(trigger.getBoundingClientRect().top);
        await expect(rect.right).toBeLessThanOrEqual(document.documentElement.getBoundingClientRect().right - 8);
      }
    } finally {
      cancelAnimationFrame(frame);
    }
    await userEvent.keyboard("{Escape}");
    await expect(trigger).toHaveAttribute("aria-expanded", "false");
  },
};
