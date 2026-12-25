import assert from "node:assert/strict";
import { test } from "vitest";
import { importTestModule } from "../../helpers/vitest-module.mjs";

const decisionPolicy = await importTestModule("src/lib/approval-decision-policy.ts");
const approvalDomain = await importTestModule("src/features/planning/model/approval-domain.ts");
const notificationCatalog = await importTestModule("src/lib/notification-catalog.ts");

test("approval decision notes are trimmed, conditionally required, and bounded", () => {
  assert.deepEqual(decisionPolicy.validateApprovalDecisionNote("approve", undefined), { ok: true, note: null });
  assert.deepEqual(decisionPolicy.validateApprovalDecisionNote("approve", " optional "), { ok: true, note: "optional" });
  assert.deepEqual(decisionPolicy.validateApprovalDecisionNote("reject", "   "), { ok: false, reason: "required" });
  assert.deepEqual(decisionPolicy.validateApprovalDecisionNote("return_to_draft", " Bitte schärfen. "), {
    ok: true,
    note: "Bitte schärfen.",
  });
  assert.deepEqual(
    decisionPolicy.validateApprovalDecisionNote("reject", "x".repeat(decisionPolicy.APPROVAL_DECISION_NOTE_MAX_LENGTH + 1)),
    { ok: false, reason: "too_long" },
  );
});

test("return affordances match the server role and state contract", () => {
  const proposedInitiative = { approvalStatus: "proposed" };
  assert.equal(approvalDomain.canReturnInitiativeForRevision(proposedInitiative, { platformRole: "ceo" }), true);
  assert.equal(approvalDomain.canReturnInitiativeForRevision(proposedInitiative, { platformRole: "deputy" }), true);
  assert.equal(approvalDomain.canReturnInitiativeForRevision(proposedInitiative, { platformRole: "founder" }), false);
  assert.equal(approvalDomain.canReturnInitiativeForRevision({ approvalStatus: "approved" }, { platformRole: "ceo" }), false);

});

test("Deputies can decide proposed Initiatives while Founder and Viewer cannot", () => {
  const proposedInitiative = { approvalStatus: "proposed" };

  assert.equal(approvalDomain.canDecideInitiativeApproval(proposedInitiative, { platformRole: "ceo" }), true);
  assert.equal(approvalDomain.canDecideInitiativeApproval(proposedInitiative, { platformRole: "deputy" }), true);
  assert.equal(approvalDomain.canDecideInitiativeApproval(proposedInitiative, { platformRole: "founder" }), false);
  assert.equal(approvalDomain.canDecideInitiativeApproval(proposedInitiative, { platformRole: "viewer" }), false);
});

test("only the current rejection or return reason is exposed by the approval view model", () => {
  assert.equal(approvalDomain.currentApprovalDecisionReason({ approvalStatus: "draft", decisionNote: "Bitte überarbeiten." }), "Bitte überarbeiten.");
  assert.equal(approvalDomain.currentApprovalDecisionReason({ approvalStatus: "rejected", decisionNote: "Passt nicht zum Ziel." }), "Passt nicht zum Ziel.");
  assert.equal(approvalDomain.currentApprovalDecisionReason({ approvalStatus: "approved", decisionNote: "Freigegeben." }), "");
  assert.equal(approvalDomain.currentApprovalDecisionReason({ approvalStatus: "proposed", decisionNote: "Alt" }), "");
});


test("returned planning items use the existing personal Google Chat delivery pipeline", () => {
  const definition = notificationCatalog.notificationDefinition("planning_item.returned");
  assert.equal(definition.lifecycle, "actionable");
  assert.equal(notificationCatalog.shouldSendToGoogleChatDigest("planning_item.returned"), true);
  assert.equal(notificationCatalog.shouldSendToGoogleChatDm("planning_item.returned"), true);
});
