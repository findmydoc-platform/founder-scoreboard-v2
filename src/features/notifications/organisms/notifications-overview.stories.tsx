import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { expect, fn, userEvent, within } from "storybook/test";
import { ApplicationWorkspaceContext, ApplicationWorkspaceContextOutlet } from "@/features/application-shell/molecules/application-workspace-context";
import { NotificationsOverview } from "./notifications-overview";
import { emptyPlanningShellState } from "@/features/planning/model/planning-shell-state";
import { createPlanningState } from "@/features/planning/model/internal/planning-state-owner";
import { useEffect, useState, useSyncExternalStore } from "react";
import { PlanningBusinessStateContext } from "@/features/planning/hooks/use-planning-business-state";
import { usePlanningHeaderData } from "@/features/planning/hooks/use-planning-header-data";
import { PlanningServerNotificationReceipt } from "@/features/planning/organisms/planning-server-notification-receipt";
import { applyLocalNotificationAction } from "@/lib/notification-lifecycle";
import type { NotificationEvent } from "@/lib/types";
import { notificationCountSlot } from "../model/notification-count-slot";
const meta = { component: NotificationsOverview, args: { currentProfile: null, data: emptyPlanningShellState, onOpenNotification: () => {}, onDismissNotification: () => {} } } satisfies Meta<typeof NotificationsOverview>;
export default meta;
type Story = StoryObj<typeof meta>;
export const ForbiddenIsNotAnEmptyResult: Story = { args: { readStatus: "forbidden" }, play: async ({ canvasElement }) => {
  const canvas = within(canvasElement);
  await expect(canvas.getByRole("status")).toHaveTextContent("Kein Zugriff auf Benachrichtigungen.");
  await expect(canvas.queryByText("Keine Hinweise für diesen Filter.")).not.toBeInTheDocument();
} };
export const Loading: Story = { args: { readStatus: "loading" } };
export const Unavailable: Story = { args: { readStatus: "unavailable" } };

const event = { id: 41, type: "task.assigned", actorProfileId: "", actorLabel: "System", recipientProfileId: "person", entityType: "task", entityId: "off-page-item", title: "Inbox item", body: "", createdAt: "2026-11-02T09:00:00Z", status: "pending", seenAt: "", dismissedAt: "", resolvedAt: "", resolutionReason: "" } as const;
export const InboxSeparatesLoadedAndExactCounts: Story = {
  args: { data: { ...emptyPlanningShellState, notificationEvents: [event] }, completeness: "partial", count: { state: "ready", data: 42 } },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByText("Inbox item")).toBeVisible();
    await expect(canvas.getByText("42 ungelesen insgesamt")).toBeVisible();
    await expect(canvas.getByRole("button", { name: "Benachrichtigung schließen" })).toBeVisible();
    await expect(canvas.getByText("1 neu in geladenen Hinweisen")).toBeVisible();
  },
};
export const InboxSurvivesCountFailure: Story = {
  args: { data: { ...emptyPlanningShellState, notificationEvents: [event] }, completeness: "partial", count: { state: "error", data: null }, onRetryCount: () => {} },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByText("Inbox item")).toBeVisible();
    await expect(canvas.getByRole("button", { name: "Ungelesene Anzahl erneut laden" })).toBeVisible();
    await expect(canvas.queryByText("0 ungelesen insgesamt")).not.toBeInTheDocument();
  },
};

export const AdditionalInboxPageIsReachable: Story = {
  args: { data: { ...emptyPlanningShellState, notificationEvents: [event] }, completeness: "partial", continuation: "next", onLoadMore: fn() },
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement);
    await userEvent.click(canvas.getByRole("button", { name: "Weitere Hinweise laden" }));
    await expect(args.onLoadMore).toHaveBeenCalledOnce();
    await expect(canvas.getByText("Inbox item")).toBeVisible();
  },
};

export const EmptyLoadedFilterStillOffersNextPage: Story = {
  args: { data: { ...emptyPlanningShellState, notificationEvents: [event] }, completeness: "partial", continuation: "next", onLoadMore: fn() },
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement);
    await userEvent.click(canvas.getByRole("button", { name: /Erledigt/ }));
    await expect(canvas.getByText("Keine geladenen Hinweise für diesen Filter.")).toBeVisible();
    await expect(canvas.queryByText("Keine Hinweise für diesen Filter.")).not.toBeInTheDocument();
    await userEvent.click(canvas.getByRole("button", { name: "Weitere Hinweise laden" }));
    await expect(args.onLoadMore).toHaveBeenCalledOnce();
  },
};

export const FailedNextPageKeepsRowsAndCanRetry: Story = {
  args: { data: { ...emptyPlanningShellState, notificationEvents: [event] }, completeness: "partial", continuation: "next", pageError: true, onLoadMore: fn() },
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByText("Inbox item")).toBeVisible();
    await expect(canvas.getByText("Weitere Hinweise konnten nicht geladen werden.")).toBeVisible();
    await userEvent.click(canvas.getByRole("button", { name: "Weitere Hinweise laden" }));
    await expect(args.onLoadMore).toHaveBeenCalledOnce();
  },
};

export const FailedInboxCanBeRetried: Story = {
  args: { readStatus: "unavailable", onRetryInbox: fn() },
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement);
    await userEvent.click(canvas.getByRole("button", { name: "Benachrichtigungen erneut laden" }));
    await expect(args.onRetryInbox).toHaveBeenCalledOnce();
    await expect(canvas.queryByText("Keine Hinweise für diesen Filter.")).not.toBeInTheDocument();
  },
};

function FirstInboxRetry() {
  const [reading, setReading] = useState(false);
  const [countReady, setCountReady] = useState(false);
  return <NotificationsOverview
    data={emptyPlanningShellState}
    currentProfile={null}
    readStatus={reading ? "loading" : "unavailable"}
    count={countReady ? { state: "ready", data: 2 } : { state: "error", data: null }}
    onRetryInbox={() => setReading(true)}
    onRetryCount={() => setCountReady(true)}
    onOpenNotification={() => {}}
    onDismissNotification={() => {}}
  />;
}

export const RetryBeforeFirstInboxPageKeepsFocus: Story = {
  render: () => <FirstInboxRetry />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(canvas.getByRole("button", { name: "Benachrichtigungen erneut laden" }));
    await expect(canvas.getByText("Benachrichtigungen werden geladen.")).toBeInTheDocument();
    const center = canvas.getByRole("region", { name: "Benachrichtigungscenter" });
    await expect(center).toHaveFocus();
    await userEvent.click(canvas.getByRole("button", { name: "Ungelesene Anzahl erneut laden" }));
    await expect(canvas.getByText("2 ungelesen insgesamt")).toBeVisible();
    await expect(center).toHaveFocus();
  },
};

export const PendingRefreshIsNotARetry: Story = {
  args: { readStatus: "stale", data: { ...emptyPlanningShellState, notificationEvents: [event] }, onRetryInbox: fn() },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByText("Inbox item")).toBeVisible();
    await expect(canvas.queryByRole("button", { name: "Benachrichtigungen erneut laden" })).not.toBeInTheDocument();
    await expect(canvas.getByText("Aktualisierung ausstehend.")).toBeInTheDocument();
  },
};

export const OutdatedPageCanRestartTheInbox: Story = {
  args: { readStatus: "stale", pageError: true, data: { ...emptyPlanningShellState, notificationEvents: [event] }, onRetryInbox: fn() },
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement);
    await userEvent.click(canvas.getByRole("button", { name: "Benachrichtigungen erneut laden" }));
    await expect(args.onRetryInbox).toHaveBeenCalledOnce();
  },
};

export const RefreshProtectsAnOlderContinuation: Story = {
  args: { readStatus: "loading", data: { ...emptyPlanningShellState, notificationEvents: [event] }, continuation: "cursor", onLoadMore: fn() },
  play: async ({ canvasElement, args }) => {
    const more = within(canvasElement).getByRole("button", { name: "Weitere Hinweise laden" });
    await expect(more).toHaveAttribute("aria-disabled", "true");
    await userEvent.click(more);
    await expect(args.onLoadMore).not.toHaveBeenCalled();
  },
};

export const ExactCountSurvivesInboxFailure: Story = {
  args: { readStatus: "unavailable", count: { state: "ready", data: 42 }, onRetryInbox: fn() },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByRole("status")).toHaveTextContent("Benachrichtigungen konnten nicht geladen werden.");
    await expect(canvas.getByText("42 ungelesen insgesamt")).toBeVisible();
  },
};

export const TargetedReferenceOpensWithoutLoadedTask: Story = {
  args: { data: { ...emptyPlanningShellState, notificationEvents: [event] }, references: [{ itemId: "off-page-item", title: "Targeted Item", taskType: "deliverable" }], onOpenNotification: fn() },
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByText("Targeted Item")).toBeVisible();
    await userEvent.click(canvas.getByRole("button", { name: /Inbox item/ }));
    await expect(args.onOpenNotification).toHaveBeenCalledWith(event);
  },
};

export const MissingReferencesDoNotHideNotifications: Story = {
  args: { data: { ...emptyPlanningShellState, notificationEvents: [event] }, references: [], referenceCoverage: "unavailable", onOpenNotification: fn() },
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByText("Planungsdetails sind nicht vollständig verfügbar.")).toBeVisible();
    await userEvent.click(canvas.getByRole("button", { name: /Inbox item/ }));
    await expect(args.onOpenNotification).toHaveBeenCalledWith(event);
  },
};

function InteractiveInboxFixture({ startEmpty = false, retry }: { startEmpty?: boolean; retry?: "accepted" | "forbidden" }) {
  const [replacement] = useState(() => Promise.withResolvers<void>());
  const [owner] = useState(() => {
    const actor = { id: "person", name: "Reader", platformRole: "founder" as const, orgRole: "Founder", githubLogin: "" };
    let reads = 0;
    return createPlanningState({ userId: "reader", initialCurrentProfile: actor, initialData: emptyPlanningShellState, adapter: {
      saveTask: async () => ({ task: {} }), readWorkspace: async () => null,
      readNotificationInbox: async () => {
        const version = ++reads;
        if (retry && version === 2) throw Object.assign(new Error("Unavailable"), { status: 503 });
        if (retry === "forbidden" && version > 2) throw Object.assign(new Error("Denied"), { status: 403 });
        if (startEmpty && version > 1) await replacement.promise;
        return {
          events: startEmpty && version === 1 ? [] : [{ ...event, title: version === 1 ? "Before update" : "After update" }],
          coverage: "complete", continuation: null, references: [], referenceCoverage: "complete",
          sourceRevision: `source-${version}`, observedAt: new Date(Date.now() - 1).toISOString(), validUntil: new Date(Date.now() + 60_000).toISOString(),
          readAuthority: { userId: "reader", deadline: Date.now() + 60_000 }, readActor: { profileId: actor.id, platformRole: actor.platformRole },
        };
      },
    } });
  });
  const data = useSyncExternalStore(owner.planning.subscribe, owner.internal.getSnapshot, owner.internal.getSnapshot);
  useEffect(() => { void owner.planning.loadNotificationPage(); return () => owner.internal.dispose(); }, [owner]);
  const inbox = owner.planning.notifications();
  return <>
    <button type="button" onClick={() => { void owner.planning.loadNotificationPage(); }}>Remote update</button>
    {startEmpty && <button type="button" onClick={() => replacement.resolve()}>Finish update</button>}
    <NotificationsOverview data={data} currentProfile={null} hasPage={inbox.hasPage} readStatus={inbox.readStatus} completeness={inbox.completeness}
      onRetryInbox={() => { void owner.planning.loadNotificationPage(); }}
      onOpenNotification={() => {}} onDismissNotification={() => {}} onInteractionChange={active => owner.planning.setNotificationInteraction(active)} />
  </>;
}

export const RetryOfAnEmptyListKeepsFocusWhenAccessEnds: Story = {
  render: () => <InteractiveInboxFixture startEmpty retry="forbidden" />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(await canvas.findByText("Keine Hinweise für diesen Filter.")).toBeVisible();
    await userEvent.click(canvas.getByRole("button", { name: "Remote update" }));
    await userEvent.click(await canvas.findByRole("button", { name: "Benachrichtigungen erneut laden" }));
    await expect(await canvas.findByText("Kein Zugriff auf Benachrichtigungen.")).toBeVisible();
    await expect(canvas.getByRole("region", { name: "Benachrichtigungscenter" })).toHaveFocus();
    await expect(canvas.queryByRole("button", { name: /Erledigt/ })).not.toBeInTheDocument();
  },
};

export const RetryShowsNewInboxRowsWithoutAnotherClick: Story = {
  render: () => <InteractiveInboxFixture retry="accepted" />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(await canvas.findByText("Before update")).toBeVisible();
    await userEvent.click(canvas.getByRole("button", { name: "Remote update" }));
    await userEvent.click(await canvas.findByRole("button", { name: "Benachrichtigungen erneut laden" }));
    await expect(await canvas.findByText("After update")).toBeVisible();
    await expect(canvas.queryByText("Before update")).not.toBeInTheDocument();
    await expect(canvas.getByRole("region", { name: "Benachrichtigungscenter" })).toHaveFocus();
  },
};

export const EmptyInboxRefreshKeepsFilterFocus: Story = {
  render: () => <ApplicationWorkspaceContext>
    <ApplicationWorkspaceContextOutlet />
    <InteractiveInboxFixture startEmpty />
  </ApplicationWorkspaceContext>,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(await canvas.findByText("Keine Hinweise für diesen Filter.")).toBeVisible();
    const filter = await canvas.findByRole("button", { name: /Offen/ });
    filter.focus();
    const top = filter.getBoundingClientRect().top;
    canvas.getByRole("button", { name: "Remote update" }).click();
    await expect(await canvas.findByText(/Benachrichtigungen (werden geladen|wird geprüft)/)).toBeInTheDocument();
    await expect(filter).toHaveFocus();
    await expect(canvas.queryByText("Keine Hinweise für diesen Filter.")).not.toBeInTheDocument();
    canvas.getByRole("button", { name: "Finish update" }).click();
    await expect(await canvas.findByText("After update")).toBeVisible();
    await expect(filter).toHaveFocus();
    await expect(filter.getBoundingClientRect().top).toBe(top);
  },
};
export const FocusedFilterKeepsItsInboxUntilBlur: Story = {
  render: () => <ApplicationWorkspaceContext>
    <ApplicationWorkspaceContextOutlet />
    <InteractiveInboxFixture />
  </ApplicationWorkspaceContext>,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(await canvas.findByText("Before update")).toBeVisible();
    const filter = canvas.getByRole("button", { name: /Erledigt/ });
    const itemTop = canvas.getByText("Before update").getBoundingClientRect().top;
    filter.focus();
    canvas.getByRole("button", { name: "Remote update" }).click();
    await expect(await canvas.findByText("Aktualisierung ausstehend.")).toBeInTheDocument();
    await expect(filter).toHaveFocus();
    await expect(canvas.getByText("Before update").getBoundingClientRect().top).toBe(itemTop);
    const nextFilter = canvas.getByRole("button", { name: /Alle/ });
    nextFilter.focus();
    await expect(nextFilter).toHaveFocus();
    await expect(canvas.getByText("Before update")).toBeVisible();
    canvas.getByRole("button", { name: "Remote update" }).focus();
    await expect(await canvas.findByText("After update")).toBeVisible();
  },
};

function StreamedInboxFixture({ complete = false }: { complete?: boolean }) {
  const [fixture] = useState(() => {
    const now = Date.now(), userId = "notification-entry-user";
    const readAuthority = { userId, deadline: now + 15_000 };
    const session = { user: { id: userId }, userId, revision: "entry-session", expiresAt: Math.ceil((now + 16_000) / 1_000) };
    const initialCurrentProfile = { id: "person", name: "Viewer", githubLogin: "", platformRole: "viewer" as const };
    const read = { id: "notification-entry", readAuthority, session, timeoutAt: now + 10_000 };
    const receipt = { readAuthority, readActor: { profileId: "person", platformRole: "viewer" as const }, sourceRevision: "entry-source",
      observedAt: new Date(now - 1).toISOString(), validUntil: new Date(now + 13_000).toISOString() };
    const owner = createPlanningState({ userId, initialData: emptyPlanningShellState, initialWorkspace: "notifications", initialCurrentProfile,
      initialSession: session, initialNotificationEntry: read, adapter: {
        saveTask: async () => ({ task: {} }), readWorkspace: async () => null,
        readNotificationInbox: async () => { throw new Error("Unexpected duplicate inbox"); },
        readNotificationCount: async () => ({ ...receipt, unreadCount: complete ? 1 : 42 }),
      } });
    return { owner, receipt, read };
  });
  const { owner, receipt, read } = fixture;
  const [inbox, setInbox] = useState(false), [countFailed, setCountFailed] = useState(false);
  const data = useSyncExternalStore(owner.planning.subscribe, owner.internal.getSnapshot, owner.internal.getSnapshot);
  useEffect(() => { owner.internal.watchServerHeaderRead(); return () => owner.internal.dispose(); }, [owner]);
  usePlanningHeaderData({ planningState: owner.planning, enabled: true, notificationsWorkspace: true });
  return <PlanningBusinessStateContext.Provider value={owner.planning}>
    <button type="button" onClick={() => setInbox(true)}>Receive Inbox receipt</button>
    <button type="button" onClick={() => setCountFailed(true)}>Fail Count receipt</button>
    {inbox ? <PlanningServerNotificationReceipt id={read.id} outcome={{ area: "inbox", result: { status: "ready", receipt: {
      ...receipt, events: [event], references: [], referenceCoverage: "unavailable", coverage: "complete", continuation: null,
    } } }} /> : null}
    {countFailed ? <PlanningServerNotificationReceipt id={read.id} outcome={{ area: "count", result: { status: "unavailable" } }} /> : null}
    <NotificationsOverview data={data} currentProfile={null} completeness={complete ? "complete" : "partial"} readStatus={owner.planning.notifications().readStatus}
      count={notificationCountSlot(owner.planning.notificationCount())}
      onRetryCount={() => { void owner.planning.refreshNotificationCount(); }} onOpenNotification={() => {}} onDismissNotification={() => {}} />
  </PlanningBusinessStateContext.Provider>;
}

export const StreamedInboxSurvivesAnIndependentCountFailure: Story = {
  render: () => <StreamedInboxFixture />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByText("Benachrichtigungen werden geladen.")).toBeVisible();
    await userEvent.click(canvas.getByRole("button", { name: "Receive Inbox receipt" }));
    await expect(await canvas.findByText("Inbox item")).toBeVisible();
    await expect(canvas.queryByText("42 ungelesen insgesamt")).not.toBeInTheDocument();
    const itemTop = canvas.getByText("Inbox item").getBoundingClientRect().top;
    await userEvent.click(canvas.getByRole("button", { name: "Fail Count receipt" }));
    const retry = await canvas.findByRole("button", { name: "Ungelesene Anzahl erneut laden" });
    await expect(canvas.getByText("Inbox item").getBoundingClientRect().top).toBe(itemTop);
    await userEvent.click(retry);
    await expect(await canvas.findByText("42 ungelesen insgesamt")).toBeVisible();
    await expect(canvas.getByText("Inbox item").getBoundingClientRect().top).toBe(itemTop);
    await expect(canvas.getByText("Inbox item")).toBeVisible();
  },
};

export const PhoneKeepsInboxStillWhileCountResolves: Story = {
  ...StreamedInboxSurvivesAnIndependentCountFailure,
  globals: { viewport: { value: "phone" } },
  parameters: { viewport: { options: { phone: { name: "Phone", styles: { width: "320px", height: "568px" } } } } },
};

export const CompleteInboxKeepsItsPositionWhenCountsAgree: Story = {
  ...PhoneKeepsInboxStillWhileCountResolves,
  render: () => <StreamedInboxFixture complete />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(canvas.getByRole("button", { name: "Receive Inbox receipt" }));
    const item = await canvas.findByText("Inbox item");
    const top = item.getBoundingClientRect().top;
    await userEvent.click(canvas.getByRole("button", { name: "Fail Count receipt" }));
    await userEvent.click(await canvas.findByRole("button", { name: "Ungelesene Anzahl erneut laden" }));
    await expect(await canvas.findByText("1 ungelesen insgesamt")).toBeVisible();
    await expect(item.getBoundingClientRect().top).toBe(top);
  },
};

function InboxWithRetry() {
  const [failed, setFailed] = useState(true);
  const [events, setEvents] = useState<NotificationEvent[]>([event, { ...event, id: 42, title: "Next notification" }]);
  return <NotificationsOverview
    data={{ ...emptyPlanningShellState, notificationEvents: events }}
    currentProfile={null}
    readStatus={failed ? "unavailable" : "current"}
    completeness="complete"
    onRetryInbox={() => setFailed(false)}
    onOpenNotification={() => {}}
    onDismissNotification={id => setEvents(current => current.map(item => item.id === id ? applyLocalNotificationAction(item, "dismiss") : item))}
  />;
}

export const PhoneRetainsInboxThroughRetryAndDismiss: Story = {
  ...PhoneKeepsInboxStillWhileCountResolves,
  render: () => <InboxWithRetry />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const item = canvas.getByText("Inbox item");
    const firstTop = item.getBoundingClientRect().top;
    await userEvent.click(canvas.getByRole("button", { name: "Benachrichtigungen erneut laden" }));
    await expect(item.getBoundingClientRect().top).toBe(firstTop);
    await userEvent.click(canvas.getAllByRole("button", { name: "Benachrichtigung schließen" })[0]);
    await expect(canvas.getByRole("button", { name: /Next notification/ })).toHaveFocus();
    await userEvent.click(canvas.getByRole("button", { name: "Benachrichtigung schließen" }));
    await expect(canvas.getByRole("heading", { name: "Für mich" })).toHaveFocus();
  },
};

export const AllNotificationsRetainFocusOnDismiss: Story = {
  ...PhoneRetainsInboxThroughRetryAndDismiss,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(canvas.getByRole("button", { name: /Alle/ }));
    const item = canvas.getByRole("button", { name: /Inbox item/ });
    const firstTop = item.getBoundingClientRect().top;
    await userEvent.click(canvas.getAllByRole("button", { name: "Benachrichtigung schließen" })[0]);
    await expect(item).toHaveTextContent("vom Benutzer geschlossen");
    await expect(item).toHaveFocus();
    await expect(item.getBoundingClientRect().top).toBe(firstTop);
  },
};

function PhoneInboxWithLargeCounts() {
  const [countReady, setCountReady] = useState(false);
  const [events] = useState(() => Array.from({ length: 100 }, (_, id) => ({
    ...event, id, title: `Notification ${id}`, status: id < 75 ? "pending" as const : "dismissed" as const,
  })));
  return (
    <ApplicationWorkspaceContext>
      <div className="w-[277px]">
        <ApplicationWorkspaceContextOutlet />
        <NotificationsOverview
          data={{ ...emptyPlanningShellState, notificationEvents: events }}
          currentProfile={{ id: "person", name: "Demo", platformRole: "ceo", orgRole: "CEO", githubLogin: "demo" }}
          count={countReady ? { state: "ready", data: 1284 } : { state: "error", data: null }}
          onRetryCount={() => setCountReady(true)}
          onOpenNotification={() => {}}
          onDismissNotification={() => {}}
        />
      </div>
    </ApplicationWorkspaceContext>
  );
}

export const LargeCountsKeepPhoneLayout: Story = {
  ...PhoneKeepsInboxStillWhileCountResolves,
  render: () => <PhoneInboxWithLargeCounts />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const filters = canvas.getByRole("group", { name: "Persönliche Hinweise filtern" });
    const firstItem = canvas.getByText("Notification 0");
    const firstTop = firstItem.getBoundingClientRect().top;
    await userEvent.click(canvas.getByRole("button", { name: "Ungelesene Anzahl erneut laden" }));
    await expect(canvas.getByText("1284 ungelesen insgesamt")).toBeVisible();
    await expect(firstItem.getBoundingClientRect().top).toBe(firstTop);
    await expect(filters.scrollWidth).toBeLessThanOrEqual(filters.clientWidth);
    const buttons = within(filters).getAllByRole("button");
    await expect(buttons[2].getBoundingClientRect().top).toBe(buttons[0].getBoundingClientRect().top);
    for (const label of ["Offen", "Erledigt", "Alle"]) {
      const text = within(filters).getByText(label);
      await expect(text.scrollWidth).toBeLessThanOrEqual(text.clientWidth);
    }
  },
};
