import { useState, useSyncExternalStore } from "react";
import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { expect, userEvent, waitFor, within } from "storybook/test";
import { TaskCommentThread } from "./task-comment-thread";
import { useTaskCollaborationCommands } from "@/features/tasks/hooks/use-task-collaboration-commands";
import { createBrowserPlanningState, type BrowserPlanningState } from "@/features/planning/model/internal/browser-planning-state";
import { emptyPlanningShellState } from "@/features/planning/model/planning-shell-state";
import { emptyPlanningHeaderData } from "@/lib/planning-header-data";
import { taskDetailStoryTask } from "@/features/tasks/molecules/task-detail-story-fixtures";
import type { BrowserApiClient, BrowserApiJsonResult } from "@/lib/browser-api-client";
import type { Profile, TaskExternalComment } from "@/lib/types";
const task = taskDetailStoryTask({ id: "import-task", updatedAt: "r1", issueUrl: "https://github.com/example/repo/issues/1", githubIssueNumber: 1 });
const profile: Profile = { id: "author", name: "Author", platformRole: "ceo", orgRole: "CEO", githubLogin: "author" };
const external: TaskExternalComment = { id: 8, taskId: task.id, source: "github", externalId: "8", authorLogin: "author", authorAvatarUrl: "", body: "Existing GitHub comment", htmlUrl: `${task.issueUrl}#issuecomment-8`, createdAt: "2026-10-28T00:00:00Z", importedAt: "2026-10-28T01:00:00Z" };
const local = { id: 1, taskId: task.id, profileId: profile.id, comment: "Preserved local comment", createdAt: external.createdAt, githubDeliveryStatus: "pending" as const, githubCommentUrl: "" };
const controls = new Map<string, { finish(): void; reads(): number; writes(): number; end(): void }>();
function Discussion({ browser, automatic, setSaveError }: { browser: BrowserPlanningState; automatic: boolean; setSaveError: React.Dispatch<React.SetStateAction<string>> }) {
 const owner = browser.owner, data = owner.internal.getSnapshot(), detail = owner.planning.taskDetail(task.id);
 const commands = useTaskCollaborationCommands({ planningState: owner.planning, apiClient: browser.runtime.apiClient, currentProfile: profile, githubInstallationAvailable: automatic, githubUserConnected: false, selectedTask: detail.task, data, source: "supabase", setSaveError, startTransition: callback => callback(), canChangeTaskStatus: () => true, canCorrectOperationally: false, canManageFinalTaskStatus: true, canManageTaskMeta: true });
 return detail.task ? <TaskCommentThread comments={[...detail.comments]} externalComments={[...detail.externalComments]} commentCreations={owner.planning.taskCommentCreations(task.id)} githubImport={owner.planning.taskGitHubImport(task.id)} externalCommentCompleteness={owner.planning.taskGitHubComments(task.id).completeness} onCheckGitHubImport={() => { void owner.planning.checkTaskGitHubImport(task.id); }} profiles={[profile]} tasks={[detail.task]} notice={commands.commentImportNotice} importPending={commands.commentImportPendingTaskIds.has(task.id)} onAddComment={value => commands.addTaskComment(detail.task!, value)} onImportGitHubComments={() => commands.importGitHubComments(detail.task!)} /> : <p>Keine Aufgabe</p>;
}
function Fixture({ scenario = "empty" }: { scenario?: string }) {
 const [network] = useState(() => {
  let reads = 0, writes = 0, finish = () => {};
  const client: BrowserApiClient = { async requestJson<T>(url: Parameters<BrowserApiClient["requestJson"]>[0], options?: Parameters<BrowserApiClient["requestJson"]>[1]) {
   if (options?.method === "POST") {
    writes++;
    if (scenario === "late-error") return new Promise<BrowserApiJsonResult<T>>(resolve => {
      finish = () => resolve({ response: new Response(null, { status: 422 }), body: { error: "Rejected old import" } as T });
    });
    const result = { response: new Response(null, { status: scenario === "unknown" ? 503 : scenario === "rejected" ? 409 : 200 }), body: (scenario === "unknown" ? { error: "Confirmation lost after possible Evidence persistence" } : scenario === "rejected" ? { error: "Evidence changed", code: "github_import_evidence_stale" } : { ok: true, comments: scenario === "pending" ? [{ ...external, body: "New GitHub comment" }] : [], commentsCoverage: scenario === "partial" ? "partial" : "complete", imported: scenario === "pending" ? 1 : 0, evidenceLink: scenario === "evidence" ? "https://evidence.example.test" : "" }) as T };
    if (["pending", "session"].includes(scenario)) return new Promise<BrowserApiJsonResult<T>>(resolve => { finish = () => resolve(result); });
    return result;
   }
   reads++;
   return { response: new Response(null), body: { taskDetail: { revision: "read", project: emptyPlanningShellState.project, item: { ...task, updatedAt: "r2", evidenceLink: "https://evidence.example.test", githubIssueSyncStatus: "not_synced" }, ancestors: [], children: [], relatedItems: [], people: [profile], discussion: { comments: [local], externalComments: [external] }, blockers: [], relationships: [], activity: [], coverage: { discussion: "complete" } } } as T };
  }, requestForm: async () => { throw new Error("Unexpected form"); }, requestBlob: async () => { throw new Error("Unexpected blob"); } };
  return { client, reads: () => reads, writes: () => writes, finish: () => finish() };
 });
 const [browser] = useState(() => { const value = createBrowserPlanningState({ initialData: { ...emptyPlanningShellState, tasks: [task], profiles: [profile], taskComments: [local], taskExternalComments: [external] }, initialWorkspace: "planning", initialUserId: "user", initialCurrentProfile: profile, initialHeaderData: emptyPlanningHeaderData }); value.runtime.session = {userId:value.runtime.userId,revision:"story-session",expiresAt:4102444800,user:{id:value.runtime.userId}}; value.runtime.apiClient = network.client; return value; });
 useSyncExternalStore(browser.owner.planning.subscribe, browser.owner.internal.getSnapshot, browser.owner.internal.getSnapshot);
 const [shown, setShown] = useState(true);
 const [error, setSaveError] = useState("");
 controls.set(scenario, { ...network, end: () => browser.owner.internal.sessionChanged(null) });
 return <main className="mx-auto grid max-w-3xl gap-3 p-4"><h1>Coordinated GitHub imports</h1><h2>Task discussion</h2><button onClick={() => setShown(value => !value)}>Ansicht wechseln</button><p>Task-Version: {browser.owner.planning.protectedCache()?.tasks[0]?.updatedAt || "Unbestätigt"}</p>{error ? <div role="alert">{error}</div> : null}<output aria-label="Import state">{browser.owner.planning.taskGitHubImport(task.id)?.phase}</output>{shown ? <Discussion browser={browser} setSaveError={setSaveError} automatic={scenario === "unknown" || scenario === "pending"} /> : <p>Andere Planning-Ansicht</p>}</main>;
}
const meta = { title: "Features/Tasks/Organisms/CoordinatedGitHubImports", component: Fixture, parameters: { layout: "fullscreen" } } satisfies Meta<typeof Fixture>;
export default meta;
type Story = StoryObj<typeof meta>;
export const CompleteEmptyPreservesLocalDiscussion: Story = { args: { scenario: "empty" }, play: async ({ canvasElement }) => { const canvas = within(canvasElement); await userEvent.click(canvas.getByRole("button", { name: "GitHub aktualisieren" })); await waitFor(() => expect(canvas.queryByText("Existing GitHub comment")).not.toBeInTheDocument()); await expect(canvas.getByText("Preserved local comment")).toBeVisible(); await expect(canvas.getByText("GitHub wurde geprüft, aber für dieses Issue wurden keine externen Kommentare gefunden.")).toBeVisible(); expect(controls.get("empty")!.reads()).toBe(0); } };
export const PartialImportKeepsPreviouslyLoadedComment: Story = { args: { scenario: "partial" }, play: async ({ canvasElement }) => { const canvas = within(canvasElement); await userEvent.click(canvas.getByRole("button", { name: "GitHub aktualisieren" })); await expect(canvas.getByText("Existing GitHub comment")).toBeVisible(); await expect(canvas.getByText("Du siehst nur einen Teil der GitHub-Kommentare.")).toBeVisible(); await expect(canvas.getByText("GitHub wurde geprüft. Die Kommentarliste ist noch unvollständig.")).toBeVisible(); expect(controls.get("partial")!.reads()).toBe(0); } };
export const AutomaticPendingSurvivesRemount: Story = { args: { scenario: "pending" }, play: async ({ canvasElement }) => { const canvas = within(canvasElement); await waitFor(() => expect(canvas.getByRole("button", { name: "Aktualisiert..." })).toBeDisabled()); await userEvent.click(canvas.getByRole("button", { name: "Ansicht wechseln" })); controls.get("pending")!.finish(); await userEvent.click(canvas.getByRole("button", { name: "Ansicht wechseln" })); await waitFor(() => expect(canvas.getByText("New GitHub comment")).toBeVisible()); expect(controls.get("pending")!.writes()).toBe(1); expect(controls.get("pending")!.reads()).toBe(0); } };
export const UnknownAutomaticImportChecksWithoutReplay: Story = { args: { scenario: "unknown" }, play: async ({ canvasElement }) => { const canvas = within(canvasElement); await waitFor(() => expect(canvas.getByText("GitHub-Import noch nicht bestätigt. Nicht erneut importieren.")).toBeVisible()); await userEvent.type(canvas.getByRole("textbox", { name: "Kommentar oder Update" }), "Unsent local draft"); await userEvent.click(canvas.getByRole("button", { name: "Import prüfen" })); await waitFor(() => expect(canvas.getByText("Aufgabe geladen. Ob der Import vollständig ausgeführt wurde, bleibt unklar.")).toBeVisible()); await expect(canvas.getByRole("textbox", { name: "Kommentar oder Update" })).toHaveValue("Unsent local draft"); await userEvent.click(canvas.getByRole("button", { name: "Ansicht wechseln" })); await userEvent.click(canvas.getByRole("button", { name: "Ansicht wechseln" })); await expect(canvas.getByRole("button", { name: "GitHub aktualisieren" })).toBeDisabled(); expect(controls.get("unknown")!.writes()).toBe(1); expect(controls.get("unknown")!.reads()).toBe(1); } };
export const ConfirmedEvidenceLoadsAuthoritativeTaskRevision: Story = { args: { scenario: "evidence" }, play: async ({ canvasElement }) => { const canvas = within(canvasElement); await userEvent.click(canvas.getByRole("button", { name: "GitHub aktualisieren" })); await waitFor(() => expect(canvas.getByText("Task-Version: r2")).toBeVisible()); expect(controls.get("evidence")!.reads()).toBe(1); expect(controls.get("evidence")!.writes()).toBe(1); } };
export const StaleEvidenceRejectionKeepsDiscussion: Story = { args: { scenario: "rejected" }, play: async ({ canvasElement }) => { const canvas = within(canvasElement); await userEvent.click(canvas.getByRole("button", { name: "GitHub aktualisieren" })); await expect(canvas.getByText("GitHub-Import wurde nicht angewendet.")).toBeVisible(); await expect(canvas.getByText("Existing GitHub comment")).toBeVisible(); await expect(canvas.getByText("Task-Version: r1")).toBeVisible(); expect(controls.get("rejected")!.reads()).toBe(0); } };
export const SessionEndRejectsLateImport: Story = { args: { scenario: "session" }, play: async ({ canvasElement }) => { const canvas = within(canvasElement); await userEvent.click(canvas.getByRole("button", { name: "GitHub aktualisieren" })); controls.get("session")!.end(); controls.get("session")!.finish(); await waitFor(() => expect(canvas.getByText("Keine Aufgabe")).toBeVisible()); await expect(canvas.queryByText("Existing GitHub comment")).not.toBeInTheDocument(); } };

export const LateImportFailureBelongsToTheOriginalTask: Story = {
  args: { scenario: "late-error" },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(canvas.getByRole("button", { name: "GitHub aktualisieren" }));
    await waitFor(() => expect(controls.get("late-error")!.writes()).toBe(1));
    await userEvent.click(canvas.getByRole("button", { name: "Ansicht wechseln" }));
    controls.get("late-error")!.finish();
    await waitFor(() => expect(canvas.getByLabelText("Import state")).toHaveTextContent("rejected"));
    await expect(canvas.queryByRole("alert")).not.toBeInTheDocument();
    await userEvent.click(canvas.getByRole("button", { name: "Ansicht wechseln" }));
    await expect(canvas.getByText("GitHub-Import wurde nicht angewendet.")).toBeVisible();
    await expect(canvas.getByText("Rejected old import")).toBeVisible();
    await expect(controls.get("late-error")!.writes()).toBe(1);
  },
};
