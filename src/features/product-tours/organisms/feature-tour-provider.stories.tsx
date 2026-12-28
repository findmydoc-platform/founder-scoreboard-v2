import { useEffect, useState } from "react";
import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { expect, fireEvent, waitFor, within } from "storybook/test";
import "driver.js/dist/driver.css";
import { emptyPlanningShellState } from "@/features/planning/model/planning-shell-state";
import { FeatureTourProvider } from "./feature-tour-provider";

const planningState = { acknowledgeFeatureTour: async () => ({ ok: true as const }) };
const profile = { id: "first", name: "Team", platformRole: "founder" as const, orgRole: "Produkt", githubLogin: "" };
function TourSession({ delayed = false, explicitRequest = false }) {
  const [user, setUser] = useState("first");
  useEffect(() => {
    if (!explicitRequest || user !== "second") return;
    queueMicrotask(() => window.dispatchEvent(new CustomEvent("fmd:start-feature-tour",
      { detail: { tourId: "planning-my-tasks-scope-v1" } })));
  }, [explicitRequest, user]);
  return <>
    <button onClick={() => setUser("second")}>Profil wechseln</button>
    <button onClick={() => window.dispatchEvent(new CustomEvent("fmd:start-feature-tour",
      { detail: { tourId: "planning-my-tasks-scope-v1" } }))}>Tour starten</button>
    {(!delayed || user === "second") && <button data-tour-id="planning-task-scope">Meine Karten</button>}
    <FeatureTourProvider planningState={planningState} currentProfile={{ ...profile, id: user }} data={emptyPlanningShellState}
      setWorkspace={() => undefined} workspace="planning" />
    <output>{user}</output>
  </>;
}

const meta = { title: "Help/Tour lifetime", component: TourSession } satisfies Meta<typeof TourSession>;
export default meta;
type Story = StoryObj<typeof meta>;

export const ProfileChangeClosesActiveTour: Story = {
  play: async ({ canvasElement, userEvent }) => {
    const canvas = within(canvasElement), page = within(document.body);
    await userEvent.click(canvas.getByText("Tour starten"));
    const dialog = await page.findByRole("dialog", { name: "Meine Aufgaben" });
    try {
      fireEvent.click(canvas.getByText("Profil wechseln"));
      await canvas.findByText("second");
      await waitFor(() => expect(dialog).not.toBeInTheDocument());
    } finally { await userEvent.keyboard("{Escape}"); }
  },
};

export const WaitingTourCannotStartForAnotherProfile: Story = {
  args: { delayed: true },
  play: async ({ canvasElement, userEvent }) => {
    const canvas = within(canvasElement);
    await userEvent.click(canvas.getByText("Tour starten"));
    await canvas.findByText(/wird vorbereitet/);
    fireEvent.click(canvas.getByText("Profil wechseln"));
    await canvas.findByText("second");
    try {
      await expect(canvas.queryByText(/wird vorbereitet/)).not.toBeInTheDocument();
      await expect(within(document.body).queryByRole("dialog", { name: "Meine Aufgaben" })).not.toBeInTheDocument();
    } finally { await userEvent.keyboard("{Escape}"); }
  },
};

export const ExplicitHelpRequestSupersedesScheduledResume: Story = {
  args: { explicitRequest: true },
  play: async ({ canvasElement, userEvent }) => {
    const key = "founderops.feature-tour.resume-v1";
    sessionStorage.setItem(key, JSON.stringify({
      workspace: "planning", profileId: "second", stepIndex: 0, tourId: "workspace-cleanup-v2",
    }));
    try {
      await userEvent.click(within(canvasElement).getByText("Profil wechseln"));
      await within(document.body).findByRole("dialog", { name: "Meine Aufgaben" });
      await expect(sessionStorage.getItem(key)).toBeNull();
    } finally {
      sessionStorage.removeItem(key);
      await userEvent.keyboard("{Escape}");
    }
  },
};
