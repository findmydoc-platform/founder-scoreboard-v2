import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "vitest";

import { importTestModule } from "../../helpers/vitest-module.mjs";

async function loadContract() {
  return importTestModule(
    "src/features/planning-items/model/planning-items-team-dependency-contract.ts",
  );
}

test("dependency PATCH parsing keeps direction relative to the target item", async () => {
  const contract = await loadContract();

  assert.deepEqual(contract.parseTeamPlanningDependency({
    operation: "add",
    direction: "blocked_by",
    relatedItemId: " blocker ",
    note: " Waiting for approval ",
  }), {
    ok: true,
    dependency: {
      operation: "add",
      direction: "blocked_by",
      relatedItemId: "blocker",
      note: "Waiting for approval",
    },
  });

  assert.deepEqual(contract.parseTeamPlanningDependency({
    operation: "remove",
    relationshipId: 41,
  }), {
    ok: true,
    dependency: { operation: "remove", relationshipId: 41 },
  });
});

test("dependency PATCH parsing rejects unsupported directions, fields, and long notes", async () => {
  const contract = await loadContract();

  assert.equal(contract.parseTeamPlanningDependency({
    operation: "add",
    direction: "relates_to",
    relatedItemId: "target",
  }).ok, false);
  assert.equal(contract.parseTeamPlanningDependency({
    operation: "add",
    direction: "blocks",
    relatedItemId: "target",
    note: "x".repeat(501),
  }).ok, false);
  assert.equal(contract.parseTeamPlanningDependency({
    operation: "add",
    direction: "blocks",
    relatedItemId: "target",
    note: null,
  }).ok, false);
  assert.equal(contract.parseTeamPlanningDependency({
    operation: "remove",
    relationshipId: 41,
    note: "not allowed",
  }).ok, false);
});

test("canonical dependencies collapse storage direction into blocked and blocking items", async () => {
  const contract = await loadContract();

  assert.deepEqual(contract.canonicalPlanningDependency({
    id: 41,
    taskId: "blocked",
    relatedTaskId: "blocker",
    relationType: "blocked_by",
    note: "Wait",
  }), {
    relationshipId: 41,
    blockedItemId: "blocked",
    blockingItemId: "blocker",
    note: "Wait",
  });
  assert.deepEqual(contract.canonicalPlanningDependency({
    id: 42,
    taskId: "blocker",
    relatedTaskId: "blocked",
    relationType: "blocks",
    note: "Wait",
  }), {
    relationshipId: 42,
    blockedItemId: "blocked",
    blockingItemId: "blocker",
    note: "Wait",
  });
  assert.equal(contract.canonicalPlanningDependency({
    id: 43,
    taskId: "one",
    relatedTaskId: "two",
    relationType: "relates_to",
    note: "",
  }), null);
});

test("a new dependency preview has no relationship ID before storage", async () => {
  const contract = await loadContract();

  assert.deepEqual(contract.canonicalPlanningDependencyChange({
    id: 0,
    taskId: "blocked",
    relatedTaskId: "blocker",
    relationType: "blocked_by",
    note: "Wait",
  }), {
    relationshipId: null,
    blockedItemId: "blocked",
    blockingItemId: "blocker",
    note: "Wait",
  });
});

test("context returns only canonical blocking dependencies between visible planning items", async () => {
  const rows = {
    profiles: [{ id: "ceo", name: "CEO" }],
    active_tasks: [
      { id: "blocked", title: "Blocked", task_type: "deliverable", project_id: "findmydoc-founder-execution", status: "Offen", priority: "P2", evidence_link: "https://example.com/legacy" },
      { id: "blocker", title: "Blocker", task_type: "deliverable", project_id: "findmydoc-founder-execution", status: "Offen", priority: "P2", github_issue_url: "https://github.com/findmydoc-platform/management/issues/1" },
      { id: "linked", title: "Linked", task_type: "deliverable", project_id: "findmydoc-founder-execution", status: "Offen", placement: "backlog", priority: "P2" },
      { id: "inherited", title: "Inherited", task_type: "deliverable", project_id: "findmydoc-founder-execution", status: "Offen", priority: "P2" },
      { id: "child", title: "Child", task_type: "sub_issue", parent_task_id: "inherited", project_id: "findmydoc-founder-execution", status: "Offen", priority: "P2" },
      { id: "unrelated-child", title: "Unrelated", task_type: "sub_issue", parent_task_id: "linked", project_id: "findmydoc-founder-execution", status: "Offen", priority: "P2" },
    ],
    planning_item_strategy: [],
    planning_item_raci_assignments: [],
    task_blockers: [],
    task_relationship_edges: [
      { id: 41, task_id: "blocked", related_task_id: "blocker", relation_type: "blocked_by", note: "Wait" },
      { id: 42, task_id: "blocked", related_task_id: "blocker", relation_type: "relates_to", note: null },
      { id: 43, task_id: "blocked", related_task_id: "outside", relation_type: "blocks", note: null },
    ],
    task_comments: [],
    planning_visible_external_comments: [{ task_id: "blocked" }, { task_id: "blocker" }],
    task_links: [
      { task_id: "linked", type: "evidence", url: "https://example.com/evidence", metadata: {} },
      { task_id: "linked", type: "evidence", url: "https://example.com/other", metadata: {} },
      { task_id: "child", type: "github_pull_request", url: "https://github.com/example/project/pull/42", label: "Merged PR", metadata: { repository: "example/project", number: 42, status: "merged" } },
      { task_id: "unrelated-child", type: "evidence", url: "https://example.com/unrelated-evidence", metadata: {} },
    ],
  };
  const supabase = {
    rpc(name, payload) {
      assert.equal(name, "planning_prompt_templates_for_profile");
      assert.deepEqual(payload, { p_profile_id: "ceo" });
      return { returns: async () => ({
        data: [{ kind: "general", text: "Schreibe kurze Absätze.", version: 2 }],
        error: null,
      }) };
    },
    from(table) {
      const query = {
        select() { return query; },
        eq() { return query; },
        in() { return query; },
        order() { return query; },
        async range() { return { data: rows[table] || [], error: null }; },
      };
      return query;
    },
  };
  const contextModel = await importTestModule(
    "src/features/planning-items/model/planning-items-context.ts",
    {
      "@/lib/status": {
        normalizeStatus: (value) => value,
        normalizeSubIssueStatus: (value) => value,
      },
    },
  );

  const context = await contextModel.buildPlanningItemsContext(supabase, {
    id: "ceo",
    name: "CEO",
    platformRole: "ceo",
  });
  assert.deepEqual(context.promptTemplates, [{ kind: "general", text: "Schreibe kurze Absätze.", version: 2 }]);
  assert.deepEqual(context.dependencies, [{
    relationshipId: 41,
    blockedItemId: "blocked",
    blockingItemId: "blocker",
    note: "Wait",
  }]);
  assert.equal(context.items.find(item => item.id === "blocked").comments.externalCount, 1);
  const evidenceByItem = new Map(context.items.map((item) => [item.id, item.evidencePresent]));
  assert.equal(evidenceByItem.get("blocked"), true);
  assert.equal(evidenceByItem.get("blocker"), false);
  assert.equal(evidenceByItem.get("linked"), true);
  assert.equal(evidenceByItem.get("inherited"), true);
  assert.equal(evidenceByItem.get("child"), false);
  const linked = context.tasks.find((item) => item.id === "linked");
  assert.equal(linked.placement, "backlog");
  assert.deepEqual(linked.evidenceLinks, ["https://example.com/evidence", "https://example.com/other"]);
  assert.equal(linked.evidenceLink, linked.evidenceLinks[0]);
  const child = context.tasks.find((item) => item.id === "child");
  assert.deepEqual(child.evidenceLinks, []);
  assert.deepEqual(child.linkedPullRequests, [{ url: "https://github.com/example/project/pull/42", title: "Merged PR", repository: "example/project", number: 42, status: "merged" }]);
  assert.equal(Object.hasOwn(context, "sprints"), false);
  for (const field of ["hours", "sprintId", "evidenceRequired", "definitionOfDone", "approvalStatus"]) assert.equal(Object.hasOwn(linked, field), false);
});

test("the v2 OpenAPI contract documents dependencies and completion evidence", async () => {
  const contract = JSON.parse(await readFile(
    new URL("../../../public/founderops-team-planning-items-v2-openapi.json", import.meta.url),
    "utf8",
  ));

  assert.equal(contract.info.version, "2.4.0");
  assert.ok(contract.components.schemas.ContextResponse.properties.context.required.includes("dependencies"));
  assert.equal(
    contract.components.schemas.ContextResponse.properties.context.properties.dependencies.items.$ref,
    "#/components/schemas/PlanningDependency",
  );
  assert.equal(
    contract.components.schemas.PatchPayload.properties.dependency.$ref,
    "#/components/schemas/DependencyCommand",
  );
  assert.deepEqual(contract.components.schemas.DependencyDirection.enum, ["blocked_by", "blocks"]);
  assert.equal(contract.components.schemas.DependencyAddCommand.properties.note.maxLength, 500);
  assert.equal(contract.components.schemas.PatchPayload.properties.evidenceLink.format, "uri");
  assert.equal(contract.components.schemas.PatchPayload.properties.evidenceLinks.$ref, "#/components/schemas/EvidenceLinks");
  assert.equal(contract.components.schemas.PlanningItemCreate.properties.evidenceLinks.$ref, "#/components/schemas/EvidenceLinks");
  assert.deepEqual(contract.components.schemas.DeliverablePlacement.enum, ["backlog", "board"]);
  assert.deepEqual(contract.components.schemas.TaskStatus.enum, ["Offen", "In Arbeit", "Blockiert", "Erledigt"]);
  for (const field of ["evidenceExceptionNote", "hours", "definitionOfDone", "evidenceRequired", "approveNow", "sprintId"]) {
    assert.equal(Object.hasOwn(contract.components.schemas.PatchPayload.properties, field), false);
    assert.equal(Object.hasOwn(contract.components.schemas.PlanningItemCreate.properties, field), false);
  }
  assert.deepEqual(
    contract.components.schemas.PlanningDependencyChangeRelationship.properties.relationshipId.type,
    ["integer", "null"],
  );
});


test("the v2 OpenAPI contract exposes lossless limits and structured validation errors", async () => {
  const contract = JSON.parse(await readFile(new URL("../../../public/founderops-team-planning-items-v2-openapi.json", import.meta.url), "utf8"));
  const schemas = contract.components.schemas;
  for (const name of ["PlanningItemCreate", "PatchPayload"]) {
    assert.equal(schemas[name].properties.title.maxLength, 240);
    for (const field of ["description", "problemStatement", "intendedOutcome", "scopeConstraints"]) {
      assert.equal(schemas[name].properties[field].maxLength, 65_536);
    }
  }
  assert.equal(schemas.AcceptanceCriteria.oneOf[0].maxLength, 65_536);
  assert.deepEqual(schemas.ContentLengthError.required, ["field", "actual", "maximum", "excess", "message"]);
  assert.equal(schemas.AuthorizedErrorResponse.properties.lengthErrors.items.$ref, "#/components/schemas/ContentLengthError");
  for (const response of ["AuthorizedResponse", "AuthorizedErrorResponse"]) {
    assert.equal(schemas[response].properties.items.items.$ref, "#/components/schemas/PlanningItemCreateDiagnostic");
  }
  assert.equal(schemas.PlanningItemCreateDiagnostic.properties.lengthErrors.items.$ref, "#/components/schemas/ContentLengthError");
  assert.equal(schemas.PlanningGitHubSyncResult.properties.lengthErrors.items.$ref, "#/components/schemas/ContentLengthError");
  assert.ok(contract.paths["/api/team/planning-items/v2/items/{id}/github-sync"].post.responses["422"]);
});
