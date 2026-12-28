import { useEffect, useState, useSyncExternalStore } from "react";
import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { expect, within } from "storybook/test";
import { createPlanningState } from "@/features/planning/model/internal/planning-state-owner";
import { emptyPlanningShellState } from "@/features/planning/model/planning-shell-state";
import { ApplicationHeader } from "./application-header";

function ConnectionRecovery() {
  const [reads, setReads] = useState(0);
  const [owner] = useState(() => {
    let failed = false;
    return createPlanningState({ userId: "account", initialData: emptyPlanningShellState, adapter: {
      saveTask: async () => ({ task: {} }), readWorkspace: async () => null,
      readGitHubConnection: async () => {
        setReads(count => count + 1);
        if (!failed) { failed = true; throw new Error("Offline"); }
        return { installationAvailable: true, userConnected: true, state: "connected", waitingCommentCount: 0 };
      },
    } });
  });
  useSyncExternalStore(owner.planning.subscribe, owner.internal.getSnapshot, owner.internal.getSnapshot);
  useEffect(() => { void owner.planning.loadGitHubConnection(); }, [owner]);
  const connection = owner.planning.githubConnection();
  return <main>
    <ApplicationHeader
      area={{ title: "Planung" }}
      lifecycle={{ planningState: owner.planning, enabled: true, profiles: [], github: {
        count: 0, failedCount: 0, installationAvailable: connection.installationAvailable, connectionState: connection.state, open: false, onOpen: () => {},
      } }}
      navigation={{ mobileNavOpen: false, openMobileNav: () => {}, navigate: () => {} }}
    />
    <output aria-label="Connection reads">{reads}</output>
  </main>;
}

const meta = { title: "Application shell/GitHub recovery", component: ConnectionRecovery, parameters: { layout: "fullscreen" } } satisfies Meta<typeof ConnectionRecovery>;
export default meta;
type Story = StoryObj<typeof meta>;

export const RetryOnOpenOnlyAfterFailure: Story = {
  play: async ({ canvasElement, userEvent }) => {
    const canvas = within(canvasElement);
    await expect(await canvas.findByText("1", { selector: "output" })).toBeVisible();
    await userEvent.click(canvas.getByRole("button", { name: /GitHub öffnen/ }));
    const connected = await canvas.findByRole("button", { name: /GitHub öffnen.*vollständig verbunden/ });
    await userEvent.click(connected);
    await expect(canvas.getByLabelText("Connection reads")).toHaveTextContent(/^2$/);
  },
};
