import { useCalendarPlanningState } from "../../../../tests/helpers/workweek-calendar-owner";
import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { expect, fn, userEvent, waitFor, within } from "storybook/test";
import { GoogleWorkspaceConnectionCard as SharedGoogleWorkspaceConnectionCard } from "./google-workspace-connection-card";
import type { BrowserApiClient } from "@/lib/browser-api-client";

function GoogleWorkspaceConnectionCard({ apiClient, ...props }: Omit<React.ComponentProps<typeof SharedGoogleWorkspaceConnectionCard>, "planningState"> & { apiClient: BrowserApiClient }) {
  const planningState = useCalendarPlanningState(apiClient, [props.profile]);
  return <SharedGoogleWorkspaceConnectionCard {...props} planningState={planningState} />;
}

const preview = fn();
const apiClient = { requestJson: async (input: string) => {
  if (input.endsWith("/disconnect")) {
    preview();
    return new Promise(() => {});
  }
  return { response: new Response(null, { status: 200 }), body: { connection: {
    state: "connected", calendarLabel: "team@example.test", connectedAt: null, refreshedAt: null, lastUsedAt: null, accessTokenExpiresAt: null,
  } } };
} } as unknown as BrowserApiClient;
const meta = {
  component: GoogleWorkspaceConnectionCard,
  title: "Team Workweek/Molecules/GoogleWorkspaceConnectionCard",
  args: { apiClient, compact: true, profile: { id: "owner", name: "Owner", platformRole: "founder", orgRole: "Founder", githubLogin: "owner", color: "#2563eb" } },
} satisfies Meta<typeof GoogleWorkspaceConnectionCard>;
export default meta;
type Story = StoryObj<typeof meta>;

export const LoadsDisconnectPreviewOnlyWhenRequested: Story = {
  beforeEach: () => { preview.mockClear(); },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await canvas.findByText("Verbunden");
    await expect(preview).not.toHaveBeenCalled();
    await userEvent.click(canvas.getByRole("button", { name: "Verbindung trennen" }));
    await expect(preview).toHaveBeenCalledTimes(1);
    const dialog = within(canvas.getByRole("alertdialog"));
    await expect(dialog.getByRole("status")).toHaveTextContent("Trennungsvorschau wird geladen");
    await expect(dialog.getByRole("button", { name: "Verbindung trennen" })).toBeDisabled();
    await waitFor(() => expect(dialog.getByRole("button", { name: "Abbrechen" })).toHaveFocus());
    await userEvent.click(dialog.getByRole("button", { name: "Abbrechen" }));
    await expect(canvas.queryByRole("alertdialog")).not.toBeInTheDocument();
  },
};

export const PreviewKeepsConfirmationAndCancelWithinThePhoneDialog: Story = {
  render: args => <div style={{ width: 320, height: 568, transform: "translateZ(0)" }}><GoogleWorkspaceConnectionCard {...args} /></div>,
  args: { apiClient: { requestJson: async (path: string) => ({
    response: new Response(null, { status: 200 }),
    body: path.endsWith("/disconnect")
      ? { disconnect: { state: "idle", activePublicationCount: 1, futureSeriesCount: 2, pendingSeriesCount: 0, teamVisibilityWillBeDisabled: true } }
      : { connection: { state: "connected" } },
  }) } as unknown as BrowserApiClient },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(await canvas.findByRole("button", { name: "Verbindung trennen" }));
    const dialog = await canvas.findByRole("alertdialog");
    const controls = within(dialog);
    await controls.findByText(/2 FounderOps-Terminserien/);
    for (const button of controls.getAllByRole("button")) {
      await expect(button.getBoundingClientRect().bottom).toBeLessThanOrEqual(dialog.getBoundingClientRect().bottom);
    }
    await userEvent.click(controls.getByRole("button", { name: "Abbrechen" }));
    await expect(canvas.queryByRole("alertdialog")).not.toBeInTheDocument();
  },
};


export const CanResumeCleanupWhenItsPreviewFails: Story = {
  args: { apiClient: { requestJson: async (input: string) => input.endsWith("/disconnect")
    ? { response: new Response(null, { status: 503 }), body: { error: "Trennungsvorschau vorübergehend nicht erreichbar." } }
    : { response: new Response(null, { status: 200 }), body: { connection: { state: "connected" }, disconnectPending: true } },
  } as unknown as BrowserApiClient },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(await canvas.findByRole("button", { name: "Trennung fortsetzen" })).toBeEnabled();
    await expect(canvas.getByText("Google ist noch nicht vollständig getrennt. Setze die Trennung fort.")).toBeVisible();
  },
};
