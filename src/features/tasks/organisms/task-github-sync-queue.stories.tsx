import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { expect, fn, within } from "storybook/test";
import { TaskGitHubSyncQueue } from "./task-github-sync-queue";
import { taskDetailStoryTask } from "../molecules/task-detail-story-fixtures";
const meta = {
  title: "Tasks/GitHub connection",
  component: TaskGitHubSyncQueue,
  args: {
    open:true, tasks:[],comments:[],pending:false,githubInstallationAvailable:true,
    githubUserConnected:false,githubConnectionState:"missing",waitingGitHubCommentCount:0,
    githubReauthFailed:false,authBusy:false,onClose:fn(),onOpenTask:fn(),onReconnect:fn(),
    onSyncLinkedGitHubTasks:fn(),onSyncTaskToGitHub:fn(),
  },
} satisfies Meta<typeof TaskGitHubSyncQueue>;
export default meta;
type Story = StoryObj<typeof meta>;
export const MissingAuthorConnection: Story = {
  play: async ({ canvasElement }) => {
    await expect(within(canvasElement).getByRole("dialog")).toBeVisible();
    await expect(within(canvasElement).getByText("Autorenverbindung fehlt",{exact:true})).toBeVisible();
  },
};
export const Connected: Story = { args: {githubUserConnected:true,githubConnectionState:"connected"} };

export const VerificationKeepsBothRetryActionsDisabled: Story = {
  args: {
    tasks: [taskDetailStoryTask({ id: "retry", githubIssueSyncStatus: "failed", githubIssueNumber: 7, githubIssueUrl: "https://github.com/example/project/issues/7" })],
    syncOperations: [{ taskId: "retry", phase: "retryable", submitted: null, receipt: null, error: "Fehler", taskReadStatus: "stale", checking: true, retryAllowed: false, serverTask: null }],
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByRole("button", { name: "Stand wird geprüft …" })).toBeDisabled();
    await expect(canvas.getByRole("button", { name: "Erneut versuchen" })).toBeDisabled();
    await expect(canvas.getByRole("button", { name: "Keine ausführbaren Aktionen" })).toBeDisabled();
  },
};

export const UnavailableConnectionDoesNotLookLikeAnActiveCheck: Story = {
  args: { githubInstallationAvailable: false, githubConnectionState: "unknown", waitingGitHubCommentCount: null },
  play: async ({ canvasElement, userEvent }) => {
    const canvas = within(canvasElement);
    await userEvent.click(canvas.getByRole("button", { name: /Verbindungsstatus nicht verfügbar/ }));
    await expect(canvas.queryByText(/wird geprüft/)).not.toBeInTheDocument();
    await expect(canvas.getByText("Status der GitHub App unbekannt")).toBeVisible();
    await expect(canvas.getByText("Status des Autorenkontos unbekannt")).toBeVisible();
  },
};

export const CreatingIssueCannotBeStartedAgainAfterReopening: Story = {
  args: {
    tasks: [taskDetailStoryTask({ id: "creating", githubIssueSyncStatus: "pending", githubIssueSyncPendingSince: "2099-01-01T00:00:00Z", githubIssueNumber: null, githubIssueUrl: "" })],
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByRole("button", { name: "Issue anlegen" })).toBeDisabled();
    await expect(canvas.getByText("GitHub-Sync läuft")).toBeVisible();
    await expect(canvas.getByRole("button", { name: "Keine ausführbaren Aktionen" })).toBeDisabled();
  },
};
