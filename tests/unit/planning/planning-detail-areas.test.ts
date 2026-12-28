import { expect, test } from "vitest";
import { createPlanningState, type PlanningStateAdapter } from "@/features/planning/model/internal/planning-state-owner";
import { emptyPlanningShellState } from "@/features/planning/model/planning-shell-state";
import type { HydratedTaskDetailModel, TaskDetailModel, TaskDetailUnavailableArea } from "@/features/tasks/model/task-detail-read-model";
import type { Task } from "@/lib/types";

const task = { id: "canonical-detail", title: "Complete canonical target", updatedAt: "target-version", status: "Offen", taskType: "deliverable" } as Task;
const target: HydratedTaskDetailModel = {
  revision: "target-version", sourceRevision: "target-source", readArea: "target", observedAt: "2026-11-15T12:00:00Z", validUntil: null, authorityDeadline: Date.now() + 60_000,
  project: emptyPlanningShellState.project, item: task, ancestors: [], children: [], relatedItems: [], people: [],
  coverage: {}, discussion: { comments: [], externalComments: [] }, blockers: [], relationships: [], activity: [],
};

test("target readiness neither completes unrequested children nor invents discussion or timeline coverage", async () => {
  const { planning } = createPlanningState({ userId: "user-a", initialData: emptyPlanningShellState,
    adapter: { readWorkspace: async () => null, saveTask: async () => ({ task }), readTaskDetail: async () => ({ model: target, readAuthority: { userId: "user-a", deadline: Date.now() + 60_000 } }) },
  });
  const result = await Reflect.apply(planning.loadTaskDetail, planning, [task.id, { area: "target" }]);
  expect(result.ok).toBe(true);
  expect(planning.taskDetail(task.id).task).toMatchObject({ id: task.id, title: task.title });
  expect(planning.taskDetail(task.id).childrenReadStatus).toBe("not-loaded");
  expect(planning.taskDetail(task.id)).toMatchObject({ readStatus: "current", areaReadStatus: { discussion: "not-loaded", timeline: "not-loaded" } });
});

test("equivalent detail consumers abort shared work only after the last release and reject its late success", async () => {
  let resolve!: (value: { model: TaskDetailModel; readAuthority: { userId: string; deadline: number } }) => void;
  const pending = new Promise<{ model: TaskDetailModel; readAuthority: { userId: string; deadline: number } }>(done => { resolve = done; });
  let reads = 0;
  let transportSignal: AbortSignal | undefined;
  const { planning } = createPlanningState({ userId: "user-a", initialData: emptyPlanningShellState, adapter: {
    readWorkspace: async () => null, saveTask: async () => ({ task }),
    readTaskDetail: async (_id, options) => { reads++; transportSignal = options?.signal; return pending; },
  } });
  const first = new AbortController(), second = new AbortController();
  const firstOptions = { area: "target" as const, signal: first.signal };
  const secondOptions = { area: "target" as const, signal: second.signal };
  const one = planning.loadTaskDetail(task.id, firstOptions);
  const two = planning.loadTaskDetail(task.id, secondOptions);
  expect(reads).toBe(1);
  first.abort();
  expect(transportSignal?.aborted).toBe(false);
  second.abort();
  expect(transportSignal?.aborted).toBe(true);
  resolve({ model: target, readAuthority: { userId: "user-a", deadline: Date.now() + 60_000 } });
  expect(await one).toMatchObject({ ok: false });
  expect(await two).toMatchObject({ ok: false });
  expect(planning.taskDetail(task.id).task).toBeNull();
});

const actor = { id: "detail-actor", name: "Synthetic actor", platformRole: "founder" as const, githubLogin: "" };
const session = { userId: "user-a", user: { id: "user-a" }, revision: "detail-session", expiresAt: Math.floor(Date.now()/1000) + 3600 };

test.each(["missing-deadline", "foreign-session", "foreign-target", "foreign-actor"] as const)("an initial %s receipt cannot establish current canonical detail", kind => {
  const model = { ...target, authorityDeadline: kind === "missing-deadline" ? undefined : Date.now() + 60_000,
    readActor: { profileId: kind === "foreign-actor" ? "other-actor" : actor.id, platformRole: actor.platformRole } };
  const read = { itemId: kind === "foreign-target" ? "other-target" : task.id, model,
    readAuthority: { userId: "user-a", deadline: Date.now()+60_000 },
    session: { ...session, revision: kind === "foreign-session" ? "other-session" : session.revision } };
  const { planning } = createPlanningState({ userId: "user-a", initialSession: session, initialCurrentProfile: actor,
    initialData: { ...emptyPlanningShellState, tasks: [task] }, initialTaskDetailRead: read,
    adapter: { readWorkspace: async () => null, saveTask: async () => ({ task }) },
  });
  expect(planning.taskDetail(task.id).task).toBeNull();
  expect(planning.taskDetail(task.id).readStatus).not.toBe("current");
});

test("an accepted detail retains its original deadline and clears protected fields when that deadline expires", async () => {
  let now = 1_000;
  const model = { ...target, observedAt: new Date(now).toISOString(), authorityDeadline: 2_000,
    readActor: { profileId: actor.id, platformRole: actor.platformRole } };
  const { planning } = createPlanningState({ userId: "user-a", initialData: emptyPlanningShellState, initialCurrentProfile: actor,
    initialSession: { ...session, expiresAt: 10 },
    adapter: { now: () => now, readWorkspace: async () => null, saveTask: async () => ({ task }),
      readTaskDetail: async () => ({ model, readAuthority: { userId: "user-a", deadline: 2_000 } }) },
  });
  expect(await planning.loadTaskDetail(task.id, { area: "target" })).toMatchObject({ ok: true });
  expect(planning.taskDetail(task.id).task?.title).toBe("Complete canonical target");
  expect(planning.taskDetail(task.id).task?.id).toBe(task.id);
  now = 2_001;
  expect(planning.taskDetail(task.id).task).toBeNull();
  expect(planning.taskDetail(task.id).readStatus).not.toBe("current");
});


test("visible direct children become usable independently without completing target or secondary detail", async () => {
  const child = { ...task, id: "direct-child", title: "Open direct child", taskType: "sub_issue" as const, parentTaskId: task.id };
  const model: TaskDetailModel = { ...target, readArea: "children", children: [child] };
  const { planning } = createPlanningState({ userId: "user-a", initialData: { ...emptyPlanningShellState, tasks: [task] },
    adapter: { readWorkspace: async () => null, saveTask: async () => ({ task }),
      readTaskDetail: async (_id, options) => {
        if (options?.area !== "children") throw new Error("Independent child demand required");
        return { model, readAuthority: { userId: "user-a", deadline: model.authorityDeadline! } };
      } },
  });
  const result = await planning.loadTaskDetail(task.id, { area: "children" });
  expect(result).toMatchObject({ ok: true });
  expect(planning.taskDetail(task.id)).toMatchObject({ children: [child], childrenReadStatus: "current", readStatus: "not-loaded",
    areaReadStatus: { discussion: "not-loaded", timeline: "not-loaded" } });
  expect(planning.taskDetail(child.id).task).toMatchObject({ id: child.id, title: "Open direct child" });
});

test("compact child refresh retains full target and child draft content without certifying omitted fields", async () => {
  const child = { ...task, id: "retained-child", taskType: "sub_issue" as const, parentTaskId: task.id, description: "Retained child evidence", updatedAt: "child-before" };
  const fullTarget = { ...task, description: "Complete editable target" };
  const childSummary = { id: child.id, title: "New child title", taskType: child.taskType, parentTaskId: task.id, updatedAt: "child-after", detailAvailability: "summary" } as Task;
  let saves = 0;
  const { planning } = createPlanningState({ userId: "user-a", initialData: { ...emptyPlanningShellState, tasks: [fullTarget, child] }, adapter: {
    readWorkspace: async () => null, saveTask: async () => { saves++; return { task: child }; },
    readTaskDetail: async (_id, options) => ({ model: options?.area === "children"
      ? { ...target, item: { ...task, detailAvailability: "summary" }, readArea: "children", children: [childSummary], taskOmittedFields: ["description"], coverage: { children: "complete" } }
      : { ...target, item: fullTarget }, readAuthority: { userId: "user-a", deadline: target.authorityDeadline! } }),
  } });
  await planning.loadTaskDetail(task.id, { area: "target" });
  const editor = planning.beginTaskEdit(child.id);
  await planning.loadTaskDetail(task.id, { area: "children" });
  expect(planning.taskDetail(task.id)).toMatchObject({ readStatus: "current", task: { description: "Complete editable target" } });
  expect(planning.taskDetail(child.id).task).toMatchObject({ title: "New child title", description: "Retained child evidence", detailAvailability: "stale" });
  expect(await editor.save({ description: "Unsaved child draft" })).toMatchObject({ ok: false, kind: "versionConflict" });
  expect(saves).toBe(0);
});

test("child coverage distinguishes partial, complete-empty and failed refresh while progress and identity remain separate", async () => {
  const child = { ...task, id: "covered-child", taskType: "sub_issue" as const, parentTaskId: task.id };
  let coverage: "complete" | "partial" = "partial", children = [child], fail = false, reads = 0;
  const { planning } = createPlanningState({ userId: "user-a", initialData: { ...emptyPlanningShellState, tasks: [task] }, adapter: {
    readWorkspace: async () => null, saveTask: async () => ({ task }),
    readTaskDetail: async () => {
      reads++;
      if (fail) throw Object.assign(new Error("Child list unavailable"), { status: 503 });
      return { model: { ...target, readArea: "children", children, coverage: { children: coverage },
        ...(coverage === "complete" ? { childProgress: { completed: 0, total: children.length, unfinished: children.length, percentage: 0 } } : {}) } as TaskDetailModel,
        readAuthority: { userId: "user-a", deadline: target.authorityDeadline! } };
    },
  } });
  expect(planning.taskDetail(task.id)).toMatchObject({ childrenCoverage: "not-loaded", childProgress: null });
  await planning.loadTaskDetail(task.id, { area: "children" });
  expect(planning.taskDetail(task.id)).toMatchObject({ children: [child], childrenCoverage: "partial", childProgress: null });
  coverage = "complete";
  await planning.loadTaskDetail(task.id, { area: "children" });
  expect(planning.taskDetail(task.id)).toMatchObject({ childrenCoverage: "complete", childProgress: { total: 1, unfinished: 1 } });
  await planning.loadTaskDetail(task.id, { area: "children" });
  expect(reads).toBe(2);
  fail = true;
  await Reflect.apply(planning.loadTaskDetail, planning, [task.id, { area: "children", refresh: true }]);
  expect(planning.taskDetail(task.id)).toMatchObject({ children: [child], childrenCoverage: "failed", childProgress: null });
  fail = false; children = [];
  await planning.loadTaskDetail(task.id, { area: "children" });
  expect(planning.taskDetail(task.id)).toMatchObject({ children: [], childrenCoverage: "complete-empty", childProgress: { total: 0, unfinished: 0 } });
  expect(planning.taskDetail(child.id).task?.id).toBe(child.id);
});


test.each(["task-version", "source-version"] as const)("children without supporting hydration preserve accepted names when %s changes", async changed => {
  const full = { ...task, assigneeId: "assigned-profile", assignee: "Accepted assignee", ownerId: "owner-profile", owner: "Accepted owner", createdById: "creator-profile", createdBy: "Accepted creator", description: "Accepted canonical detail" };
  const compact = { ...task, assigneeId: full.assigneeId, ownerId: full.ownerId, createdById: full.createdById,
    updatedAt: changed === "task-version" ? "new-target-version" : task.updatedAt, detailAvailability: "summary" as const };
  const model: TaskDetailModel = { revision: target.revision, observedAt: target.observedAt, validUntil: target.validUntil, authorityDeadline: target.authorityDeadline,
    sourceRevision: changed === "source-version" ? "new-directory-source" : target.sourceRevision,
    readArea: "children", item: compact, ancestors: [], children: [], relatedItems: [], supportingData: "omitted",
    taskOmittedFields: ["description", "assignee", "owner", "createdBy"], coverage: { children: "complete" },
    childProgress: { completed: 0, total: 0, unfinished: 0, percentage: 0 },
    discussion: { comments: [], externalComments: [] }, blockers: [], relationships: [], activity: [],
  };
  const { planning } = createPlanningState({ userId: "user-a", initialData: { ...emptyPlanningShellState, tasks: [full] }, adapter: {
    readWorkspace: async () => null, saveTask: async () => ({ task: full }),
    readTaskDetail: async (_id, options) => ({ model: options?.area === "children" ? model : { ...target, item: full }, readAuthority: { userId: "user-a", deadline: target.authorityDeadline! } }),
  } });
  expect(await planning.loadTaskDetail(task.id, { area: "target" })).toMatchObject({ ok: true });
  expect(await planning.loadTaskDetail(task.id, { area: "children" })).toMatchObject({ ok: true });
  expect(planning.taskDetail(task.id).task).toMatchObject({ assignee: full.assignee, owner: full.owner, createdBy: full.createdBy, description: full.description, detailAvailability: "stale" });
  expect(planning.taskDetail(task.id)).toMatchObject({ childrenCoverage: "complete-empty", childProgress: { total: 0, completed: 0, unfinished: 0, percentage: 0 } });
});


test.each(["target", "children"] as const)("parallel area acceptance keeps both coverages when %s starts first and answers last", async first => {
  type Area = "target" | "children";
  const second: Area = first === "target" ? "children" : "target";
  const now = Date.now(), version = "2026-11-16T12:00:00.000Z", source = "unchanged-parallel-source";
  const full = { ...task, updatedAt: version, description: "Canonical complete target field", assigneeId: actor.id, assignee: "Canonical accepted name" };
  const summary = { id: full.id, title: full.title, status: full.status, taskType: full.taskType, updatedAt: version, detailAvailability: "summary" } as Task;
  const child = { id: "parallel-direct-child", title: "Complete direct membership", status: "Offen", taskType: "sub_issue", parentTaskId: full.id, updatedAt: version, detailAvailability: "summary" } as Task;
  const deadlines = { target: now + 45_000, children: now + 55_000 };
  const models: Record<Area, TaskDetailModel> = {
    target: { ...target, item: full, revision: version, sourceRevision: source, observedAt: new Date(now).toISOString(), validUntil: null,
      authorityDeadline: deadlines.target, readActor: { profileId: actor.id, platformRole: actor.platformRole } },
    children: { revision: version, sourceRevision: source, observedAt: new Date(now).toISOString(), validUntil: null,
      authorityDeadline: deadlines.children, readActor: { profileId: actor.id, platformRole: actor.platformRole },
      readArea: "children", supportingData: "omitted", item: summary, ancestors: [], children: [child], relatedItems: [],
      taskOmittedFields: ["description", "assignee", "owner", "createdBy"], coverage: { children: "complete" },
      childProgress: { completed: 0, total: 1, unfinished: 1, percentage: 0 },
      discussion: { comments: [], externalComments: [] }, blockers: [], relationships: [], activity: [],
    },
  };
  type Reply = { model: TaskDetailModel; readAuthority: { userId: string; deadline: number } };
  const replies = new Map<Area, (reply: Reply) => void>(), signals = new Map<Area, AbortSignal | undefined>();
  const ordinals: string[] = [];
  const record = (event: string) => ordinals.push(`${ordinals.length + 1}:${event}`);
  const { planning } = createPlanningState({ userId: "user-a", initialSession: session, initialCurrentProfile: actor,
    initialData: { ...emptyPlanningShellState, tasks: [summary] }, adapter: {
      now: () => now, readWorkspace: async () => null, saveTask: async () => ({ task: full }),
      readTaskDetail: async (_id, options) => {
        if (options?.area !== "target" && options?.area !== "children") throw new Error("Explicit independent area required");
        const area = options.area;
        record(`start:${area}`); signals.set(area, options.signal);
        return new Promise<Reply>(resolve => { replies.set(area, resolve); });
      },
    },
  });
  const consumer = new AbortController();
  const pending = new Map<Area, ReturnType<typeof planning.loadTaskDetail>>();
  pending.set(first, planning.loadTaskDetail(full.id, { area: first, signal: consumer.signal }));
  pending.set(second, planning.loadTaskDetail(full.id, { area: second, signal: consumer.signal }));
  const answer = async (area: Area) => {
    record(`answer:${area}`);
    replies.get(area)!({ model: models[area], readAuthority: { userId: "user-a", deadline: deadlines[area] } });
    expect(await pending.get(area)).toMatchObject({ ok: true });
  };
  await answer(second);
  if (second === "children") {
    expect(planning.taskDetail(full.id).task).toMatchObject({ detailAvailability: "summary" });
    expect(planning.taskDetail(full.id).task?.description).toBeUndefined();
    expect(planning.taskDetail(full.id).task?.assignee).toBeUndefined();
    expect(planning.taskDetail(full.id).readStatus).toBe("loading");
  } else {
    expect(planning.taskDetail(full.id)).toMatchObject({ readStatus: "current", task: { description: full.description, assignee: full.assignee } });
  }
  expect(signals.get("target")?.aborted).toBe(false);
  await answer(first);
  expect(ordinals).toEqual([`1:start:${first}`, `2:start:${second}`, `3:answer:${second}`, `4:answer:${first}`]);
  expect(ordinals.filter(event => event.endsWith("start:target"))).toHaveLength(1);
  expect(signals.get("target")?.aborted).toBe(false);
  expect(planning.taskDetail(full.id)).toMatchObject({ readStatus: "current", task: { updatedAt: version, description: full.description, assignee: full.assignee },
    childrenCoverage: "complete", children: [{ id: child.id, parentTaskId: full.id }],
    childProgress: { completed: 0, total: 1, unfinished: 1, percentage: 0 } });
});


test.each(["different-source", "different-version", "missing-version", "expired-peer", "unrelated-newer-receipt"] as const)("an incompatible peer (%s) cannot release an older target's field protection", async boundary => {
  let now = Date.now();
  const version = boundary === "missing-version" ? undefined : "2026-11-16T12:00:00.000Z";
  const summary = { ...task, updatedAt: version, detailAvailability: "summary" as const };
  const full = { ...summary, detailAvailability: undefined, description: "Older protected canonical content" };
  const common = { observedAt: new Date(now).toISOString(), validUntil: null, readActor: { profileId: actor.id, platformRole: actor.platformRole } };
  const originalDeadline = now + (boundary === "expired-peer" ? 65_000 : 45_000);
  const canonical: TaskDetailModel = { ...target, ...common, item: full, authorityDeadline: originalDeadline, sourceRevision: "original-peer-source" };
  const childContext: TaskDetailModel = { ...common, revision: "child-peer", readArea: "children", supportingData: "omitted",
    sourceRevision: boundary === "different-source" ? "different-peer-source" : canonical.sourceRevision,
    authorityDeadline: now + 55_000, item: { ...summary, ...(boundary === "unrelated-newer-receipt" ? { id: "another-child-scope", taskType: "sub_issue" as const, parentTaskId: task.id } : {}), updatedAt: boundary === "different-version" ? "2026-11-16T12:01:00.000Z" : version },
    ancestors: boundary === "unrelated-newer-receipt" ? [summary] : [], children: [], relatedItems: [], taskOmittedFields: ["description", "assignee", "owner", "createdBy"], coverage: { children: "complete" },
    childProgress: { completed: 0, total: 0, unfinished: 0, percentage: 0 },
    discussion: { comments: [], externalComments: [] }, blockers: [], relationships: [], activity: [],
  };
  type Reply = { model: TaskDetailModel; readAuthority: { userId: string; deadline: number } };
  let answerTarget!: (reply: Reply) => void, answerChildren!: (reply: Reply) => void;
  const { planning } = createPlanningState({ userId: "user-a", initialSession: session, initialCurrentProfile: actor,
    initialData: { ...emptyPlanningShellState, tasks: [summary] }, adapter: {
      now: () => now, readWorkspace: async () => null, saveTask: async () => ({ task: full }),
      readTaskDetail: async (_id, options) => new Promise<Reply>(resolve => {
        if (options?.area === "target") answerTarget = resolve;
        else if (options?.area === "children") answerChildren = resolve;
        else throw new Error("Explicit independent area required");
      }),
    },
  });
  const first = planning.loadTaskDetail(task.id, { area: "target" });
  const second = planning.loadTaskDetail(childContext.item.id, { area: "children" });
  answerChildren({ model: childContext, readAuthority: { userId: "user-a", deadline: childContext.authorityDeadline! } });
  expect(await second).toMatchObject({ ok: true });
  if (boundary === "expired-peer") now = childContext.authorityDeadline! + 1;
  answerTarget({ model: canonical, readAuthority: { userId: "user-a", deadline: originalDeadline } });
  expect(await first).toMatchObject({ ok: true });
  expect(planning.taskDetail(task.id).task?.description).toBeUndefined();
  expect(planning.taskDetail(task.id).readStatus).not.toBe("current");
});

type DetailArea = TaskDetailModel["readArea"];
type DetailReply = { model: TaskDetailModel; readAuthority: { userId: string; deadline: number }; unavailable?: TaskDetailUnavailableArea[] };
const comment = { id: 20, taskId: task.id, profileId: actor.id, comment: "Retained note", githubDeliveryStatus: "not_applicable" as const, githubCommentUrl: "", createdAt: target.observedAt! };
const external = { id: 21, taskId: task.id, source: "github" as const, externalId: "external", authorLogin: "author", authorAvatarUrl: "", body: "Imported note", htmlUrl: "", createdAt: target.observedAt!, importedAt: target.observedAt! };
const attachment = { id: 22, taskId: task.id, action: "task.attachment_uploaded", actorProfileId: actor.id, message: "Attachment", createdAt: target.observedAt! };
const savedActivity = { ...attachment, id: 23, action: "task.edited", message: "Task saved" };
function delayedDetail(readWorkspace: PlanningStateAdapter["readWorkspace"] = async () => null) {
  let now = Date.now(), requests = 0;
  const replies = new Map<DetailArea, ReturnType<typeof Promise.withResolvers<DetailReply>>>();
  const { planning, internal } = createPlanningState({ userId: session.userId, initialCurrentProfile: actor, initialSession: session,
    initialData: { ...emptyPlanningShellState, tasks: [task] }, adapter: {
      now: () => now, readWorkspace,
      saveTask: async () => ({ task: { ...task, title: "Saved", updatedAt: "saved-version" }, activities: [savedActivity] }),
      createTaskComment: async () => ({ comment: { ...comment, id: 24 } }),
      readTaskDetail: (_id, options) => {
        requests++;
        const response = Promise.withResolvers<DetailReply>();
        replies.set(options?.area, response);
        return response.promise;
      },
    },
  });
  const load = (area?: DetailArea, signal?: AbortSignal) => planning.loadTaskDetail(task.id, { area, signal });
  const answer = (area: DetailArea, fields: Partial<HydratedTaskDetailModel> = {}, duration = 60_000, unavailable?: TaskDetailUnavailableArea[]) => {
    const deadline = now + duration;
    replies.get(area)!.resolve({ unavailable, model: { ...target, readArea: area, readActor: { profileId: actor.id, platformRole: actor.platformRole },
      observedAt: new Date(now).toISOString(), authorityDeadline: deadline, ...fields }, readAuthority: { userId: session.userId, deadline } });
  };
  return { planning, internal, load, answer, requestCount: () => requests, advance: (ms: number) => { now += ms; },
    fail: (area: DetailArea, status = 503) => replies.get(area)!.reject(Object.assign(new Error("Unavailable"), { status })) };
}

test("expired discussion and attachment rows stay hidden through a late workspace read, retry, failure and fresh partial response", async () => {
  const workspace = Promise.withResolvers<Awaited<ReturnType<PlanningStateAdapter["readWorkspace"]>>>();
  const { planning, internal, load, answer, advance, fail } = delayedDetail(() => workspace.promise);
  try {
    const opened = load("target");
    answer("target");
    await opened;
    const older = planning.refreshWorkspace("planning");
    const discussion = load("discussion");
    answer("discussion", { discussion: { comments: [comment], externalComments: [external] }, coverage: { discussion: "partial" } }, 1_000);
    await discussion;
    const activity = load("timeline");
    answer("timeline", { activity: [attachment], coverage: { timeline: "partial" } }, 1_000);
    await activity;
    expect(planning.taskDetail(task.id)).toMatchObject({ comments: [comment], externalComments: [external], activities: [attachment] });
    advance(1_001);
    const empty = { comments: [], externalComments: [], activities: [] };
    expect(planning.taskDetail(task.id)).toMatchObject(empty);
    workspace.resolve({ data: { ...emptyPlanningShellState, taskComments: [comment], taskExternalComments: [external], taskActivity: [attachment] },
      coverage: { taskComments: "partial", taskExternalComments: "partial", taskActivity: "partial" } });
    await older;
    expect(planning.taskDetail(task.id)).toMatchObject(empty);
    const retry = [load("discussion"), load("timeline")];
    expect(planning.taskDetail(task.id)).toMatchObject(empty);
    fail("discussion");
    fail("timeline");
    await Promise.all(retry);
    expect(planning.taskDetail(task.id)).toMatchObject({ ...empty, areaReadStatus: { discussion: "unavailable", timeline: "unavailable" } });
    const refreshed = [load("discussion"), load("timeline")];
    answer("discussion", { coverage: { discussion: "partial" } });
    answer("timeline", { coverage: { timeline: "partial" } });
    await Promise.all(refreshed);
    expect(planning.taskDetail(task.id)).toMatchObject({ ...empty, areaReadStatus: { discussion: "current", timeline: "current" } });
  } finally { internal.dispose(); }
});

test("releasing an active discussion leaves no pending status and keeps authorized rows", async () => {
  const { planning, internal, load, answer } = delayedDetail();
  try {
    const first = load("discussion");
    answer("discussion", { discussion: { comments: [comment], externalComments: [] }, coverage: { discussion: "complete" } });
    await first;
    const controller = new AbortController();
    const refreshing = load("discussion", controller.signal);
    expect(planning.taskComments(task.id).readStatus).toBe("loading");
    controller.abort();
    expect(planning.taskComments(task.id)).toMatchObject({ readStatus: "stale", comments: [comment] });
    answer("discussion", { coverage: { discussion: "complete" } });
    expect(await refreshing).toMatchObject({ ok: false });
    expect(planning.taskDetail(task.id)).toMatchObject({ areaReadStatus: { discussion: "stale" }, comments: [comment] });
  } finally { internal.dispose(); }
});

test("a confirmed edit releases the previous timeline and lets a new activity read settle independently", async () => {
  const { planning, internal, load, answer, fail } = delayedDetail();
  try {
    const opened = load("target");
    answer("target");
    await opened;
    const before = load("timeline");
    const saved = await planning.saveTask(task, { title: "Saved" });
    expect(saved.ok).toBe(true);
    expect(planning.taskDetail(task.id).areaReadStatus?.timeline).toBe("stale");
    answer("timeline", { activity: [attachment] });
    expect(await before).toMatchObject({ ok: false });
    expect(planning.taskDetail(task.id)).toMatchObject({ task: { title: "Saved" }, activities: [savedActivity], areaReadStatus: { timeline: "stale" } });
    const retry = load("timeline");
    fail("timeline");
    await retry;
    expect(planning.taskDetail(task.id).areaReadStatus?.timeline).toBe("unavailable");
  } finally { internal.dispose(); }
});

test.each(["target", "discussion", "timeline", "children"] as const)("a late %s read cannot replace a newer complete detail", async area => {
  const { planning, internal, load, answer } = delayedDetail();
  try {
    const earlier = load(area);
    const complete = load();
    const child = { ...task, id: "kept-child", parentTaskId: task.id };
    answer(undefined, { children: [child], discussion: { comments: [comment], externalComments: [external] }, activity: [attachment],
      coverage: { children: "complete", discussion: "complete", timeline: "complete" } });
    await complete;
    answer(area, { coverage: { [area]: "complete" } });
    const result = await earlier;
    if (area === "target") expect(result.ok).toBe(true);
    expect(planning.taskDetail(task.id)).toMatchObject({ readStatus: "current", childrenReadStatus: "current", children: [child],
      comments: [comment], externalComments: [external], activities: [attachment], areaReadStatus: { discussion: "current", timeline: "current" } });
  } finally { internal.dispose(); }
});

test("a late complete response cannot replace newer discussion, timeline or child coverage", async () => {
  const { planning, internal, load, answer } = delayedDetail();
  try {
    const complete = load();
    const child = { ...task, id: "kept-child", parentTaskId: task.id };
    const reads = [load("discussion"), load("timeline"), load("children"), load("target")];
    answer("discussion", { discussion: { comments: [comment], externalComments: [external] }, coverage: { discussion: "complete" } });
    answer("timeline", { activity: [attachment], coverage: { timeline: "complete" } });
    answer("children", { children: [child], coverage: { children: "complete" } });
    answer("target");
    await Promise.all(reads);
    answer(undefined, { children: [{ ...child, id: "obsolete-child" }],
      discussion: { comments: [{ ...comment, id: 11 }], externalComments: [] }, activity: [{ ...attachment, id: 12, action: "task.edited" }],
      coverage: { children: "complete", discussion: "complete", timeline: "complete", relationships: "complete" } }, 60_000, ["discussion"]);
    expect(await complete).toMatchObject({ ok: true, unavailable: [] });
    expect(planning.taskDetail(task.id)).toMatchObject({ readStatus: "current", childrenReadStatus: "current", children: [child],
      comments: [comment], externalComments: [external], activities: [attachment],
      areaReadStatus: { discussion: "current", timeline: "current", relationships: "current" } });
    expect(planning.taskDetail("obsolete-child").task).toBeNull();
  } finally { internal.dispose(); }
});

test.each([
  ["discussion", "timeline"], ["timeline", "discussion"], ["target", "discussion"],
  ["children", "discussion"], ["discussion", "children"], ["timeline", "target"],
] as const)("equivalent %s and %s reads can finish in reverse order without making the target stale", async (earlier, later) => {
  const { planning, internal, load, answer } = delayedDetail();
  try {
    const opened = load("target");
    answer("target");
    await opened;
    const first = load(earlier), second = load(later);
    const respond = (area: DetailArea) => answer(area, {
      people: [{ ...actor, orgRole: "Development" }],
      ...(area === "discussion" ? { discussion: { comments: [comment], externalComments: [] } } : {}),
      ...(area === "timeline" ? { activity: [attachment] } : {}),
      ...(area === "children" ? { coverage: { children: "complete" as const } } : {}),
    });
    respond(later);
    await second;
    respond(earlier);
    await first;
    const view = planning.taskDetail(task.id);
    expect(view.readStatus).toBe("current");
    if (earlier === "discussion" || later === "discussion") expect(view.comments).toEqual([comment]);
    if (earlier === "timeline" || later === "timeline") expect(view.activities).toEqual([attachment]);
    if (earlier === "children" || later === "children") expect(view.childrenCoverage).toBe("complete-empty");
  } finally { internal.dispose(); }
});

test("a failed collection inside a valid response cannot extend older discussion or timeline authority", async () => {
  const { planning, internal, load, answer, advance } = delayedDetail();
  try {
    const opened = load("target");
    answer("target");
    await opened;
    const initial = [load("discussion"), load("timeline")];
    answer("discussion", { discussion: { comments: [comment], externalComments: [external] } }, 1_000);
    answer("timeline", { activity: [attachment] }, 1_000);
    await Promise.all(initial);
    const degraded = [load("discussion"), load("timeline")];
    answer("discussion", {}, 60_000, ["discussion"]);
    answer("timeline", {}, 60_000, ["timeline"]);
    await Promise.all(degraded);
    expect(planning.taskDetail(task.id)).toMatchObject({ comments: [comment], externalComments: [external], activities: [attachment],
      areaReadStatus: { discussion: "unavailable", timeline: "unavailable" } });
    advance(1_001);
    expect(planning.taskDetail(task.id)).toMatchObject({ task, comments: [], externalComments: [], activities: [] });
  } finally { internal.dispose(); }
});

test("expiring an old activity read preserves newer confirmed edits and comments", async () => {
  const { planning, internal, load, answer, advance } = delayedDetail();
  try {
    const opened = load("target");
    answer("target");
    await opened;
    const initial = [load("discussion"), load("timeline")];
    answer("discussion", { discussion: { comments: [comment], externalComments: [] } }, 1_000);
    answer("timeline", { activity: [attachment, { ...savedActivity, id: 19 }] }, 1_000);
    await Promise.all(initial);
    expect((await planning.createTaskComment(task, "New comment").completion).ok).toBe(true);
    expect((await planning.saveTask(task, { title: "Saved" })).ok).toBe(true);
    advance(1_001);
    expect(planning.taskDetail(task.id)).toMatchObject({ task: { title: "Saved" }, comments: [{ id: 24 }], activities: [savedActivity] });
  } finally { internal.dispose(); }
});

test.each(["discussion", "timeline", "children"] as const)("a late complete read leaves the current target and newer %s alone", async area => {
  const { planning, internal, load, answer } = delayedDetail();
  try {
    const opened = load("target");
    answer("target");
    await opened;
    const complete = load(), scoped = load(area);
    answer(area, { coverage: { [area]: "complete" } });
    await scoped;
    answer(undefined, { sourceRevision: undefined, readActor: undefined, authorityDeadline: undefined,
      coverage: { children: "complete", discussion: "complete", timeline: "complete" } });
    await complete;
    expect(planning.taskDetail(task.id)).toMatchObject({ readStatus: "current", childrenCoverage: "complete-empty",
      areaReadStatus: { discussion: "current", timeline: "current", relationships: "current" } });
  } finally { internal.dispose(); }
});

test.each([true, false])("independent activity sources retain only identical current target context (identical = %s)", async identical => {
  const { planning, internal, load, answer } = delayedDetail();
  try {
    const opened = load("target");
    answer("target");
    await opened;
    const earlier = load("discussion"), later = load("timeline");
    answer("timeline", { activity: [attachment], sourceRevision: "timeline-source" });
    await later;
    answer("discussion", { discussion: { comments: [comment], externalComments: [] }, sourceRevision: "discussion-source",
      item: identical ? task : { ...task, description: "Different private notes at the same task revision" } });
    await earlier;
    expect(planning.taskDetail(task.id)).toMatchObject({ task, comments: [comment], activities: [attachment],
      readStatus: identical ? "current" : "stale" });
    expect(planning.taskDetail(task.id).task?.description).toBeUndefined();
  } finally { internal.dispose(); }
});

test.each(["target", "children", "discussion", "timeline"] as const)("aborting %s after a complete response keeps that accepted state", async area => {
  const { planning, internal, load, answer } = delayedDetail();
  try {
    const complete = load(), controller = new AbortController();
    const scoped = load(area, controller.signal);
    answer(undefined, { coverage: { children: "complete", discussion: "complete", timeline: "complete" } });
    await complete;
    controller.abort();
    answer(area);
    expect(await scoped).toMatchObject({ ok: false });
    expect(planning.taskDetail(task.id)).toMatchObject({ readStatus: "current", childrenCoverage: "complete-empty",
      areaReadStatus: { discussion: "current", timeline: "current" } });
    expect(planning.taskComments(task.id).readStatus).toBe("current");
  } finally { internal.dispose(); }
});

test("a current denial closes pending siblings and a later target cannot republish the old discussion", async () => {
  const { planning, internal, load, answer, fail } = delayedDetail();
  try {
    const discussion = load("discussion");
    answer("discussion", { discussion: { comments: [comment], externalComments: [external] } });
    await discussion;
    const pending = load("timeline"), denied = load("children");
    fail("children", 403);
    await denied;
    answer("timeline", { activity: [attachment] });
    expect(await pending).toMatchObject({ ok: false });
    expect(planning.taskDetail(task.id)).toMatchObject({ task: null, readStatus: "forbidden", areaReadStatus: { timeline: "forbidden" } });
    const reopened = load("target");
    answer("target");
    await reopened;
    expect(planning.taskDetail(task.id)).toMatchObject({ task, comments: [], externalComments: [], activities: [] });
  } finally { internal.dispose(); }
});

test.each([false, true])("an older complete response cannot revive an expired target (children pending = %s)", async pendingChildren => {
  const { planning, internal, load, answer, advance } = delayedDetail();
  try {
    const complete = load(), controller = new AbortController();
    const children = pendingChildren ? load("children", controller.signal) : undefined;
    const scoped = load("target");
    answer("target", {}, 1_000);
    await scoped;
    advance(1_001);
    expect(planning.taskDetail(task.id).task).toBeNull();
    answer(undefined);
    expect((await complete).ok).toBe(false);
    if (children) {
      controller.abort();
      answer("children");
      await children;
    }
    expect(planning.taskDetail(task.id)).toMatchObject({ task: null, readStatus: "stale", childrenReadStatus: "stale",
      areaReadStatus: { relationships: "stale" } });
  } finally { internal.dispose(); }
});

test.each(["partial", "complete"] as const)("a newer %s collection preserves exactly the rows it renewed when older authority expires", async coverage => {
  const { planning, internal, load, answer, advance } = delayedDetail();
  try {
    const opened = load("target");
    answer("target");
    await opened;
    const initial = [load("discussion"), load("timeline")];
    const older = { ...savedActivity, id: 32 };
    answer("discussion", { discussion: { comments: [comment], externalComments: [external] } }, 1_000);
    answer("timeline", { activity: [attachment, savedActivity, older] }, 1_000);
    await Promise.all(initial);
    const fresh = { ...comment, id: 31 };
    const fields = { discussion: { comments: [fresh], externalComments: [] }, activity: [savedActivity], coverage: { timeline: coverage, discussion: coverage } };
    if (coverage === "complete") {
      const refreshed = load();
      answer(undefined, fields);
      await refreshed;
    } else {
      const refreshed = [load("discussion"), load("timeline")];
      answer("discussion", { discussion: fields.discussion, coverage: { discussion: coverage } });
      answer("timeline", { activity: fields.activity, coverage: { timeline: coverage } });
      await Promise.all(refreshed);
      expect(planning.taskDetail(task.id).comments).toContainEqual(comment);
    }
    advance(1_001);
    expect(planning.taskDetail(task.id)).toMatchObject({ task, comments: [fresh], externalComments: [], activities: [savedActivity],
      areaReadStatus: { discussion: "current", timeline: "current" } });
  } finally { internal.dispose(); }
});

test.each(["target", "children"] as const)("a concurrent %s and activity read can retain an identical authorized target across independent sources", async area => {
  const { planning, internal, load, answer } = delayedDetail();
  try {
    const opened = load("target");
    answer("target");
    await opened;
    const first = load(area), second = load("timeline");
    answer("timeline", { activity: [attachment], sourceRevision: "timeline-source" });
    await second;
    answer(area, area === "children" ? { item: { ...task, detailAvailability: "summary" },
      taskOmittedFields: ["description", "assignee", "owner", "createdBy"], coverage: { children: "complete" } } : {});
    await first;
    expect(planning.taskDetail(task.id)).toMatchObject({ task, readStatus: "current", activities: [attachment],
      childrenCoverage: area === "children" ? "complete-empty" : "not-loaded" });
  } finally { internal.dispose(); }
});

test("a second consumer subscribing during the loading publication joins the active request", async () => {
  const { planning, internal, load, answer, requestCount } = delayedDetail();
  try {
    let second: ReturnType<typeof load> | undefined;
    const unsubscribe = planning.subscribe(() => {
      if (planning.taskDetail(task.id).areaReadStatus?.discussion !== "loading") return;
      unsubscribe();
      second = load("discussion");
    });
    const first = load("discussion");
    expect(requestCount()).toBe(1);
    answer("discussion", { discussion: { comments: [comment], externalComments: [] } });
    expect(await Promise.all([first, second])).toMatchObject([{ ok: true }, { ok: true }]);
    expect(planning.taskComments(task.id).comments).toEqual([comment]);
  } finally { internal.dispose(); }
});
