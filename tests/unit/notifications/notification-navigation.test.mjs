import assert from "node:assert/strict";
import { test } from "vitest";
import { importTestModule } from "../../helpers/vitest-module.mjs";

const { navigateAfterNotificationStatusUpdate } = await importTestModule(
  "src/features/notifications/model/notification-navigation.ts",
);

test("notification navigation waits for status persistence to finish", async () => {
  const lifecycle = [];
  let finishPersistence;
  const persistenceFinished = new Promise((resolve) => {
    finishPersistence = resolve;
  });

  const navigation = navigateAfterNotificationStatusUpdate(
    async () => {
      lifecycle.push("persistence-started");
      await persistenceFinished;
      lifecycle.push("persistence-finished");
      return { ok: true, phase: "saved" };
    },
    () => lifecycle.push("navigation-started"),
    () => true,
  );

  assert.deepEqual(lifecycle, ["persistence-started"]);

  finishPersistence();
  await navigation;

  assert.deepEqual(lifecycle, [
    "persistence-started",
    "persistence-finished",
    "navigation-started",
  ]);
});


test.each(["rejected", "unconfirmed", "session-ended"])("a %s notification cannot navigate", async phase => {
  const destinations = [];
  await navigateAfterNotificationStatusUpdate(
    async () => ({ ok: false, phase }),
    () => destinations.push("/tasks/a"),
    () => true,
  );
  assert.deepEqual(destinations, []);
});

test("a previous notification cannot redirect after a later choice wins", async () => {
  const destinations = [];
  let finish;
  const earlier = new Promise(resolve => { finish = resolve; });
  let current = "a";
  const first = navigateAfterNotificationStatusUpdate(() => earlier, () => destinations.push("/tasks/a"), () => current === "a");
  current = "b";
  await navigateAfterNotificationStatusUpdate(
    async () => ({ ok: true, phase: "saved" }),
    () => destinations.push("/tasks/b"),
    () => current === "b",
  );
  finish({ ok: true, phase: "saved" });
  await first;
  assert.deepEqual(destinations, ["/tasks/b"]);
});

test("notification links keep ordinary events and current initiatives reachable while stale links stay in the inbox", async () => {
  const { notificationTarget } = await importTestModule("src/features/notifications/model/notification-target.ts");
  const inbox = { workspace: "notifications", href: "/notifications" };
  assert.deepEqual(notificationTarget({ type: "sprint.review_due", entityType: "sprint", entityId: "old", targetPath: "/sprint" }), inbox);
  assert.deepEqual(notificationTarget({ type: "task.review_rework", entityType: "task", entityId: "old", targetPath: "/tasks/old" }), inbox);
  assert.deepEqual(notificationTarget({ type: "task.mention", entityType: "task", entityId: "active", targetPath: "/sprint?task=active" }), { workspace: "planning", href: "/tasks/active", taskId: "active" });
  assert.deepEqual(notificationTarget({ type: "initiative.proposed", entityType: "initiative", entityId: "a/b" }), { workspace: "backlog", href: "/backlog?backlog.level=initiative" });
  assert.deepEqual(notificationTarget({ type: "event.upcoming", entityType: "founder_event", entityId: "2" }), { workspace: "events", href: "/events" });
});
