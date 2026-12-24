import assert from "node:assert/strict";
import { test } from "vitest";
import { importTestModule } from "../../helpers/vitest-module.mjs";

const taskDetailReadLimits = {
  ancestorDepth: 3,
  children: 200,
  comments: 200,
  externalComments: 300,
  blockers: 200,
  relationships: 250,
  activity: 500,
  reviews: 100,
};

function createSupabaseFixture(options = {}) {
  const calls = [];
  const target = {
    id: "target",
    task_type: "deliverable",
    placement: "board",
    parent_task_id: "parent",
    approval_status: "approved",
    updated_at: "2026-08-12T12:00:00.000Z",
  };
  const rows = {
    target,
    parent: {
      id: "parent",
      task_type: "initiative",
      placement: null,
      parent_task_id: null,
      approval_status: "approved",
      updated_at: "2026-08-11T12:00:00.000Z",
    },
    child: {
      id: "child",
      task_type: "sub_issue",
      placement: null,
      parent_task_id: "target",
      approval_status: "not_required",
      updated_at: "2026-08-10T12:00:00.000Z",
    },
    related: {
      id: "related",
      task_type: "deliverable",
      placement: "backlog",
      parent_task_id: null,
      approval_status: "approved",
      updated_at: "2026-08-09T12:00:00.000Z",
    },
  };

  function resultFor(call) {
    if (options.failedTable === call.table) return { data: null, error: { message: "fixture failure" } };
    if (options.failedTables?.includes(call.table)) return { data: null, error: { message: "fixture failure" } };
    if (call.table === "active_tasks") {
      const id = call.eq.find(([field]) => field === "id")?.[1];
      const parentId = call.eq.find(([field]) => field === "parent_task_id")?.[1];
      const ids = call.in.find(([field]) => field === "id")?.[1];
      const columns = new Set(call.columns.split(",").map(column => column.trim()));
      const selectRow = (row) => Object.fromEntries(Object.entries(row).filter(([field]) => columns.has(field)));
      if (id === "target") return { data: options.missingTarget ? null : selectRow(target), error: null };
      if (id === "parent") return { data: selectRow(rows.parent), error: null };
      if (parentId === "target") {
        const scopedFilters = call.eq.filter(([key]) => key === "project_id" || key === "task_type");
        let data = (options.children || [rows.child]).filter(row => scopedFilters.every(([key, value]) => row[key] === value));
        const count = data.length;
        if (call.range) data = data.slice(call.range[0], call.range[1] + 1);
        if (options.upstreamCap) data = data.slice(0, options.upstreamCap);
        if (options.incompleteChildren && call.range?.[0] > 0) data = [];
        if (call.limits.length) data = data.slice(0, call.limits[0]);
        return { data: data.map(selectRow), count, error: null };
      }
      if (ids) return { data: Object.values(rows).filter(row => ids.includes(row.id)).map(selectRow), error: null };
      throw new Error("Task read was not constrained to an item, parent, or related IDs.");
    }
    if (call.table === "profiles") return { data: [{ id: "person", name: "Person" }], error: null };
    if (call.table === "projects") {
      return {
        data: {
          id: "findmydoc-founder-execution",
          name: "findmydoc Planning",
          range_label: "",
          review_objection_window_hours: 48,
          github_project_owner: "findmydoc-platform",
          github_project_number: 21,
        },
        error: null,
      };
    }
    if (call.table === "task_relationship_edges") {
      return call.eq.some(([field]) => field === "task_id")
        ? { data: [{ id: 1, task_id: "target", related_task_id: "related", relation_type: "relates_to", created_at: "2026-08-12T12:00:00.000Z" }], error: null }
        : { data: [], error: null };
    }
    if (call.table === "task_comments") return { data: [{ id: 1, task_id: "target" }], error: null };
    if (call.table === "planning_visible_external_comments") return { data: [], error: null };
    if (call.table === "task_blockers") return { data: [], error: null };
    if (call.table === "task_links") {
      const ids = call.in.find(([field]) => field === "task_id")?.[1] || [];
      const types = call.in.find(([field]) => field === "type")?.[1];
      let data = (options.links || []).filter((link) => ids.includes(link.task_id) && (!types || types.includes(link.type)));
      const count = data.length;
      if (call.range) data = data.slice(call.range[0], call.range[1] + 1);
      else data = data.slice(0, 1000);
      if (options.upstreamCap) data = data.slice(0, options.upstreamCap);
      return { data, count, error: null };
    }
    return { data: [], count: 0, error: null };
  }

  return {
    calls,
    rpc(name, args) {
      assert.equal(args.p_item_id, target.id);
      if (name === "planning_task_timeline") {
        assert.equal(args.p_limit, taskDetailReadLimits.activity);
        calls.push({ table: name });
        return options.failedTables?.includes(name)
          ? { data: null, error: { message: "fixture failure" } }
          : { data: { rows: options.activity || [], complete: true }, error: null };
      }
      assert.equal(name, "planning_detail_source");
      return { data: {
        source_revision: "source-1",
        observed_at: target.updated_at,
        valid_until: null,
        target_id: target.id,
        ancestor_ids: [rows.parent.id],
      }, error: null };
    },
    from(table) {
      const call = { table, eq: [], in: [], limits: [], orders: [] };
      calls.push(call);
      const query = {
        select(columns) { call.columns = columns; return query; },
        eq(field, value) { call.eq.push([field, value]); return query; },
        in(field, value) { call.in.push([field, value]); return query; },
        order(field, options) { call.orders.push([field, options]); return query; },
        limit(value) { call.limits.push(value); return query; },
        range(from, to) { call.range = [from, to]; return query; },
        returns() { return query; },
        maybeSingle() { return query; },
        single() { return query; },
        then(resolve, reject) { return Promise.resolve(resultFor(call)).then(resolve, reject); },
      };
      return query;
    },
  };
}

const { mapTaskRow } = await importTestModule("src/lib/planning-task-mappers.ts");
const { mapTaskAuditActivity } = await importTestModule("src/lib/planning-activity-mappers.ts");
const { subIssueEvidenceSummary } = await importTestModule("src/features/tasks/model/sub-issue-evidence.ts");
const { taskHasValidReviewEvidence } = await importTestModule("src/features/reviews/model/review-evidence.ts");

const { createSupabaseTaskDetailReadModel } = await importTestModule(
  "src/features/tasks/server/task-detail-read-model-supabase.ts",
  {
    "server-only": {},
    "@/features/tasks/model/task-detail-read-model": { taskDetailReadLimits },
    "@/lib/planning-row-mappers": {
      mapTaskAuditActivity,
      mapTaskBlocker: (row) => row,
      mapTaskComment: (row) => row,
      mapTaskExternalComment: (row) => row,
      mapTaskRelation: (row) => ({ id: row.id, taskId: row.task_id, relatedTaskId: row.related_task_id }),
      mapTaskReview: (row) => row,
    },
    "@/lib/planning-profile-mappers": { mapProfile: (row) => row },
    "@/lib/planning-sprint-mappers": { mapSprint: (row) => row },
    "@/lib/planning-read-model": { ACTIVE_TASKS_TABLE: "active_tasks" },
    "@/lib/planning-task-mappers": { mapTaskRow },
    "@/lib/sprint-review-window": { DEFAULT_REVIEW_OBJECTION_WINDOW_HOURS: 48 },
  },
);

test("detail evidence reads ordered links and provider PRs only for same-project direct Sub-Issues", async () => {
  const parent = "target";
  const project = "findmydoc-founder-execution";
  const direct = { id: "child", title: "Verify result", parent_task_id: parent, project_id: project, task_type: "sub_issue", sort_order: 1, evidence_link: "https://proof.example/legacy" };
  const sibling = { ...direct, id: "another-child", title: "Second source", sort_order: 2, evidence_link: null };
  const unrelated = [
    { ...direct, id: "foreign-project", project_id: "another-project" },
    { ...direct, id: "not-a-sub-issue", task_type: "initiative" },
  ];
  const links = [
    { id: 2, task_id: direct.id, type: "evidence", url: "https://proof.example/result", position: 1 },
    { id: 3, task_id: sibling.id, type: "github_pull_request", label: "Verify PR", url: "https://github.com/example/project/pull/42", position: 1, metadata: { repository: "example/project", number: 42, status: "merged" } },
    ...unrelated.map((task, index) => ({ id: index + 10, task_id: task.id, type: "evidence", url: "https://proof.example/foreign", position: 1 })),
  ];
  const supabase = createSupabaseFixture({ children: [direct, sibling, ...unrelated], links });
  const result = await createSupabaseTaskDetailReadModel(supabase).load(
    { itemId: parent, area: "child-evidence" },
    { authorized: true, actorProfileId: "person" },
  );

  assert.equal(result.status, "ready");
  assert.equal(result.model.readArea, "child-evidence");
  assert.equal(result.model.childEvidence.count, 3);
  assert.deepEqual(result.model.childEvidence.groups.map(group => [group.source.id, group.entries.map(link => link.url)]), [
    [direct.id, ["https://proof.example/result", "https://proof.example/legacy"]],
    [sibling.id, ["https://github.com/example/project/pull/42"]],
  ]);
  assert.equal(result.model.childEvidence.groups[1].entries[0].pullRequest.status, "merged");
  assert.deepEqual(result.model.children, []);
  assert.deepEqual(supabase.calls.filter(call => call.table === "task_links").map(call => call.in[0][1]), [[direct.id, sibling.id]]);
  assert.equal(supabase.calls.some(call => call.table === "task_comments" || call.table === "profiles"), false);
});

test("task detail read model rejects unauthorized reads before querying", async () => {
  const supabase = createSupabaseFixture();
  const result = await createSupabaseTaskDetailReadModel(supabase).load(
    { itemId: "target" },
    { authorized: false, actorProfileId: null },
  );
  assert.deepEqual(result, { status: "forbidden" });
  assert.equal(supabase.calls.length, 0);
});

test("task detail read model distinguishes not found from unavailable", async () => {
  const missing = createSupabaseFixture({ missingTarget: true });
  const missingResult = await createSupabaseTaskDetailReadModel(missing).load(
    { itemId: "target" },
    { authorized: true, actorProfileId: "person" },
  );
  assert.equal(missingResult.status, "notFound");
  assert.deepEqual(missingResult.people.map(({ id }) => id), ["person"]);

  const unavailable = createSupabaseFixture({ failedTable: "projects" });
  const unavailableResult = await createSupabaseTaskDetailReadModel(unavailable).load(
    { itemId: "target" },
    { authorized: true, actorProfileId: "person" },
  );
  assert.deepEqual(unavailableResult, { status: "unavailable" });
});

test("task detail read model returns complete targeted references in deterministic order", async () => {
  const supabase = createSupabaseFixture();
  const result = await createSupabaseTaskDetailReadModel(supabase).load(
    { itemId: " target " },
    { authorized: true, actorProfileId: "person" },
  );
  assert.equal(result.status, "ready");
  assert.equal(result.model.item.id, "target");
  assert.deepEqual(result.model.ancestors.map(({ id }) => id), ["parent"]);
  assert.deepEqual(result.model.children.map(({ id }) => id), ["child"]);
  assert.deepEqual(result.model.relatedItems.map(({ id }) => id), ["related"]);
  assert.equal(result.model.revision, "2026-08-12T12:00:00.000Z");

  const taskCalls = supabase.calls.filter(({ table }) => table === "active_tasks");
  assert.ok(taskCalls.every((call) => call.eq.length || call.in.length));
  assert.deepEqual(
    supabase.calls.find(({ table }) => table === "task_comments").limits,
    [taskDetailReadLimits.comments],
  );
  assert.equal(supabase.calls.filter(({ table }) => table === "planning_task_timeline").length, 1);
});

test("task detail exposes placement only for active Deliverables", async () => {
  const supabase = createSupabaseFixture();
  const readModel = createSupabaseTaskDetailReadModel(supabase);
  const context = { authorized: true, actorProfileId: "person" };

  for (const area of ["target", "children", "complete"]) {
    const result = await readModel.load({ itemId: "target", area }, context);
    assert.equal(result.status, "ready", area);
    assert.equal(result.model.item.placement, "board", area);
    assert.equal(Object.hasOwn(result.model.ancestors[0], "placement"), false, area);
    if (area !== "target") assert.equal(Object.hasOwn(result.model.children[0], "placement"), false, area);
    if (area === "complete") assert.equal(result.model.relatedItems[0].placement, "backlog", area);
  }
});

test("task detail publishes the recorded completion evidence even when its source link is gone", async () => {
  const historicalAt = "2026-08-12T10:00:00.000Z";
  const completedAt = "2026-08-12T11:00:00.000Z";
  const evidenceUrl = "https://example.com/pull/42";
  const supabase = createSupabaseFixture({ activity: [
    {
      id: 1, task_id: "target", action: "task.link_added", actor_profile_id: "person",
      message: "", payload: { note: "Original timeline entry" }, created_at: historicalAt,
    },
    {
      id: 2, task_id: "target", action: "planning_item.completed", actor_profile_id: "person",
      message: "", payload: {
        completionEvidence: { url: evidenceUrl, sourceTaskId: "child", sourceKind: "github_pull_request" },
      },
      created_at: completedAt,
    },
  ] });
  const readModel = createSupabaseTaskDetailReadModel(supabase);

  for (const area of ["timeline", "complete"]) {
    const result = await readModel.load({ itemId: "target", area }, { authorized: true, actorProfileId: "person" });
    assert.equal(result.status, "ready", area);
    assert.deepEqual(result.model.item.evidenceLinks, [], area);
    assert.deepEqual(result.model.activity.map(({ action, afterData, createdAt }) => ({ action, afterData, createdAt })), [
      { action: "task.link_added", afterData: { note: "Original timeline entry" }, createdAt: historicalAt },
      {
        action: "planning_item.completed",
        afterData: { completionEvidence: { url: evidenceUrl, sourceTaskId: "child" } },
        createdAt: completedAt,
      },
    ], area);
  }
});

test("task detail read model exposes degraded areas instead of empty-domain ambiguity", async () => {
  const supabase = createSupabaseFixture({
    failedTables: ["task_relationship_edges", "task_comments", "planning_task_timeline"],
  });
  const result = await createSupabaseTaskDetailReadModel(supabase).load(
    { itemId: "target" },
    { authorized: true, actorProfileId: "person" },
  );
  assert.equal(result.status, "degraded");
  assert.deepEqual(result.unavailable, ["relationships", "discussion", "timeline"]);
  assert.deepEqual(result.model.relationships, []);
  assert.deepEqual(result.model.discussion.comments, []);
  assert.deepEqual(result.model.activity, []);
});

test("task detail includes inherited evidence after the first 200 direct Sub-Issues", async () => {
  const children = Array.from({ length: 201 }, (_, index) => ({
    id: `child-${String(index + 1).padStart(3, "0")}`,
    title: `Sub-Issue ${index + 1}`, task_type: "sub_issue", parent_task_id: "target", sort_order: index,
  }));
  const supabase = createSupabaseFixture({ children, links: [{
    id: 1, task_id: "child-201", type: "evidence", label: "Test report", url: "https://example.com/proof", position: 0, metadata: {},
  }] });
  const result = await createSupabaseTaskDetailReadModel(supabase).load(
    { itemId: "target" }, { authorized: true, actorProfileId: "person" },
  );
  assert.equal(result.status, "ready");
  const evidence = subIssueEvidenceSummary(result.model.item, result.model.children);
  assert.equal(evidence.count, 1);
  assert.equal(evidence.groups[0].source.id, "child-201");
  assert.deepEqual(evidence.groups[0].entries.map(({ url }) => url), ["https://example.com/proof"]);
  assert.equal(taskHasValidReviewEvidence(result.model.item, result.model.children), true);
  assert.deepEqual(result.model.item.evidenceLinks, []);
});

test("task detail loads evidence links beyond the server response page", async () => {
  const links = Array.from({ length: 1001 }, (_, index) => ({
    id: index + 1, task_id: "child", type: index === 1000 ? "evidence" : "github_issue",
    label: "Reference", url: `https://example.com/reference/${index}`, position: index, metadata: {},
  }));
  const result = await createSupabaseTaskDetailReadModel(createSupabaseFixture({ links })).load(
    { itemId: "target" }, { authorized: true, actorProfileId: "person" },
  );
  assert.equal(result.status, "ready");
  assert.equal(subIssueEvidenceSummary(result.model.item, result.model.children).count, 1);
  assert.equal(taskHasValidReviewEvidence(result.model.item, result.model.children), true);
});


test("task detail enumerates direct children and supporting evidence below the requested upstream page size", async () => {
  const children = Array.from({ length: 9 }, (_, index) => ({
    id: `capped-child-${index + 1}`, title: `Child ${index + 1}`, task_type: "sub_issue",
    parent_task_id: "target", sort_order: index,
  }));
  const links = Array.from({ length: 8 }, (_, index) => ({
    id: index + 1, task_id: "capped-child-9", type: index === 7 ? "evidence" : "github_issue",
    label: "Reference", url: `https://example.com/capped/${index}`, position: index, metadata: {},
  }));
  const result = await createSupabaseTaskDetailReadModel(createSupabaseFixture({ children, links, upstreamCap: 3 })).load(
    { itemId: "target" }, { authorized: true, actorProfileId: "person" },
  );
  assert.equal(result.status, "ready");
  assert.deepEqual(result.model.children.map(child => child.id), [
    "capped-child-1", "capped-child-2", "capped-child-3", "capped-child-4", "capped-child-5",
    "capped-child-6", "capped-child-7", "capped-child-8", "capped-child-9",
  ]);
  assert.equal(subIssueEvidenceSummary(result.model.item, result.model.children).count, 1);
});


test("task detail reports an interrupted counted child list unavailable instead of complete", async () => {
  const children = Array.from({ length: 9 }, (_, index) => ({ id: `child-${index}`, task_type: "sub_issue", parent_task_id: "target" }));
  const result = await createSupabaseTaskDetailReadModel(createSupabaseFixture({ children, upstreamCap: 3, incompleteChildren: true })).load(
    { itemId: "target" }, { authorized: true, actorProfileId: "person" },
  );
  assert.deepEqual(result, { status: "unavailable" });
});
