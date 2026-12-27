import assert from "node:assert/strict";
import { test } from "vitest";
import { importTestModule } from "../../helpers/vitest-module.mjs";

const productUpdateSelection = await importTestModule(
  "src/features/product-updates/model/product-update-selection.ts",
  {},
);
const featureTourSelection = await importTestModule(
  "src/features/product-tours/model/feature-tour-selection.ts",
  {},
);

const update = { id: "feature", featureTourId: "guide", releasedAt: "2026-12-24", expiresAt: "2027-01-23" };
const guide = { id: "guide", productUpdateId: update.id, steps: [{}] };
const permanent = { id: "planning", workspaceScope: "planning", steps: [{}] };

test("linked tours are available through the end of the last UTC day, including explicit requests and resumes", () => {
  const available = now => featureTourSelection.selectAvailableFeatureTours([guide, permanent], [update], new Date(now));
  assert.deepEqual(available("2026-12-23T23:59:59.999Z"), [permanent]);
  assert.deepEqual(available("2026-12-24T00:00:00.000Z"), [guide, permanent]);
  assert.deepEqual(available("2027-01-23T23:59:59.999Z"), [guide, permanent]);
  const expired = available("2027-01-24T00:00:00.000Z");
  assert.deepEqual(expired, [permanent]);
  assert.equal(featureTourSelection.selectNextFeatureTour(expired, "planning", "user", []), permanent);
  assert.equal(featureTourSelection.selectNextFeatureTour(expired, "team", "user", []), undefined);
  assert.equal(featureTourSelection.selectNextFeatureTour(expired, "planning", "user", [{ profileId: "user", tourId: permanent.id }]), undefined);
});

test("missing, draft and mismatched updates cannot expose a linked tour", () => {
  const now = new Date("2026-12-27T12:00:00.000Z");
  for (const updates of [[], [{ ...update, draft: true }], [{ ...update, featureTourId: "other" }], [{ ...update, id: "other" }]]) {
    assert.deepEqual(featureTourSelection.selectAvailableFeatureTours([guide, permanent], updates, now), [permanent]);
  }
});

test("a scheduled update enters both the gallery and the unseen queue on its UTC release day", () => {
  const update = { id: "scheduled", releasedAt: "2026-12-24", expiresAt: "2027-01-23" };
  const before = new Date("2026-12-23T23:59:59.999Z");
  const release = new Date("2026-12-24T00:00:00Z");
  assert.deepEqual(productUpdateSelection.selectActiveProductUpdates([update], before), []);
  assert.deepEqual(productUpdateSelection.selectUnseenProductUpdates([update], [], before), []);
  assert.deepEqual(productUpdateSelection.selectUnseenProductUpdates([update], [], release), [update]);
});

test("draft updates stay out of automatic announcements until publication", () => {
  const now = new Date("2026-12-25");
  const unseen = productUpdateSelection.selectUnseenProductUpdates;
  assert.deepEqual(unseen([{ ...update, draft: true }], [], now), []);
  assert.deepEqual(unseen([update], [], now), [update]);
  assert.deepEqual(unseen([update], [update.id], now), []);
});
