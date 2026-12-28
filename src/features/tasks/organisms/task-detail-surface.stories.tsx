import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { useState, useTransition, useSyncExternalStore } from "react";
import { useTaskDetailDataLoader } from "@/features/tasks/hooks/use-task-detail-data-loader";
import { useTaskMutationCommands } from "@/features/tasks/hooks/use-task-mutation-commands";
import { emptyPlanningShellState } from "@/features/planning/model/planning-shell-state";
import { createPlanningState } from "@/features/planning/model/internal/planning-state-owner";
import { expect, fn, userEvent, waitFor, within } from "storybook/test";
import { taskDetailStoryTask } from "@/features/tasks/molecules/task-detail-story-fixtures";
import type { Profile } from "@/lib/types";
import { allowedGitHubRepositories } from "@/lib/github-repositories";
import { TaskDetailSurface } from "./task-detail-surface";

const profiles: Profile[] = [
  { id: "sebastian", name: "Sebastian Schütze", platformRole: "ceo", orgRole: "CEO", githubLogin: "SebastianSchuetze" },
  { id: "volkan", name: "Mehmet Volkan Kablan", platformRole: "founder", orgRole: "Engineering", githubLogin: "MehmetVolkan" },
  { id: "volker", name: "Volker Beispiel", platformRole: "founder", orgRole: "Operations", githubLogin: "volker" },
];

const task = taskDetailStoryTask({
  id: "mention-task",
  title: "Review-Prozess für die nächste Produktphase vorbereiten",
  description: "Der Review-Prozess soll für Founder und Deputies klar, nachvollziehbar und direkt mit GitHub verbunden sein.",
  problemStatement: "Entscheidungen und Rückfragen liegen derzeit an mehreren Stellen.",
  intendedOutcome: "Review, Kommentar und Zustellung sind in einer Aktivität nachvollziehbar.",
  scopeConstraints: "Keine neue Navigation und keine Änderung an bestehenden Rollen.",
  acceptanceCriteria: "Review-Kommentare unterstützen Erwähnungen\nBenachrichtigungen springen an die Fundstelle",
  assignee: "sebastian",
  owner: "sebastian",
  githubRepo: "findmydoc-platform/management",
  githubIssueNumber: 418,
  githubIssueUrl: "https://github.com/findmydoc-platform/management/issues/418",
  githubIssueSyncStatus: "synced",
  githubIssueLastSyncedAt: "2026-09-24T09:30:00.000Z",
});

const meta = {
  component: TaskDetailSurface,
  decorators: [(Story) => (
    <main className="min-h-screen bg-slate-100 p-6">
      <div className="mx-auto max-w-[1320px] rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
        <Story />
      </div>
    </main>
  )],
  parameters: { layout: "fullscreen" },
  tags: ["domain:tasks", "layer:organism", "status:stable"],
  title: "Features/Tasks/Organisms/TaskDetailSurface",
  args: {
    surface: "page",
    task,
    comments: [{
      id: 1,
      taskId: task.id,
      profileId: "volkan",
      comment: "Die Prüfkriterien sind abgestimmt. Bitte die GitHub-Zustellung im Review mitprüfen.",
      githubDeliveryStatus: "delivered",
      githubCommentUrl: "https://github.com/findmydoc-platform/management/issues/418#issuecomment-1",
      createdAt: "2026-09-24T10:15:00.000Z",
    }],
    externalComments: [],
    activities: [{
      id: 1,
      taskId: task.id,
      action: "task.status_changed",
      actorProfileId: "sebastian",
      message: "Status geändert: Offen → In Arbeit",
      createdAt: "2026-09-24T09:45:00.000Z",
    }],
    blockers: [],
    subIssues: [],
    teamProfiles: profiles,
    allTasks: [task],
    relations: [],
    currentProfile: { id: "sebastian", name: "Sebastian Schütze", platformRole: "ceo" },
    pending: false,
    githubInstallationAvailable: true,
    onRequestDiscardAction: (action) => action(),
    onUpdate: fn(),
    onAddComment: fn(),
    onUploadAttachment: fn(async () => ""),
    onImportGitHubComments: fn(),
    onReportBlocker: fn(async () => ({ ok: true as const })),
    onCreateSubIssue: fn(),
    onOpenTask: fn(),
    onSyncGitHub: fn(),
    onAddRelation: fn(async () => ({ ok: true as const })),
    onRemoveRelation: fn(),
    onDecideApproval: fn(),
  },
} satisfies Meta<typeof TaskDetailSurface>;

export default meta;
type Story = StoryObj<typeof meta>;

function CommentDraftNavigationHarness(args: React.ComponentProps<typeof TaskDetailSurface>) {
  const other = { ...task, id: "other-draft-task", title: "Andere Aufgabe" };
  const [owner] = useState(() => createPlanningState({
    userId: "draft-story",
    initialData: { ...emptyPlanningShellState, tasks: [task, other], profiles },
    adapter: { readWorkspace: async () => null, saveTask: async () => ({ task: {} }) },
  }));
  useSyncExternalStore(owner.planning.subscribe, owner.internal.getSnapshot, owner.internal.getSnapshot);
  const [secondItem, setSecondItem] = useState(false);
  const [surface, setSurface] = useState<"page" | "modal">("modal");
  const current = secondItem ? other : task;
  return <>
    <button onClick={() => setSecondItem(value => !value)}>Item wechseln</button>
    <button onClick={() => setSurface(value => value === "modal" ? "page" : "modal")}>Detailansicht wechseln</button>
    <output aria-label="Detailansicht">{surface === "modal" ? "Panel" : "Vollseite"}</output>
    <TaskDetailSurface {...args} key={`${surface}:${current.id}`} task={current} surface={surface}
      allTasks={[task, other]} comments={[]} activities={[]} requestedCommentTarget="comment:new"
      commentDraft={owner.planning.taskCommentDraft(current.id)} />
  </>;
}

export const CommentDraftSurvivesTabsItemsAndDetailSurfaces: Story = {
  render: args => <CommentDraftNavigationHarness {...args} />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.type(await canvas.findByRole("textbox", { name: "Kommentar oder Update" }), "Entwurf der ersten Aufgabe");
    await userEvent.click(canvas.getByRole("tab", { name: "Übersicht" }));
    await userEvent.click(canvas.getByRole("tab", { name: "Aktivität" }));
    await expect(canvas.getByRole("textbox", { name: "Kommentar oder Update" })).toHaveValue("Entwurf der ersten Aufgabe");
    await userEvent.click(canvas.getByRole("button", { name: "Item wechseln" }));
    await expect(canvas.getByRole("textbox", { name: "Kommentar oder Update" })).toHaveValue("");
    await userEvent.type(canvas.getByRole("textbox", { name: "Kommentar oder Update" }), "Entwurf der zweiten Aufgabe");
    await userEvent.click(canvas.getByRole("button", { name: "Detailansicht wechseln" }));
    await expect(canvas.getByLabelText("Detailansicht")).toHaveTextContent("Vollseite");
    await expect(canvas.getByRole("textbox", { name: "Kommentar oder Update" })).toHaveValue("Entwurf der zweiten Aufgabe");
    await userEvent.click(canvas.getByRole("button", { name: "Item wechseln" }));
    await expect(canvas.getByRole("textbox", { name: "Kommentar oder Update" })).toHaveValue("Entwurf der ersten Aufgabe");
    await userEvent.click(canvas.getByRole("button", { name: "Detailansicht wechseln" }));
    await expect(canvas.getByLabelText("Detailansicht")).toHaveTextContent("Panel");
    await expect(canvas.getByRole("textbox", { name: "Kommentar oder Update" })).toHaveValue("Entwurf der ersten Aufgabe");
  },
};

function initiativeWithDeliverable(approvalStatus: "proposed" | "approved" | "rejected") {
  const initiative = taskDetailStoryTask({
    id: "initiative",
    title: "Onboarding verbessern",
    taskType: "initiative",
    approvalStatus,
  });
  const deliverable = taskDetailStoryTask({
    id: "deliverable",
    title: "Einstieg testen",
    parentTaskId: initiative.id,
    parentApprovalStatus: approvalStatus,
  });
  return { task: initiative, allTasks: [initiative, deliverable], subIssues: [deliverable] };
}

function DelayedChange({ fail, ...args }: React.ComponentProps<typeof TaskDetailSurface> & { fail: boolean }) {
  const [reply] = useState(() => Promise.withResolvers<{ affectedTaskIds: string[] }>());
  const [owner] = useState(() => createPlanningState({
    userId: "decision-user", initialData: { ...emptyPlanningShellState, tasks: [args.task, task], profiles },
    adapter: { readWorkspace: async () => null, saveTask: async () => { await reply.promise; return { task: {} }; }, removeTask: () => reply.promise },
  }));
  const data = useSyncExternalStore(owner.planning.subscribe, owner.internal.getSnapshot, owner.internal.getSnapshot);
  const [selectedTaskId, select] = useState<string | null>(args.task.id);
  const [pending, startTransition] = useTransition();
  const [error, setSaveError] = useState("");
  const unexpected = async () => { throw new Error("Unexpected request"); };
  const { decideTaskApproval, updateTask } = useTaskMutationCommands({
    selectedTaskId, planningState: owner.planning, data, currentProfile: profiles[0], source: "supabase",
    closeTaskPanel: () => select(null), refreshCurrentWorkspaceModel: unexpected, setTaskDialogDefaults: () => {}, setSaveError,
    startTransition, canChangeTaskStatus: () => true, canCorrectOperationally: false, canManageTaskMeta: true, canManageFinalTaskStatus: true,
    githubInstallationAvailable: false, githubUserConnected: false, apiClient: { requestJson: unexpected, requestForm: unexpected, requestBlob: unexpected },
  });
  const selected = data.tasks.find(row => row.id === selectedTaskId);
  return <>
    <button onClick={() => select(task.id)}>Andere Karte öffnen</button>
    <button onClick={() => fail ? reply.reject(Object.assign(new Error("Änderung abgelehnt. Bitte Begründung ergänzen."), { status: 422 })) : reply.resolve({ affectedTaskIds: [args.task.id] })}>Antwort freigeben</button>
    <output aria-label="Speicherung">{pending ? "Läuft" : "Fertig"}</output>
    {selected && <TaskDetailSurface key={selected.id} {...args} task={selected} allTasks={data.tasks} pending={pending} error={error}
      onBeginEdit={() => owner.planning.beginTaskEdit(selected)} onUpdate={(patch, options) => updateTask(selected, patch, options)}
      onDecideApproval={(action, note) => decideTaskApproval(selected, action, note)} />}
  </>;
}

export const DelayedDecisionKeepsTheNextCardOpen: Story = {
  args: { task: initiativeWithDeliverable("proposed").task },
  render: args => <DelayedChange {...args} fail={false} />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(canvas.getByRole("button", { name: "Ablehnen" }));
    const confirm = within(await canvas.findByRole("dialog"));
    await userEvent.type(confirm.getByRole("textbox"), "Bitte neu abstimmen");
    await userEvent.click(confirm.getByRole("button", { name: "Ablehnen" }));
    await waitFor(() => expect(canvas.getByLabelText("Speicherung")).toHaveTextContent("Läuft"));
    await userEvent.click(canvas.getByRole("button", { name: "Andere Karte öffnen" }));
    await expect(canvas.getByText(task.title)).toBeVisible();
    await userEvent.click(canvas.getByRole("button", { name: "Antwort freigeben" }));
    await waitFor(() => expect(canvas.getByLabelText("Speicherung")).toHaveTextContent("Fertig"));
    await expect(canvas.getByText(task.title)).toBeVisible();
    await expect(canvas.queryByText("Änderung abgelehnt. Bitte Begründung ergänzen.")).not.toBeInTheDocument();
  },
};

export const FailedDecisionKeepsItsErrorOffTheNextCard: Story = {
  args: DelayedDecisionKeepsTheNextCardOpen.args,
  render: args => <DelayedChange {...args} fail />,
  play: DelayedDecisionKeepsTheNextCardOpen.play,
};

async function saveDelayedTitle(canvasElement: HTMLElement, switchCards: boolean) {
  const canvas = within(canvasElement);
  await userEvent.click(canvas.getByRole("button", { name: "Bearbeiten" }));
  await userEvent.type(canvas.getByRole("textbox", { name: "Titel" }), " Entwurf");
  await userEvent.click(canvas.getByRole("button", { name: "Speichern" }));
  await waitFor(() => expect(canvas.getByLabelText("Speicherung")).toHaveTextContent("Läuft"));
  if (switchCards) await userEvent.click(canvas.getByRole("button", { name: "Andere Karte öffnen" }));
  await userEvent.click(canvas.getByRole("button", { name: "Antwort freigeben" }));
  await waitFor(() => expect(canvas.getByLabelText("Speicherung")).toHaveTextContent("Fertig"));
  return canvas;
}

export const FailedSaveKeepsItsErrorOffTheNextCard: Story = {
  args: DelayedDecisionKeepsTheNextCardOpen.args,
  render: args => <DelayedChange {...args} fail />,
  play: async ({ canvasElement }) => {
    const canvas = await saveDelayedTitle(canvasElement, true);
    await expect(canvas.getByText(task.title)).toBeVisible();
    await expect(canvas.queryByText("Änderung abgelehnt. Bitte Begründung ergänzen.")).not.toBeInTheDocument();
  },
};

export const FailedSaveKeepsItsDraftAndExplanation: Story = {
  args: FailedSaveKeepsItsErrorOffTheNextCard.args,
  render: FailedSaveKeepsItsErrorOffTheNextCard.render,
  play: async ({ canvasElement }) => {
    const canvas = await saveDelayedTitle(canvasElement, false);
    await expect(canvas.getByRole("textbox", { name: "Titel" })).toHaveValue("Onboarding verbessern Entwurf");
    await expect(canvas.getByRole("alert")).toHaveTextContent("Änderung abgelehnt. Bitte Begründung ergänzen.");
  },
};

export const RejectedInitiativeKeepsExistingDeliverables: Story = {
  args: { ...initiativeWithDeliverable("rejected"), surface: "modal" },
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement);
    await expect(canvas.queryByRole("button", { name: "Deliverable hinzufügen" })).not.toBeInTheDocument();
    await userEvent.click(canvas.getByRole("link", { name: "Einstieg testen" }));
    await expect(args.onOpenTask).toHaveBeenCalledWith("deliverable");
  },
};

export const ProposedInitiativeAllowsNewDeliverables: Story = {
  args: initiativeWithDeliverable("proposed"),
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement);
    await userEvent.click(canvas.getByRole("button", { name: "Deliverable hinzufügen" }));
    await expect(args.onCreateSubIssue).toHaveBeenCalledOnce();
  },
};

export const ApprovedInitiativeAllowsNewDeliverables: Story = {
  args: initiativeWithDeliverable("approved"),
  play: ProposedInitiativeAllowsNewDeliverables.play,
};

export const StoredUpdateTimestamp: Story = {
  args: {
    task: { ...task, updatedAt: "2026-11-05T14:51:00", fixedDate: "2026-11-19" },
  },
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement);
    const title = canvas.getByRole("heading", { name: args.task.title, level: 1 });
    const timestamp = canvas.getByText(/^Zuletzt aktualisiert am/);
    const status = canvas.getByRole("combobox", { name: "Status ändern" });
    await expect(timestamp).toBeVisible();
    await expect(timestamp).toHaveTextContent("Zuletzt aktualisiert am 05.11.2026, 14:51");
    await expect(canvas.getAllByText(/^Zuletzt aktualisiert am/)).toHaveLength(1);
    await expect(timestamp.getBoundingClientRect().top).toBeGreaterThanOrEqual(title.getBoundingClientRect().bottom);
    await expect(timestamp.getBoundingClientRect().bottom).toBeLessThanOrEqual(status.getBoundingClientRect().top);
    await expect(timestamp.getBoundingClientRect().left).toBe(title.getBoundingClientRect().left);
    await userEvent.click(canvas.getByRole("tab", { name: /Aktivität/ }));
    await expect(timestamp).toBeVisible();
    await expect(canvas.getByLabelText("Item-Historie")).toHaveTextContent("Erstellt von");
    await expect(canvas.getByText("Die Prüfkriterien sind abgestimmt. Bitte die GitHub-Zustellung im Review mitprüfen.")).toBeVisible();
    await expect(timestamp).toHaveTextContent("Zuletzt aktualisiert am 05.11.2026, 14:51");
  },
};

export const PanelStoredUpdateTimestamp: Story = {
  ...StoredUpdateTimestamp,
  args: { ...StoredUpdateTimestamp.args, surface: "modal" },
};

export const ActivityMentionPicker: Story = {
  args: {
    activities: [],
    comments: [],
    requestedCommentTarget: "comment:new",
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const textbox = await canvas.findByRole("textbox", { name: "Kommentar oder Update" });
    textbox.scrollIntoView({ block: "center" });
    await userEvent.type(textbox, "@");
    await expect(canvas.getByRole("listbox", { name: "Person erwähnen" })).toBeVisible();
    await expect(canvas.getByRole("option", { name: "@all, Alle Personen in FounderOps, 3 Personen" })).toBeVisible();
  },
};

export const OversizedBrief: Story = {
  args: {
    task: { ...task, problemStatement: "Prüfbarer Kontext. ".repeat(3641) },
    onUpdate: fn(async () => ({ ok: true as const, task: {} })),
  },
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement);
    await userEvent.click(canvas.getByRole("button", { name: "Bearbeiten" }));
    const title = canvas.getByRole("textbox", { name: "Titel" });
    await userEvent.type(title, " aktualisiert");
    await userEvent.click(canvas.getByRole("button", { name: "Speichern" }));
    await expect(canvas.getByRole("alert")).toHaveTextContent("maximal 65.536 Zeichen");
    await expect(canvas.getByRole("textbox", { name: "Problem" })).toHaveValue(args.task.problemStatement);
    await expect(args.onUpdate).not.toHaveBeenCalled();
  },
};

export const CorrectOversizedBrief: Story = {
  args: OversizedBrief.args,
  play: async (context) => {
    await OversizedBrief.play!(context);
    const canvas = within(context.canvasElement);
    const problem = canvas.getByRole("textbox", { name: "Problem" });
    await userEvent.clear(problem);
    await userEvent.type(problem, "Vollständiger, gekürzter Kontext.");
    await userEvent.click(canvas.getByRole("button", { name: "Speichern" }));
    await expect(context.args.onUpdate).toHaveBeenCalledWith(expect.objectContaining({ problemStatement: "Vollständiger, gekürzter Kontext." }));
  },
};

export const SummaryLoading: Story = {
  args: { task: { ...task, detailAvailability: "summary" }, detailDataLoading: true },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByRole("status")).toHaveTextContent("Aufgabendetails werden geladen");
    await expect(canvas.getByRole("status").getBoundingClientRect().height).toBeGreaterThan(180);
    await expect(canvas.queryByRole("button", { name: /bearbeiten/i })).not.toBeInTheDocument();
    await expect(canvas.queryByText(task.problemStatement!)).not.toBeInTheDocument();
  },
};

export const SummaryFailure: Story = {
  args: { task: { ...task, detailAvailability: "summary" }, detailDataError: "Aufgabendetails konnten nicht geladen werden.", onRetryDetailData: fn() },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByRole("status")).toHaveTextContent("Aufgabendetails konnten nicht geladen werden.");
    await expect(canvas.queryByRole("button", { name: /bearbeiten/i })).not.toBeInTheDocument();
  },
};

function SummaryRefreshHarness({ failFirst = false, failSave = false, ...args }: React.ComponentProps<typeof TaskDetailSurface> & { failFirst?: boolean; failSave?: boolean }) {
  const [requests, setRequests] = useState(0);
  const [dirty, setDirty] = useState(false);
  const [, startTransition] = useTransition();
  const [owner] = useState(() => {
    let attempts = 0;
    return createPlanningState({
      userId: "story-user",
      initialData: { ...emptyPlanningShellState, tasks: [{ ...task, detailAvailability: "summary" }] },
      adapter: {
        saveTask: async () => { throw new Error("Unexpected save request"); },
        readWorkspace: async () => ({ data: { ...emptyPlanningShellState, tasks: [{ ...task, detailAvailability: "summary" }] } }),
        async readTaskDetail() {
          attempts += 1;
          setRequests(count => count + 1);
          if (failFirst && attempts === 1) throw new Error("Details vorübergehend nicht verfügbar.");
          return { model: {
            revision: "revision", project: emptyPlanningShellState.project, item: task,
            ancestors: [], children: [], relatedItems: [], people: [],
            discussion: { comments: [], externalComments: [] }, blockers: [], relationships: [], activity: [],
          } };
        },
      },
    });
  });
  const data = useSyncExternalStore(owner.planning.subscribe, owner.internal.getSnapshot, owner.internal.getSnapshot);
  const selectedTask = data.tasks[0];
  const loader = useTaskDetailDataLoader({ planningState: owner.planning, selectedTask, source: "supabase", startTransition });
  return (
    <>
      <button onClick={() => void owner.planning.refreshWorkspace("planning")}>Refresh workspace summary</button>
      <output aria-label="Detail requests">{requests}</output>
      <output aria-label="Unsaved draft">{String(dirty)}</output>
      <TaskDetailSurface {...args} task={selectedTask} detailDataLoading={loader.selectedTaskDetailLoading} detailDataError={loader.selectedTaskDetailError} onRetryDetailData={loader.retrySelectedTaskDetail} onOverviewDirtyChange={setDirty} onUpdate={failSave ? async () => {
        void owner.planning.refreshWorkspace("planning");
        return { ok: false, status: 409, error: "Aufgabe wurde zwischenzeitlich geändert." };
      } : args.onUpdate} />
    </>
  );
}

export const HydratesAgainAfterWorkspaceRefresh: Story = {
  render: (args) => <SummaryRefreshHarness {...args} />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(await canvas.findByText(task.problemStatement!)).toBeVisible();
    await waitFor(() => expect(canvas.getByLabelText("Detail requests")).toHaveTextContent(/^1$/));
    await userEvent.click(canvas.getByRole("button", { name: "Refresh workspace summary" }));
    await expect(await canvas.findByText(task.problemStatement!)).toBeVisible();
    await waitFor(() => expect(canvas.getByLabelText("Detail requests")).toHaveTextContent(/^2$/));
  },
};

export const RetriesFailedSummaryHydration: Story = {
  render: (args) => <SummaryRefreshHarness {...args} failFirst />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(await canvas.findByText("Details vorübergehend nicht verfügbar.")).toBeVisible();
    await userEvent.click(canvas.getByRole("button", { name: "Erneut laden" }));
    await expect(await canvas.findByText(task.problemStatement!)).toBeVisible();
    await waitFor(() => expect(canvas.getByLabelText("Detail requests")).toHaveTextContent(/^2$/));
    await expect(canvas.queryByRole("button", { name: "Erneut laden" })).not.toBeInTheDocument();
  },
};

export const PreservesDraftAfterRefreshAndFailedSave: Story = {
  render: (args) => <SummaryRefreshHarness {...args} failSave />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(await canvas.findByText(task.problemStatement!)).toBeVisible();
    await userEvent.click(canvas.getByRole("button", { name: "Bearbeiten" }));
    const title = canvas.getByRole("textbox", { name: "Titel" });
    await userEvent.type(title, " Entwurf");
    await userEvent.click(canvas.getByRole("button", { name: "Refresh workspace summary" }));
    await expect(canvas.getByRole("textbox", { name: "Titel" })).toHaveValue(`${task.title} Entwurf`);
    await expect(canvas.getByLabelText("Unsaved draft")).toHaveTextContent("true");
    await userEvent.click(canvas.getByRole("button", { name: "Speichern" }));
    await expect(canvas.getByRole("alert")).toHaveTextContent("Aufgabe wurde zwischenzeitlich geändert.");
    await expect(canvas.getByRole("textbox", { name: "Titel" })).toHaveValue(`${task.title} Entwurf`);
    await expect(canvas.getByLabelText("Unsaved draft")).toHaveTextContent("true");
  },
};

export const PlainTextUrls: Story = {
  args: {
    task: {
      ...task,
      title: "Arbeitsbrief prüfen: https://example.com/title.",
      problemStatement: "Prüfgrundlage steht unter https://example.com/problem.",
      acceptanceCriteria: "- [ ] Kriterien unter https://example.com/criteria, prüfen",
      evidenceLinks: ["https://example.com/evidence"],
    },
    comments: [{
      id: 2,
      taskId: task.id,
      profileId: "volkan",
      comment: "Rückfrage dazu: https://example.com/comment.",
      githubDeliveryStatus: "delivered",
      githubCommentUrl: "",
      createdAt: "2026-09-24T10:15:00.000Z",
    }],
    activities: [{
      id: 2,
      taskId: task.id,
      action: "task.status_changed",
      actorProfileId: "sebastian",
      message: "Status geändert: Offen → In Arbeit. Details: https://example.com/activity.",
      createdAt: "2026-09-24T09:45:00.000Z",
    }],
    requestedCommentTarget: "comment:2",
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(canvas.getByRole("tab", { name: "Übersicht" }));
    const taskTitle = canvas.getByRole("heading", { level: 1 });
    const problemLink = canvas.getByRole("link", { name: "https://example.com/problem (öffnet in neuem Tab)" });

    await expect(taskTitle).toHaveTextContent("Arbeitsbrief prüfen: https://example.com/title.");
    await expect(within(taskTitle).queryByRole("link")).not.toBeInTheDocument();
    await expect(problemLink).toHaveAttribute("href", "https://example.com/problem");
    await expect(canvas.getByRole("link", { name: /-Nachweis öffnen: https:\/\/example\.com\/evidence/ })).toHaveAttribute("href", "https://example.com/evidence");
    await userEvent.click(canvas.getByRole("tab", { name: /Aktivität/ }));
    await expect(canvas.getByRole("link", { name: "https://example.com/comment (öffnet in neuem Tab)" })).toHaveAttribute("href", "https://example.com/comment");
    await expect(canvas.getByRole("link", { name: "https://example.com/activity (öffnet in neuem Tab)" })).toHaveAttribute("href", "https://example.com/activity");
  },
};

const evidenceParent = taskDetailStoryTask({
  ...task, id: "evidence-parent", title: "Kontaktwege für den Launch prüfen",
  problemStatement: "Alle Kontaktwege sollen zum richtigen Formular führen.",
  intendedOutcome: "", scopeConstraints: "", evidenceLinks: [], linkedPullRequests: [],
  acceptanceCriteria: "Alle definierten Kontaktwege führen zum richtigen Formular.\nWeiterleitungen funktionieren auf allen relevanten Endgeräten.",
});
const sharedPR = { title: "Kontaktformular anbinden", repository: "example/web", number: 42,
  url: "https://github.com/example/web/pull/42", status: "merged" as const };
const evidenceChildren = [
  taskDetailStoryTask({ id: "form", title: "Kontaktformular prüfen", taskType: "sub_issue", parentTaskId: evidenceParent.id,
    evidenceLinks: ["https://example.com/form-test"], linkedPullRequests: [sharedPR,
      { ...sharedPR, title: "Formularvalidierung ergänzen", number: 43, url: "https://github.com/example/web/pull/43", status: "open" }] }),
  taskDetailStoryTask({ id: "redirect", title: "Weiterleitungen prüfen", taskType: "sub_issue", parentTaskId: evidenceParent.id,
    evidenceLinks: ["https://example.com/redirect-test"], linkedPullRequests: [sharedPR,
      { ...sharedPR, title: "Kontaktlinks korrigieren", number: 44, url: "https://github.com/example/web/pull/44" }] }),
];

export const InheritedEvidenceWithoutParentLink: Story = {
  args: { task: evidenceParent, subIssues: evidenceChildren, allTasks: [evidenceParent, ...evidenceChildren], comments: [], activities: [] },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const disclosure = canvas.getByLabelText("Nachweise aus Sub-Issues: 5");
    await expect(disclosure).toBeVisible();
    await expect(canvas.queryByText("Noch keine Links hinterlegt.")).not.toBeInTheDocument();
    await expect(canvas.queryByText("Noch keine Pull Requests mit dem GitHub Issue verknüpft.")).not.toBeInTheDocument();
    await userEvent.click(disclosure);
    await expect(canvas.getByText("Kontaktformular anbinden")).toBeVisible();
    await expect(canvas.getAllByRole("link").filter((link) => link.getAttribute("href") === sharedPR.url)).toHaveLength(1);
  },
};

function ConflictEditingHarness(args: React.ComponentProps<typeof TaskDetailSurface>) {
  const [attempts, setAttempts] = useState(0);
  const [server] = useState(() => {
    let current = { ...task, updatedAt: "opaque/r1" };
    return { read: () => current, replace: (next: typeof current) => { current = next; } };
  });
  const [owner] = useState(() => createPlanningState({
    userId: "conflict-story",
    initialData: { ...emptyPlanningShellState, tasks: [server.read()] },
    adapter: {
      readWorkspace: async () => ({ data: { ...emptyPlanningShellState, tasks: [server.read()] } }),
      readTaskDetail: async () => ({ model: { revision: "detail", project: emptyPlanningShellState.project, item: server.read(), ancestors: [], children: [], relatedItems: [], people: [], discussion: { comments: [], externalComments: [] }, blockers: [], relationships: [], activity: [] } }),
      async saveTask(basis, patch) {
        setAttempts(count => count + 1);
        if (basis.updatedAt !== server.read().updatedAt) throw Object.assign(new Error("Aufgabe wurde zwischenzeitlich geändert."), { status: 409, kind: "versionConflict" });
        server.replace({ ...server.read(), ...patch, updatedAt: "opaque/saved" });
        return { task: server.read() };
      },
    },
  }));
  const data = useSyncExternalStore(owner.planning.subscribe, owner.internal.getSnapshot, owner.internal.getSnapshot);
  return <>
    <button onClick={() => { server.replace({ ...server.read(), title: "Fremder Serverstand", updatedAt: "opaque/r2" }); void owner.planning.refreshWorkspace("planning"); }}>Background update</button>
    <button onClick={() => { server.replace({ ...server.read(), title: "Noch neuerer Serverstand", updatedAt: "opaque/r3" }); }}>Another unseen update</button>
    <output aria-label="Write attempts">{attempts}</output>
    <TaskDetailSurface {...args} task={data.tasks[0]} onBeginEdit={() => owner.planning.beginTaskEdit(task.id)} onUpdate={(patch, options) => {
      if (!options) throw new Error("No editing context was captured.");
      return options.resave ? options.editor.resave(patch) : options.editor.save(patch);
    }} />
  </>;
}

export const RetainsOriginalBasisAndResavesDeliberately: Story = {
  render: args => <ConflictEditingHarness {...args} />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(canvas.getByRole("button", { name: "Bearbeiten" }));
    const title = canvas.getByRole("textbox", { name: "Titel" });
    await userEvent.clear(title);
    await userEvent.type(title, "Mein erhaltener Entwurf");
    await userEvent.click(canvas.getByRole("button", { name: "Background update" }));
    await expect(title).toHaveValue("Mein erhaltener Entwurf");
    await userEvent.click(canvas.getByRole("button", { name: "Speichern" }));
    await expect(await canvas.findByRole("button", { name: "Erneut speichern" })).toBeEnabled();
    await expect(canvas.getByLabelText("Write attempts")).toHaveTextContent("0");
    await userEvent.click(canvas.getByText("Aktuellen Stand anzeigen"));
    await expect(canvas.getByText("Fremder Serverstand", { selector: "dd" })).toBeVisible();
    await userEvent.click(canvas.getByRole("button", { name: "Another unseen update" }));
    await userEvent.click(canvas.getByRole("button", { name: "Erneut speichern" }));
    await waitFor(() => expect(canvas.getByLabelText("Write attempts")).toHaveTextContent("1"));
    await expect(title).toHaveValue("Mein erhaltener Entwurf");
    await userEvent.click(canvas.getByText("Aktuellen Stand anzeigen"));
    await expect(canvas.getByText("Noch neuerer Serverstand", { selector: "dd" })).toBeVisible();
    await userEvent.click(canvas.getByRole("button", { name: "Erneut speichern" }));
    await waitFor(() => expect(canvas.getByLabelText("Write attempts")).toHaveTextContent("2"));
    await waitFor(() => expect(canvas.queryByRole("textbox", { name: "Titel" })).not.toBeInTheDocument());
  },
};


function UnconfirmedEditingHarness(args: React.ComponentProps<typeof TaskDetailSurface>) {
  const [writes, setWrites] = useState(0);
  const [reads, setReads] = useState(0);
  const [server] = useState(() => {
    let current = { ...task, updatedAt: "opaque/r1" };
    return { read: () => current, replace: (next: typeof current) => { current = next; } };
  });
  const [owner] = useState(() => createPlanningState({ userId: "outcome-story", initialData: { ...emptyPlanningShellState, tasks: [server.read()] }, adapter: {
    readWorkspace: async () => ({ data: { ...emptyPlanningShellState, tasks: [server.read()] } }),
    readTaskDetail: async () => {
      setReads(count => count + 1);
      return { model: { revision: "detail", project: emptyPlanningShellState.project, item: server.read(), ancestors: [], children: [], relatedItems: [], people: [], discussion: { comments: [], externalComments: [] }, blockers: [], relationships: [], activity: [] } };
    },
    saveTask: async (_, patch) => {
      setWrites(count => count + 1);
      server.replace({ ...server.read(), ...patch, updatedAt: "opaque/r2" });
      throw new Error("Antwort verloren");
    },
  } }));
  const data = useSyncExternalStore(owner.planning.subscribe, owner.internal.getSnapshot, owner.internal.getSnapshot);
  return <>
    <output aria-label="Write count">{writes}</output><output aria-label="Read count">{reads}</output>
    <TaskDetailSurface {...args} task={data.tasks[0]} taskSaves={owner.planning.taskSaves(task.id)} onCheckTaskSave={() => owner.planning.checkTaskSave(task.id)} onBeginEdit={() => owner.planning.beginTaskEdit(data.tasks[0])} onUpdate={(patch, options) => {
      if (!options) throw new Error("Missing editing context");
      return options.resave ? options.editor.resave(patch) : options.editor.save(patch);
    }} />
  </>;
}

export const LostResponseKeepsInputAndChecksWithoutReplay: Story = {
  render: args => <UnconfirmedEditingHarness {...args} />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(canvas.getByRole("button", { name: "Bearbeiten" }));
    const title = canvas.getByRole("textbox", { name: "Titel" });
    await userEvent.clear(title);
    await userEvent.type(title, "Mein abgesendeter Entwurf");
    await userEvent.click(canvas.getByRole("button", { name: "Speichern" }));
    await expect(await canvas.findByText("Speicherung unklar")).toBeVisible();
    await expect(title).toHaveValue("Mein abgesendeter Entwurf");
    await expect(canvas.getByRole("button", { name: "Speichern" })).toBeDisabled();
    await userEvent.click(canvas.getByRole("button", { name: "Speicherung prüfen" }));
    await expect(await canvas.findByText(/Aufgabe geladen.*Ob die Änderung vollständig gespeichert wurde, bleibt unklar/)).toBeVisible();
    await expect(canvas.getByLabelText("Write count")).toHaveTextContent("1");
    await expect(canvas.getByLabelText("Read count")).toHaveTextContent("1");
    const serverValues = canvas.getByText("Aktuellen Stand anzeigen");
    await userEvent.click(serverValues);
    await expect(within(serverValues.closest("details")!).getByText("Mein abgesendeter Entwurf", { selector: "dd" })).toBeVisible();
    await expect(canvas.queryByRole("button", { name: "Erneut speichern" })).not.toBeInTheDocument();
    await expect(title).toHaveValue("Mein abgesendeter Entwurf");
    await userEvent.click(canvas.getByRole("button", { name: "Abbrechen" }));
    await expect(canvas.getByText("Speicherung unklar")).toBeVisible();
    const submitted = canvas.getByText("Abgesendete Eingaben anzeigen");
    await userEvent.click(submitted);
    await expect(within(submitted.closest("details")!).getByText("Mein abgesendeter Entwurf", { selector: "dd" })).toBeVisible();
  },
};

function RetainedFieldBasisHarness(args: React.ComponentProps<typeof TaskDetailSurface>) {
  const [writes, setWrites] = useState(0);
  const [owner] = useState(() => createPlanningState({ userId: "field-story", initialData: { ...emptyPlanningShellState, tasks: [{ ...task, updatedAt: "r1" }] }, adapter: {
    readWorkspace: async () => ({ data: { ...emptyPlanningShellState, tasks: [{ ...task, updatedAt: "r2", problemStatement: "", detailAvailability: "summary" }] }, taskOmittedFields: ["problemStatement"] }),
    readTaskDetail: async () => ({ model: { revision: "read", project: emptyPlanningShellState.project, item: { ...task, updatedAt: "r2", problemStatement: "Fremder vollständiger Problemstand" }, ancestors: [], children: [], relatedItems: [], people: [], discussion: { comments: [], externalComments: [] }, blockers: [], relationships: [], activity: [] } }),
    saveTask: async (_, patch) => { setWrites(count => count + 1); return { task: { ...patch, updatedAt: "r3" } }; },
  } }));
  const data = useSyncExternalStore(owner.planning.subscribe, owner.internal.getSnapshot, owner.internal.getSnapshot);
  return <><button onClick={() => void owner.planning.refreshWorkspace("planning")}>Neuere Übersicht laden</button><output aria-label="Detail field writes">{writes}</output><TaskDetailSurface {...args} task={data.tasks[0]} onBeginEdit={() => owner.planning.beginTaskEdit(data.tasks[0])} onUpdate={(patch, options) => options?.resave ? options.editor.resave(patch) : options!.editor.save(patch)} /></>;
}
export const RetainedDetailNeedsConsciousComparison: Story = {
  render: args => <RetainedFieldBasisHarness {...args} />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(canvas.getByRole("button", { name: "Neuere Übersicht laden" }));
    await expect(canvas.getByText(task.problemStatement!)).toBeVisible();
    await userEvent.click(canvas.getByRole("button", { name: "Bearbeiten" }));
    const problem = canvas.getByRole("textbox", { name: "Problem" });
    await userEvent.clear(problem); await userEvent.type(problem, "Mein Detailentwurf");
    await userEvent.click(canvas.getByRole("button", { name: "Speichern" }));
    await expect(await canvas.findByRole("button", { name: "Erneut speichern" })).toBeEnabled();
    await expect(canvas.getByLabelText("Detail field writes")).toHaveTextContent("0");
    await expect(problem).toHaveValue("Mein Detailentwurf");
    await userEvent.click(canvas.getByRole("button", { name: "Erneut speichern" }));
    await waitFor(() => expect(canvas.getByLabelText("Detail field writes")).toHaveTextContent("1"));
  },
};


export const FullGitHubReferences: Story = {
  args: {
    task: { ...task, title: "other-org/title#4", problemStatement: "Änderung other-org/outside-repo#123 und `other-org/code#9`", intendedOutcome: "findmydoc-platform/founder-scoreboard-v2#397", scopeConstraints: "[manual other-org/fixed#7](https://example.com/fixed#comment)", acceptanceCriteria: "- [ ] Prüfe other-org/checklist#22\n```\nother-org/code#23\n```", note: "other-org/note#5" },
    comments: [], activities: [],
  },
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement);
    await userEvent.click(canvas.getByRole("tab", { name: "Übersicht" }));
    await expect(canvas.getByRole("link", { name: "other-org/outside-repo#123 (öffnet in neuem Tab)" })).toHaveAttribute("href", "https://github.com/other-org/outside-repo/issues/123");
    await expect(canvas.getByRole("link", { name: "findmydoc-platform/founder-scoreboard-v2#397 (öffnet in neuem Tab)" })).toHaveAttribute("href", "https://github.com/findmydoc-platform/founder-scoreboard-v2/issues/397");
    await expect(canvas.getByRole("link", { name: "other-org/checklist#22 (öffnet in neuem Tab)" })).toHaveAttribute("href", "https://github.com/other-org/checklist/issues/22");
    for (const excluded of ["other-org/title#4", "other-org/code#9", "other-org/code#23", "other-org/fixed#7", "other-org/note#5"]) {
      await expect(canvas.queryByRole("link", { name: `${excluded} (öffnet in neuem Tab)` })).not.toBeInTheDocument();
    }
    await userEvent.click(canvas.getByRole("button", { name: "Bearbeiten" }));
    await expect(canvas.getByRole("textbox", { name: "Problem" })).toHaveValue(args.task.problemStatement);
    await expect(canvas.getByRole("textbox", { name: "Abnahmekriterien" })).toHaveValue(args.task.acceptanceCriteria);
    await userEvent.click(canvas.getByRole("button", { name: "Abbrechen" }));
    await expect(canvas.getByRole("link", { name: "other-org/outside-repo#123 (öffnet in neuem Tab)" })).toBeVisible();
  },
};


export const StrategicReferencesRemainText: Story = {
  args: { task: { ...task, taskType: "epic", description: "other-org/strategy#10" }, comments: [], activities: [] },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(canvas.getByRole("tab", { name: "Übersicht" }));
    await expect(canvas.getByText("other-org/strategy#10")).toBeVisible();
    await expect(canvas.queryByRole("link", { name: "other-org/strategy#10 (öffnet in neuem Tab)" })).not.toBeInTheDocument();
  },
};


export const RepositoryGitHubReferences: Story = {
  args: {
    task: { ...task, taskType: "sub_issue", githubRepo: "findmydoc-platform/clinic-dashboard", title: "Repositoryverweise im Aufgabenbrief", problemStatement: "Änderung management#361 und unknown#361", intendedOutcome: "Vergleiche website#12 mit other-org/outside-repo#123", scopeConstraints: "`management#9` und [management#10](https://example.com/fixed#comment)", acceptanceCriteria: "- [ ] Prüfe management#22\n```\nmanagement#23\n```", note: "management#25" },
    comments: [], activities: [],
  },
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement);
    await userEvent.click(canvas.getByRole("tab", { name: "Übersicht" }));
    await expect(canvas.getByRole("link", { name: "management#361 (öffnet in neuem Tab)" })).toHaveAttribute("href", "https://github.com/findmydoc-platform/management/issues/361");
    await expect(canvas.getByRole("link", { name: "website#12 (öffnet in neuem Tab)" })).toHaveAttribute("href", "https://github.com/findmydoc-platform/website/issues/12");
    await expect(canvas.getByRole("link", { name: "other-org/outside-repo#123 (öffnet in neuem Tab)" })).toHaveAttribute("href", "https://github.com/other-org/outside-repo/issues/123");
    await expect(canvas.getByRole("link", { name: "management#22 (öffnet in neuem Tab)" })).toHaveAttribute("href", "https://github.com/findmydoc-platform/management/issues/22");
    for (const token of ["unknown#361", "management#9", "management#10", "management#23", "management#25"]) {
      await expect(canvas.queryByRole("link", { name: `${token} (öffnet in neuem Tab)` })).not.toBeInTheDocument();
    }
    await userEvent.click(canvas.getByRole("button", { name: "Bearbeiten" }));
    await expect(canvas.getByRole("textbox", { name: "Problem" })).toHaveValue(args.task.problemStatement);
    await expect(canvas.getByRole("textbox", { name: "Abnahmekriterien" })).toHaveValue(args.task.acceptanceCriteria);
    await userEvent.click(canvas.getByRole("button", { name: "Abbrechen" }));
    await expect(canvas.getByRole("link", { name: "management#361 (öffnet in neuem Tab)" })).toBeVisible();
  },
};

export const AmbiguousRepositoryReferencesRemainText: Story = {
  args: { task: { ...task, problemStatement: "management#361 und unknown#361 sowie findmydoc-platform/management#362" }, comments: [], activities: [] },
  beforeEach: () => {
    allowedGitHubRepositories.add("another-owner/management");
    return () => { allowedGitHubRepositories.delete("another-owner/management"); };
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(canvas.getByRole("tab", { name: "Übersicht" }));
    for (const token of ["management#361", "unknown#361"]) {
      await expect(canvas.queryByRole("link", { name: `${token} (öffnet in neuem Tab)` })).not.toBeInTheDocument();
    }
    await expect(canvas.getByText(/management#361 und unknown#361/)).toBeVisible();
    await expect(canvas.getByRole("link", { name: "findmydoc-platform/management#362 (öffnet in neuem Tab)" })).toHaveAttribute("href", "https://github.com/findmydoc-platform/management/issues/362");
  },
};

export const RelativeGitHubReferences: Story = {
  args: {
    task: { ...task, taskType: "sub_issue", githubRepo: "findmydoc-platform/website", title: "Relative #4", description: "Kontext #122", problemStatement: "Änderung #123, management#361 und other-org/outside-repo#123; `#9`; unknown#361", intendedOutcome: "Prüfe #124", scopeConstraints: "#125", acceptanceCriteria: "- [ ] Prüfe #126\n```\n#23\n```", note: "#5" },
    comments: [], activities: [],
  },
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement);
    await userEvent.click(canvas.getByRole("tab", { name: "Übersicht" }));
    await expect(canvas.getByRole("link", { name: "management#361 (öffnet in neuem Tab)" })).toHaveAttribute("href", "https://github.com/findmydoc-platform/management/issues/361");
    for (const number of [122, 123, 124, 125, 126]) {
      await expect(canvas.getByRole("link", { name: `#${number} (öffnet in neuem Tab)` })).toHaveAttribute("href", `https://github.com/findmydoc-platform/website/issues/${number}`);
    }
    await expect(canvas.getByRole("link", { name: "other-org/outside-repo#123 (öffnet in neuem Tab)" })).toHaveAttribute("href", "https://github.com/other-org/outside-repo/issues/123");
    for (const excluded of ["#4", "#9", "#23", "#5", "#361", "unknown#361"]) {
      await expect(canvas.queryByRole("link", { name: `${excluded} (öffnet in neuem Tab)` })).not.toBeInTheDocument();
    }
    await userEvent.click(canvas.getByRole("button", { name: "Bearbeiten" }));
    await expect(canvas.getByRole("textbox", { name: "Problem" })).toHaveValue(args.task.problemStatement);
    await expect(canvas.getByRole("textbox", { name: "Abnahmekriterien" })).toHaveValue(args.task.acceptanceCriteria);
    await userEvent.click(canvas.getByRole("button", { name: "Abbrechen" }));
    await expect(canvas.getByRole("link", { name: "#123 (öffnet in neuem Tab)" })).toBeVisible();
  },
};

export const RelativeGitHubReferencesWithoutContext: Story = {
  args: { task: { ...task, githubRepo: "", problemStatement: "Änderung #123 unknown#361 other-org/outside-repo#123" }, comments: [], activities: [] },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(canvas.getByRole("tab", { name: "Übersicht" }));
    await expect(canvas.getByText(/Änderung #123 unknown#361/)).toBeVisible();
    await expect(canvas.queryByRole("link", { name: "#123 (öffnet in neuem Tab)" })).not.toBeInTheDocument();
    await expect(canvas.queryByRole("link", { name: "#361 (öffnet in neuem Tab)" })).not.toBeInTheDocument();
    await expect(canvas.getByRole("link", { name: "other-org/outside-repo#123 (öffnet in neuem Tab)" })).toHaveAttribute("href", "https://github.com/other-org/outside-repo/issues/123");
  },
};

export const RelativeGitHubReferencesWithPartialContext: Story = {
  ...RelativeGitHubReferencesWithoutContext,
  args: { task: { ...task, githubRepo: "management", githubIssueNumber: null, githubIssueUrl: "", issueNumber: "", issueUrl: "", problemStatement: "Änderung #123 unknown#361 other-org/outside-repo#123" }, comments: [], activities: [] },
};


const navigationChild = taskDetailStoryTask({
  id: "navigation-child", title: "Supporting child work", taskType: "sub_issue", parentTaskId: task.id,
});

export const ChildOpeningControls: Story = {
  args: { subIssues: [navigationChild], allTasks: [task, navigationChild] },
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement);
    const title = canvas.getByRole("link", { name: navigationChild.title });
    const row = title.closest("article")!;
    const open = within(row).getByRole("link", { name: "Öffnen" });
    await expect(open).toHaveAttribute("href", `/tasks/${navigationChild.id}`);
    await expect(title).toHaveAttribute("href", `/tasks/${navigationChild.id}`);
    await userEvent.click(row);
    await expect(args.onOpenTask).not.toHaveBeenCalled();
    await userEvent.click(title);
    await expect(args.onOpenTask).toHaveBeenLastCalledWith(navigationChild.id);
    await userEvent.click(open);
    await expect(args.onOpenTask).toHaveBeenCalledTimes(2);
    await userEvent.tab({ shift: true });
    await expect(title).toHaveFocus();
    await expect(window.getComputedStyle(title).boxShadow).not.toBe("none");
    await userEvent.keyboard("{Enter}");
    await userEvent.tab();
    await expect(open).toHaveFocus();
    await expect(window.getComputedStyle(open).boxShadow).not.toBe("none");
    await userEvent.keyboard("{Enter}");
    await expect(args.onOpenTask).toHaveBeenCalledTimes(4);
    await expect(args.onOpenTask).toHaveBeenLastCalledWith(navigationChild.id);
  },
};

export const PanelChildOpeningControls: Story = {
  ...ChildOpeningControls,
  args: { ...ChildOpeningControls.args, surface: "modal" },
};


export const ParkedOwnerCompletionShowsInlineRejection: Story = {
  args: {
    task: taskDetailStoryTask({
      id: "parked-contact-form",
      title: "Kontaktformular nach dem Umbau prüfen",
      problemStatement: "Die Weiterleitungen des Kontaktformulars wurden geändert.",
      intendedOutcome: "Anfragen erreichen das zuständige Team.",
      acceptanceCriteria: "Eine Testanfrage kommt über jeden Kontaktweg an.",
      placement: "backlog",
      status: "In Arbeit",
      approvalStatus: "draft",
      assigneeId: "alex",
      assignee: "Alex Beispiel",
    }),
    currentProfile: { id: "alex", name: "Alex Beispiel", platformRole: "founder" },
    teamProfiles: [],
    allTasks: [],
    githubInstallationAvailable: false,
    onUpdate: fn(async () => ({
      ok: false as const,
      status: 409,
      code: "COMPLETION_EVIDENCE_REQUIRED",
      error: "Hinterlege einen Nachweis-Link oder verknüpfe einen Pull Request, bevor du diese Aufgabe abschließt.",
    })),
  },
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByRole("button", { name: "Aufs Board" })).toBeVisible();
    await userEvent.click(canvas.getByRole("combobox", { name: "Status ändern" }));
    await userEvent.click(within(canvasElement.ownerDocument.body).getByRole("option", { name: "Erledigt" }));
    await expect(args.onUpdate).toHaveBeenCalledWith({ status: "Erledigt", placement: "board" });
    await expect(canvas.getByRole("alert")).toHaveTextContent("Hinterlege einen Nachweis-Link oder verknüpfe einen Pull Request, bevor du diese Aufgabe abschließt.");
    await expect(canvas.getByRole("combobox", { name: "Status ändern" })).toHaveTextContent("In Arbeit");
    await expect(canvas.getByRole("button", { name: "Aufs Board" })).toBeVisible();
    await expect(canvas.queryByRole("dialog")).toBeNull();
  },
};

export const RemovedPullRequestStaysInCompletionHistory: Story = {
  args: {
    task: taskDetailStoryTask({
      id: "closed-contact-form",
      title: "Kontaktformular nach dem Umbau prüfen",
      status: "Erledigt",
      placement: "board",
      assignee: "Alex Beispiel",
    }),
    subIssues: [taskDetailStoryTask({ id: "proof-sub-issue", title: "Messung prüfen", taskType: "sub_issue", parentTaskId: "closed-contact-form", status: "Erledigt" })],
    currentProfile: { id: "viewer", name: "Lesende Person", platformRole: "viewer" },
    teamProfiles: [{ id: "alex", name: "Alex Beispiel", platformRole: "founder", orgRole: "", githubLogin: "" }],
    githubInstallationAvailable: false,
    comments: [],
    activities: [{
      id: 8,
      taskId: "closed-contact-form",
      action: "planning_item.completed",
      actorProfileId: "alex",
      message: "",
      createdAt: "2026-12-24T10:15:00Z",
      afterData: { completionEvidence: { url: "https://github.com/example/project/pull/42", sourceTaskId: "proof-sub-issue" } },
    }],
  },
  render: args => <TaskDetailSurface {...args} allTasks={[args.task, ...args.subIssues!]} />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.queryByRole("link", { name: "Verwendeten Nachweis öffnen" })).toBeNull();
    await userEvent.click(canvas.getByRole("tab", { name: /Aktivität/ }));
    await expect(canvas.getByRole("tab", { name: /Aktivität/ })).toHaveAttribute("aria-selected", "true");
    await expect(canvas.getByRole("tab", { name: "Übersicht" })).toHaveAttribute("aria-selected", "false");
    const historyEntry = canvas.getByText("Deliverable abgeschlossen").closest("article")!;
    const receipt = within(historyEntry);
    await expect(receipt.getByRole("link", { name: "Verwendeten Nachweis öffnen" })).toHaveAttribute("href", "https://github.com/example/project/pull/42");
    await expect(receipt.getByRole("link", { name: "Messung prüfen" })).toHaveAttribute("href", "/tasks/proof-sub-issue");
    await expect(historyEntry.querySelector("time")).toHaveAttribute("datetime", "2026-12-24T10:15:00Z");
  },
};

function ReopenAndParkDetail(args: React.ComponentProps<typeof TaskDetailSurface>) {
  const [current, setCurrent] = useState(args.task);
  return (
    <TaskDetailSurface {...args} task={current} onUpdate={async patch => {
      args.onUpdate(patch);
      setCurrent(value => ({ ...value, ...patch }));
      return { ok: true, task: patch };
    }} />
  );
}

export const ReopenBeforeParking: Story = {
  args: {
    task: { ...task, placement: "board", status: "Erledigt", assigneeId: "volkan" },
    currentProfile: profiles[1],
    onUpdate: fn(),
  },
  render: args => <ReopenAndParkDetail {...args} />,
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement);
    const page = within(canvasElement.ownerDocument.body);
    await expect(canvas.queryByRole("button", { name: "Ins Backlog" })).toBeNull();
    await userEvent.click(canvas.getByRole("combobox", { name: "Status ändern" }));
    await userEvent.click(page.getByRole("option", { name: "Offen" }));
    await expect(args.onUpdate).toHaveBeenNthCalledWith(1, { status: "Offen" });
    await userEvent.click(canvas.getByRole("button", { name: "Ins Backlog" }));
    await expect(args.onUpdate).toHaveBeenNthCalledWith(2, { placement: "backlog" });
    await expect(canvas.getByRole("combobox", { name: "Status ändern" })).toHaveTextContent("Offen");
    await expect(canvas.getByRole("button", { name: "Aufs Board" })).toBeVisible();
  },
};
