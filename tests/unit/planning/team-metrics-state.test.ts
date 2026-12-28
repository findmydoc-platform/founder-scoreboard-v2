import { expect, test, vi } from "vitest";
import { createPlanningState } from "@/features/planning/model/internal/planning-state-owner";
import { emptyPlanningShellState } from "@/features/planning/model/planning-shell-state";
import type { TeamMetricsModel } from "@/features/team/model/team-read-model";
import type { Profile } from "@/lib/types";

const actor = { id: "ceo", name: "Ada", platformRole: "ceo" as const, githubLogin: "ada", orgRole: "CEO" };
const member: Profile = { ...actor, id: "founder", name: "Bea", platformRole: "founder", orgRole: "Founder" };
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(done => { resolve = done; });
  return { promise, resolve };
}
function fixture(now: number, metrics: () => Promise<{ model: TeamMetricsModel; readAuthority: { userId: string; deadline: number }; currentProfile: typeof actor }>, options?: { deadline?: number; saveTeamProfile?: () => Promise<Partial<Profile> & { id: string }>; source?: (signal?: AbortSignal) => string | Promise<string>; beforePeople?: () => void }) {
  const deadline = options?.deadline ?? now + 120_000;
  const session = { userId: "user", user: { id: "user" }, revision: "revision", expiresAt: (now + 3_600_000) / 1000 };
  let people: Profile[] = [actor, member];
  const state = createPlanningState({ userId: session.userId, initialSession: session, initialCurrentProfile: actor, initialWorkspace: "team", initialData: { ...emptyPlanningShellState, profiles: people }, adapter: {
    now: () => Date.now(), saveTask: async task => ({ task }),
    readWorkspace: async () => {
      options?.beforePeople?.();
      return { data: { ...emptyPlanningShellState, profiles: people }, coverage: { profiles: "complete", tasks: "partial" }, scopeRevision: "source-1", currentProfile: actor, readAuthority: { userId: session.userId, deadline } };
    },
    readTeamMetrics: metrics,
    readPlanningSourceVersion: async request => options?.source?.(request?.signal) || "source-1",
    saveTeamProfile: options?.saveTeamProfile ? async () => {
      const saved = await options.saveTeamProfile!();
      people = people.map(profile => profile.id === saved.id ? { ...profile, ...saved } : profile);
      return saved;
    } : undefined,
  } });
  return { ...state, deadline, session };
}
function validMetrics(now: number, deadline: number) {
  return { model: { revision: "source-1", scopeRevision: "source-1", observedAt: new Date(now).toISOString(), validUntil: null, coverage: "complete" as const, metricsByProfileId: { ceo: { openTasks: 0, highPriorityTasks: 0 }, founder: { openTasks: 3, highPriorityTasks: 1 } } }, readAuthority: { userId: "user", deadline }, currentProfile: actor };
}

test("reusing current Team counts needs no request and an earlier count expiry leaves people current", async () => {
  vi.useFakeTimers();
  const now = Date.now();
  const metrics = vi.fn(async () => validMetrics(now, now + 1000));
  const state = fixture(now, metrics);
  try {
    await state.planning.refreshWorkspace("team");
    await state.planning.loadTeamMetrics();
    expect(await state.planning.loadTeamMetrics()).toBe(true);
    expect(metrics).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1000);
    expect(state.planning.teamMetrics().metricsByProfileId).toEqual({});
    expect(state.planning.team()).toMatchObject({ readStatus: "current", completeness: "complete" });
    await vi.advanceTimersByTimeAsync(119_000);
    expect(state.planning.team().profiles).toEqual([]);
  } finally { state.internal.dispose(); vi.useRealTimers(); }
});

test.each([403, 503])("an expired Team receipt cannot hide the result of a failed %i retry", async status => {
  vi.useFakeTimers();
  const now = Date.now();
  let fail = false;
  const state = fixture(now, async () => validMetrics(now, now + 1000), {
    deadline: now + 1000, beforePeople: () => { if (fail) throw Object.assign(new Error("failure"), { status }); },
  });
  try {
    await state.planning.refreshWorkspace("team");
    await vi.advanceTimersByTimeAsync(1000);
    fail = true;
    expect(await state.planning.refreshWorkspace("team")).toBe(false);
    expect(state.planning.team()).toMatchObject({ readStatus: status === 403 ? "forbidden" : "unavailable", profiles: [] });
  } finally { state.internal.dispose(); vi.useRealTimers(); }
});

test("losing access to Team people retires late counts and source checks", async () => {
  const now = Date.now(), delayed = deferred<ReturnType<typeof validMetrics>>(), source = deferred<string>();
  let revoked = false;
  const state = fixture(now, () => delayed.promise, {
    source: () => source.promise,
    beforePeople: () => { if (revoked) throw Object.assign(new Error("forbidden"), { status: 403 }); },
  });
  const leave = state.planning.activateTeamMetrics();
  try {
    await state.planning.refreshWorkspace("team");
    const pending = state.planning.loadTeamMetrics();
    const check = state.planning.checkTeamMetricsSource();
    revoked = true;
    await state.planning.refreshWorkspace("team");
    delayed.resolve(validMetrics(now, now + 120_000));
    source.resolve("source-2");
    await check;
    expect(await pending).toBe(false);
    expect(state.planning.team().readStatus).toBe("forbidden");
    expect(state.planning.teamMetrics()).toMatchObject({ metricsByProfileId: {}, readStatus: "forbidden" });
  } finally { leave(); state.internal.dispose(); }
});

test("a pending Team observation cannot block a new view or change it after returning", async () => {
  const now = Date.now(), held = deferred<string>();
  const source = vi.fn<(signal?: AbortSignal) => Promise<string>>().mockReturnValueOnce(held.promise).mockResolvedValue("source-1");
  const state = fixture(now, async () => validMetrics(now, now + 120_000), { source });
  try {
    await state.planning.refreshWorkspace("team");
    await state.planning.loadTeamMetrics();
    const leave = state.planning.activateTeamMetrics();
    const first = state.planning.checkTeamMetricsSource();
    leave();
    const leaveAgain = state.planning.activateTeamMetrics();
    const second = state.planning.checkTeamMetricsSource();
    held.resolve("stale");
    await Promise.all([first, second]);
    expect(source).toHaveBeenCalledTimes(2);
    expect(source.mock.calls[0][0]?.aborted).toBe(true);
    expect(state.planning.teamMetrics().readStatus).toBe("current");
    leaveAgain();
  } finally { state.internal.dispose(); }
});

test("Team people stay usable when metrics fail and a later retry succeeds", async () => {
  const now = Date.now(); let attempts = 0;
  const state = fixture(now, async () => { attempts++; if (attempts === 1) throw Object.assign(new Error("unavailable"), { status: 503 }); return validMetrics(now, now + 120_000); });
  try {
    expect(await state.planning.refreshWorkspace("team")).toBe(true);
    expect(state.planning.team().profiles.map(profile => profile.id)).toEqual(["ceo", "founder"]);
    expect(await state.planning.loadTeamMetrics()).toBe(false);
    expect(state.planning.teamMetrics()).toMatchObject({ readStatus: "unavailable", metricsByProfileId: {} });
    expect(state.planning.beginTeamProfileEdit(member).view().phase).toBe("editing");
    expect(await state.planning.loadTeamMetrics()).toBe(true);
    expect(state.planning.teamMetrics()).toMatchObject({ readStatus: "current", metricsByProfileId: { founder: { openTasks: 3, highPriorityTasks: 1 } } });
  } finally { state.internal.dispose(); }
});

test("an earlier metrics response cannot publish after a confirmed Team profile write", async () => {
  const now = Date.now(), held = deferred<ReturnType<typeof validMetrics>>();
  const state = fixture(now, () => held.promise, { saveTeamProfile: async () => ({ id: "founder", orgRole: "Technik" }) });
  try {
    expect(await state.planning.refreshWorkspace("team")).toBe(true);
    const old = state.planning.loadTeamMetrics();
    await Promise.resolve();
    await state.planning.saveTeamProfile("founder", { orgRole: "Technik" });
    held.resolve(validMetrics(now, now + 120_000));
    expect(await old).toBe(false);
    expect(state.planning.teamMetrics().metricsByProfileId).toEqual({});
    expect(state.planning.team().profiles.find(profile => profile.id === "founder")?.orgRole).toBe("Technik");
  } finally { state.internal.dispose(); }
});

test("a changed source ends in-flight count loading even before the old response arrives", async () => {
  const now = Date.now(), held = deferred<ReturnType<typeof validMetrics>>();
  const state = fixture(now, () => held.promise, { source: () => "source-2" });
  const release = state.planning.activateTeamMetrics();
  try {
    await state.planning.refreshWorkspace("team");
    const old = state.planning.loadTeamMetrics();
    expect(state.planning.teamMetrics().readStatus).toBe("loading");
    await state.planning.checkTeamMetricsSource();
    expect(state.planning.teamMetrics().readStatus).toBe("stale");
    held.resolve(validMetrics(now, now + 120_000));
    expect(await old).toBe(false);
    expect(state.planning.teamMetrics()).toMatchObject({ readStatus: "stale", metricsByProfileId: {} });
  } finally { release(); state.internal.dispose(); }
});

test("a source change invalidates the metric receipt and an expired original deadline notifies subscribers", async () => {
  vi.useFakeTimers();
  const now = Date.now(), deadline = now + 1000; let source = "source-1", notifications = 0;
  const state = fixture(now, async () => validMetrics(now, deadline), { deadline, source: () => source });
  const release = state.planning.activateTeamMetrics(), unsubscribe = state.planning.subscribe(() => { notifications++; });
  try {
    expect(await state.planning.refreshWorkspace("team")).toBe(true);
    expect(await state.planning.loadTeamMetrics()).toBe(true);
    source = "source-2";
    await state.planning.checkTeamMetricsSource();
    expect(state.planning.teamMetrics().metricsByProfileId).toEqual({});
    expect(state.planning.team().readStatus).toBe("stale");
    source = "source-1";
    expect(await state.planning.refreshWorkspace("team")).toBe(true);
    expect(await state.planning.loadTeamMetrics()).toBe(true);
    const before = notifications;
    await vi.advanceTimersByTimeAsync(1000);
    expect(state.planning.teamMetrics().readStatus).toBe("stale");
    expect(notifications).toBeGreaterThan(before);
  } finally { unsubscribe(); release(); state.internal.dispose(); vi.useRealTimers(); }
});

test("a forbidden metrics response immediately hides Team people and metrics", async () => {
  const now = Date.now();
  const state = fixture(now, async () => { throw Object.assign(new Error("forbidden"), { status: 403 }); });
  try {
    expect(await state.planning.refreshWorkspace("team")).toBe(true);
    expect(await state.planning.loadTeamMetrics()).toBe(false);
    expect(state.planning.team()).toMatchObject({ readStatus: "forbidden", profiles: [] });
    expect(state.planning.teamMetrics()).toMatchObject({ readStatus: "forbidden", metricsByProfileId: {} });
  } finally { state.internal.dispose(); }
});

test("a Team read started during initial session binding publishes only for its bound session", async () => {
  const now = Date.now(), deadline = now + 60_000;
  const session = { userId: "user", user: { id: "user" }, revision: "revision", expiresAt: (now + 3_600_000) / 1000 };
  const held = deferred<{ data: typeof emptyPlanningShellState; coverage: { profiles: "complete"; tasks: "partial" }; scopeRevision: string; currentProfile: typeof actor; readAuthority: { userId: string; deadline: number }; sessionRevision: string }>();
  const state = createPlanningState({ userId: session.userId, initialCurrentProfile: actor, initialWorkspace: "team", initialData: emptyPlanningShellState, adapter: {
    saveTask: async task => ({ task }), readWorkspace: () => held.promise,
  } });
  try {
    const read = state.planning.refreshWorkspace("team");
    state.internal.bindSession(session);
    held.resolve({ data: { ...emptyPlanningShellState, profiles: [actor as Profile, member] }, coverage: { profiles: "complete", tasks: "partial" }, scopeRevision: "source-1", currentProfile: actor, readAuthority: { userId: session.userId, deadline }, sessionRevision: session.revision });
    expect(await read).toBe(true);
    expect(state.planning.team()).toMatchObject({ readStatus: "current", completeness: "complete", profiles: [{ id: "ceo" }, { id: "founder" }] });
  } finally { state.internal.dispose(); }
});

test("a Team response from a different initial session revision is not published", async () => {
  const now = Date.now();
  const session = { userId: "user", user: { id: "user" }, revision: "current-revision", expiresAt: (now + 3_600_000) / 1000 };
  const held = deferred<{ data: typeof emptyPlanningShellState; coverage: { profiles: "complete"; tasks: "partial" }; scopeRevision: string; currentProfile: typeof actor; readAuthority: { userId: string; deadline: number }; sessionRevision: string }>();
  const state = createPlanningState({ userId: session.userId, initialCurrentProfile: actor, initialWorkspace: "team", initialData: emptyPlanningShellState, adapter: {
    saveTask: async task => ({ task }), readWorkspace: () => held.promise,
  } });
  try {
    const read = state.planning.refreshWorkspace("team");
    state.internal.bindSession(session);
    held.resolve({ data: { ...emptyPlanningShellState, profiles: [actor as Profile, member] }, coverage: { profiles: "complete", tasks: "partial" }, scopeRevision: "source-1", currentProfile: actor, readAuthority: { userId: session.userId, deadline: now + 60_000 }, sessionRevision: "old-revision" });
    expect(await read).toBe(false);
    expect(state.planning.team().profiles).toEqual([]);
  } finally { state.internal.dispose(); }
});
