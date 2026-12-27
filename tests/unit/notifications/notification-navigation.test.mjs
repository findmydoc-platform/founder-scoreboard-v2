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
    },
    () => lifecycle.push("navigation-started"),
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


test("notification links keep ordinary events and current initiatives reachable while stale links stay in the inbox", async () => {
  const { notificationTarget } = await importTestModule("src/features/notifications/model/notification-target.ts");
  const inbox = { workspace: "notifications", href: "/notifications" };
  assert.deepEqual(notificationTarget({ type: "sprint.review_due", entityType: "sprint", entityId: "old", targetPath: "/sprint" }), inbox);
  assert.deepEqual(notificationTarget({ type: "task.review_rework", entityType: "task", entityId: "old", targetPath: "/tasks/old" }), inbox);
  assert.deepEqual(notificationTarget({ type: "task.mention", entityType: "task", entityId: "active", targetPath: "/sprint?task=active" }), { workspace: "planning", href: "/tasks/active", taskId: "active" });
  assert.deepEqual(notificationTarget({ type: "initiative.proposed", entityType: "initiative", entityId: "a/b" }), { workspace: "backlog", href: "/backlog?backlog.level=initiative" });
  assert.deepEqual(notificationTarget({ type: "event.upcoming", entityType: "founder_event", entityId: "2" }), { workspace: "events", href: "/events" });
});
