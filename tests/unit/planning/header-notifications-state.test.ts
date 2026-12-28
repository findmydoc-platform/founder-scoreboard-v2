import { expect, test, vi } from "vitest";
import { createPlanningState } from "@/features/planning/model/internal/planning-state-owner";
import { emptyPlanningShellState } from "@/features/planning/model/planning-shell-state";
import { emptyPlanningHeaderData, readyHeaderSlot } from "@/lib/planning-header-data";

function deferred<T>() { let resolve!: (value: T) => void; let reject!: (error: Error) => void; const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; }); return { promise, resolve, reject }; }
test("a superseded Header response cannot shorten a newer slot's authority or retry a current slot on return", async () => {
  let now = Date.now();
  const userId = "header-user";
  const headerData = { ...emptyPlanningHeaderData, quickLinks: readyHeaderSlot([]) };
  const earlier = deferred<typeof headerData & { readAuthority: { userId: string; deadline: number } }>();
  const readHeader = vi.fn(() => earlier.promise);
  const { planning, internal } = createPlanningState({ userId, initialData: emptyPlanningShellState, adapter: {
    now: () => now, saveTask: async () => ({ task: {} }), readHeader,
    readWorkspace: async () => ({ data: emptyPlanningShellState, headerData, readAuthority: { userId, deadline: now + 5000 } }),
  } });
  try {
    const pending = planning.refreshHeader(["quickLinks"]);
    await planning.refreshWorkspace("tools");
    earlier.resolve({ ...headerData, readAuthority: { userId, deadline: now + 2000 } });
    await pending;
    now += 2000;
    expect(planning.header().slots.quickLinks.readStatus).toBe("current");
    internal.acceptHeaderHydration(headerData);
    expect(readHeader).toHaveBeenCalledTimes(1);
    now += 3000;
    expect(planning.header().slots.quickLinks.readStatus).toBe("not-loaded");
  } finally { internal.dispose(); }
});

test("Header slots retain independent authoritative data and read failures", async () => {
  const { planning } = createPlanningState({ userId: "header-user", initialData: emptyPlanningShellState, initialHeaderData: { ...emptyPlanningHeaderData, quickLinks: readyHeaderSlot([]) }, adapter: {
    saveTask: async () => ({ task: {} }), readWorkspace: async () => null,
    readHeader: async slots => { if (slots.includes("calendarEvents")) throw new Error("Calendar unavailable"); return { ...emptyPlanningHeaderData, notifications: readyHeaderSlot({ unreadCount: 27, items: [] }) }; },
  } });
  await planning.refreshHeader(["notifications"]);
  await planning.refreshHeader(["calendarEvents"]);
  expect(planning.header().slots).toMatchObject({ quickLinks: { readStatus: "current" }, calendarEvents: { readStatus: "unavailable" }, notifications: { readStatus: "current" } });
  expect(planning.header().data.notifications.data.unreadCount).toBe(27);
});

test.each([
  [401, "forbidden"],
  [403, "forbidden"],
  [503, "unavailable"],
  [200, "unavailable"],
] as const)("a late workspace cannot undo a more recent Header failure (%s) or block a new retry", async (status, expected) => {
  const old = deferred<{ data: typeof emptyPlanningShellState; headerData: typeof emptyPlanningHeaderData }>();
  const link = { id: "handbook", name: "Team handbook", category: "tool" as const, url: "https://example.test/handbook", previewImageUrl: "" };
  const headerData = { ...emptyPlanningHeaderData, quickLinks: readyHeaderSlot([link]), calendarEvents: readyHeaderSlot([]) };
  let retry = false;
  const { planning, internal } = createPlanningState({ userId: "header-user", initialData: emptyPlanningShellState, adapter: {
    saveTask: async () => ({ task: {} }), readWorkspace: () => old.promise,
    readHeader: async () => {
      if (retry) return headerData;
      if (status === 200) return emptyPlanningHeaderData;
      throw Object.assign(new Error("Cannot load links"), { status });
    },
  } });
  try {
    const reading = planning.refreshWorkspace("tools");
    expect(await planning.refreshHeader(["quickLinks"])).toBe(false);
    expect(planning.header().slots.quickLinks.readStatus).toBe(expected);
    old.resolve({ data: emptyPlanningShellState, headerData });
    await reading;
    expect(planning.header().slots.quickLinks.readStatus).toBe(expected);
    expect(planning.header().data.quickLinks).toMatchObject({ state: "error", data: [] });
    expect(planning.header().slots.calendarEvents.readStatus).toBe("current");
    retry = true;
    await planning.refreshHeader(["quickLinks"]);
    expect(planning.header().slots.quickLinks.readStatus).toBe("current");
    expect(planning.header().data.quickLinks.data).toEqual([link]);
  } finally { internal.dispose(); }
});

test("an older workspace Header cannot replace a newer accepted slot", async () => {
  const old = deferred<{ data: typeof emptyPlanningShellState; headerData: typeof emptyPlanningHeaderData }>();
  const { planning } = createPlanningState({ userId: "header-user", initialData: emptyPlanningShellState, adapter: { saveTask: async () => ({ task: {} }), readWorkspace: () => old.promise, readHeader: async () => ({ ...emptyPlanningHeaderData, notifications: readyHeaderSlot({ unreadCount: 7, items: [] }) }) } });
  const reading = planning.refreshWorkspace("planning");
  await planning.refreshHeader(["notifications"]);
  old.resolve({ data: emptyPlanningShellState, headerData: { ...emptyPlanningHeaderData, notifications: readyHeaderSlot({ unreadCount: 1, items: [] }) } });
  await reading;
  expect(planning.header().data.notifications.data.unreadCount).toBe(7);
});

const notification = { id: 1, title: "My notification", status: "pending", seenAt: "", dismissedAt: "", resolvedAt: "", resolutionReason: "", recipientProfileId: "profile", actorProfileId: "", entityId: "task", entityType: "task", type: "task_changed", body: "", createdAt: "2026-10-28T00:00:00Z" } satisfies import("@/lib/types").NotificationEvent;
const notificationData = { ...emptyPlanningShellState, notificationEvents: [notification] };
const notificationHeader = { ...emptyPlanningHeaderData, notifications: readyHeaderSlot({ unreadCount: 57, items: [notification] }) };

test("a returned existing status is authoritative while old notification reads and inferred counters are withheld", async () => {
  const old = deferred<{ data: typeof notificationData; headerData: typeof notificationHeader }>();
  const fresh = deferred<typeof notificationHeader>();
  let reads = 0;
  const { planning } = createPlanningState({ userId: "header-user", initialData: notificationData, initialWorkspace: "notifications", initialHeaderData: notificationHeader, adapter: {
    saveTask: async () => ({ task: {} }), readWorkspace: () => ++reads === 1 ? old.promise : new Promise(() => {}), readHeader: () => fresh.promise,
    updateNotification: async (_id, action) => ({ action, status: "resolved" }),
  } });
  const reading = planning.refreshNotifications();
  await expect(planning.updateNotificationStatus(1, "dismiss")).resolves.toMatchObject({ ok: true, status: "resolved" });
  old.resolve({ data: notificationData, headerData: notificationHeader }); await reading;
  expect(planning.notifications().events[0].status).toBe("resolved");
  expect(planning.header().data.notifications.data.unreadCount).toBe(57);
  expect(planning.header().data.notifications.freshness).toBe("stale");
  fresh.resolve({ ...notificationHeader, notifications: readyHeaderSlot({ unreadCount: 56, items: [] }) });
  await planning.refreshHeader(["notifications"]);
  expect(planning.header().data.notifications.data.unreadCount).toBe(56);
  expect(planning.header().slots.notifications.readStatus).toBe("current");
});

test("a known rejection removes its own optimism without undoing another task confirmation", async () => {
  const failed = deferred<{ action: "dismiss"; status: "dismissed" }>();
  const task = { id: "other", title: "Other task", updatedAt: "r1" } as import("@/lib/types").Task;
  const { planning } = createPlanningState({ userId: "header-user", initialData: { ...notificationData, tasks: [task] }, initialWorkspace: "notifications", initialHeaderData: notificationHeader, adapter: {
    saveTask: async () => ({ task: { ...task, title: "Confirmed task", updatedAt: "r2" } }), readWorkspace: async () => null, updateNotification: () => failed.promise,
  } });
  const saving = planning.updateNotificationStatus(1, "dismiss");
  expect(planning.notifications().events[0].status).toBe("dismissed");
  await planning.saveTask(task, { title: "Confirmed task" });
  failed.reject(Object.assign(new Error("Invalid action"), { status: 422 }));
  await expect(saving).resolves.toMatchObject({ phase: "rejected" });
  expect(planning.notifications().events[0].status).toBe("pending");
  expect(planning.taskDetail("other").task?.title).toBe("Confirmed task");
});

test("an unknown notification result keeps its submitted action and checks without replay or inferred confirmation", async () => {
  let writes = 0;
  const { planning } = createPlanningState({ userId: "header-user", initialData: notificationData, initialWorkspace: "notifications", initialHeaderData: notificationHeader, adapter: {
    saveTask: async () => ({ task: {} }), readWorkspace: async () => ({ data: { ...notificationData, notificationEvents: [{ ...notification, status: "dismissed" }] }, notificationCoverage: { events: "complete", deliveries: "complete" } }),
    readHeader: async () => ({ ...notificationHeader, notifications: readyHeaderSlot({ unreadCount: 56, items: [] }) }),
    updateNotification: async () => { writes++; throw new Error("Connection lost"); },
  } });
  await expect(planning.updateNotificationStatus(1, "dismiss")).resolves.toMatchObject({ phase: "unconfirmed" });
  await planning.checkNotificationStatus(1);
  await planning.updateNotificationStatus(1, "dismiss");
  expect(writes).toBe(1);
  expect(planning.notifications().operations).toMatchObject([{ eventId: 1, action: "dismiss", phase: "unconfirmed", checking: false }]);
});

test.each([null, "replacement"])("session end withholds Header, notification and release results (%s)", async replacement => {
  const read = deferred<typeof notificationHeader>();
  const write = deferred<{ action: "dismiss"; status: "dismissed" }>();
  let session!: (account: string | null) => void;
  const { planning } = createPlanningState({ userId: "header-user", initialData: notificationData, initialHeaderData: notificationHeader, adapter: { saveTask: async () => ({ task: {} }), readWorkspace: async () => null, subscribeSession: listener => { session = listener; return () => {}; }, readHeader: () => read.promise, updateNotification: () => write.promise } });
  const reading = planning.refreshHeader(["notifications"]), writing = planning.updateNotificationStatus(1, "dismiss");
  session(replacement); read.resolve(notificationHeader); write.resolve({ action: "dismiss", status: "dismissed" }); await Promise.all([reading, writing]);
  expect(planning.header().data.notifications.data.items).toEqual([]);
  expect(planning.notifications().events).toEqual([]);
  expect(planning.notifications().operations).toEqual([]);
  expect(planning.platformReleases().releases).toEqual([]);
});

test("bounded notification reads preserve omitted records and only explicit complete empty reads clear membership", async () => {
  let complete = false;
  const { planning } = createPlanningState({ userId: "header-user", initialData: notificationData, initialWorkspace: "notifications", adapter: { saveTask: async () => ({ task: {} }), readWorkspace: async () => ({ data: emptyPlanningShellState, notificationCoverage: { events: complete ? "complete" : "partial", deliveries: "complete" } }) } });
  await planning.refreshNotifications(); expect(planning.notifications().events).toHaveLength(1);
  expect(planning.notifications().completeness).toBe("partial");
  complete = true; await planning.refreshNotifications(); expect(planning.notifications().events).toEqual([]);
  expect(planning.notifications().completeness).toBe("complete");
});

test("release reads coalesce and denied acknowledgement withholds the restricted release projection", async () => {
  const { platformReleaseSeed } = await import("@/features/platform-releases/model/platform-release-seed");
  const pending = deferred<typeof platformReleaseSeed>(); let reads = 0;
  const { planning } = createPlanningState({ userId: "header-user", initialData: emptyPlanningShellState, adapter: { saveTask: async () => ({ task: {} }), readWorkspace: async () => null, readPlatformReleases: () => { reads++; return pending.promise; }, markPlatformReleaseSeen: async () => { throw Object.assign(new Error("Forbidden"), { status: 403 }); } } });
  const first = planning.loadPlatformReleases(), second = planning.loadPlatformReleases();
  pending.resolve(platformReleaseSeed); await Promise.all([first, second]);
  expect(reads).toBe(1); expect(planning.platformReleases().releases).toHaveLength(platformReleaseSeed.length);
  await planning.markPlatformReleaseSeen(platformReleaseSeed[0].version);
  expect(planning.platformReleases().releases).toEqual([]);
  expect(planning.platformReleases().readStatus).toBe("forbidden");
});

test("confirmed release acknowledgement refreshes the shared sidebar and exact Header projection once", async () => {
  const { platformReleaseSeed } = await import("@/features/platform-releases/model/platform-release-seed");
  let seenAt = ""; let writes = 0;
  const { planning } = createPlanningState({ userId: "header-user", initialData: emptyPlanningShellState, initialHeaderData: notificationHeader, adapter: {
    saveTask: async () => ({ task: {} }), readWorkspace: async () => null,
    readPlatformReleases: async () => [{ ...platformReleaseSeed[0], seenAt }],
    markPlatformReleaseSeen: async () => { writes++; seenAt = "2026-10-28T01:00:00Z"; },
    readHeader: async () => ({ ...notificationHeader, notifications: readyHeaderSlot({ unreadCount: 56, items: [] }) }),
  } });
  await planning.loadPlatformReleases(); await planning.markPlatformReleaseSeen(platformReleaseSeed[0].version);
  await Promise.all([planning.loadPlatformReleases(), planning.refreshHeader(["notifications"])]);
  expect(planning.platformReleases().releases[0].seenAt).toBe("2026-10-28T01:00:00Z");
  expect(planning.header().data.notifications.data.unreadCount).toBe(56);
  await planning.markPlatformReleaseSeen(platformReleaseSeed[0].version); expect(writes).toBe(1);
});

test("a lost release acknowledgement remains unconfirmed after matching safe reads and cannot replay on remount", async () => {
  const { platformReleaseSeed } = await import("@/features/platform-releases/model/platform-release-seed");
  let writes = 0;
  const { planning } = createPlanningState({ userId: "header-user", initialData: emptyPlanningShellState, adapter: {
    saveTask: async () => ({ task: {} }), readWorkspace: async () => null,
    readPlatformReleases: async () => [{ ...platformReleaseSeed[0], seenAt: "2026-10-28T01:00:00Z" }],
    markPlatformReleaseSeen: async () => { writes++; throw new Error("Lost response"); },
  } });
  await planning.markPlatformReleaseSeen(platformReleaseSeed[0].version);
  await planning.checkPlatformReleaseSeen(platformReleaseSeed[0].version);
  await planning.markPlatformReleaseSeen(platformReleaseSeed[0].version);
  expect(writes).toBe(1);
  expect(planning.notifications().operations[0]).toMatchObject({ phase: "unconfirmed", releaseVersion: platformReleaseSeed[0].version });
  expect(planning.platformReleases().releases[0].seenAt).toBe("2026-10-28T01:00:00Z");
});

test("an inactive initial owner withholds protected Header hydration", () => {
  const { planning } = createPlanningState({ userId: "", initialData: emptyPlanningShellState, initialHeaderData: notificationHeader, adapter: { saveTask: async () => ({ task: {} }), readWorkspace: async () => null } });
  expect(planning.header().data.notifications.data.items).toEqual([]);
  expect(planning.header().data.notifications.data.unreadCount).toBe(0);
});

test("denied notification reads withhold submitted input without enabling a lost action to replay after access returns", async () => {
  let failure: number | undefined = 403; let writes = 0;
  const { planning } = createPlanningState({ userId: "header-user", initialData: notificationData, initialWorkspace: "notifications", adapter: {
    saveTask: async () => ({ task: {} }),
    readWorkspace: async () => { if (failure) throw Object.assign(new Error("Read failed"), { status: failure }); return { data: notificationData }; },
    updateNotification: async () => { writes++; throw new Error("Lost response"); },
  } });
  await planning.updateNotificationStatus(1, "dismiss");
  await planning.checkNotificationStatus(1); expect(planning.notifications().operations).toEqual([]);
  failure = 503; await planning.checkNotificationStatus(1); expect(planning.notifications().operations).toEqual([]);
  failure = undefined; await planning.checkNotificationStatus(1);
  expect(planning.notifications().operations[0]).toMatchObject({ phase: "unconfirmed", action: "dismiss" });
  await planning.updateNotificationStatus(1, "dismiss"); expect(writes).toBe(1);
});

test.each([false, true])("a task confirmation refreshes only an already loaded notification Header (%s)", async loaded => {
  const header = deferred<typeof notificationHeader>(); let reads = 0;
  const task = { id: "task", title: "Task", updatedAt: "r1" } as import("@/lib/types").Task;
  const { planning } = createPlanningState({ userId: "header-user", initialData: { ...emptyPlanningShellState, tasks: [task] }, initialHeaderData: loaded ? notificationHeader : undefined, adapter: { saveTask: async () => ({ task: { ...task, title: "Saved", updatedAt: "r2" } }), readWorkspace: async () => null, readHeader: () => { reads++; return header.promise; } } });
  await planning.saveTask(task, { title: "Saved" });
  expect(reads).toBe(loaded ? 1 : 0);
  if (loaded) {
    const first = planning.refreshHeader(["notifications"]), second = planning.refreshHeader(["notifications"]);
    expect(reads).toBe(1); header.resolve(notificationHeader); await Promise.all([first, second]);
    expect(planning.header().slots.notifications.readStatus).toBe("current");
  }
});

test("a reserved Notification document accepts the inbox independently without repeating either read on mount", async () => {
  const now = Date.now();
  const readAuthority = { userId: "viewer-user", deadline: now + 7_000 };
  const session = { user: { id: "viewer-user" }, userId: "viewer-user", revision: "session-1", expiresAt: Math.ceil((now + 8_000) / 1_000) };
  const initialCurrentProfile = { id: "profile", name: "Viewer", githubLogin: "", platformRole: "viewer" } as const;
  const receipt = { readAuthority, readActor: { profileId: "profile", platformRole: "viewer" as const }, sourceRevision: "revision-1",
    observedAt: new Date(now - 1).toISOString(), validUntil: new Date(now + 6_000).toISOString() };
  const network: string[] = [];
  const { planning, internal } = createPlanningState({ userId: "viewer-user", initialWorkspace: "notifications", initialData: emptyPlanningShellState, initialCurrentProfile, initialSession: session,
    initialNotificationEntry: { id: "initial-entry", session, readAuthority, timeoutAt: now + 5_000 },
    adapter: { saveTask: async () => ({ task: {} }), readWorkspace: async () => null,
      readNotificationInbox: async () => { network.push("inbox"); throw new Error("unexpected inbox"); },
      readNotificationCount: async () => { network.push("count"); return { ...receipt, unreadCount: 16 }; } },
  });
  const inbox = planning.refreshNotifications(), count = planning.refreshNotificationCount();
  expect(network).toEqual([]);
  expect(planning.notificationCount()).toEqual({ readStatus: "loading", value: null });
  expect(planning.acceptNotificationEntry("initial-entry", { area: "inbox", result: { status: "ready", receipt: {
    ...receipt, events: [notification], references: [], referenceCoverage: "unavailable", coverage: "complete", continuation: null,
  } } })).toBe(true);
  await expect(inbox).resolves.toBe(true);
  expect(planning.notifications().events).toEqual([notification]);
  expect(planning.notificationCount()).toEqual({ readStatus: "loading", value: null });
  expect(planning.acceptNotificationEntry("initial-entry", { area: "count", result: { status: "unavailable" } })).toBe(false);
  await expect(count).resolves.toBe(false);
  expect(planning.notificationCount()).toEqual({ readStatus: "unavailable", value: null });
  await expect(planning.refreshNotificationCount()).resolves.toBe(true);
  expect(network).toEqual(["count"]);
  expect(planning.notificationCount()).toEqual({ readStatus: "current", value: 16 });
  internal.dispose();
});

test("a visible notification revision reads only changed current or missing scopes and does not extend their expiry", async () => {
  const now = Date.now();
  let clock = now;
  const readAuthority = { userId: "viewer-user", deadline: now + 10_000 };
  const readActor = { profileId: "profile", platformRole: "viewer" as const };
  const initialCurrentProfile = { id: "profile", name: "Viewer", githubLogin: "", platformRole: "viewer" } as const;
  let revision = "revision-1", fail = false;
  const calls: string[] = [];
  const receipt = () => ({ readAuthority, readActor, sourceRevision: revision, observedAt: new Date(clock - 1).toISOString(), validUntil: new Date(clock + 2_000).toISOString() });
  const { planning, internal } = createPlanningState({ userId: "viewer-user", initialData: emptyPlanningShellState, initialCurrentProfile, adapter: {
    now: () => clock, saveTask: async () => ({ task: {} }), readWorkspace: async () => null,
    readNotificationCount: async () => { calls.push("count"); return { ...receipt(), unreadCount: 16 }; },
    readNotificationInbox: async () => { calls.push("inbox"); return { ...receipt(), events: [notification], references: [], referenceCoverage: "unavailable", coverage: "complete", continuation: null }; },
    observeNotificationSource: async () => {
      calls.push("revision");
      if (fail) throw new Error("temporarily unavailable");
      return { readAuthority, readActor, sourceRevision: revision };
    },
  } });
  await planning.checkNotificationSource({ inbox: true, preview: false });
  expect(calls).toEqual(["count", "inbox"]);
  calls.length = 0;
  await planning.checkNotificationSource({ inbox: true, preview: false });
  expect(calls).toEqual(["revision"]);
  fail = true;
  calls.length = 0;
  await planning.checkNotificationSource({ inbox: true, preview: false });
  expect(calls).toEqual(["revision"]);
  expect(planning.notificationCount().value).toBe(16);
  fail = false;
  revision = "revision-2";
  calls.length = 0;
  await planning.checkNotificationSource({ inbox: false, preview: false });
  expect(calls).toEqual(["revision", "count"]);
  expect(planning.notifications().readStatus).toBe("stale");
  internal.acceptHydration(emptyPlanningShellState, "viewer-user", "notifications");
  expect(calls).toEqual(["revision", "count"]);
  clock += 2_001;
  calls.length = 0;
  await planning.checkNotificationSource({ inbox: false, preview: false });
  expect(calls).toEqual(["count"]);
  internal.dispose();
});

test("a Planning invalidation refreshes count without reading the unopened preview or hidden inbox", async () => {
  const now = Date.now();
  const readAuthority = { userId: "viewer-user", deadline: now + 7_000 };
  const readActor = { profileId: "profile", platformRole: "viewer" as const };
  const initialCurrentProfile = { id: "profile", name: "Viewer", githubLogin: "", platformRole: "viewer" } as const;
  const receipt = { readAuthority, readActor, sourceRevision: "revision-1", observedAt: new Date(now - 1).toISOString(), validUntil: new Date(now + 6_000).toISOString() };
  const reads: string[] = [];
  const { planning, internal } = createPlanningState({ userId: "viewer-user", initialData: emptyPlanningShellState, initialCurrentProfile,
    adapter: { saveTask: async () => ({ task: {} }), readWorkspace: async () => null,
      readNotificationInbox: async () => { reads.push("inbox"); return { ...receipt, events: [notification], references: [], referenceCoverage: "unavailable", coverage: "complete", continuation: null }; },
      readNotificationPreview: async () => { reads.push("preview"); return { ...receipt, items: [] }; },
      readNotificationCount: async () => { reads.push("count"); return { ...receipt, unreadCount: 16 }; } },
  });
  await planning.refreshNotifications();
  await planning.refreshNotificationCount();
  reads.length = 0;
  vi.useFakeTimers();
  try {
    internal.invalidateHeader(["notifications"]);
    expect(planning.notifications().readStatus).toBe("stale");
    expect(reads).toEqual([]);
    await vi.advanceTimersByTimeAsync(500);
    expect(reads).toEqual(["count"]);
    expect(planning.notificationCount().value).toBe(16);
  } finally { vi.useRealTimers(); internal.dispose(); }
});

test("an early exact server count does not wait for inbox, and session replacement rejects the old inbox result", async () => {
  const now = Date.now();
  const userId = "viewer-user";
  const readAuthority = { userId, deadline: now + 7_000 };
  const session = { user: { id: userId }, userId, revision: "session-1", expiresAt: Math.ceil((now + 8_000) / 1_000) };
  const initialCurrentProfile = { id: "profile", name: "Viewer", githubLogin: "", platformRole: "viewer" } as const;
  const receipt = { readAuthority, readActor: { profileId: "profile", platformRole: "viewer" as const }, sourceRevision: "revision-1",
    observedAt: new Date(now - 1).toISOString(), validUntil: new Date(now + 6_000).toISOString() };
  const { planning, internal } = createPlanningState({ userId, initialWorkspace: "notifications", initialData: emptyPlanningShellState, initialCurrentProfile, initialSession: session,
    initialNotificationEntry: { id: "initial-entry", session, readAuthority, timeoutAt: now + 5_000 },
    adapter: { saveTask: async () => ({ task: {} }), readWorkspace: async () => null },
  });
  expect(planning.acceptNotificationEntry("initial-entry", { area: "count", result: { status: "ready", receipt: { ...receipt, unreadCount: 16 } } })).toBe(true);
  expect(planning.notificationCount()).toEqual({ readStatus: "current", value: 16 });
  expect(planning.notifications().readStatus).toBe("loading");
  internal.bindSession({ ...session, revision: "session-2" });
  expect(planning.acceptNotificationEntry("initial-entry", { area: "inbox", result: { status: "forbidden" } })).toBe(false);
  expect(planning.notifications().readStatus).toBe("not-loaded");
  expect(planning.notificationCount().value).toBeNull();
  internal.dispose();
});

test("a late release list cannot restore content after a denied acknowledgement", async () => {
  const { platformReleaseSeed } = await import("@/features/platform-releases/model/platform-release-seed");
  const pending = deferred<typeof platformReleaseSeed>();
  const { planning, internal } = createPlanningState({ userId: "header-user", initialData: emptyPlanningShellState, adapter: {
    saveTask: async () => ({ task: {} }), readWorkspace: async () => null,
    readPlatformReleases: () => pending.promise,
    markPlatformReleaseSeen: async () => { throw Object.assign(new Error("Forbidden"), { status: 403 }); },
  } });
  try {
    const first = planning.loadPlatformReleases();
    await planning.markPlatformReleaseSeen(platformReleaseSeed[0].version);
    pending.resolve(platformReleaseSeed);
    expect(await first).toBe(false);
    expect(planning.platformReleases()).toEqual({ releases: [], readStatus: "forbidden" });
  } finally { internal.dispose(); }
});

test("a late acknowledgement of an earlier release cannot reopen the sidebar after access was denied", async () => {
  const { platformReleaseSeed } = await import("@/features/platform-releases/model/platform-release-seed");
  const first = deferred<void>();
  const read = vi.fn(async () => platformReleaseSeed);
  const { planning, internal } = createPlanningState({ userId: "header-user", initialData: emptyPlanningShellState, adapter: {
    saveTask: async () => ({ task: {} }), readWorkspace: async () => null, readPlatformReleases: read,
    markPlatformReleaseSeen: async version => {
      if (version === "v1.0.0") return first.promise;
      throw Object.assign(new Error("Forbidden"), { status: 403 });
    },
  } });
  vi.useFakeTimers();
  try {
    await planning.loadPlatformReleases();
    const pending = planning.markPlatformReleaseSeen("v1.0.0");
    await planning.markPlatformReleaseSeen("v1.0.1");
    first.resolve();
    await pending;
    await vi.advanceTimersByTimeAsync(500);
    expect(planning.platformReleases()).toEqual({ releases: [], readStatus: "forbidden" });
    expect(read).toHaveBeenCalledOnce();
    await expect(planning.loadPlatformReleases()).resolves.toBe(true);
    expect(planning.platformReleases().readStatus).toBe("current");
  } finally { internal.dispose(); vi.useRealTimers(); }
});

test.each([true, false])("a confirmed detail stays seen when the sidebar first loads (notification access %s)", async notificationAccess => {
  const { platformReleaseSeed } = await import("@/features/platform-releases/model/platform-release-seed");
  const release = { ...platformReleaseSeed[0], notificationId: 7, seenAt: null };
  const first = deferred<typeof release[]>();
  const read = vi.fn(async () => [release]).mockImplementationOnce(() => first.promise);
  const mark = vi.fn(async () => undefined);
  const { planning, internal } = createPlanningState({ userId: "header-user", initialData: emptyPlanningShellState, adapter: {
    saveTask: async () => ({ task: {} }), readWorkspace: async () => null, readPlatformReleases: read,
    markPlatformReleaseSeen: mark,
    readNotificationCount: async () => { throw Object.assign(new Error("Forbidden"), { status: 403 }); },
  } });
  try {
    if (!notificationAccess) await planning.refreshNotificationCount();
    const pending = planning.loadPlatformReleases();
    await planning.markPlatformReleaseSeen(release.version, release.notificationId);
    await planning.loadPlatformReleases();
    first.resolve([release]);
    await expect(pending).resolves.toBe(false);
    expect(planning.platformReleases().releases[0].seenAt).toBeTruthy();
    await planning.markPlatformReleaseSeen(release.version, release.notificationId);
    expect(mark).toHaveBeenCalledOnce();
  } finally { internal.dispose(); }
});

test("dismissing a regular notification keeps the current release list", async () => {
  const { platformReleaseSeed } = await import("@/features/platform-releases/model/platform-release-seed");
  let reads = 0;
  const { planning, internal } = createPlanningState({ userId: "header-user", initialData: notificationData, adapter: {
    saveTask: async () => ({ task: {} }), readWorkspace: async () => null,
    readPlatformReleases: async () => { reads++; return [{ ...platformReleaseSeed[0], notificationId: 99 }]; },
    updateNotification: async () => ({ action: "dismiss", status: "dismissed" }),
  } });
  vi.useFakeTimers();
  try {
    await planning.loadPlatformReleases();
    await planning.updateNotificationStatus(1, "dismiss");
    await vi.advanceTimersByTimeAsync(500);
    expect(planning.platformReleases().readStatus).toBe("current");
    expect(reads).toBe(1);
    await planning.updateNotificationStatus(99, "dismiss");
    expect(planning.platformReleases().readStatus).toBe("stale");
    await vi.advanceTimersByTimeAsync(500);
    expect(reads).toBe(2);
  } finally { internal.dispose(); vi.useRealTimers(); }
});

test("checking a lost ordinary dismissal does not refetch the independent release list", async () => {
  const { planning, internal } = createPlanningState({ userId: "header-user", initialData: notificationData, adapter: {
    saveTask: async () => ({ task: {} }), readWorkspace: async () => null,
    readPlatformReleases: async () => { reads++; return []; },
    updateNotification: async () => { throw new Error("Response lost"); },
  } });
  let reads = 0;
  try {
    await planning.loadPlatformReleases();
    await planning.updateNotificationStatus(1, "dismiss");
    expect(await planning.checkNotificationStatus(1)).toBe(true);
    expect(reads).toBe(1);
  } finally { internal.dispose(); }
});

test("a stale release acknowledgement refreshes once on visibility restoration", async () => {
  let reads = 0;
  const { planning, internal } = createPlanningState({ userId: "header-user", initialData: notificationData, adapter: {
    saveTask: async () => ({ task: {} }), readWorkspace: async () => null,
    readPlatformReleases: async () => { reads++; return []; },
    markPlatformReleaseSeen: async () => undefined,
  } });
  try {
    await planning.loadPlatformReleases();
    planning.setNotificationHeaderActive(false);
    await planning.markPlatformReleaseSeen("v1.0.0");
    expect(reads).toBe(1);
    planning.setNotificationHeaderActive(true);
    await planning.checkNotificationSource({ preview: false, inbox: false });
    expect(planning.platformReleases().readStatus).toBe("current");
    expect(reads).toBe(2);
  } finally { internal.dispose(); }
});

test.each(["detail", "notification", "dismissal"] as const)("a %s first view keeps the linked release, preview and inbox consistent", async origin => {
  const { platformReleaseSeed } = await import("@/features/platform-releases/model/platform-release-seed");
  const release = { ...platformReleaseSeed[0], notificationId: 5, seenAt: null };
  const entry = { ...notification, id: release.notificationId, entityType: "platform_release", entityId: release.version };
  const response = origin === "dismissal" ? { action: "dismiss", status: "dismissed" } as const : { action: "seen", status: "pending" } as const;
  const reply = deferred<typeof response>();
  const seen = vi.fn(async () => undefined);
  const patch = vi.fn(() => reply.promise);
  const read = vi.fn(async () => [release]);
  const { planning, internal } = createPlanningState({
    userId: "header-user", initialData: { ...notificationData, notificationEvents: [notification, entry] },
    initialHeaderData: { ...notificationHeader, notifications: readyHeaderSlot({ unreadCount: 2, items: [notification, entry] }) },
    adapter: { saveTask: async () => ({ task: {} }), readWorkspace: async () => null,
      readPlatformReleases: read, markPlatformReleaseSeen: seen, updateNotification: patch },
  });
  vi.useFakeTimers();
  try {
    await planning.loadPlatformReleases();
    if (origin === "detail") {
      await planning.markPlatformReleaseSeen(release.version);
      expect(seen).toHaveBeenCalledTimes(1);
      expect(patch).not.toHaveBeenCalled();
    } else {
      const open = planning.updateNotificationStatus(entry.id, response.action);
      const automatic = planning.markPlatformReleaseSeen(release.version);
      reply.resolve(response);
      await Promise.all([open, automatic]);
      await planning.markPlatformReleaseSeen(release.version);
      expect(patch).toHaveBeenCalledTimes(1);
      expect(seen).not.toHaveBeenCalled();
    }
    expect(planning.header().data.notifications.data.items.map(event => event.id)).toEqual([notification.id]);
    expect(planning.notifications().events[1].seenAt).toBeTruthy();
    expect(planning.platformReleases().releases[0].seenAt).toBeTruthy();
    await vi.advanceTimersByTimeAsync(500);
    expect(read).toHaveBeenCalledTimes(2);
    expect(planning.platformReleases().releases[0].seenAt).toBeTruthy();
    const replacement = { ...release, notificationId: entry.id + 1 };
    read.mockResolvedValue([replacement]);
    await planning.loadPlatformReleases();
    expect(planning.platformReleases().releases[0].seenAt).toBeNull();
    await planning.markPlatformReleaseSeen(replacement.version, replacement.notificationId);
    expect(seen).toHaveBeenCalledTimes(origin === "detail" ? 2 : 1);
  } finally { internal.dispose(); vi.useRealTimers(); }
});
