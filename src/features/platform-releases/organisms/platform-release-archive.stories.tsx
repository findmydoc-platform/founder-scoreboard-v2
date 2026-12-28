import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { expect, userEvent, within } from "storybook/test";
import { PlatformReleaseArchive } from "./platform-release-archive";
import { historicalReleaseStoryFixture, releaseStoryFixture } from "./platform-release-story-fixture";

const release = releaseStoryFixture();
const meta = {
  component: PlatformReleaseArchive,
  title: "Features/PlatformReleases/Organisms/Archive",
  parameters: { layout: "fullscreen" },
  args: { releases: [release] },
} satisfies Meta<typeof PlatformReleaseArchive>;
export default meta;
type Story = StoryObj<typeof meta>;

export const ShortTitle: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByRole("link", { name: /Klinikgruppen im Dashboard vorbereitet/ })).toBeVisible();
    await expect(canvas.getByText(release.summary)).toBeVisible();
    await userEvent.type(canvas.getByRole("textbox", { name: "Releases durchsuchen" }), "Dashboard vorbereitet");
    await expect(canvas.getByRole("link", { name: /Klinikgruppen im Dashboard vorbereitet/ })).toBeVisible();
  },
};

export const HistoricalRelease: Story = {
  args: { releases: [historicalReleaseStoryFixture()] },
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByText("findmydoc v0.50.0")).toBeVisible();
    await expect(canvas.getByText(args.releases[0].summary)).toBeVisible();
  },
};

export const CompactArchiveKeepsTheSummaryReadable: Story = {
  globals: { viewport: { value: "compactArchive" } },
  parameters: { viewport: { options: { compactArchive: { name: "Compact archive", styles: { width: "640px", height: "900px" } } } } },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const summary = canvas.getByText(release.summary);
    await expect(summary.getBoundingClientRect().width).toBeGreaterThan(200);
    await expect(canvas.getByRole("link").getBoundingClientRect().bottom).toBeLessThan(window.innerHeight);
  },
};

export const LoadMoreFollowsMatchingReleases: Story = {
  args: { releases: Array.from({ length: 10 }, (_, index) => ({ ...release, version: `v0.50.${index}` })) },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const search = canvas.getByRole("textbox", { name: "Releases durchsuchen" });
    const loadMore = () => canvas.queryByRole("button", { name: "Weitere Releases laden" });
    await expect(canvas.getAllByRole("link")).toHaveLength(8);
    await userEvent.type(search, "v0.50.1");
    await expect(canvas.getAllByRole("link")).toHaveLength(1);
    await expect(loadMore()).not.toBeInTheDocument();
    await userEvent.type(search, "1");
    await expect(canvas.getByText("Keine passenden Releases gefunden.")).toBeVisible();
    await expect(loadMore()).not.toBeInTheDocument();
    await userEvent.clear(search);
    await userEvent.click(canvas.getByRole("button", { name: "Weitere Releases laden" }));
    await expect(canvas.getAllByRole("link")).toHaveLength(10);
    await expect(loadMore()).not.toBeInTheDocument();
  },
};
