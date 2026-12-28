import { expect, test } from "vitest";
import { createPlanningState } from "@/features/planning/model/internal/planning-state-owner";
import { teamWorkspaceHydration } from "@/features/planning/model/planning-workspace-hydration";
import { emptyPlanningShellState } from "@/features/planning/model/planning-shell-state";
import type { Profile } from "@/lib/types";

const actor: Profile = { id: "ceo", name: "Ada", platformRole: "ceo", githubLogin: "ada", orgRole: "CEO" };
const member: Profile = { ...actor, id: "founder", name: "Bea", platformRole: "founder", orgRole: "Operations" };

function fixture() {
  const now = Date.now();
  const session = { userId: "user", user: { id: "user" }, revision: "session-1", expiresAt: (now + 3_600_000) / 1000 };
  const readAuthority = { userId: "user", deadline: now + 60_000 };
  const model = { revision: "source-1", scopeRevision: "source-1", observedAt: new Date(now).toISOString(), people: [actor, member], items: [], readCoverage: { people: "complete" as const, items: "partial" as const } };
  const read = teamWorkspaceHydration(model, session, readAuthority);
  if (!read) throw new Error("Expected a valid Team hydration receipt");
  return { session, readAuthority, read, data: { ...emptyPlanningShellState, profiles: [actor, member] } };
}

test("a prepared Team navigation accepts its bound directory without a second people request", async () => {
  const { session, read, data } = fixture();
  let requests = 0;
  const state = createPlanningState({ userId: session.userId, initialSession: session, initialCurrentProfile: actor,
    initialWorkspace: "planning", initialData: { ...emptyPlanningShellState, profiles: [actor] },
    adapter: { saveTask: async task => ({ task }), readWorkspace: async () => { requests++; return null; } },
  });
  try {
    state.planning.prepareWorkspaceHydration("team");
    state.internal.acceptHydration(data, session.userId, "team", read);
    await Promise.resolve();
    expect(requests).toBe(0);
    expect(state.planning.team()).toMatchObject({ readStatus: "current", completeness: "complete", profiles: [actor, member] });
  } finally { state.internal.dispose(); }
});

test("an expired Team entry requests a fresh directory without exposing expired people", async () => {
  const { session, read, readAuthority, data } = fixture();
  const requests: string[] = [];
  const state = createPlanningState({ userId: session.userId, initialSession: session, initialCurrentProfile: actor,
    initialWorkspace: "planning", initialData: { ...emptyPlanningShellState, profiles: [actor] },
    adapter: { saveTask: async task => ({ task }), readWorkspace: async workspace => {
      requests.push(workspace);
      return { data: { ...data, profiles: [actor] }, coverage: { profiles: "complete" }, scopeRevision: "source-2", currentProfile: actor, readAuthority };
    } },
  });
  try {
    state.planning.prepareWorkspaceHydration("team");
    state.internal.acceptHydration(data, session.userId, "team", { ...read, readAuthority: { ...readAuthority, deadline: Date.now() - 1 } });
    expect(state.planning.team().profiles).not.toContainEqual(member);
    await Promise.resolve();
    expect(requests).toEqual(["team"]);
    expect(state.planning.team()).toMatchObject({ readStatus: "current", profiles: [actor], completeness: "complete" });
  } finally { state.internal.dispose(); }
});

test("a late Team page cannot restart a newer denied directory request", async () => {
  const { session, read, data } = fixture();
  const requests: string[] = [];
  const state = createPlanningState({ userId: session.userId, initialSession: session, initialCurrentProfile: actor,
    initialWorkspace: "planning", initialData: { ...emptyPlanningShellState, profiles: [actor] },
    adapter: { saveTask: async task => ({ task }), readWorkspace: async workspace => {
      requests.push(workspace);
      throw Object.assign(new Error("Access denied"), { status: 403 });
    } },
  });
  try {
    state.planning.prepareWorkspaceHydration("team");
    await state.planning.refreshWorkspace("team");
    state.internal.acceptHydration(data, session.userId, "team", read);
    expect(requests).toEqual(["team"]);
    expect(state.planning.team()).toMatchObject({ readStatus: "forbidden", profiles: [] });
  } finally { state.internal.dispose(); }
});

test.each(["administration", "decision-log"] as const)("a %s shell leaves content to its own reader", workspace => {
  const { session, data } = fixture();
  const requests: string[] = [];
  const state = createPlanningState({ userId: session.userId, initialSession: session, initialCurrentProfile: actor,
    initialWorkspace: "team", initialData: data,
    adapter: { saveTask: async task => ({ task }), readWorkspace: async name => { requests.push(name); return null; } },
  });
  try {
    state.internal.acceptHydration(emptyPlanningShellState, session.userId, workspace);
    expect(requests).toEqual([]);
    expect(state.planning.team().profiles).toEqual([actor, member]);
  } finally { state.internal.dispose(); }
});

test("a delayed Team page cannot overwrite a confirmed profile write", async () => {
  const { session, readAuthority, read, data } = fixture();
  let profiles = data.profiles;
  const state = createPlanningState({ userId: session.userId, initialSession: session, initialCurrentProfile: actor, initialWorkspace: "team", initialData: data, initialWorkspaceRead: read, adapter: {
    saveTask: async task => ({ task }),
    saveTeamProfile: async () => { profiles = [actor, { ...member, orgRole: "Product" }]; return profiles[1]; },
    readWorkspace: async () => ({ data: { ...emptyPlanningShellState, profiles }, coverage: { profiles: "complete" }, scopeRevision: "source-1", currentProfile: actor, readAuthority }),
  } });
  try {
    expect(state.planning.team()).toMatchObject({ completeness: "complete", profiles: [{ id: "ceo" }, { id: "founder", orgRole: "Operations" }] });
    await state.planning.saveTeamProfile("founder", { orgRole: "Product" });
    state.internal.acceptHydration(data, session.userId, "team", { ...read });
    expect(state.planning.team().profiles.find(profile => profile.id === "founder")?.orgRole).toBe("Product");
    await Promise.resolve();
    expect(state.planning.team().profiles.find(profile => profile.id === "founder")?.orgRole).toBe("Product");
  } finally { state.internal.dispose(); }
});

test("an initial Team receipt from another session revision cannot expose People", () => {
  const { session, read, data } = fixture();
  const state = createPlanningState({ userId: session.userId, initialSession: { ...session, revision: "session-2" }, initialCurrentProfile: actor, initialWorkspace: "team", initialData: data, initialWorkspaceRead: read, adapter: { saveTask: async task => ({ task }), readWorkspace: async () => ({ data, coverage: { profiles: "complete" } }) } });
  try { expect(state.planning.team().profiles).toEqual([]); }
  finally { state.internal.dispose(); }
});
