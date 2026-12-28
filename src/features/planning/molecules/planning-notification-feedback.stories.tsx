import { useEffect, useState, useSyncExternalStore } from "react";
import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { getRouter } from "@storybook/nextjs-vite/navigation.mock";
import { expect, userEvent, waitFor, within } from "storybook/test";
import { createPlanningState } from "../model/internal/planning-state-owner";
import { PlanningBusinessStateContext } from "../hooks/use-planning-business-state";
import { emptyPlanningShellState } from "../model/planning-shell-state";
import { emptyPlanningHeaderData, readyHeaderSlot } from "@/lib/planning-header-data";
import { NotificationInbox } from "@/features/notifications/organisms/notification-inbox";
import { NotificationsOverview } from "@/features/notifications/organisms/notifications-overview";
import { ApplicationHeader } from "@/features/application-shell/organisms/application-header";
import { PlanningNotificationFeedback } from "./planning-notification-feedback";
import type { NotificationEvent } from "@/lib/types";
import { useNotificationCommands } from "../hooks/use-notification-commands";
import type { PlanningCommandContext } from "../hooks/planning-command-context";

const event = { id: 1, title: "Meine Benachrichtigung", status: "pending", seenAt: "", dismissedAt: "", resolvedAt: "", resolutionReason: "", recipientProfileId: "profile", actorProfileId: "", entityId: "task", entityType: "task", type: "task_changed", body: "", createdAt: "2026-10-28T00:00:00Z" } satisfies NotificationEvent;
const second = { ...event, id: 2, entityId: "next", title: "Unabhängiger Hinweis" };
function NotificationFeedbackStory({ navigation = false }: { navigation?: boolean }) {
  const [open, setOpen] = useState(true);
  const [saveError, setSaveError] = useState("");
  const [server] = useState(() => {
    let reject!: (error: Error) => void;
    let confirm!: () => void;
    const fixture = {
      writes: 0, reads: 0,
      confirm: () => confirm(),
      lose: () => reject(new Error("Verbindung unterbrochen")),
      reject: () => reject(Object.assign(new Error("Aktion abgelehnt"), { status: 422 })),
      write: (id: number, action: "seen" | "dismiss") => {
        fixture.writes++;
        const reply = { action, status: action === "seen" ? "pending" as const : "dismissed" as const };
        if (id === 2) return Promise.resolve(reply);
        return new Promise<typeof reply>((resolve, fail) => {
          confirm = () => resolve(reply);
          reject = fail;
        });
      },
    };
    return fixture;
  });
  const [owner] = useState(() => createPlanningState({ userId: "notification-story", initialData: { ...emptyPlanningShellState, notificationEvents: [event, second] }, initialWorkspace: "notifications", initialHeaderData: { ...emptyPlanningHeaderData, notifications: readyHeaderSlot({ unreadCount: 27, items: [event, second] }) }, adapter: {
    saveTask: async () => ({ task: {} }), readWorkspace: async () => null, updateNotification: server.write,
    readHeader: async () => { server.reads++; return { ...emptyPlanningHeaderData, notifications: readyHeaderSlot({ unreadCount: 26, items: [second] }) }; },
  } }));
  useEffect(() => () => owner.internal.dispose(), [owner]);
  const data = useSyncExternalStore(owner.planning.subscribe, owner.internal.getSnapshot, owner.internal.getSnapshot);
  const context = { planningState: owner.planning, data, setSaveError } as unknown as PlanningCommandContext;
  const commands = useNotificationCommands({ ...context, openTaskPanel: () => {}, setWorkspace: () => {}, workspace: "notifications" });
  if (navigation) return <PlanningBusinessStateContext.Provider value={owner.planning}>
    {open && <ApplicationHeader
      area={{ title: "Benachrichtigungen" }}
      navigation={{ mobileNavOpen: false, openMobileNav: () => {}, navigate: href => getRouter().push(href) }}
      lifecycle={{ planningState: owner.planning, enabled: true, profiles: [], notificationsWorkspace: true,
        github: { count: 0, failedCount: 0, installationAvailable: false, connectionState: "connected", open: false, onOpen: () => {} },
      }}
    />}
    <NotificationsOverview currentProfile={null} data={data} operations={owner.planning.notifications().operations} onOpenNotification={commands.openNotification} onDismissNotification={commands.dismissNotification} />
    <button onClick={server.confirm}>Confirm first notification</button>
    <button onClick={server.reject}>Reject action</button>
    <button onClick={() => setOpen(false)}>Leave header</button>
    <p>Writes: {server.writes}</p>
    {owner.planning.notifications().operations.some(operation => operation.eventId === 1 && operation.phase === "saved") && <p>First notification saved</p>}
  </PlanningBusinessStateContext.Provider>;
  return <PlanningBusinessStateContext.Provider value={owner.planning}><main className="min-h-96 p-4">
    <h1>Benachrichtigungen</h1><p>Writes: {server.writes}</p><p>Checks: {server.reads}</p>
    <button onClick={server.lose}>Lose response</button><button onClick={server.reject}>Reject action</button>
    <NotificationInbox notifications={owner.planning.header().data.notifications} open={open} onToggle={() => setOpen(value => !value)} onDismiss={commands.dismissNotification} />
    {saveError && <div role="alert">{saveError}</div>}
    <PlanningNotificationFeedback />
  </main></PlanningBusinessStateContext.Provider>;
}
const meta = { component: NotificationFeedbackStory, title: "Planning/Notifications/CoordinatedActions", parameters: { nextjs: { appDirectory: true } } } satisfies Meta<typeof NotificationFeedbackStory>;
export default meta;
type Story = StoryObj<typeof meta>;
export const UnknownOutcomeChecksWithoutReplayAndIndependentActionContinues: Story = { play: async ({ canvasElement }) => {
  const canvas = within(canvasElement);
  await userEvent.click(canvas.getAllByRole("button", { name: "Notification schließen" })[0]);
  await expect(canvas.getByRole("status")).toHaveTextContent("wird geschlossen");
  await userEvent.click(canvas.getByRole("button", { name: "Lose response" }));
  await expect(await canvas.findByRole("status")).toHaveTextContent("Ob die Benachrichtigung geschlossen wurde, ist noch unklar");
  await userEvent.click(canvas.getByRole("button", { name: "Aktuellen Stand prüfen" }));
  await waitFor(() => expect(canvas.getByText("Checks: 1")).toBeVisible());
  await expect(canvas.getByText("Writes: 1")).toBeVisible();
  await expect(canvas.getByRole("status")).toHaveTextContent("Ob die Benachrichtigung geschlossen wurde, ist noch unklar");
  await userEvent.click(canvas.getByRole("button", { name: "Benachrichtigungen" }));
  await userEvent.click(canvas.getByRole("button", { name: "Notification schließen" }));
  await waitFor(() => expect(canvas.getByText("Writes: 2")).toBeVisible());
} };
export const KnownFailureRestoresOnlyTheRejectedNotification: Story = { play: async ({ canvasElement }) => {
  const canvas = within(canvasElement);
  await userEvent.click(canvas.getAllByRole("button", { name: "Notification schließen" })[0]);
  await userEvent.click(canvas.getByRole("button", { name: "Reject action" }));
  await expect(await canvas.findByRole("status")).toHaveTextContent("Aktion abgelehnt");
  await expect(canvas.getAllByText(/Aktion abgelehnt/)).toHaveLength(1);
  await userEvent.click(canvas.getByRole("button", { name: "Benachrichtigungen" }));
  await expect(canvas.getByText("Meine Benachrichtigung")).toBeVisible();
  await expect(canvas.getByText("Unabhängiger Hinweis")).toBeVisible();
} };

export const NewerCenterChoiceSupersedesPendingPreviewNavigation: Story = {
  args: { navigation: true },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(canvas.getByRole("button", { name: "Benachrichtigungen" }));
    await userEvent.click(canvas.getByRole("link", { name: /Meine Benachrichtigung/ }));
    await userEvent.click(canvas.getByRole("button", { name: /Unabhängiger Hinweis/ }));
    await waitFor(() => expect(getRouter().push).toHaveBeenCalledWith("/tasks/next"));
    await userEvent.click(canvas.getByRole("button", { name: "Confirm first notification" }));
    await expect(await canvas.findByText("First notification saved")).toBeVisible();
    await expect(getRouter().push).toHaveBeenCalledTimes(1);
    await expect(canvas.getByText("Writes: 2")).toBeVisible();
  },
};

export const PreviewNavigationCannotOutliveItsHeader: Story = {
  args: { navigation: true },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(canvas.getByRole("button", { name: "Benachrichtigungen" }));
    await userEvent.click(canvas.getByRole("link", { name: /Meine Benachrichtigung/ }));
    await userEvent.click(canvas.getByRole("button", { name: "Leave header" }));
    await userEvent.click(canvas.getByRole("button", { name: "Confirm first notification" }));
    await expect(await canvas.findByText("First notification saved")).toBeVisible();
    await expect(getRouter().push).not.toHaveBeenCalled();
  },
};

export const CenterLinkSupersedesAPendingNotification: Story = {
  args: { navigation: true },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(canvas.getByRole("button", { name: /Meine Benachrichtigung/ }));
    await userEvent.click(canvas.getByRole("button", { name: "Benachrichtigungen" }));
    await userEvent.click(canvas.getByRole("link", { name: "Zum Center" }));
    await expect(getRouter().push).toHaveBeenCalledWith("/notifications");
    await userEvent.click(canvas.getByRole("button", { name: "Confirm first notification" }));
    await expect(await canvas.findByText("First notification saved")).toBeVisible();
    await expect(getRouter().push).toHaveBeenCalledTimes(1);
  },
};

export const RejectedCenterNavigationStaysOnTheCurrentPage: Story = {
  args: { navigation: true },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const first = canvas.getByRole("button", { name: /Meine Benachrichtigung/ });
    const top = first.getBoundingClientRect().top;
    await userEvent.click(first);
    await userEvent.click(canvas.getByRole("button", { name: "Reject action" }));
    const error = await canvas.findByText(/Aktion abgelehnt/);
    await expect(error).toBeVisible();
    await expect(first.getBoundingClientRect().top).toBe(top);
    await expect(error.closest("article")).toBe(first.closest("article"));
    await expect(getRouter().push).not.toHaveBeenCalled();
  },
};
