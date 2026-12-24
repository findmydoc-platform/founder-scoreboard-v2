import assert from "node:assert/strict";
import { test } from "vitest";

import { importTestModule } from "../../helpers/vitest-module.mjs";

const presentation = await importTestModule(
  "src/features/tasks/model/task-detail-presentation.ts",
  {
    "@/lib/status": {
      normalizeStatus: (status) => {
        if (status === "done" || status === "Erledigt") return "Erledigt";
        return status || "Offen";
      },
    },
  },
);

const {
  buildQuickSubIssueCreationDraft,
  buildTaskOverviewDraft,
  partitionSubIssues,
  safeEvidenceHost,
  taskOverviewIsDirty,
  taskOverviewPatch,
  uniqueRelationshipCount,
  visibleTaskActivityCount,
} = presentation;

const fullPermissions = {
  canEditBrief: true,
  canEditEvidence: true,
  canEditNotes: true,
};

function task(overrides = {}) {
  return {
    id: 42,
    title: "Clarify reporting",
    description: "Legacy description",
    problemStatement: "Current problem",
    intendedOutcome: "Clear weekly reporting",
    scopeConstraints: "Planning UI only",
    acceptanceCriteria: "The report is readable",
    evidenceRequired: "Screenshot",
    evidenceLink: "https://example.com/evidence",
    evidenceLinks: ["https://example.com/evidence"],
    definitionOfDone: "Founder review completed",
    note: "Keep the scope narrow",
    status: "Offen",
    taskType: "deliverable",
    milestoneId: "milestone-7",
    packageId: "package-3",
    workstream: "Founder Ops",
    fixedDate: "2026-07-18",
    githubRepo: "findmydoc-platform/management",
    ...overrides,
  };
}

test("buildTaskOverviewDraft uses the description fallback and empty optional values", () => {
  const draft = buildTaskOverviewDraft(
    task({
      problemStatement: "",
      intendedOutcome: undefined,
      scopeConstraints: undefined,
      acceptanceCriteria: undefined,
      evidenceLink: undefined,
      evidenceLinks: [],
      note: undefined,
    }),
  );

  assert.deepEqual(draft, {
    title: "Clarify reporting",
    description: "Legacy description",
    problemStatement: "Legacy description",
    intendedOutcome: "",
    scopeConstraints: "",
    acceptanceCriteria: "",
    evidenceLinks: [],
    note: "",
    strategyGoal: "",
    strategySuccessCriteria: "",
    strategyScopeConstraints: "",
  });
  assert.equal(
    buildTaskOverviewDraft(task({ problemStatement: "Explicit problem" })).problemStatement,
    "Explicit problem",
  );
});

test("taskOverviewPatch and taskOverviewIsDirty ignore normalized whitespace-only changes", () => {
  const baseline = task({ note: "Line one\nLine two" });
  const draft = {
    ...buildTaskOverviewDraft(baseline),
    note: "Line one\r\nLine two   ",
  };

  assert.deepEqual(taskOverviewPatch(baseline, draft, fullPermissions), {});
  assert.equal(taskOverviewIsDirty(baseline, draft, fullPermissions), false);
});

test("taskOverviewPatch includes only changed fields allowed by permissions", () => {
  const baseline = task();
  const draft = {
    ...buildTaskOverviewDraft(baseline),
    title: "Changed title",
    acceptanceCriteria: "Changed checklist",
    evidenceLinks: ["https://proof.example/evidence", ""],
    note: "Changed note",
  };
  const evidenceOnlyPermissions = {
    canEditBrief: false,
    canEditEvidence: true,
    canEditNotes: false,
  };

  assert.deepEqual(taskOverviewPatch(baseline, draft, evidenceOnlyPermissions), {
    evidenceLinks: ["https://proof.example/evidence"],
  });
  assert.equal(taskOverviewIsDirty(baseline, draft, evidenceOnlyPermissions), true);
  assert.deepEqual(
    taskOverviewPatch(baseline, draft, {
      canEditBrief: false,
      canEditEvidence: false,
      canEditNotes: false,
    }),
    {},
  );
});

test("Sub-Issue overview edits title, context, and its optional work brief", () => {
  const baseline = task({
    taskType: "sub_issue",
    problemStatement: "Legacy problem",
    intendedOutcome: "Legacy outcome",
    scopeConstraints: "Legacy scope",
    acceptanceCriteria: "Legacy acceptance",
    evidenceRequired: "Legacy evidence",
    definitionOfDone: "Legacy completion",
  });
  assert.deepEqual(buildTaskOverviewDraft(baseline), {
    title: "Clarify reporting",
    description: "Legacy description",
    problemStatement: "Legacy problem",
    intendedOutcome: "Legacy outcome",
    scopeConstraints: "Legacy scope",
    acceptanceCriteria: "Legacy acceptance",
    evidenceLinks: ["https://example.com/evidence"],
    note: "Keep the scope narrow",
    strategyGoal: "",
    strategySuccessCriteria: "",
    strategyScopeConstraints: "",
  });
  const draft = {
    ...buildTaskOverviewDraft(baseline),
    title: "Changed work step",
    description: "Updated context",
    problemStatement: "Updated problem",
    intendedOutcome: "Updated outcome",
    scopeConstraints: "Updated scope",
    acceptanceCriteria: "Updated acceptance",
    evidenceLinks: ["https://proof.example/evidence"],
    note: "Must be ignored",
  };

  assert.deepEqual(taskOverviewPatch(baseline, draft, fullPermissions), {
    title: "Changed work step",
    description: "Updated context",
    problemStatement: "Updated problem",
    intendedOutcome: "Updated outcome",
    scopeConstraints: "Updated scope",
    acceptanceCriteria: "Updated acceptance",
    evidenceLinks: ["https://proof.example/evidence"],
  });
});

test("manual evidence edits preserve ordered links and leave provider PRs independent", () => {
  const links = ["https://proof.example/first", "https://proof.example/second"];
  const baseline = task({
    taskType: "sub_issue",
    evidenceLink: "https://proof.example/legacy",
    evidenceLinks: links,
    linkedPullRequests: [{ url: "https://github.com/example/project/pull/42" }],
  });
  const draft = buildTaskOverviewDraft(baseline);

  assert.deepEqual(draft.evidenceLinks, [...links, "https://proof.example/legacy"]);
  assert.deepEqual(taskOverviewPatch(baseline, { ...draft, title: "Keep existing proof" }, fullPermissions), {
    title: "Keep existing proof",
  });
  assert.deepEqual(taskOverviewPatch(baseline, { ...draft, evidenceLinks: [...draft.evidenceLinks, "https://proof.example/new"] }, fullPermissions), {
    evidenceLinks: [...links, "https://proof.example/legacy", "https://proof.example/new"],
  });
  assert.deepEqual(taskOverviewPatch(baseline, { ...draft, evidenceLinks: [] }, fullPermissions), {
    evidenceLinks: [],
  });
});

test("partitionSubIssues separates normalized completed statuses and preserves order", () => {
  const openOne = task({ id: 1, status: "Offen" });
  const completedOne = task({ id: 2, status: "done" });
  const openTwo = task({ id: 3, status: "In Arbeit" });
  const completedTwo = task({ id: 4, status: "Erledigt" });

  assert.deepEqual(partitionSubIssues([openOne, completedOne, openTwo, completedTwo]), {
    open: [openOne, openTwo],
    completed: [completedOne, completedTwo],
  });
});

test("uniqueRelationshipCount counts the normalized rendered relationship groups", () => {
  const relation = (id, linkedTaskId) => ({ relation: { id }, linkedTaskId });

  assert.equal(
    uniqueRelationshipCount({
      waitsOn: [relation(1, "task-a"), relation(2, "task-b")],
      blocks: [relation(3, "task-c")],
      related: [],
    }),
    3,
  );
  assert.equal(uniqueRelationshipCount({ waitsOn: [], blocks: [], related: [] }), 0);
});

test("activity counts include persisted completion receipts and exclude comment and review duplicates", () => {
  assert.equal(
    visibleTaskActivityCount({
      activities: [
        { action: "", message: "" },
        { action: "task.status_changed", message: "" },
        { action: "task.comment", message: "" },
        { action: "task.review", message: "Review finalisiert" },
        { action: "planning_item.completed", message: "" },
      ],
      comments: [{ id: 1 }],
      externalComments: [{ id: 2 }],
    }),
    4,
  );
});

test("safeEvidenceHost accepts only HTTP(S) URLs and removes a leading www", () => {
  assert.equal(safeEvidenceHost("https://www.drive.google.com/file/123"), "drive.google.com");
  assert.equal(safeEvidenceHost("http://subdomain.example.com:8080/proof"), "subdomain.example.com");
  assert.equal(safeEvidenceHost("ftp://example.com/proof"), "");
  assert.equal(safeEvidenceHost("javascript:alert(1)"), "");
  assert.equal(safeEvidenceHost("not a URL"), "");
  assert.equal(safeEvidenceHost(""), "");
});

test("buildQuickSubIssueCreationDraft trims the title and inherits parent context", () => {
  assert.deepEqual(
    buildQuickSubIssueCreationDraft({
      assignee: "sebastian",
      creationRequestId: "request-9",
      parent: task(),
      title: "  Prepare founder summary  ",
    }),
    {
      creationRequestId: "request-9",
      title: "Prepare founder summary",
      description: "",
      problemStatement: "",
      intendedOutcome: "",
      scopeConstraints: "",
      acceptanceCriteria: "",
      evidenceLinks: [],
      taskType: "sub_issue",
      parentTaskId: 42,
      assignee: "sebastian",
      priority: "P2",
      status: "Offen",
      workstream: "",
      fixedDate: "",
      targetDate: "",
      createGitHubIssue: false,
      githubRepo: "findmydoc-platform/management",
      relationType: "blocked_by",
      relatedTaskId: "",
      relationNote: "",
    },
  );

  const fallbackDraft = buildQuickSubIssueCreationDraft({
    assignee: "",
    creationRequestId: "request-10",
    parent: task({
      milestoneId: undefined,
      workstream: undefined,
      fixedDate: undefined,
      githubRepo: undefined,
    }),
    title: "Fallbacks",
  });

  assert.equal(fallbackDraft.workstream, "");
  assert.equal(fallbackDraft.fixedDate, "");
  assert.equal(fallbackDraft.githubRepo, "");
});
