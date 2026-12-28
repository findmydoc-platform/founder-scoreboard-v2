import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { expect, fn, userEvent, within } from "storybook/test";
import { useState } from "react";
import { NotificationInbox } from "./notification-inbox";

const meta = {
  component: NotificationInbox,
  title: "Notifications/Organisms/NotificationInbox",
  tags: ["layer:organism", "status:stable"],
  args: { open: true, onToggle: () => {} },
} satisfies Meta<typeof NotificationInbox>;
export default meta;
type Story = StoryObj<typeof meta>;

export const Loading: Story = {
  args: { notifications: { state: "loading", data: { unreadCount: 0, items: [] } } },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByRole("button", { name: "Benachrichtigungen werden geladen" })).toHaveAttribute("aria-busy", "true");
    const status = canvas.getByRole("status");
    await expect(status).toHaveTextContent("Benachrichtigungen werden geladen.");
    await expect(status.getBoundingClientRect().height).toBeGreaterThan(100);
    await expect(canvas.queryByText("Keine neuen Hinweise.")).not.toBeInTheDocument();
  },
};

export const Idle: Story = {
  ...Loading,
  args: { notifications: { state: "idle", data: { unreadCount: 0, items: [] } } },
};

export const ClosedPreviewDoesNotSpin: Story = {
  args: { open: false, notifications: { state: "loading", data: { unreadCount: 0, items: [] } } },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByRole("button", { name: "Benachrichtigungen" })).toHaveAttribute("aria-busy", "false");
  },
};

export const StaleEmptyPreviewDoesNotClaimTheInboxIsEmpty: Story = {
  args: { notifications: { state: "ready", freshness: "stale", data: { unreadCount: 1, items: [] } } },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.queryByText("Keine neuen Hinweise.")).not.toBeInTheDocument();
    await expect(canvas.getByRole("button", { name: "Benachrichtigungen" })).toHaveAttribute("aria-busy", "false");
  },
};

export const Empty: Story = {
  args: { notifications: { state: "ready", data: { unreadCount: 0, items: [] } } },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByRole("button", { name: "Benachrichtigungen" })).toHaveAttribute("aria-busy", "false");
    await expect(canvas.getByText("Keine neuen Hinweise.")).toBeVisible();
  },
};

export const Failed: Story = {
  args: { notifications: { state: "error", data: { unreadCount: 0, items: [] }, error: "Benachrichtigungen konnten nicht geladen werden." } },
  play: async ({ canvasElement }) => {
    await expect(within(canvasElement).getByText("Benachrichtigungen konnten nicht geladen werden.")).toBeVisible();
  },
};

const visibleNotification = {
  id: 41, type: "task.assigned", actorProfileId: "", actorLabel: "System", recipientProfileId: "person",
  entityType: "task", entityId: "off-page-item", title: "A usable notification", body: "", targetPath: "", createdAt: "2026-11-02T09:00:00Z",
};

export const PreviewRemainsUsableWhileCountLoads: Story = {
  args: {
    notifications: { state: "ready", data: { unreadCount: 0, items: [visibleNotification] } },
    count: { state: "loading", data: null },
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByRole("link", { name: /A usable notification/ })).toHaveAttribute("href", "/tasks/off-page-item");
    await expect(canvas.getByText("Ungelesene Anzahl wird geladen.")).toBeVisible();
    const dialog = canvas.getByRole("dialog");
    await expect(dialog.scrollWidth).toBeLessThanOrEqual(dialog.clientWidth);
    await expect(canvas.queryByText("0")).not.toBeInTheDocument();
  },
};

export const PreviewRemainsUsableWhenCountFails: Story = {
  args: {
    notifications: { state: "ready", data: { unreadCount: 0, items: [visibleNotification] } },
    count: { state: "error", data: null },
    onRetryCount: fn(),
  },
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByRole("link", { name: /A usable notification/ })).toBeVisible();
    await expect(canvas.getByRole("button", { name: "Ungelesene Anzahl erneut laden" })).toBeVisible();
    await userEvent.click(canvas.getByRole("button", { name: "Ungelesene Anzahl erneut laden" }));
    await expect(args.onRetryCount).toHaveBeenCalledOnce();
    const dialog = canvas.getByRole("dialog");
    await expect(dialog.scrollWidth).toBeLessThanOrEqual(dialog.clientWidth);
    await expect(canvas.queryByText("0")).not.toBeInTheDocument();
  },
};

export const PreviewRefreshFailureKeepsContent: Story = {
  args: { notifications: { state: "ready", freshness: "stale", data: { unreadCount: 0, items: [visibleNotification] }, error: "Aktualisierung fehlgeschlagen." }, onRetryPreview: fn() },
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByRole("link", { name: /A usable notification/ })).toBeVisible();
    await userEvent.click(canvas.getByRole("button", { name: "Benachrichtigungen erneut laden" }));
    await expect(args.onRetryPreview).toHaveBeenCalledOnce();
    await expect(canvas.getByRole("button", { name: "Vorschau schließen" })).toHaveFocus();
  },
};


export const PhoneRetainsPreviewDuringRefresh: Story = {
  args: {
    notifications: { state: "loading", data: { unreadCount: 1, items: [visibleNotification] } },
    count: { state: "ready", data: 1 },
    onDismiss: fn(),
  },
  globals: { viewport: { value: "phone" } },
  parameters: { viewport: { options: { phone: { name: "Phone", styles: { width: "320px", height: "568px" } } } } },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const dialog = canvas.getByRole("dialog");
    await expect(dialog.scrollWidth).toBeLessThanOrEqual(dialog.clientWidth);
    await expect(dialog.getBoundingClientRect().bottom).toBeLessThanOrEqual(window.innerHeight);
    await expect(canvas.getByRole("button", { name: "Vorschau schließen" })).toBeVisible();
    await expect(canvas.getByRole("link", { name: /A usable notification/ })).toBeVisible();
    await expect(canvas.queryByText("Keine neuen Hinweise.")).not.toBeInTheDocument();
  },
};

function PreviewWithChangingCount() {
  const [failed, setFailed] = useState(true);
  const [items, setItems] = useState([visibleNotification, { ...visibleNotification, id: 42, title: "Next notification" }]);
  return <NotificationInbox
    open onToggle={() => {}}
    notifications={{ state: "ready", data: { unreadCount: items.length, items } }}
    count={failed ? { state: "error", data: null } : { state: "ready", data: items.length }}
    onRetryCount={() => setFailed(false)}
    onDismiss={id => setItems(current => current.filter(item => item.id !== id))}
  />;
}

export const PhonePreservesPreviewPositionAndFocus: Story = {
  ...PhoneRetainsPreviewDuringRefresh,
  render: () => <PreviewWithChangingCount />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const item = canvas.getByRole("link", { name: /A usable notification/ });
    const firstTop = item.getBoundingClientRect().top;
    await userEvent.click(canvas.getByRole("button", { name: "Ungelesene Anzahl erneut laden" }));
    await expect(item.getBoundingClientRect().top).toBe(firstTop);
    await userEvent.click(canvas.getAllByRole("button", { name: "Notification schließen" })[0]);
    await expect(canvas.getByRole("link", { name: /Next notification/ })).toHaveFocus();
    await userEvent.click(canvas.getByRole("button", { name: "Notification schließen" }));
    await expect(canvas.getByRole("button", { name: "Vorschau schließen" })).toHaveFocus();
  },
};
