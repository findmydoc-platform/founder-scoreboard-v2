import { useState, useSyncExternalStore } from "react";
import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { expect, fn, userEvent, waitFor, within } from "storybook/test";
import { PlatformReleaseSidebarCard } from "./platform-release-sidebar-card";
import { PlatformReleaseDetail } from "./platform-release-detail";
import { platformReleaseSeed } from "../model/platform-release-seed";
import { createPlanningState } from "@/features/planning/model/internal/planning-state-owner";
import { emptyPlanningShellState } from "@/features/planning/model/planning-shell-state";
import { PlanningBusinessStateContext } from "@/features/planning/hooks/use-planning-business-state";

function SharedReleaseStory() {
  const [network] = useState(() => {
    let finish!: () => void;
    const state = { reads: 0, writes: 0, seenAt: "", read: async () => { state.reads++; return [{ ...platformReleaseSeed[1], notificationId: 1, seenAt: state.seenAt }]; }, mark: () => { state.writes++; return new Promise<void>(resolve => { finish = () => { state.seenAt = "2026-10-28T01:00:00Z"; resolve(); }; }); }, confirm: () => finish() };
    return state;
  });
  const [owner] = useState(() => createPlanningState({ userId: "release-story", initialData: emptyPlanningShellState, adapter: { saveTask: async () => ({ task: {} }), readWorkspace: async () => null, readPlatformReleases: network.read, markPlatformReleaseSeen: network.mark } }));
  useSyncExternalStore(owner.planning.subscribe, owner.internal.getSnapshot, owner.internal.getSnapshot);
  return <PlanningBusinessStateContext.Provider value={owner.planning}><main>
    <p>Reads: {network.reads}</p><p>Writes: {network.writes}</p><button onClick={network.confirm}>Confirm seen</button>
    <aside aria-label="Desktop release"><PlatformReleaseSidebarCard compact /></aside><aside aria-label="Mobile release"><PlatformReleaseSidebarCard mobile /></aside>
    <PlatformReleaseDetail release={{ ...platformReleaseSeed[1], notificationId: 1, seenAt: "" }} />
  </main></PlanningBusinessStateContext.Provider>;
}
const meta = { component: SharedReleaseStory, title: "Platform Releases/Shared sidebar state" } satisfies Meta<typeof SharedReleaseStory>;
export default meta;
type Story = StoryObj<typeof meta>;
export const DetailAcknowledgementUpdatesBothSidebarConsumers: Story = { play: async ({ canvasElement }) => {
  const canvas = within(canvasElement);
  await userEvent.click(canvas.getByRole("button", { name: "Confirm seen" }));
  await waitFor(() => expect(canvas.getByText("Reads: 2")).toBeVisible());
  await expect(canvas.getByText("Writes: 1")).toBeVisible();
  await expect(within(canvas.getByLabelText("Desktop release")).getByRole("link")).toBeVisible();
  await expect(within(canvas.getByLabelText("Mobile release")).getByRole("link")).toBeVisible();
  await expect(canvas.queryAllByLabelText("Neu")).toHaveLength(0);
} };

export const BackgroundDetailWaitsUntilVisible: Story = {
  beforeEach: () => {
    const previous = Object.getOwnPropertyDescriptor(document, "visibilityState");
    Object.defineProperty(document, "visibilityState", { value: "hidden", configurable: true });
    return () => {
      if (previous) Object.defineProperty(document, "visibilityState", previous);
      else Reflect.deleteProperty(document, "visibilityState");
    };
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByText("Writes: 0")).toBeInTheDocument();
    await expect(canvas.getByText("Reads: 0")).toBeInTheDocument();
    Object.defineProperty(document, "visibilityState", { value: "visible", configurable: true });
    document.dispatchEvent(new Event("visibilitychange"));
    await expect(await canvas.findByText("Writes: 1")).toBeVisible();
    await expect(await canvas.findByText("Reads: 1")).toBeVisible();
    await userEvent.click(canvas.getByRole("button", { name: "Confirm seen" }));
    await expect(await canvas.findByText("Reads: 2")).toBeVisible();
    await expect(canvas.queryAllByLabelText("Neu")).toHaveLength(0);
  },
};

export const SidebarReloadsOnceForANewSessionRevision: Story = {
  play: async ({ mount }) => {
    const session = { userId: "reader", user: { id: "reader" }, revision: "initial", expiresAt: Math.floor(Date.now() / 1000) + 3600 };
    const read = fn(async () => [platformReleaseSeed[1]]);
    const { planning, internal } = createPlanningState({
      userId: session.userId, initialSession: session, initialData: emptyPlanningShellState,
      adapter: { saveTask: async () => ({ task: {} }), readWorkspace: async () => null, readPlatformReleases: read },
    });
    const canvas = await mount(<PlanningBusinessStateContext.Provider value={planning}>
      <PlatformReleaseSidebarCard compact />
      <PlatformReleaseSidebarCard mobile />
    </PlanningBusinessStateContext.Provider>);
    await waitFor(() => expect(canvas.getAllByRole("link")).toHaveLength(2));
    await expect(read).toHaveBeenCalledTimes(1);
    read.mockResolvedValue([platformReleaseSeed[0]]);
    internal.bindSession({ ...session, revision: "renewed" });
    await waitFor(() => expect(read).toHaveBeenCalledTimes(2));
    for (const link of await canvas.findAllByRole("link")) {
      await expect(link).toHaveAttribute("href", `/team/platform-releases/${platformReleaseSeed[0].version}`);
    }
  },
};
