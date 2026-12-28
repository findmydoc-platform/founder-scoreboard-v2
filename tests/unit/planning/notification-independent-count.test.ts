import { expect, test, vi } from "vitest";
import { createPlanningState } from "@/features/planning/model/internal/planning-state-owner";
import { emptyPlanningShellState } from "@/features/planning/model/planning-shell-state";
import { emptyPlanningHeaderData, readyHeaderSlot } from "@/lib/planning-header-data";

const actor = { id: "notification-reader", name: "Reader", platformRole: "founder" as const, orgRole: "Founder", githubLogin: "" };
const item = { id: 1, type: "task.assigned", actorProfileId: "", actorLabel: "System", recipientProfileId: actor.id, entityType: "task", entityId: "not-loaded", title: "Preview stays", body: "", targetPath: "", createdAt: "2026-11-02T09:00:00Z" };
const receipt = () => ({ unreadCount: 42, readAuthority: { userId: "user", deadline: 2_000 }, readActor: { profileId: actor.id, platformRole: actor.platformRole }, sourceRevision: "notifications-one", observedAt: new Date(1_000).toISOString(), validUntil: new Date(3_000).toISOString() });
type Port = { notificationCount(): { readStatus: string; value: number | null }; refreshNotificationCount(): Promise<boolean> };
function deferred<T>() { let resolve!: (x:T) => void; let reject!: (e:Error) => void; const promise = new Promise<T>((yes,no)=>{ resolve=yes; reject=no; }); return {promise,resolve,reject}; }
function setup(readNotificationCount: () => Promise<ReturnType<typeof receipt>>, now = () => 1_000) {
  const owner = createPlanningState({ userId: "user", initialData: emptyPlanningShellState, initialCurrentProfile: actor, adapter: {
    now, saveTask: async () => ({task:{}}), readWorkspace: async () => null,
    readHeader: async () => ({...emptyPlanningHeaderData, notifications:readyHeaderSlot({unreadCount:0,items:[item]})}), readNotificationCount,
  }});
  return {...owner, port: owner.planning as typeof owner.planning & Port};
}

test("a failed count remains unknown without blocking separately loaded preview", async () => {
  const pending=deferred<ReturnType<typeof receipt>>(), {port, internal}=setup(()=>pending.promise);
  try {
    const reading=port.refreshNotificationCount();
    await port.refreshHeader(["notifications"]);
    expect(port.header().data.notifications.data.items).toEqual([item]);
    expect(port.notificationCount()).toMatchObject({readStatus:"loading",value:null});
    pending.reject(new Error("Count unavailable")); expect(await reading).toBe(false);
    expect(port.notificationCount()).toMatchObject({readStatus:"unavailable",value:null});
    expect(port.header().data.notifications.data.items).toEqual([item]);
  } finally { internal.dispose(); }
});

test("exact count retains its original authority deadline and cannot accept a different actor", async () => {
  let now=1_000, value=receipt();const {port,internal}=setup(async()=>value,()=>now);
  try {
    expect(await port.refreshNotificationCount()).toBe(true);expect(port.notificationCount()).toMatchObject({readStatus:"current",value:42});
    now=2_001;expect(port.notificationCount()).toMatchObject({readStatus:"stale",value:null});
    value={...receipt(),readActor:{...receipt().readActor,profileId:"different"},readAuthority:{userId:"user",deadline:4_000}};
    expect(await port.refreshNotificationCount()).toBe(false);expect(port.notificationCount().value).toBeNull();
  } finally { internal.dispose(); }
});

test("a late count response after session end cannot publish a value", async () => {
  const pending=deferred<ReturnType<typeof receipt>>(), {port,internal}=setup(()=>pending.promise);
  const reading=port.refreshNotificationCount();internal.endSession();pending.resolve(receipt());
  expect(await reading).toBe(false);expect(port.notificationCount().value).toBeNull();
});

test("an old-session denial cannot erase a newer accepted count", async () => {
  const old=deferred<ReturnType<typeof receipt>>();let calls=0;
  const {port,internal}=setup(()=>++calls===1?old.promise:Promise.resolve(receipt()));
  try {
    const stale=port.refreshNotificationCount();internal.invalidateNotificationAuthority();
    expect(await port.refreshNotificationCount()).toBe(true);
    old.reject(Object.assign(new Error("Old denial"),{status:403}));expect(await stale).toBe(false);
    expect(port.notificationCount()).toMatchObject({readStatus:"current",value:42});
  } finally {internal.dispose();}
});

test("preview becomes useful while the separately requested count is still pending", async () => {
  const count = deferred<ReturnType<typeof receipt>>();
  const preview = deferred<ReturnType<typeof receipt> & {items: typeof item[]}>();
  const {planning,internal}=createPlanningState({userId:"user",initialData:emptyPlanningShellState,initialCurrentProfile:actor,adapter:{
    now:()=>1_000,saveTask:async()=>({task:{}}),readWorkspace:async()=>null,
    readNotificationCount:()=>count.promise,readNotificationPreview:()=>preview.promise,
  }});
  const port=planning as typeof planning & Port;
  try {
    const countRead=port.refreshNotificationCount(), previewRead=port.refreshHeader(["notifications"]);
    preview.resolve({...receipt(),items:[item]});expect(await previewRead).toBe(true);
    expect(port.header().data.notifications.data.items).toEqual([item]);
    expect(port.notificationCount()).toMatchObject({readStatus:"loading",value:null});
    count.resolve(receipt());expect(await countRead).toBe(true);expect(port.notificationCount().value).toBe(42);
  } finally {internal.dispose();}
});

test("a failed preview refresh retains still-authorized preview content", async () => {
  let calls=0;
  const {planning,internal}=createPlanningState({userId:"user",initialData:emptyPlanningShellState,initialCurrentProfile:actor,adapter:{
    now:()=>1_000,saveTask:async()=>({task:{}}),readWorkspace:async()=>null,
    readNotificationPreview:async()=>{ if (++calls===1) return {...receipt(),items:[item]}; throw Object.assign(new Error("Unavailable"),{status:503}); },
  }});
  try {
    expect(await planning.refreshHeader(["notifications"])).toBe(true);
    expect(await planning.refreshHeader(["notifications"])).toBe(false);
    expect(planning.header().data.notifications).toMatchObject({state:"ready",freshness:"stale",data:{items:[item]}});
  } finally {internal.dispose();}
});

test("the original deadlines expire preview and count without another interaction", async () => {
  vi.useFakeTimers(); vi.setSystemTime(1_000);
  const {planning,internal}=createPlanningState({userId:"user",initialData:emptyPlanningShellState,initialCurrentProfile:actor,adapter:{
    now:()=>Date.now(),saveTask:async()=>({task:{}}),readWorkspace:async()=>null,
    readNotificationCount:async()=>receipt(),readNotificationPreview:async()=>({...receipt(),items:[item]}),
  }});
  const port=planning as typeof planning & Port; const changed=vi.fn(); const unsubscribe=planning.subscribe(changed);
  try {
    await Promise.all([port.refreshNotificationCount(),port.refreshHeader(["notifications"])]);changed.mockClear();
    await vi.advanceTimersByTimeAsync(1_001);
    expect(changed).toHaveBeenCalled();expect(port.notificationCount()).toMatchObject({readStatus:"stale",value:null});
    expect(port.header().data.notifications).toMatchObject({state:"loading",data:{items:[]}});
  } finally {unsubscribe();internal.dispose();vi.useRealTimers();}
});

const inboxEvent = (id:number) => ({...item,id,status:"pending" as const,seenAt:"",dismissedAt:"",resolvedAt:"",resolutionReason:""});
const inboxPage = (id:number, continuation:string|null) => ({...receipt(),events:[inboxEvent(id)],coverage:continuation?"partial" as const:"complete" as const,continuation,references:[],referenceCoverage:"partial" as const});
type InboxPort = { loadNotificationPage(continuation?: string): Promise<boolean>; notifications(): ReturnType<ReturnType<typeof createPlanningState>["planning"]["notifications"]> & {continuation:string|null} };
test("inbox pages append without requiring Planning collection membership", async () => {
  const next=deferred<ReturnType<typeof inboxPage>>(), calls:Array<string|undefined>=[];
  const {planning,internal}=createPlanningState({userId:"user",initialData:emptyPlanningShellState,initialCurrentProfile:actor,adapter:{
    now:()=>1_000,saveTask:async()=>({task:{}}),readWorkspace:async()=>null,
    readNotificationInbox:async (cursor?:string)=>{calls.push(cursor);return cursor?next.promise:inboxPage(1,"cursor");},
  }}); const port=planning as typeof planning & InboxPort;
  try {
    expect(await port.loadNotificationPage()).toBe(true);expect(port.notifications().continuation).toBe("cursor");
    const loading=port.loadNotificationPage("cursor");expect(port.notifications().events.map(x=>x.id)).toEqual([1]);
    next.resolve(inboxPage(2,null));expect(await loading).toBe(true);
    expect(port.notifications().events.map(x=>x.id)).toEqual([1,2]);expect(port.notifications().continuation).toBeNull();expect(calls).toEqual([undefined,"cursor"]);
  } finally {internal.dispose();}
});

test("a late inbox page cannot replace a newer inbox query", async () => {
  const next=deferred<ReturnType<typeof inboxPage>>();let first=0;
  const {planning,internal}=createPlanningState({userId:"user",initialData:emptyPlanningShellState,initialCurrentProfile:actor,adapter:{
    now:()=>1_000,saveTask:async()=>({task:{}}),readWorkspace:async()=>null,
    readNotificationInbox:async (cursor?:string)=>{ if (cursor) return next.promise; first++; return first === 1 ? inboxPage(1, "cursor") : { ...inboxPage(3, null), sourceRevision: "notifications-two" }; },
  }});const port=planning as typeof planning & InboxPort;
  try {
    await port.loadNotificationPage();const old=port.loadNotificationPage("cursor");expect(await port.loadNotificationPage()).toBe(true);
    next.resolve(inboxPage(2,null));expect(await old).toBe(false);expect(port.notifications().events.map(x=>x.id)).toEqual([3]);
  } finally {internal.dispose();}
});

test("a stale cursor retains visible events and requests a fresh first page", async () => {
  const {planning,internal}=createPlanningState({userId:"user",initialData:emptyPlanningShellState,initialCurrentProfile:actor,adapter:{
    now:()=>1_000,saveTask:async()=>({task:{}}),readWorkspace:async()=>null,
    readNotificationInbox:async (cursor?:string)=>{if(cursor) throw Object.assign(new Error("stale"),{status:409});return inboxPage(1,"cursor");},
  }});const port=planning as typeof planning & InboxPort;
  try {
    await port.loadNotificationPage();expect(await port.loadNotificationPage("cursor")).toBe(false);
    expect(port.notifications()).toMatchObject({readStatus:"stale",continuation:null,events:[inboxEvent(1)]});
  } finally {internal.dispose();}
});

test("a page from a different source cannot be appended", async () => {
  const {planning,internal}=createPlanningState({userId:"user",initialData:emptyPlanningShellState,initialCurrentProfile:actor,adapter:{
    now:()=>1_000,saveTask:async()=>({task:{}}),readWorkspace:async()=>null,
    readNotificationInbox:async (cursor?:string)=>cursor?{...inboxPage(2,null),sourceRevision:"different-source"}:inboxPage(1,"cursor"),
  }});const port=planning as typeof planning & InboxPort;
  try {
    await port.loadNotificationPage();expect(await port.loadNotificationPage("cursor")).toBe(false);
    expect(port.notifications()).toMatchObject({readStatus:"stale",continuation:null,events:[inboxEvent(1)]});
  } finally {internal.dispose();}
});

test("a same-source refresh preserves already loaded inbox pages", async () => {
  const {planning,internal}=createPlanningState({userId:"user",initialData:emptyPlanningShellState,initialCurrentProfile:actor,adapter:{
    now:()=>1_000,saveTask:async()=>({task:{}}),readWorkspace:async()=>null,
    readNotificationInbox:async (cursor?:string)=>cursor?inboxPage(2,null):inboxPage(1,"cursor"),
  }});const port=planning as typeof planning & InboxPort;
  try {
    await port.loadNotificationPage();await port.loadNotificationPage("cursor");
    expect(await port.loadNotificationPage()).toBe(true);
    expect(port.notifications().events.map(x=>x.id)).toEqual([1,2]);expect(port.notifications().continuation).toBeNull();
  } finally {internal.dispose();}
});

test("a changed inbox waits until an active interaction finishes", async () => {
  let calls=0;
  const {planning,internal}=createPlanningState({userId:"user",initialData:emptyPlanningShellState,initialCurrentProfile:actor,adapter:{
    now:()=>1_000,saveTask:async()=>({task:{}}),readWorkspace:async()=>null,
    readNotificationInbox:async()=>{calls++;return calls===1?inboxPage(1,null):{...inboxPage(2,null),sourceRevision:"notifications-two"};},
  }});const port=planning as typeof planning & InboxPort & {setNotificationInteraction(active:boolean):void};
  try {
    await port.loadNotificationPage();port.setNotificationInteraction(true);await port.loadNotificationPage();
    expect(port.notifications()).toMatchObject({readStatus:"stale",events:[inboxEvent(1)]});
    port.setNotificationInteraction(false);expect(port.notifications()).toMatchObject({readStatus:"current",events:[inboxEvent(2)]});
  } finally {internal.dispose();}
});

test("retrying an unavailable count does not reload or clear the preview", async () => {
  let countReads=0, previewReads=0;
  const {planning,internal}=createPlanningState({userId:"user",initialData:emptyPlanningShellState,initialCurrentProfile:actor,adapter:{
    now:()=>1_000,saveTask:async()=>({task:{}}),readWorkspace:async()=>null,
    readNotificationPreview:async()=>{previewReads++;return {...receipt(),items:[item]};},
    readNotificationCount:async()=>{if(++countReads===1)throw Object.assign(new Error("Unavailable"),{status:503});return receipt();},
  }});const port=planning as typeof planning & Port;
  try {
    await port.refreshHeader(["notifications"]);expect(await port.refreshNotificationCount()).toBe(false);
    expect(await port.refreshNotificationCount()).toBe(true);expect(port.notificationCount().value).toBe(42);
    expect(port.header().data.notifications.data.items).toEqual([item]);expect(previewReads).toBe(1);expect(countReads).toBe(2);
  } finally {internal.dispose();}
});

test("a deferred inbox cannot return after the session ends", async () => {
  let calls=0;
  const {planning,internal}=createPlanningState({userId:"user",initialData:emptyPlanningShellState,initialCurrentProfile:actor,adapter:{
    now:()=>1_000,saveTask:async()=>({task:{}}),readWorkspace:async()=>null,
    readNotificationInbox:async()=>{calls++;return calls===1?inboxPage(1,null):{...inboxPage(2,null),sourceRevision:"notifications-two"};},
  }});const port=planning as typeof planning & InboxPort & {setNotificationInteraction(active:boolean):void};
  await port.loadNotificationPage();port.setNotificationInteraction(true);await port.loadNotificationPage();internal.endSession();
  port.setNotificationInteraction(false);expect(port.notifications().events).toEqual([]);
});

test("a receipt cannot outlive its original bound session", async () => {
  const {planning,internal}=createPlanningState({userId:"user",initialData:emptyPlanningShellState,initialCurrentProfile:actor,initialSession:{userId:"user",user:{id:"user"},revision:"session-one",expiresAt:2},adapter:{
    now:()=>1_000,saveTask:async()=>({task:{}}),readWorkspace:async()=>null,
    readNotificationCount:async()=>({...receipt(),readAuthority:{userId:"user",deadline:2_500}}),
  }});const port=planning as typeof planning & Port;
  try {expect(await port.refreshNotificationCount()).toBe(false);expect(port.notificationCount().value).toBeNull();} finally {internal.dispose();}
});

test("same-source refresh cannot certify conflicting first-page rows", async () => {
  let reads=0;
  const {planning,internal}=createPlanningState({userId:"user",initialData:emptyPlanningShellState,initialCurrentProfile:actor,adapter:{
    now:()=>1_000,saveTask:async()=>({task:{}}),readWorkspace:async()=>null,
    readNotificationInbox:async()=>++reads===1?inboxPage(1,null):{...inboxPage(1,null),events:[]},
  }});const port=planning as typeof planning & InboxPort;
  try {await port.loadNotificationPage();expect(await port.loadNotificationPage()).toBe(false);expect(port.notifications().readStatus).toBe("unavailable");} finally {internal.dispose();}
});

test("a complete later reference page cannot conceal missing earlier references", async () => {
  const {planning,internal}=createPlanningState({userId:"user",initialData:emptyPlanningShellState,initialCurrentProfile:actor,adapter:{
    now:()=>1_000,saveTask:async()=>({task:{}}),readWorkspace:async()=>null,
    readNotificationInbox:async (cursor?:string)=>cursor?{...inboxPage(2,null),referenceCoverage:"complete" as const}:inboxPage(1,"cursor"),
  }});const port=planning as typeof planning & InboxPort;
  try {await port.loadNotificationPage();await port.loadNotificationPage("cursor");expect(port.notifications().referenceCoverage).toBe("partial");} finally {internal.dispose();}
});

test("an unrelated workspace with an idle notification slot cannot erase the independent preview", async () => {
  const {planning,internal}=createPlanningState({userId:"user",initialData:emptyPlanningShellState,initialCurrentProfile:actor,adapter:{
    now:()=>1_000,saveTask:async()=>({task:{}}),readWorkspace:async()=>({data:emptyPlanningShellState,headerData:emptyPlanningHeaderData}),
    readNotificationPreview:async()=>({...receipt(),items:[item]}),
  }});
  try {expect(await planning.refreshHeader(["notifications"])).toBe(true);await planning.refreshWorkspace("events");expect(planning.header().data.notifications.data.items).toEqual([item]);} finally {internal.dispose();}
});


test("authority changes refresh count without requesting a closed preview", async () => {
  let previewReads=0, countReads=0, inboxReads=0;
  const {planning,internal}=createPlanningState({userId:"user",initialData:emptyPlanningShellState,initialCurrentProfile:actor,adapter:{
    now:()=>1_000,saveTask:async()=>({task:{}}),readWorkspace:async()=>null,
    readNotificationPreview:async()=>{previewReads++;return {...receipt(),items:[item]};},
    readNotificationCount:async()=>{countReads++;return receipt();},
    readNotificationInbox:async()=>{inboxReads++;return inboxPage(1,null);},
  }});
  try {
    await planning.refreshNotificationCount();internal.invalidateNotificationAuthority();
    await vi.waitFor(()=>expect(countReads).toBe(2));
    expect(previewReads).toBe(0);expect(inboxReads).toBe(0);
    planning.setNotificationPreviewActive(true);internal.invalidateNotificationAuthority();
    await vi.waitFor(()=>expect(previewReads).toBe(1));
    expect(planning.header().data.notifications.data.items).toEqual([item]);
  } finally {internal.dispose();}
});

test("a closed preview is invalidated but not reloaded after a notification action", async () => {
  let previewReads=0, countReads=0;
  const {planning,internal}=createPlanningState({userId:"user",initialData:emptyPlanningShellState,initialCurrentProfile:actor,adapter:{
    now:()=>1_000,saveTask:async()=>({task:{}}),readWorkspace:async()=>null,
    readNotificationPreview:async()=>{previewReads++;return {...receipt(),items:[item]};},
    readNotificationCount:async()=>{countReads++;return receipt();},
    updateNotification:async()=>({action:"seen" as const,status:"pending" as const}),
  }});
  try {
    await planning.refreshHeader(["notifications"]);await planning.refreshNotificationCount();
    expect((await planning.updateNotificationStatus(1,"seen")).ok).toBe(true);
    await vi.waitFor(()=>expect(countReads).toBe(2));
    expect(previewReads).toBe(1);expect(planning.header().slots.notifications.readStatus).toBe("stale");
    planning.setNotificationPreviewActive(true);await planning.refreshHeader(["notifications"]);
    expect(previewReads).toBe(2);
  } finally {internal.dispose();}
});

function notificationReader(updateNotification: NonNullable<Parameters<typeof createPlanningState>[0]["adapter"]["updateNotification"]>) {
  const count = vi.fn(async () => receipt());
  const preview = vi.fn(async () => ({ ...receipt(), items: [item] }));
  const inbox = vi.fn(async (cursor?: string): Promise<import("@/features/planning/model/planning-notifications-state").NotificationInboxReceipt> => cursor ? inboxPage(2, null) : inboxPage(1, "cursor"));
  const owner = createPlanningState({ userId: "user", initialData: emptyPlanningShellState, initialCurrentProfile: actor, adapter: {
    now: () => Date.now(), saveTask: async () => ({ task: {} }), readWorkspace: async () => null,
    readNotificationCount: count, readNotificationPreview: preview, readNotificationInbox: inbox, updateNotification,
  } });
  const { planning } = owner;
  planning.setNotificationPreviewActive(true);
  planning.setNotificationInboxActive(true);
  async function load() {
    await Promise.all([planning.refreshNotificationCount(), planning.refreshHeader(["notifications"]), planning.refreshNotifications()]);
  }
  return { ...owner, count, preview, inbox, load };
}

test("a rejected action restores its own preview, exact count and continuation without refetching", async () => {
  vi.useFakeTimers({ now: 1_000 });
  const write = deferred<{ action: "dismiss"; status: "dismissed" }>();
  const { planning, internal, load, preview, count, inbox } = notificationReader(() => write.promise);
  try {
    await load();
    const saving = planning.updateNotificationStatus(1, "dismiss");
    expect(planning.header().data.notifications.data.items).toEqual([]);
    expect(planning.notificationCount().value).toBeNull();
    write.reject(Object.assign(new Error("Rejected"), { status: 422 }));
    expect(await saving).toMatchObject({ phase: "rejected" });
    expect(planning.header().data.notifications.data.items).toEqual([item]);
    expect(planning.notificationCount()).toEqual({ value: 42, readStatus: "current" });
    expect(planning.notifications()).toMatchObject({ readStatus: "current", continuation: "cursor", events: [inboxEvent(1)] });
    await vi.advanceTimersByTimeAsync(501);
    for (const read of [preview, count, inbox]) expect(read).toHaveBeenCalledTimes(1);
  } finally { internal.dispose(); vi.useRealTimers(); }
});

test("seen survives its acknowledgement and a rejected neighbor, then refreshes each active scope once", async () => {
  vi.useFakeTimers({ now: 1_000 });
  const rejected = deferred<{ action: "dismiss"; status: "dismissed" }>();
  const { planning, internal, load, preview, count, inbox } = notificationReader(async id =>
    id === 1 ? { action: "seen", status: "pending" } : rejected.promise);
  try {
    await load();
    await planning.loadNotificationPage("cursor");
    const dismiss = planning.updateNotificationStatus(2, "dismiss");
    await planning.updateNotificationStatus(1, "seen");
    expect(planning.notifications().events[0].seenAt).toBeTruthy();
    expect(planning.header().data.notifications.data.items).toEqual([]);
    preview.mockResolvedValue({ ...receipt(), items: [], sourceRevision: "new" });
    count.mockResolvedValue({ ...receipt(), unreadCount: 41, sourceRevision: "new" });
    inbox.mockResolvedValue({ ...inboxPage(1, "new-cursor"), sourceRevision: "new", events: [{...inboxEvent(1), seenAt: new Date().toISOString()}] });
    planning.setNotificationInteraction(true);
    rejected.reject(Object.assign(new Error("Rejected"), { status: 422 }));
    await dismiss;
    expect(planning.notifications().events[1]).toEqual(inboxEvent(2));
    await vi.advanceTimersByTimeAsync(499);
    expect(preview).toHaveBeenCalledTimes(1);
    expect(count).toHaveBeenCalledTimes(1);
    expect(inbox).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(1);
    expect(preview).toHaveBeenCalledTimes(2);
    expect(count).toHaveBeenCalledTimes(2);
    expect(inbox).toHaveBeenCalledTimes(3);
    expect(planning.notifications().events.map(event => event.id)).toEqual([1, 2]);
    expect(planning.notifications().continuation).toBeNull();
    planning.setNotificationInteraction(false);
    expect(planning.notifications()).toMatchObject({ readStatus: "current", continuation: "new-cursor" });
    expect(planning.notificationCount().value).toBe(41);
  } finally { internal.dispose(); vi.useRealTimers(); }
});

test("a write cannot suspend the original preview or inbox expiry even if it is later rejected", async () => {
  vi.useFakeTimers({ now: 1_000 });
  const write = deferred<{ action: "dismiss"; status: "dismissed" }>();
  const { planning, internal, load } = notificationReader(() => write.promise);
  try {
    await load();
    const pending = planning.updateNotificationStatus(2, "dismiss");
    await vi.advanceTimersByTimeAsync(1_001);
    write.reject(Object.assign(new Error("Rejected"), { status: 422 }));
    await pending;
    expect(planning.header().data.notifications.data.items).toEqual([]);
    expect(planning.notifications().events).toEqual([]);
    expect(planning.notificationCount().value).toBeNull();
  } finally { internal.dispose(); vi.useRealTimers(); }
});

test("equivalent updates share a write while a different action for the same event cannot claim its result", async () => {
  const request = deferred<{ action: "dismiss"; status: "dismissed" }>();
  const write = vi.fn(() => request.promise);
  const { planning, internal } = notificationReader(write);
  try {
    const first = planning.updateNotificationStatus(1, "dismiss");
    const duplicate = planning.updateNotificationStatus(1, "dismiss");
    const seen = planning.updateNotificationStatus(1, "seen");
    request.resolve({ action: "dismiss", status: "dismissed" });
    expect(await first).toMatchObject({ ok: true, status: "dismissed" });
    expect(await duplicate).toEqual(await first);
    expect(await seen).toMatchObject({ ok: false, phase: "rejected" });
    expect(write).toHaveBeenCalledTimes(1);
  } finally { internal.dispose(); }
});

test("notification navigation belongs to the most recent attempt in the same authority and session", () => {
  const { planning, internal } = setup(async () => receipt());
  try {
    const first = planning.beginNotificationNavigation();
    const last = planning.beginNotificationNavigation();
    expect(first()).toBe(false);
    expect(last()).toBe(true);
    internal.invalidateNotificationAuthority();
    expect(last()).toBe(false);
    const afterChange = planning.beginNotificationNavigation();
    internal.endSession();
    expect(afterChange()).toBe(false);
  } finally { internal.dispose(); }
});

test("a slower second action keeps automatic reads queued until it settles", async () => {
  vi.useFakeTimers({ now: 1_000 });
  const slow = deferred<{ action: "dismiss"; status: "dismissed" }>();
  const { planning, internal, load, preview, count, inbox } = notificationReader(async id =>
    id === 1 ? { action: "dismiss", status: "dismissed" } : slow.promise);
  try {
    await load();
    await planning.updateNotificationStatus(1, "dismiss");
    await vi.advanceTimersByTimeAsync(200);
    const second = planning.updateNotificationStatus(2, "dismiss");
    await vi.advanceTimersByTimeAsync(350);
    for (const read of [preview, count, inbox]) expect(read).toHaveBeenCalledTimes(1);
    slow.resolve({ action: "dismiss", status: "dismissed" });
    await second;
    planning.setNotificationPreviewActive(false);
    count.mockResolvedValueOnce({ ...receipt(), readAuthority: { userId: "user", deadline: 2_500 } });
    await planning.refreshNotificationCount();
    await vi.advanceTimersByTimeAsync(500);
    expect(preview).toHaveBeenCalledTimes(1);
    expect(count).toHaveBeenCalledTimes(2);
    expect(inbox).toHaveBeenCalledTimes(2);
  } finally { internal.dispose(); vi.useRealTimers(); }
});

test("a denied action supersedes older protected reads and cancels outstanding refreshes", async () => {
  vi.useFakeTimers({ now: 1_000 });
  const { planning, internal, preview, count, inbox, load } = notificationReader(async id => {
    if (id === 2) throw Object.assign(new Error("Forbidden"), { status: 403 });
    return { action: "dismiss", status: "dismissed" };
  });
  const blocked = deferred<void>();
  try {
    await load();
    await planning.updateNotificationStatus(1, "dismiss");
    preview.mockImplementationOnce(async () => { await blocked.promise; return { ...receipt(), items: [item] }; });
    count.mockImplementationOnce(async () => { await blocked.promise; return receipt(); });
    inbox.mockImplementationOnce(async () => { await blocked.promise; return inboxPage(1, "cursor"); });
    const outdated = load();
    expect(await planning.updateNotificationStatus(2, "dismiss")).toMatchObject({ phase: "rejected" });
    blocked.resolve();
    await outdated;
    await vi.advanceTimersByTimeAsync(501);
    expect(planning.header().data.notifications.data.items).toEqual([]);
    expect(planning.notifications()).toMatchObject({ events: [], readStatus: "forbidden", continuation: null });
    expect(planning.notificationCount()).toEqual({ value: null, readStatus: "forbidden" });
    for (const read of [preview, count, inbox]) expect(read).toHaveBeenCalledTimes(2);
  } finally { internal.dispose(); vi.useRealTimers(); }
});

test("after an authority change only a newly authorized preview may unlock its visible actions", async () => {
  vi.useFakeTimers({ now: 1_000 });
  const write = vi.fn(async () => ({ action: "dismiss" as const, status: "dismissed" as const }));
  const { planning, internal, preview, inbox } = notificationReader(write);
  try {
    planning.setNotificationInboxActive(false);
    await planning.refreshHeader(["notifications"]);
    internal.invalidateNotificationAuthority();
    expect(await planning.refreshHeader(["notifications"])).toBe(true);
    expect(preview).toHaveBeenCalledTimes(2);
    expect(inbox).not.toHaveBeenCalled();
    expect((await planning.updateNotificationStatus(99, "dismiss")).ok).toBe(false);
    expect((await planning.updateNotificationStatus(1, "dismiss")).ok).toBe(true);
    expect(write).toHaveBeenCalledTimes(1);
  } finally { internal.dispose(); vi.useRealTimers(); }
});

test("an older continuation cannot displace a pending first page or its deferred replacement", async () => {
  vi.useFakeTimers({ now: 1_000 });
  const { planning, internal, inbox } = notificationReader(async () => ({ action: "seen", status: "pending" }));
  const replacement = deferred<ReturnType<typeof inboxPage>>();
  try {
    await planning.refreshNotifications();
    planning.setNotificationInteraction(true);
    inbox.mockImplementationOnce(() => replacement.promise);
    const pending = planning.refreshNotifications();
    expect(await planning.loadNotificationPage("cursor")).toBe(false);
    replacement.resolve({ ...inboxPage(3, "new-cursor"), sourceRevision: "new" });
    expect(await pending).toBe(true);
    expect(planning.notifications().continuation).toBeNull();
    expect(await planning.loadNotificationPage("cursor")).toBe(false);
    planning.setNotificationInteraction(false);
    expect(planning.notifications()).toMatchObject({ readStatus: "current", continuation: "new-cursor", events: [inboxEvent(3)] });
    expect(inbox).toHaveBeenCalledTimes(2);
  } finally { internal.dispose(); vi.useRealTimers(); }
});

test("leaving the page stops the deferred automatic refresh and a return reads the missing scopes once", async () => {
  vi.useFakeTimers({ now: 1_000 });
  const { planning, internal, preview, count, inbox, load } = notificationReader(async () => ({ action: "dismiss", status: "dismissed" }));
  try {
    await load();
    await planning.updateNotificationStatus(1, "dismiss");
    planning.setNotificationHeaderActive(false);
    await vi.advanceTimersByTimeAsync(500);
    for (const read of [preview, count, inbox]) expect(read).toHaveBeenCalledTimes(1);
    planning.setNotificationHeaderActive(true);
    await planning.checkNotificationSource({ preview: true, inbox: true });
    for (const read of [preview, count, inbox]) expect(read).toHaveBeenCalledTimes(2);
  } finally { internal.dispose(); vi.useRealTimers(); }
});

test("matching rows settle during focus when a write changes only the server timestamps", async () => {
  vi.useFakeTimers({ now: 1_000 });
  const { planning, internal, inbox } = notificationReader(async () => ({ action: "dismiss", status: "dismissed" }));
  try {
    inbox.mockResolvedValueOnce(inboxPage(1, null));
    await planning.refreshNotifications();
    planning.setNotificationInteraction(true);
    await planning.updateNotificationStatus(1, "dismiss");
    expect(planning.notifications().completeness).toBe("complete");
    const timestamp = new Date(1_200).toISOString();
    inbox.mockResolvedValueOnce({ ...inboxPage(1, null), sourceRevision: "new", events: [
      { ...inboxEvent(1), status: "dismissed", seenAt: timestamp, dismissedAt: timestamp },
    ] });
    await vi.advanceTimersByTimeAsync(500);
    expect(planning.notifications()).toMatchObject({ readStatus: "current", events: [{ status: "dismissed", seenAt: timestamp }] });
  } finally { internal.dispose(); vi.useRealTimers(); }
});

test("invalidation respects the original receipt expiry and restores an unchanged page continuation", async () => {
  vi.useFakeTimers({ now: 1_000 });
  const { planning, internal, load, preview, inbox } = notificationReader(async () => ({ action: "seen", status: "pending" }));
  try {
    await load();
    planning.setNotificationPreviewActive(false);
    planning.setNotificationInboxActive(false);
    internal.invalidateHeader(["notifications"]);
    expect(planning.notifications().continuation).toBeNull();
    expect(await planning.refreshNotifications()).toBe(true);
    expect(planning.notifications().continuation).toBe("cursor");
    internal.invalidateHeader(["notifications"]);
    await vi.advanceTimersByTimeAsync(1_001);
    expect(preview).toHaveBeenCalledTimes(1);
    expect(inbox).toHaveBeenCalledTimes(2);
    expect(planning.header().data.notifications.data.items).toEqual([]);
    expect(planning.notifications().events).toEqual([]);
  } finally { internal.dispose(); vi.useRealTimers(); }
});

test("a task save cannot interrupt an independent release read or start one request per save", async () => {
  vi.useFakeTimers({ now: 1_000 });
  const pending = deferred<[]>();
  const releases = vi.fn(() => pending.promise);
  const count = vi.fn(async () => receipt());
  const { planning, internal } = createPlanningState({ userId: "user", initialData: emptyPlanningShellState, initialCurrentProfile: actor, adapter: {
    now: () => Date.now(), saveTask: async () => ({ task: {} }), readWorkspace: async () => null,
    readNotificationCount: count, readPlatformReleases: releases,
  } });
  try {
    await planning.refreshNotificationCount();
    const reading = planning.loadPlatformReleases();
    internal.invalidateHeader(["notifications"]);
    await vi.advanceTimersByTimeAsync(150);
    internal.invalidateHeader(["notifications"]);
    pending.resolve([]);
    expect(await reading).toBe(true);
    await vi.advanceTimersByTimeAsync(499);
    expect(count).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(count).toHaveBeenCalledTimes(2);
    expect(releases).toHaveBeenCalledTimes(1);
  } finally { internal.dispose(); vi.useRealTimers(); }
});

test("a confirmed action cancels superseded scoped reads and a new source check cannot reuse an old observation", async () => {
  vi.useFakeTimers({ now: 1_000 });
  const old = deferred<void>();
  const staleSignals: AbortSignal[] = [];
  let revision = "old";
  const current = () => ({ ...receipt(), sourceRevision: revision });
  const delayed = async (signal?: AbortSignal) => {
    if (revision !== "blocked") return;
    if (signal) staleSignals.push(signal);
    await old.promise;
  };
  const observations = vi.fn(async (signal?: AbortSignal) => {
    const source = current();
    await delayed(signal);
    return source;
  });
  const preview = vi.fn(async (signal?: AbortSignal) => { await delayed(signal); return { ...current(), items: revision === "new" ? [] : [item] }; });
  const inbox = vi.fn(async (_cursor?: string, signal?: AbortSignal) => { await delayed(signal); return { ...inboxPage(2, null), ...current() }; });
  const count = vi.fn(async (signal?: AbortSignal) => { await delayed(signal); return current(); });
  const { planning, internal } = createPlanningState({ userId: "user", initialData: emptyPlanningShellState, initialCurrentProfile: actor, adapter: {
    now: () => Date.now(), saveTask: async () => ({ task: {} }), readWorkspace: async () => null,
    readNotificationCount: count, readNotificationInbox: inbox, readNotificationPreview: preview, observeNotificationSource: observations,
    updateNotification: async () => ({ action: "dismiss", status: "dismissed" }),
  } });
  try {
    const demand = { preview: true, inbox: true };
    planning.setNotificationPreviewActive(true);
    planning.setNotificationInboxActive(true);
    await planning.checkNotificationSource(demand);
    revision = "blocked";
    const checking = planning.checkNotificationSource(demand);
    const reads = [planning.refreshNotifications(), planning.refreshNotificationCount(), planning.refreshHeader(["notifications"])];
    revision = "new";
    await planning.updateNotificationStatus(1, "dismiss");
    expect(staleSignals.map(signal => signal.aborted)).toEqual([true, true, true, true]);
    await vi.advanceTimersByTimeAsync(500);
    const verified = planning.checkNotificationSource(demand);
    old.resolve();
    await Promise.all([verified, checking]);
    expect(await Promise.all(reads)).toEqual([false, false, false]);
    expect(observations).toHaveBeenCalledTimes(2);
    for (const read of [preview, count, inbox]) expect(read).toHaveBeenCalledTimes(3);
  } finally { old.resolve(); internal.dispose(); vi.useRealTimers(); }
});

test("a lost response cannot leave an active count spinning or cause a second write", async () => {
  vi.useFakeTimers({ now: 1_000 });
  const write = vi.fn(async () => { throw new Error("Response lost"); });
  const { planning, internal, load, count } = notificationReader(write);
  try {
    await load();
    expect((await planning.updateNotificationStatus(1, "dismiss")).phase).toBe("unconfirmed");
    await vi.advanceTimersByTimeAsync(500);
    expect(planning.notificationCount()).toEqual({ value: 42, readStatus: "current" });
    expect(count).toHaveBeenCalledTimes(2);
    expect(planning.notifications().operations[0].phase).toBe("unconfirmed");
    expect(planning.header().data.notifications.data.items).toEqual([]);
    await planning.updateNotificationStatus(1, "dismiss");
    expect(write).toHaveBeenCalledTimes(1);
  } finally { internal.dispose(); vi.useRealTimers(); }
});

test("an empty inbox stays available during refresh only until the original page expires", async () => {
  vi.useFakeTimers({ now: 1_000 });
  const { planning, internal, inbox } = notificationReader(async () => ({ action: "seen", status: "pending" }));
  const held = deferred<ReturnType<typeof inboxPage>>();
  try {
    expect(planning.notifications().hasPage).toBe(false);
    inbox.mockResolvedValueOnce({ ...inboxPage(1, null), events: [] });
    await planning.refreshNotifications();
    expect(planning.notifications()).toMatchObject({ hasPage: true, events: [], readStatus: "current" });
    inbox.mockReturnValueOnce(held.promise);
    const reading = planning.refreshNotifications();
    expect(planning.notifications()).toMatchObject({ hasPage: true, readStatus: "loading" });
    held.reject(new Error("Unavailable"));
    expect(await reading).toBe(false);
    expect(planning.notifications()).toMatchObject({ hasPage: true, readStatus: "unavailable" });
    await vi.advanceTimersByTimeAsync(1_001);
    expect(planning.notifications().hasPage).toBe(false);
  } finally { internal.dispose(); vi.useRealTimers(); }
});

test("an authority change with a hidden inbox requires a new read on return", async () => {
  vi.useFakeTimers({ now: 1_000 });
  const { planning, internal, inbox } = notificationReader(async () => ({ action: "seen", status: "pending" }));
  try {
    await planning.refreshNotifications();
    planning.setNotificationInboxActive(false);
    internal.invalidateNotificationAuthority();
    expect(planning.notifications().hasPage).toBe(false);
    expect(planning.notifications().events).toEqual([]);
    expect(inbox).toHaveBeenCalledTimes(1);
    inbox.mockResolvedValueOnce(inboxPage(3, null));
    planning.setNotificationInboxActive(true);
    await planning.checkNotificationSource({ preview: false, inbox: true });
    expect(planning.notifications().events).toEqual([inboxEvent(3)]);
    expect(inbox).toHaveBeenCalledTimes(2);
  } finally { internal.dispose(); vi.useRealTimers(); }
});

test("expiry retires the old focused page and reveals its still-authorized replacement", async () => {
  vi.useFakeTimers({ now: 1_000 });
  const { planning, internal, inbox } = notificationReader(async () => ({ action: "seen", status: "pending" }));
  try {
    await planning.refreshNotifications();
    planning.setNotificationInteraction(true);
    inbox.mockResolvedValueOnce({ ...inboxPage(3, null), sourceRevision: "new", readAuthority: { userId: "user", deadline: 2_500 } });
    await planning.refreshNotifications();
    expect(planning.notifications().events).toEqual([inboxEvent(1)]);
    await vi.advanceTimersByTimeAsync(1_001);
    expect(planning.notifications().events).toEqual([inboxEvent(3)]);
    expect(planning.notifications().readStatus).toBe("current");
    await vi.advanceTimersByTimeAsync(500);
    expect(planning.notifications().events).toEqual([]);
    expect(inbox).toHaveBeenCalledTimes(2);
  } finally { internal.dispose(); vi.useRealTimers(); }
});

test.each(["pending", "dismissed", "resolved"] as const)("reopening an already viewed %s row verifies access without reloading unchanged data", async status => {
  vi.useFakeTimers({ now: 1_000 });
  const reply = deferred<{ action: "seen"; status: typeof status }>();
  const write = vi.fn(() => reply.promise);
  const { planning, internal, load, preview, count, inbox } = notificationReader(write);
  const event = { ...inboxEvent(1), status, seenAt: new Date(900).toISOString() };
  try {
    preview.mockResolvedValueOnce({ ...receipt(), items: [] });
    inbox.mockResolvedValueOnce({ ...inboxPage(1, "cursor"), events: [event] });
    await load();
    const seen = planning.updateNotificationStatus(1, "seen");
    expect(write).toHaveBeenCalledWith(1, "seen");
    expect(planning.notificationCount()).toEqual({ value: 42, readStatus: "current" });
    reply.resolve({ action: "seen", status });
    expect(await seen).toMatchObject({ ok: true, phase: "saved" });
    await vi.advanceTimersByTimeAsync(501);
    for (const read of [preview, count, inbox]) expect(read).toHaveBeenCalledTimes(1);
    expect(planning.notifications()).toMatchObject({ events: [event], continuation: "cursor", readStatus: "current" });
  } finally { internal.dispose(); vi.useRealTimers(); }
});

test("reopening a seen event still reconciles a different server status", async () => {
  vi.useFakeTimers({ now: 1_000 });
  const { planning, internal, load, preview, count, inbox } = notificationReader(async () => ({ action: "seen", status: "resolved" }));
  try {
    preview.mockResolvedValueOnce({ ...receipt(), items: [] });
    inbox.mockResolvedValueOnce({ ...inboxPage(1, "cursor"), events: [{ ...inboxEvent(1), seenAt: new Date(900).toISOString() }] });
    await load();
    await planning.updateNotificationStatus(1, "seen");
    expect(planning.notifications()).toMatchObject({ events: [{ status: "resolved" }], readStatus: "stale" });
    expect(planning.notificationCount().value).toBeNull();
    await vi.advanceTimersByTimeAsync(500);
    for (const read of [preview, count, inbox]) expect(read).toHaveBeenCalledTimes(2);
  } finally { internal.dispose(); vi.useRealTimers(); }
});

test("returning between a hidden confirmation and a rejection recovers the first refresh once", async () => {
  vi.useFakeTimers({ now: 1_000 });
  const reply = deferred<{ action: "dismiss"; status: "dismissed" }>();
  const { planning, internal, load, preview, count, inbox } = notificationReader(async id =>
    id === 1 ? { action: "dismiss", status: "dismissed" } : reply.promise);
  try {
    await load();
    const first = planning.updateNotificationStatus(1, "dismiss");
    const second = planning.updateNotificationStatus(2, "dismiss");
    planning.setNotificationHeaderActive(false);
    await first;
    planning.setNotificationHeaderActive(true);
    await planning.checkNotificationSource({ preview: true, inbox: true });
    reply.reject(Object.assign(new Error("Rejected"), { status: 422 }));
    await second;
    await vi.advanceTimersByTimeAsync(499);
    for (const read of [preview, count, inbox]) expect(read).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    for (const read of [preview, count, inbox]) expect(read).toHaveBeenCalledTimes(2);
    expect(planning.notificationCount().readStatus).toBe("current");
  } finally { internal.dispose(); vi.useRealTimers(); }
});

test("checking an unconfirmed action from the preview leaves the closed inbox alone", async () => {
  vi.useFakeTimers({ now: 1_000 });
  const { planning, internal, load, preview, count, inbox } = notificationReader(async () => { throw new Error("Response lost"); });
  try {
    await load();
    planning.setNotificationInboxActive(false);
    await planning.updateNotificationStatus(1, "dismiss");
    await planning.checkNotificationStatus(1);
    await vi.advanceTimersByTimeAsync(500);
    expect(inbox).toHaveBeenCalledTimes(1);
    for (const read of [preview, count]) expect(read).toHaveBeenCalledTimes(2);
  } finally { internal.dispose(); vi.useRealTimers(); }
});

test.each(["preview", "count", "inbox"] as const)("a current %s denial invalidates a delayed seen result and its navigation", async area => {
  vi.useFakeTimers({ now: 1_000 });
  const reply = deferred<{ action: "seen"; status: "pending" }>();
  const { planning, internal, load, preview, count, inbox } = notificationReader(() => reply.promise);
  try {
    await load();
    const isCurrent = planning.beginNotificationNavigation();
    const seen = planning.updateNotificationStatus(1, "seen");
    const denied = Object.assign(new Error("Forbidden"), { status: 403 });
    ({ preview, count, inbox })[area].mockRejectedValueOnce(denied);
    const refresh = { preview: () => planning.refreshHeader(["notifications"]), count: planning.refreshNotificationCount, inbox: planning.refreshNotifications };
    expect(await refresh[area]()).toBe(false);
    expect(isCurrent()).toBe(false);
    reply.resolve({ action: "seen", status: "pending" });
    expect((await seen).ok).toBe(false);
    await vi.advanceTimersByTimeAsync(501);
    expect(planning.header().data.notifications.data.items).toEqual([]);
    expect(planning.notifications()).toMatchObject({ readStatus: "forbidden", events: [], operations: [] });
    expect(planning.notificationCount()).toEqual({ value: null, readStatus: "forbidden" });
    for (const [key, read] of Object.entries({ preview, count, inbox })) expect(read).toHaveBeenCalledTimes(key === area ? 2 : 1);
  } finally { internal.dispose(); vi.useRealTimers(); }
});

test.each([true, false])("expired data is withheld immediately and only visible scopes are restored after quiet (open = %s)", async open => {
  vi.useFakeTimers({ now: 1_000 });
  const { planning, internal, load, preview, count, inbox } = notificationReader(async () => ({ action: "seen", status: "pending" }));
  const renewed = { ...receipt(), sourceRevision: "new", readAuthority: { userId: "user", deadline: 2_900 } };
  try {
    await load();
    planning.setNotificationPreviewActive(open);
    planning.setNotificationInboxActive(open);
    count.mockResolvedValueOnce({ ...renewed, unreadCount: 17 });
    preview.mockResolvedValueOnce({ ...renewed, items: [{ ...item, id: 8 }] });
    inbox.mockResolvedValueOnce({ ...inboxPage(8, null), ...renewed });
    await vi.advanceTimersByTimeAsync(1_499);
    expect(planning.header().data.notifications.data.items).toEqual([]);
    expect(planning.notifications().events).toEqual([]);
    expect(planning.notificationCount().value).toBeNull();
    for (const read of [preview, count, inbox]) expect(read).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(planning.notificationCount().value).toBe(17);
    expect(planning.notifications().events).toEqual(open ? [inboxEvent(8)] : []);
    expect(planning.header().data.notifications.data.items.map(event => event.id)).toEqual(open ? [8] : []);
    for (const read of [preview, inbox]) expect(read).toHaveBeenCalledTimes(open ? 2 : 1);
    expect(count).toHaveBeenCalledTimes(2);
  } finally { internal.dispose(); vi.useRealTimers(); }
});

test("a same-source retry repairs missing first-page references without discarding later rows or extending their authority", async () => {
  vi.useFakeTimers({ now: 1_000 });
  const { planning, internal, inbox } = notificationReader(async () => ({ action: "seen", status: "pending" }));
  const reference = { itemId: item.entityId, title: "Recovered title", taskType: "deliverable" as const };
  try {
    inbox.mockResolvedValueOnce({ ...inboxPage(1, "cursor"), referenceCoverage: "unavailable" });
    inbox.mockResolvedValueOnce({ ...inboxPage(2, null), events: [{...inboxEvent(2), entityType: "platform_release"}], referenceCoverage: "complete" });
    await planning.refreshNotifications();
    await planning.loadNotificationPage("cursor");
    expect(planning.notifications().referenceCoverage).toBe("unavailable");
    inbox.mockResolvedValueOnce({ ...inboxPage(1, "cursor"), referenceCoverage: "complete", references: [reference], readAuthority: { userId: "user", deadline: 2_900 } });
    expect(await planning.refreshNotifications()).toBe(true);
    expect(planning.notifications()).toMatchObject({ references: [reference], referenceCoverage: "complete", events: [{ id: 1 }, { id: 2 }] });
    await vi.advanceTimersByTimeAsync(1_001);
    expect(planning.notifications().references).toEqual([]);
    expect(planning.notifications().events).toEqual([]);
  } finally { internal.dispose(); vi.useRealTimers(); }
});

function revisionReader() {
  const snapshot = (id: number) => ({ ...receipt(), sourceRevision: String(id), unreadCount: id });
  let revision = 1;
  const count = vi.fn(async () => snapshot(revision));
  const preview = vi.fn(async () => ({ ...snapshot(revision), items: [{ ...item, id: revision }] }));
  const inbox = vi.fn(async () => ({ ...inboxPage(revision, null), ...snapshot(revision) }));
  const observe = vi.fn(async () => snapshot(revision));
  const write = deferred<{ action: "dismiss"; status: "dismissed" }>();
  const release = deferred<void>();
  const owner = createPlanningState({ userId: "user", initialData: emptyPlanningShellState, initialCurrentProfile: actor, adapter: {
    now: () => Date.now(), saveTask: async () => ({ task: {} }), readWorkspace: async () => null,
    readNotificationCount: count, readNotificationPreview: preview, readNotificationInbox: inbox, observeNotificationSource: observe,
    updateNotification: () => write.promise, markPlatformReleaseSeen: () => release.promise,
  } });
  const { planning } = owner;
  planning.setNotificationPreviewActive(true);
  planning.setNotificationInboxActive(true);
  const load = () => Promise.all([planning.refreshNotificationCount(), planning.refreshHeader(["notifications"]), planning.refreshNotifications()]);
  const check = () => planning.checkNotificationSource({ preview: true, inbox: true });
  function expectRevision(id: number, reads: number) {
    expect(planning.notificationCount()).toEqual({ value: id, readStatus: "current" });
    expect(planning.header().data.notifications.data.items.map(event => event.id)).toEqual([id]);
    expect(planning.notifications().events.map(event => event.id)).toEqual([id]);
    for (const read of [preview, count, inbox]) expect(read).toHaveBeenCalledTimes(reads);
  }
  return { ...owner, count, preview, inbox, observe, write, release, load, check, expectRevision, snapshot, change: (id: number) => { revision = id; } };
}

test.each(["source first", "content first", "unchanged"] as const)("a return checks in-flight notification reads, %s", async order => {
  vi.useFakeTimers({ now: 1_000 });
  const reader = revisionReader();
  const content = deferred<void>();
  const source = deferred<void>();
  try {
    const { count, preview, inbox, observe, snapshot, change, load, check, expectRevision } = reader;
    count.mockImplementationOnce(async () => { await content.promise; return snapshot(1); });
    preview.mockImplementationOnce(async () => { await content.promise; return { ...snapshot(1), items: [item] }; });
    inbox.mockImplementationOnce(async () => { await content.promise; return { ...inboxPage(1, null), ...snapshot(1) }; });
    const first = load();
    const id = order === "unchanged" ? 1 : 2;
    change(id);
    observe.mockImplementationOnce(async () => { await source.promise; return snapshot(id); });
    const checking = check();
    if (order === "content first") { content.resolve(); await first; }
    source.resolve();
    await vi.advanceTimersByTimeAsync(0);
    content.resolve();
    await Promise.all([first, checking]);
    expectRevision(id, id);
    expect(observe).toHaveBeenCalledTimes(1);
  } finally { content.resolve(); source.resolve(); reader.internal.dispose(); vi.useRealTimers(); }
});

test("a deferred inbox follows the newest verified revision without moving focused rows", async () => {
  vi.useFakeTimers({ now: 1_000 });
  const { planning, internal, load, change, check, expectRevision } = revisionReader();
  try {
    await load();
    planning.setNotificationInteraction(true);
    change(2);
    await check();
    await check();
    change(3);
    await check();
    expect(planning.notifications().events[0].id).toBe(1);
    planning.setNotificationInteraction(false);
    expectRevision(3, 3);
  } finally { internal.dispose(); vi.useRealTimers(); }
});

test("a visibility check during a rejected save still picks up external changes", async () => {
  vi.useFakeTimers({ now: 1_000 });
  const { planning, internal, load, change, check, expectRevision, write, observe } = revisionReader();
  try {
    await load();
    const saving = planning.updateNotificationStatus(1, "dismiss");
    planning.setNotificationHeaderActive(false);
    change(2);
    planning.setNotificationHeaderActive(true);
    await check();
    await check();
    write.reject(Object.assign(new Error("Rejected"), { status: 422 }));
    await saving;
    await vi.advanceTimersByTimeAsync(499);
    expect(observe).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(observe).toHaveBeenCalledTimes(1);
    expectRevision(2, 2);
  } finally { internal.dispose(); vi.useRealTimers(); }
});

test("a late release failure cannot automatically reopen forbidden notification scopes", async () => {
  vi.useFakeTimers({ now: 1_000 });
  const { planning, internal, load, count, preview, inbox, release } = revisionReader();
  try {
    await load();
    const saving = planning.markPlatformReleaseSeen("v1.2.3");
    count.mockRejectedValueOnce(Object.assign(new Error("Forbidden"), { status: 403 }));
    await planning.refreshNotificationCount();
    release.reject(Object.assign(new Error("Unavailable"), { status: 503 }));
    await saving;
    await vi.advanceTimersByTimeAsync(500);
    expect(planning.notificationCount().readStatus).toBe("forbidden");
    expect(planning.notifications()).toMatchObject({ readStatus: "forbidden", events: [] });
    expect(count).toHaveBeenCalledTimes(2);
    for (const read of [preview, inbox]) expect(read).toHaveBeenCalledTimes(1);
  } finally { internal.dispose(); vi.useRealTimers(); }
});

test("only an explicit authority change resumes automatic count refresh after denial", async () => {
  vi.useFakeTimers({ now: 1_000 });
  const { planning, internal, count, preview, inbox, change } = revisionReader();
  try {
    planning.setNotificationPreviewActive(false);
    planning.setNotificationInboxActive(false);
    count.mockRejectedValueOnce(Object.assign(new Error("Forbidden"), { status: 403 }));
    await planning.refreshNotificationCount();
    internal.invalidateHeader(["notifications"]);
    await vi.advanceTimersByTimeAsync(500);
    expect(count).toHaveBeenCalledTimes(1);
    expect(planning.notificationCount().readStatus).toBe("forbidden");
    internal.invalidateNotificationAuthority();
    await planning.refreshNotificationCount();
    expect(planning.notificationCount().value).toBe(1);
    change(2);
    internal.invalidateHeader(["notifications"]);
    expect(planning.notificationCount().value).toBeNull();
    expect(preview).not.toHaveBeenCalled();
    expect(inbox).not.toHaveBeenCalled();
  } finally { internal.dispose(); vi.useRealTimers(); }
});

test("an older streamed entry cannot supersede a revision confirmed on return", async () => {
  vi.useFakeTimers({ now: 1_000 });
  const session = { user: { id: "user" }, userId: "user", revision: "session-1", expiresAt: 2 };
  const newer = { ...receipt(), sourceRevision: "newer", unreadCount: 2 };
  const count = vi.fn(async () => newer);
  const inbox = vi.fn(async () => ({ ...inboxPage(2, null), ...newer }));
  const { planning, internal } = createPlanningState({ userId: "user", initialData: emptyPlanningShellState,
    initialCurrentProfile: actor, initialSession: session, initialWorkspace: "notifications",
    initialNotificationEntry: { id: "entry", session, readAuthority: receipt().readAuthority, timeoutAt: 1_900 },
    adapter: { now: () => Date.now(), saveTask: async () => ({ task: {} }), readWorkspace: async () => null,
      readNotificationCount: count, readNotificationInbox: inbox, observeNotificationSource: async () => newer },
  });
  try {
    planning.setNotificationInboxActive(true);
    await planning.checkNotificationSource({ inbox: true, preview: false });
    expect(planning.acceptNotificationEntry("entry", { area: "inbox", result: { status: "ready", receipt: inboxPage(1, null) } })).toBe(false);
    expect(planning.acceptNotificationEntry("entry", { area: "count", result: { status: "ready", receipt: newer } })).toBe(true);
    await vi.advanceTimersByTimeAsync(0);
    expect(planning.notifications().events.map(event => event.id)).toEqual([2]);
    expect(planning.notificationCount().value).toBe(2);
    expect(inbox).toHaveBeenCalledTimes(1);
    expect(count).not.toHaveBeenCalled();
  } finally { internal.dispose(); vi.useRealTimers(); }
});

test("hiding the tab retires a delayed source check started by the refresh timer", async () => {
  vi.useFakeTimers({ now: 1_000 });
  const { planning, internal, load, change, check, expectRevision, write, observe, snapshot } = revisionReader();
  const old = deferred<ReturnType<typeof receipt>>();
  try {
    await load();
    const saving = planning.updateNotificationStatus(1, "dismiss");
    await check();
    write.reject(Object.assign(new Error("Rejected"), { status: 422 }));
    await saving;
    observe.mockImplementationOnce(() => old.promise);
    await vi.advanceTimersByTimeAsync(500);
    expect(observe).toHaveBeenCalledTimes(1);
    planning.setNotificationHeaderActive(false);
    change(2);
    planning.setNotificationHeaderActive(true);
    const latest = check();
    old.resolve(snapshot(1));
    await latest;
    expectRevision(2, 2);
    expect(observe).toHaveBeenCalledTimes(2);
  } finally { old.resolve(snapshot(1)); internal.dispose(); vi.useRealTimers(); }
});

test("opening a newer preview retires the old count without estimating it from the preview", async () => {
  vi.useFakeTimers({ now: 1_000 });
  const { planning, internal, count, preview, inbox, change } = revisionReader();
  try {
    planning.setNotificationInboxActive(false);
    await planning.refreshNotificationCount();
    await planning.refreshNotifications();
    change(10);
    await planning.refreshHeader(["notifications"]);
    expect(planning.notificationCount()).toEqual({ value: null, readStatus: "stale" });
    expect(planning.notifications().readStatus).toBe("stale");
    await vi.advanceTimersByTimeAsync(499);
    expect(count).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(planning.notificationCount().value).toBe(10);
    expect(count).toHaveBeenCalledTimes(2);
    for (const read of [preview, inbox]) expect(read).toHaveBeenCalledTimes(1);
  } finally { internal.dispose(); vi.useRealTimers(); }
});

test.each(["source", "preview"] as const)("server revision wins over request start order when %s finishes first", async first => {
  vi.useFakeTimers({ now: 1_000 });
  const { planning, internal, count, preview, change, observe, snapshot } = revisionReader();
  const observation = deferred<ReturnType<typeof receipt>>();
  const content = deferred<{ items: typeof item[] } & ReturnType<typeof receipt>>();
  try {
    planning.setNotificationInboxActive(false);
    await planning.refreshNotificationCount();
    observe.mockImplementationOnce(() => observation.promise);
    preview.mockImplementationOnce(() => content.promise);
    const checking = planning.checkNotificationSource({ preview: false, inbox: false });
    const opening = planning.refreshHeader(["notifications"]);
    change(2);
    if (first === "source") { observation.resolve(snapshot(2)); await checking; }
    content.resolve({ ...snapshot(1), items: [item] });
    await opening;
    observation.resolve(snapshot(2));
    await checking;
    await vi.advanceTimersByTimeAsync(500);
    expect(planning.header().data.notifications.data.items.map(event => event.id)).toEqual([2]);
    expect(planning.notificationCount().value).toBe(2);
    expect(count).toHaveBeenCalledTimes(2);
    expect(preview).toHaveBeenCalledTimes(2);
    expect(observe).toHaveBeenCalledTimes(1);
  } finally { observation.resolve(snapshot(2)); content.resolve({ ...snapshot(1), items: [item] }); internal.dispose(); vi.useRealTimers(); }
});

test("a late preview with a newer bigint revision is accepted once and refreshes the old count", async () => {
  vi.useFakeTimers({ now: 1_000 });
  const { planning, internal, count, preview, observe, snapshot } = revisionReader();
  const content = deferred<{ items: typeof item[] } & ReturnType<typeof receipt>>();
  try {
    const before = { ...snapshot(1), sourceRevision: "9007199254740992" };
    const after = { ...snapshot(2), sourceRevision: "9007199254740993" };
    count.mockResolvedValueOnce(before).mockResolvedValue(after);
    observe.mockResolvedValue(before);
    preview.mockImplementationOnce(() => content.promise);
    await planning.refreshNotificationCount();
    const opening = planning.refreshHeader(["notifications"]);
    await planning.checkNotificationSource({ preview: true, inbox: false });
    content.resolve({ ...after, items: [] });
    await opening;
    await vi.advanceTimersByTimeAsync(500);
    expect(preview).toHaveBeenCalledTimes(1);
    expect(planning.header().data.notifications.data.items).toEqual([]);
    expect(planning.notificationCount().value).toBe(2);
  } finally { content.resolve({ ...snapshot(1), items: [item] }); internal.dispose(); vi.useRealTimers(); }
});

test("a consistently outdated count neither replaces the newest revision nor causes a retry loop", async () => {
  vi.useFakeTimers({ now: 1_000 });
  const { planning, internal, count, preview, change, snapshot } = revisionReader();
  try {
    await planning.refreshNotificationCount();
    change(2);
    count.mockResolvedValue(snapshot(1));
    await planning.refreshHeader(["notifications"]);
    await vi.advanceTimersByTimeAsync(999);
    expect(planning.notificationCount()).toEqual({ value: null, readStatus: "unavailable" });
    expect(count).toHaveBeenCalledTimes(2);
    expect(preview).toHaveBeenCalledTimes(1);
  } finally { internal.dispose(); vi.useRealTimers(); }
});

test("an ordinary Planning invalidation does not lower the verified notification revision", async () => {
  vi.useFakeTimers({ now: 1_000 });
  const { planning, internal, load, change, count, preview, inbox } = revisionReader();
  try {
    change(2);
    await load();
    internal.invalidateHeader(["notifications"]);
    change(1);
    await vi.advanceTimersByTimeAsync(500);
    expect(planning.notificationCount()).toEqual({ value: null, readStatus: "unavailable" });
    expect(planning.header().data.notifications.data.items.map(event => event.id)).toEqual([2]);
    expect(planning.notifications().events.map(event => event.id)).toEqual([2]);
    for (const read of [preview, count, inbox]) expect(read).toHaveBeenCalledTimes(2);
  } finally { internal.dispose(); vi.useRealTimers(); }
});
