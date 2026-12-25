import assert from "node:assert/strict";
import { test } from "vitest";
import { importTestModule } from "../../helpers/vitest-module.mjs";

const catalog = await importTestModule("src/lib/notification-catalog.ts");
const platform = {
  isOperationalLeadRole: (role) => role === "ceo" || role === "deputy",
};
const status = {
  normalizeStatus: (value) => value || "Offen",
};
const resolution = await importTestModule("src/lib/notification-resolution.ts", {
  "./notification-catalog": catalog,
  "./planning-read-model": { ACTIVE_TASKS_TABLE: "active_tasks" },
  "./platform": platform,
  "./status": status,
});
const lifecycle = await importTestModule("src/lib/notification-lifecycle.ts", {
  "./platform": platform,
});

const now = new Date("2026-07-11T10:00:00.000Z");
const baseTask = {
  id: "task-1",
  status: "In Arbeit",
  assignee: "founder-1",
  owner: "founder-1",
  taskType: "deliverable",
  fixedDate: "2026-07-10",
};
const baseEvent = {
  id: 7,
  status: "planned",
  startsAt: "2026-07-15T10:00:00.000Z",
  audienceMode: "selected",
  participantProfileIds: ["founder-1"],
  reminderDaysBefore: 7,
};
const baseNotification = {
  id: 1,
  type: "task.deadline_overdue",
  actorProfileId: "ceo-1",
  recipientProfileId: "founder-1",
  entityType: "task",
  entityId: "task-1",
  title: "Deadline",
  body: "",
  status: "pending",
  seenAt: "",
  dismissedAt: "",
  resolvedAt: "",
  resolutionReason: "",
  createdAt: "2026-07-11T09:00:00.000Z",
};

function context(patch = {}) {
  return {
    tasks: new Map([[baseTask.id, baseTask]]),
    blockers: new Map([[baseTask.id, [{ id: 1, taskId: baseTask.id, status: "open" }]]]),
    events: new Map([["7", baseEvent]]),
    profileRoles: new Map([
      ["ceo-1", "ceo"],
      ["deputy-1", "deputy"],
      ["founder-1", "founder"],
    ]),
    ...patch,
  };
}

test("notification catalog centralizes lifecycle display and delivery rules", () => {
  assert.equal(catalog.notificationDefinition("initiative.proposed").lifecycle, "actionable");
  assert.equal(catalog.notificationDefinition("task.comment").lifecycle, "informational");
  assert.equal(catalog.notificationTypeLabel("task.blocker_reported"), "Blocker");
  assert.equal(catalog.shouldSendToGoogleChatDm("task.comment"), false);
  assert.equal(catalog.shouldSendToGoogleChatDigest("event.upcoming"), true);
});

test.each([
  ["task.review_requested", "task"], ["task.review_rework", "task"], ["task.review_reopened", "task"],
  ["task.review_completed", "task"], ["sprint.task_carried_over", "task"],
  ["sprint.review_due", "sprint"], ["meeting.attendance_updated", "meeting"], ["task.proposed", "task"],
  ["planning_item.returned", "task"], ["planning_item.rejected", "task"],
])("%s for %s retires without source reads and preserves completed history", (type, entityType) => {
  const event = { ...baseNotification, type, entityType };
  assert.deepEqual(resolution.notificationResolution(event, {}, now), { reason: "notification_retired" });
  assert.equal(resolution.notificationResolution({ ...event, status: "sent" }, {}, now), null);
  assert.equal(catalog.canDeliverNotificationInGoogleChat(type, entityType), false);
  assert.equal(catalog.isVisibleNotification(type, entityType), false);
});

test("only proposed initiatives need a lead decision and returned initiatives stay actionable while in draft", () => {
  const proposal = { ...baseNotification, type: "initiative.proposed", entityType: "initiative", recipientProfileId: "ceo-1" };
  const initiative = { ...baseTask, taskType: "initiative", approvalStatus: "proposed", approvalRevision: 7, proposedById: "founder-1" };
  const basis = patch => context({ tasks: new Map([[baseTask.id, { ...initiative, ...patch }]]) });
  assert.equal(resolution.notificationResolution(proposal, basis({}), now), null);
  assert.equal(resolution.notificationResolution({ ...proposal, recipientProfileId: "founder-1" }, basis({}), now).reason, "recipient_changed");
  assert.equal(resolution.notificationResolution(proposal, basis({ approvalStatus: "approved" }), now).reason, "proposal_closed");
  assert.equal(resolution.notificationResolution(proposal, basis({ taskType: "deliverable" }), now).reason, "source_deleted");
  const returned = { ...proposal, type: "planning_item.returned", recipientProfileId: "founder-1" };
  assert.equal(resolution.notificationResolution(returned, basis({ approvalStatus: "draft" }), now), null);
  assert.equal(resolution.notificationResolution(returned, basis({}), now).reason, "proposal_closed");
  assert.equal(resolution.notificationResolution({ ...returned, recipientProfileId: "" }, basis({ approvalStatus: "draft" }), now).reason, "recipient_changed");
  assert.equal(resolution.notificationResolution({ ...proposal, dedupeKey: "initiative.proposed:initiative:task-1:revision:6" }, basis({}), now).reason, "proposal_closed");
  const approved = { ...returned, type: "planning_item.approved", dedupeKey: "planning_item.approved:initiative:task-1:revision:7" };
  assert.equal(resolution.notificationResolution(approved, basis({ approvalStatus: "approved" }), now), null);
  assert.equal(resolution.notificationResolution(approved, basis({ approvalStatus: "approved", approvalRevision: undefined }), now).reason, "proposal_closed");
  assert.equal(resolution.notificationResolution(approved, basis({ approvalStatus: "approved", proposedById: "other" }), now).reason, "recipient_changed");
});

test("deadlines blockers events and deleted targets reconcile by source truth", () => {
  const deadline = { ...baseNotification, type: "task.deadline_overdue", recipientProfileId: "founder-1" };
  assert.equal(resolution.notificationResolution(deadline, context(), now), null);
  assert.equal(
    resolution.notificationResolution(deadline, context({ tasks: new Map([[baseTask.id, { ...baseTask, fixedDate: "2026-07-20" }]]) }), now).reason,
    "deadline_changed",
  );

  const blocker = { ...baseNotification, type: "task.blocker_reported", recipientProfileId: "ceo-1" };
  assert.equal(resolution.notificationResolution(blocker, context(), now), null);
  assert.equal(resolution.notificationResolution(blocker, context({ blockers: new Map([[baseTask.id, []]]) }), now).reason, "blocker_resolved");

  assert.equal(resolution.notificationResolution(deadline, context({ tasks: new Map([[baseTask.id, { ...baseTask, status: "Erledigt" }]]) }), now).reason, "deadline_completed");
  assert.equal(resolution.notificationResolution(deadline, context({ tasks: new Map([[baseTask.id, { ...baseTask, owner: "other", assignee: "other" }]]) }), now).reason, "recipient_changed");

  const event = { ...baseNotification, type: "event.upcoming", recipientProfileId: "founder-1", entityType: "founder_event", entityId: "7" };
  assert.equal(resolution.notificationResolution(event, context(), now), null);
  assert.equal(
    resolution.notificationResolution(event, context({ events: new Map([["7", { ...baseEvent, participantProfileIds: ["other"] }]]) }), now).reason,
    "recipient_changed",
  );
  assert.equal(
    resolution.notificationResolution(event, context({ events: new Map([["7", { ...baseEvent, startsAt: "2026-08-15T10:00:00.000Z" }]]) }), now).reason,
    "event_outside_reminder_window",
  );

  const informational = { ...baseNotification, type: "task.comment" };
  assert.equal(resolution.notificationResolution(informational, context(), now), null);
  assert.equal(resolution.notificationResolution(informational, context({ tasks: new Map() }), now).reason, "source_deleted");
  assert.equal(resolution.notificationResolution({ ...baseNotification, type: "unknown.type" }, context(), now), undefined);
  assert.equal(resolution.notificationResolution(event, context({ events: undefined }), now), undefined);
});

test("pure reconciliation rules process more than one hundred open events", () => {
  const events = Array.from({ length: 125 }, (_, index) => ({ ...baseNotification, id: index + 1, type: "task.comment" }));
  const resolved = events.filter((event) => resolution.notificationResolution(event, context({ tasks: new Map() }), now));
  assert.equal(resolved.length, 125);
});

function fakeReconciliationSupabase(rows, { taskError = false, nullTasks = false, founderRows = [], onFilter = () => {}, onUpdate = () => {}, onRead = () => {}, failingTables = [] } = {}) {
  const updated = [];
  return {
    updated,
    from(table) {
      if (table !== "notification_events") {
        onRead(table);
        return {
          select() { return this; },
          in() {
            const response = Promise.resolve({
              data: table === "active_tasks" && nullTasks ? null : table === "founder_events" ? founderRows : [],
              error: table === "active_tasks" && taskError || failingTables.includes(table) ? { message: "source unavailable" } : null,
            });
            response.abortSignal = () => response;
            return response;
          },
        };
      }

      let mode = "select";
      let cursor = 0;
      let limit = 200;
      let payload = null;
      let ids = [];
      const query = {
        select() { mode = "select"; return query; },
        update(value) { mode = "update"; payload = value; return query; },
        eq() {
          if (mode === "update") {
            for (const row of rows.filter((item) => ids.includes(item.id) && item.status === "pending")) {
              Object.assign(row, payload);
              updated.push(row.id);
            }
            onUpdate();
            return Promise.resolve({ data: null, error: null });
          }
          return query;
        },
        gt(_column, value) { cursor = value; return query; },
        order() { return query; },
        abortSignal() { return query; },
        limit(value) { limit = value; return query; },
        or(value) { onFilter(value); return query; },
        in(_column, value) { ids = value; return query; },
        then(resolve) {
          const data = rows.filter((row) => row.status === "pending" && row.id > cursor).slice(0, limit);
          return Promise.resolve(resolve({ data, error: null }));
        },
      };
      return query;
    },
  };
}

test("server reconciliation paginates beyond one hundred and fails safe on source errors", async () => {
  const rows = Array.from({ length: 125 }, (_, index) => ({
    id: index + 1,
    type: "task.comment",
    actor_profile_id: null,
    recipient_profile_id: null,
    entity_type: "task",
    entity_id: `deleted-${index}`,
    title: "Deleted task",
    body: null,
    status: "pending",
    seen_at: null,
    dismissed_at: null,
    resolved_at: null,
    resolution_reason: null,
    created_at: now.toISOString(),
  }));
  const database = fakeReconciliationSupabase(rows);
  const result = await resolution.reconcileNotificationEvents(database, { pageSize: 40, now });
  assert.deepEqual({ ok: result.ok, checked: result.checked, resolved: result.resolved }, { ok: true, checked: 125, resolved: 125 });
  assert.equal(database.updated.length, 125);

  const sourceFailureRows = rows.map((row, index) => ({ ...row, id: index + 200, status: "pending", resolved_at: null, resolution_reason: null }));
  const failingDatabase = fakeReconciliationSupabase(sourceFailureRows, { taskError: true });
  const failSafeResult = await resolution.reconcileNotificationEvents(failingDatabase, { pageSize: 40, now });
  assert.deepEqual({ ok: failSafeResult.ok, checked: failSafeResult.checked, resolved: failSafeResult.resolved }, { ok: true, checked: 125, resolved: 0 });
  assert.equal(failingDatabase.updated.length, 0);
});

test("reconciliation only reads blocker and role basis for notification types that need them", async () => {
  const makeRow = (id, type, entityType, entityId, recipient = "recipient") => ({ id, type, entity_type: entityType,
    entity_id: entityId, recipient_profile_id: recipient, actor_profile_id: null, title: type, body: null, status: "pending",
    seen_at: null, dismissed_at: null, resolved_at: null, resolution_reason: null, created_at: now.toISOString() });
  const reads = [];
  const database = fakeReconciliationSupabase([makeRow(1, "task.mention", "task", "t1"), makeRow(2, "meeting.attendance_updated", "meeting", "2")], { onRead: table => reads.push(table) });
  const result = await resolution.reconcileNotificationEvents(database, { now, requireCompleteBasis: true });
  assert.equal(result.ok, true);
  assert.equal(reads.includes("task_blockers"), false);
  assert.equal(reads.includes("profiles"), false);
  assert.deepEqual(reads, ["active_tasks"]);
  assert.deepEqual(database.updated, [1, 2]);
});

test.each(["task.blocker_reported", "initiative.proposed", "event.upcoming"])("%s requires its recipient role basis", async type => {
  const row = { id: 1, type, entity_type: type === "event.upcoming" ? "founder_event" : type === "initiative.proposed" ? "initiative" : "task", entity_id: "7", recipient_profile_id: "recipient", actor_profile_id: null, title: type, body: null, status: "pending", seen_at: null, dismissed_at: null, resolved_at: null, resolution_reason: null, created_at: now.toISOString() };
  const reads = [];
  const database = fakeReconciliationSupabase([row], { onRead: table => reads.push(table), failingTables: ["profiles"] });
  const result = await resolution.reconcileNotificationEvents(database, { now, requireCompleteBasis: true });
  assert.equal(result.ok, false);
  assert.ok(reads.includes("profiles"));
  assert.equal(database.updated.length, 0);
});

test("a reported blocker requires the blocker basis", async () => {
  const row = { id: 1, type: "task.blocker_reported", entity_type: "task", entity_id: "t1", recipient_profile_id: "recipient", actor_profile_id: null, title: "Blocker", body: null, status: "pending", seen_at: null, dismissed_at: null, resolved_at: null, resolution_reason: null, created_at: now.toISOString() };
  const reads = [];
  const database = fakeReconciliationSupabase([row], { onRead: table => reads.push(table), failingTables: ["task_blockers"] });
  const result = await resolution.reconcileNotificationEvents(database, { now, requireCompleteBasis: true });
  assert.equal(result.ok, false);
  assert.ok(reads.includes("task_blockers"));
  assert.equal(database.updated.length, 0);
});

test("a complete notification count cannot certify reconciliation when a required target read fails", async () => {
  const rows = [{ id: 1, type: "task.comment", actor_profile_id: null, recipient_profile_id: null,
    entity_type: "task", entity_id: "unavailable-target", title: "Target", body: null, status: "pending", seen_at: null,
    dismissed_at: null, resolved_at: null, resolution_reason: null, created_at: now.toISOString() }];
  const database = fakeReconciliationSupabase(rows, { taskError: true });
  const result = await resolution.reconcileNotificationEvents(database, { now, requireCompleteBasis: true });
  assert.equal(result.ok, false);
  assert.equal(database.updated.length, 0);
});

test("a missing target response is unknown, not evidence of a deleted target", async () => {
  const rows = [{ id: 1, type: "task.comment", actor_profile_id: null, recipient_profile_id: null,
    entity_type: "task", entity_id: "unknown-target", title: "Target", body: null, status: "pending", seen_at: null,
    dismissed_at: null, resolved_at: null, resolution_reason: null, created_at: now.toISOString() }];
  const database = fakeReconciliationSupabase(rows, { nullTasks: true });
  const result = await resolution.reconcileNotificationEvents(database, { now, requireCompleteBasis: true });
  assert.equal(result.ok, false);
  assert.equal(database.updated.length, 0);
});

test("a reconciled notification receipt expires by the next event time boundary", async () => {
  const rows = [{ id: 1, type: "event.upcoming", actor_profile_id: null, recipient_profile_id: null,
    entity_type: "founder_event", entity_id: "7", title: "Event", body: null, status: "pending", seen_at: null,
    dismissed_at: null, resolved_at: null, resolution_reason: null, created_at: now.toISOString() }];
  const database = fakeReconciliationSupabase(rows, { founderRows: [{ id: 7, status: "planned", starts_at: "2026-07-11T10:10:00.000Z", audience_mode: "all", participant_profile_ids: [], reminder_days_before: 1 }] });
  const result = await resolution.reconcileNotificationEvents(database, { now, requireCompleteBasis: true });
  assert.equal(result.ok, true);
  assert.equal(result.validUntil, "2026-07-11T10:10:00.000Z");
});

test("team reconciliation keeps an unusual actor identity inside its recipient filter", async () => {
  let filter;
  const database = fakeReconciliationSupabase([], { onFilter: value => { filter = value; } });
  const result = await resolution.reconcileNotificationEvents(database, { currentProfileId: 'lead),recipient_profile_id.eq.other"\\', platformRole: "ceo" });
  assert.equal(result.ok, true);
  assert.equal(filter, 'recipient_profile_id.eq."lead),recipient_profile_id.eq.other\\"\\\\",recipient_profile_id.is.null');
});

test("a cancelled notification reconciliation does not begin protected reads", async () => {
  let reads = 0;
  const controller = new AbortController(); controller.abort();
  const database = { from() { reads++; throw new Error("Unexpected read"); } };
  const result = await resolution.reconcileNotificationEvents(database, { now, requireCompleteBasis: true, signal: controller.signal });
  assert.equal(result.ok, false);
  assert.equal(reads, 0);
});

test("cancellation during a notification-page read stops target reads before any status write", async () => {
  const controller = new AbortController();
  const tables = [];
  const row = { id: 1, type: "task.comment", actor_profile_id: null, recipient_profile_id: null,
    entity_type: "task", entity_id: "target", title: "Target", body: null, status: "pending", seen_at: null,
    dismissed_at: null, resolved_at: null, resolution_reason: null, created_at: now.toISOString() };
  const query = {
    select() { return query; }, eq() { return query; }, gt() { return query; }, order() { return query; }, limit() { return query; },
    abortSignal(signal) { assert.equal(signal, controller.signal); return query; },
    then(resolve) { controller.abort(); return Promise.resolve(resolve({ data: [row], error: null })); },
  };
  const database = { from(table) { tables.push(table); if (table !== "notification_events") throw new Error("Unexpected target read"); return query; } };
  const result = await resolution.reconcileNotificationEvents(database, { now, requireCompleteBasis: true, signal: controller.signal });
  assert.equal(result.ok, false);
  assert.deepEqual(tables, ["notification_events"]);
});

test("cancelling the caller does not cancel a notification status write already dispatched", async () => {
  const controller = new AbortController();
  const rows = [{ id: 1, type: "task.comment", actor_profile_id: null, recipient_profile_id: null,
    entity_type: "task", entity_id: "deleted-target", title: "Target", body: null, status: "pending", seen_at: null,
    dismissed_at: null, resolved_at: null, resolution_reason: null, created_at: now.toISOString() }];
  const database = fakeReconciliationSupabase(rows, { onUpdate: () => controller.abort() });
  const result = await resolution.reconcileNotificationEvents(database, { now, requireCompleteBasis: true, signal: controller.signal });
  assert.equal(result.ok, true);
  assert.deepEqual(database.updated, [1]);
  assert.equal(rows[0].status, "resolved");
});

test("user lifecycle actions keep seen open and reserve team notifications for operational leads", () => {
  assert.equal(lifecycle.canManageNotificationEvent({ id: "viewer-1", platformRole: "viewer" }, "viewer-1"), true);
  assert.equal(lifecycle.canManageNotificationEvent({ id: "ceo-1", platformRole: "ceo" }, "viewer-1"), false);
  assert.equal(lifecycle.canManageNotificationEvent({ id: "ceo-1", platformRole: "ceo" }, null), true);
  assert.equal(lifecycle.canManageNotificationEvent({ id: "founder-1", platformRole: "founder" }, null), false);

  const seen = lifecycle.applyLocalNotificationAction(baseNotification, "seen", now);
  assert.equal(seen.status, "pending");
  assert.equal(seen.seenAt, now.toISOString());
  const dismissed = lifecycle.applyLocalNotificationAction(seen, "dismiss", now);
  assert.equal(dismissed.status, "dismissed");
  assert.equal(dismissed.dismissedAt, now.toISOString());
});

test("shared read-only reconciliation never performs required lifecycle writes", async () => {
  const row = { id: 1, type: "task.mention", entity_type: "task", entity_id: "deleted-target", recipient_profile_id: "recipient", actor_profile_id: null, title: "Mention", body: null, status: "pending", seen_at: null, dismissed_at: null, resolved_at: null, resolution_reason: null, created_at: now.toISOString() };
  const database = fakeReconciliationSupabase([row]);
  const shared = await resolution.reconcileNotificationEvents(database, { now, requireCompleteBasis: true, readOnlyShared: true });
  assert.equal(shared.ok, false);
  assert.equal(database.updated.length, 0);
  const independent = await resolution.reconcileNotificationEvents(database, { now, requireCompleteBasis: true });
  assert.equal(independent.ok, true);
  assert.deepEqual(database.updated, [1]);
});
