import assert from "node:assert/strict";
import { afterEach, test, vi } from "vitest";
import { importTestModule } from "../../helpers/vitest-module.mjs";
const { emptyPlanningShellState } = await importTestModule("src/features/planning/model/planning-shell-state.ts");
const { emptyPlanningHeaderData } = await importTestModule("src/lib/planning-header-data.ts");
const { taskDetailStoryTask } = await importTestModule("src/features/tasks/molecules/task-detail-story-fixtures.ts");
afterEach(() => vi.resetModules());
const task = taskDetailStoryTask({ id: "initiative", taskType: "initiative", updatedAt: "opaque-original", title: "Known initiative", strategy: { goal: "Known goal", successCriteria: "Known criteria", scopeConstraints: "Known scope" }, raciAssignments: [{ profileId: "owner", role: "accountable", sortOrder: 0 }], evidenceLink: "https://example.test/evidence", evidenceLinks: ["https://example.test/evidence"], intendedOutcome: "Loaded detail", note: "Loaded note" });
async function owner(client) {
 const { createBrowserPlanningState } = await importTestModule("src/features/planning/model/internal/browser-planning-state.ts", { "@/lib/browser-api-client": { createBrowserApiClient: () => client } });
 const browser = createBrowserPlanningState({ initialUserId: "user", initialWorkspace: "projects", initialCurrentProfile: null, initialData: { ...emptyPlanningShellState, tasks: [task, { ...task, id: "outside" }] }, initialHeaderData: emptyPlanningHeaderData });
 browser.runtime.session = { userId: "user", revision: "hierarchy-session", expiresAt: 4102444800, user: { id: "user" } };
 return browser.owner;
}
test("capped hierarchy summaries preserve outside membership and known detail/aux fields; exact empty removes only its covered membership", async () => {
 let complete = false; const calls = [];
 const state = await owner({ requestJson: async path => { calls.push(path); return { response: new Response(null), body: { model: { revision: "summary", project: emptyPlanningShellState.project, items: complete ? [] : [{ ...task, strategy: undefined, raciAssignments: [], evidenceLink: "", evidenceLinks: [], intendedOutcome: "", note: "", detailAvailability: "summary" }], relationships: [], people: [], preferences: [], coverage: Object.fromEntries(["items", "people", "strategies", "raci", "links", "relationships", "preferences"].map(key => [key, complete ? "complete" : "partial"])) } } }; } });
 assert.equal(state.planning.workspace("projects").completeness, "partial");
 await state.planning.refreshWorkspace("projects");
 assert.equal(state.planning.workspace("projects").tasks.length, 2);
 assert.deepEqual(state.planning.taskDetail(task.id).task.strategy, task.strategy);
 assert.deepEqual(state.planning.taskDetail(task.id).task.raciAssignments, task.raciAssignments);
 assert.equal(state.planning.taskDetail(task.id).task.intendedOutcome, "Loaded detail");
 assert.equal(state.planning.taskDetail(task.id).task.note, "Loaded note");
 assert.equal(state.planning.taskDetail(task.id).task.evidenceLink, task.evidenceLink);
 complete = true; await state.planning.refreshWorkspace("projects");
 assert.equal(state.planning.workspace("projects").completeness, "complete"); assert.deepEqual(state.planning.workspace("projects").tasks, []);
 assert.equal(state.planning.taskDetail(task.id).task.title, "Known initiative");
 assert.deepEqual(calls, ["/api/strategic-planning-data?header=independent", "/api/strategic-planning-data?header=independent"]);
});
