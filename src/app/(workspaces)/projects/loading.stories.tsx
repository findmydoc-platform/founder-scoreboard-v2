import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { expect, within } from "storybook/test";
import ProjectsLoading from "./loading";

const meta = {
  component: ProjectsLoading,
  title: "Planning/Projects/LegacyEntry",
  parameters: { layout: "fullscreen" },
} satisfies Meta<typeof ProjectsLoading>;
export default meta;

export const OpensWithTheBacklogLoadingState: StoryObj<typeof meta> = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByRole("heading", { name: "Backlog" })).toBeVisible();
    await expect(canvas.getByRole("main")).toHaveAttribute("aria-busy", "true");
    await expect(canvas.queryByText("Strategische Planung")).not.toBeInTheDocument();
  },
};
