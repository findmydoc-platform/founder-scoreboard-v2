import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { act, useEffect, useState, useSyncExternalStore } from "react";
import { vi, expect as schedulingExpect } from "vitest";
import { PlanningItemCandidateSelect } from "../molecules/planning-item-candidate-select";
import { expect, userEvent, waitFor, within } from "storybook/test";
import { createBrowserPlanningState } from "@/features/planning/model/internal/browser-planning-state";
import { emptyPlanningShellState } from "@/features/planning/model/planning-shell-state";
import type { PlanningTaskCreationInput } from "@/features/planning/model/planning-task-lifecycle";
import { PlanningBusinessStateContext } from "@/features/planning/hooks/use-planning-business-state";
import { emptyPlanningHeaderData } from "@/lib/planning-header-data";
import type { BrowserApiClient } from "@/lib/browser-api-client";
import { useTaskCreateCommand } from "../hooks/use-task-create-command";
import { taskDetailStoryTask } from "../molecules/task-detail-story-fixtures";
import { NewTaskDialog } from "./new-task-dialog";
import { createEpicParentBrowserFixture, storedParentEpic, searchedParentEpic, storedParentDeliverable, searchedParentDeliverable, storedRelationshipTarget, searchedRelationshipTarget, epicDetailInitiative } from "../../../../tests/helpers/epic-parent-browser-fixture";

const profile = { id: "ceo", name: "CEO", platformRole: "ceo" as const, orgRole: "CEO", githubLogin: "" };
const parent = taskDetailStoryTask({ id: "initiative", title: "Freigegebene Initiative", taskType: "initiative", approvalStatus: "approved", updatedAt: "opaque/parent" });
const initial = { ...emptyPlanningShellState, profiles: [profile], tasks: [parent] };
let rejectCreation: (() => void) | undefined;
function CreateStory({ saved = false, delayed = false }: { saved?: boolean; delayed?: boolean }) {
  const [writes, setWrites] = useState<{ path: string; evidenceLinks?: string[] }[]>([]);
  const [reads, setReads] = useState(0);
  const [open, setOpen] = useState(true);
  const [, setError] = useState("");
  const [bundle] = useState(() => {
    const state = createBrowserPlanningState({ initialData: initial, initialHeaderData: emptyPlanningHeaderData, initialCurrentProfile: profile, initialUserId: "story-user", initialWorkspace: "planning" });
    const readAuthority = { userId: state.runtime.userId, deadline: Date.now() + 60_000 };
    const client: BrowserApiClient = {
      async requestJson<T>(input: Parameters<BrowserApiClient["requestJson"]>[0], options?: Parameters<BrowserApiClient["requestJson"]>[1]) {
        if (options?.method === "POST") {
          const draft = options.json as PlanningTaskCreationInput;
          setWrites(previous => [...previous, { path: String(input), evidenceLinks: draft.evidenceLinks }]);
          if (delayed) {
            await new Promise<void>(resolve => { rejectCreation = resolve; });
            return { response: new Response(null, { status: 422 }), body: { error: "Eingaben prüfen." } as T };
          }
          if (!saved) throw new Error("Antwort verloren");
          const task = taskDetailStoryTask({
            id: "created",
            title: draft.title,
            taskType: draft.taskType,
            parentTaskId: draft.parentTaskId,
            placement: "backlog",
            evidenceLink: draft.evidenceLinks?.[0] || "",
            evidenceLinks: draft.evidenceLinks,
            updatedAt: "opaque/created",
          });
          return { response: new Response(null), body: { task } as T };
        }
        setReads(count => count + 1);
        return { response: new Response(null), body: { readAuthority, model: { revision: "workspace", project: initial.project, items: [parent], people: [profile], relationships: [], preferences: [] } } as T };
      },
      requestForm: async () => { throw new Error("Unexpected form"); }, requestBlob: async () => { throw new Error("Unexpected blob"); },
    };
    state.runtime.session = {userId:state.runtime.userId,revision:"story-session",expiresAt:4102444800,user:{id:state.runtime.userId}}; state.runtime.apiClient = client;
    return state;
  });
  const data = useSyncExternalStore(bundle.owner.planning.subscribe, bundle.owner.internal.getSnapshot, bundle.owner.internal.getSnapshot);
  const { createTask } = useTaskCreateCommand({ planningState: bundle.owner.planning, currentProfile: profile, data, setSaveError: setError, startTransition: action => action(), setTaskDialogDefaults: value => { if (value === null) setOpen(false); }, syncTaskToGitHub: () => {} });
  const confirmed = bundle.owner.planning.protectedCache()?.tasks;
  const created = confirmed?.find(task => task.id === "created");
  return <>
    <output aria-label="Create requests">{writes.length}</output><output aria-label="Check reads">{reads}</output>
    <output aria-label="Confirmed task count">{confirmed?.length}</output>
    {saved && <>
      <output aria-label="Submitted tasks">{JSON.stringify(writes)}</output>
      <output aria-label="Confirmed deliverable">{JSON.stringify(created, ["id", "title", "taskType", "parentTaskId", "placement", "evidenceLinks", "updatedAt"])}</output>
    </>}
    {open ? <NewTaskDialog defaults={{ creationRequestId: "11111111-1111-4111-8111-111111111111", title: "Mein neuer Vorschlag", parentTaskId: saved ? "" : parent.id }} data={data} pending={false} currentProfileId={profile.id} onClose={() => setOpen(false)} onCreate={createTask} taskLifecycle={bundle.owner.planning.taskLifecycle()} onCheckTaskLifecycle={id => bundle.owner.planning.checkTaskLifecycle(id)} /> : null}
  </>;
}
const meta = { component: CreateStory, title: "Features/Tasks/Organisms/NewTaskDialog", parameters: { layout: "fullscreen" } } satisfies Meta<typeof CreateStory>;
export default meta;
type Story = StoryObj<typeof meta>;

function InitiativeDiscoveryStory({ paging = false, contextRetry = false, searchRetry = false }: { paging?: boolean; contextRetry?: boolean; searchRetry?: boolean }) {
  const [selected, setSelected] = useState("");
  const [queries, setQueries] = useState<string[]>([]);
  const [contextReads, setContextReads] = useState(0);
  const [bundle] = useState(() => {
    const state = createBrowserPlanningState({ initialData: contextRetry ? { ...initial, tasks: [] } : initial, initialHeaderData: emptyPlanningHeaderData, initialCurrentProfile: profile, initialUserId: "candidate-story-user", initialWorkspace: "planning" });
    const deadline = Date.now() + 60_000;
    const observedAt = new Date().toISOString();
    let failedSearch = false, contextAttempts = 0;
    state.runtime.session = { userId: state.runtime.userId, revision: "candidate-story-session", expiresAt: deadline / 1000, user: { id: state.runtime.userId } };
    state.runtime.apiClient = {
      async requestJson<T>(input: Parameters<BrowserApiClient["requestJson"]>[0]) {
        const url = new URL(String(input), "http://localhost:3000");
        if (contextRetry && url.pathname === "/api/tasks/saved-off-page-initiative/detail-data") {
          if (url.searchParams.get("area") !== "target") throw new Error("Only the selected identity context may be read");
          setContextReads(count => count + 1);
          if (++contextAttempts === 1) return { response: new Response(null, { status: 503 }), body: { error: "Synthetic selected context failure" } as T };
          const saved = taskDetailStoryTask({ id: "saved-off-page-initiative", title: "Gespeicherte Initiative", taskType: "initiative", parentTaskId: "", approvalStatus: "approved", updatedAt: "2026-11-01T12:00:00Z" });
          return { response: new Response(null), body: { readAuthority: { userId: state.runtime.userId, deadline }, unavailable: [], taskDetail: {
            revision: saved.updatedAt, readArea: "target", sourceRevision: '["candidate-story-source","0",null,null]', observedAt, validUntil: new Date(deadline).toISOString(),
            authorityDeadline: deadline, readActor: { profileId: profile.id, platformRole: profile.platformRole }, item: saved,
            project: initial.project, people: [profile], ancestors: [], children: [], relatedItems: [], coverage: {},
            discussion: { comments: [], externalComments: [] }, blockers: [], relationships: [], activity: [],
          } } as T };
        }
        const scope = JSON.parse(url.searchParams.get("scope") || "{}");
        if (url.pathname !== "/api/planning-board-data" || scope.view !== "candidates") throw new Error("Unexpected candidate story read");
        setQueries(previous => [...previous, scope.query]);
        if (searchRetry && scope.query === "säulen" && !failedSearch) {
          failedSearch = true;
          return { response: new Response(null, { status: 503 }), body: { error: "Synthetic candidate search failure" } as T };
        }
        const target = { id: "off-page-initiative", title: "Säulen außerhalb des Boards", taskType: "initiative", parentTaskId: "", approvalStatus: "approved", updatedAt: "2026-11-01T12:00:00Z" };
        const firstPage = Array.from({ length: 20 }, (_, index) => ({ ...target, id: `candidate-page-${index + 1}`, title: `Säulen Beispiel ${index + 1}` }));
        const items = scope.query !== "säulen" ? [] : paging && !scope.continuation ? firstPage : [target];
        const further = paging && scope.query === "säulen" && !scope.continuation;
        return { response: new Response(null), body: { candidates: { items, total: scope.query === "säulen" && paging ? 21 : items.length, coverage: further ? "partial" : "complete", continuation: further ? "candidate-story-next" : null,
          sourceRevision: "candidate-story-source", observedAt, validUntil: new Date(deadline).toISOString() },
        readAuthority: { userId: state.runtime.userId, deadline }, readActor: { profileId: profile.id, platformRole: profile.platformRole } } as T };
      },
      requestForm: async () => { throw new Error("Unexpected form"); }, requestBlob: async () => { throw new Error("Unexpected blob"); },
    } satisfies BrowserApiClient;
    return state;
  });
  const data = useSyncExternalStore(bundle.owner.planning.subscribe, bundle.owner.internal.getSnapshot, bundle.owner.internal.getSnapshot);
  return <PlanningBusinessStateContext.Provider value={bundle.owner.planning}>
    <output aria-label="Candidate searches">{queries.join(",")}</output><output aria-label="Submitted Initiative">{selected}</output><output aria-label="Selected context reads">{contextReads}</output>
    <NewTaskDialog defaults={{ title: "Unveränderter Entwurf", parentTaskId: contextRetry ? "saved-off-page-initiative" : parent.id }} data={data} pending={false} currentProfileId={profile.id}
      onClose={() => undefined} onCreate={draft => setSelected(draft.parentTaskId)} />
  </PlanningBusinessStateContext.Provider>;
}

async function submitCandidateSearch(search: HTMLElement, text: string) {
  await waitFor(() => expect(search).toHaveFocus());
  if (search instanceof HTMLInputElement && search.value) await userEvent.clear(search);
  await userEvent.keyboard(text);
  await expect(search).toHaveValue(text);
  await userEvent.keyboard("{Enter}");
}

export const InitiativeDiscoveryRetainsSelectionAcrossSearch: Story = {
  render: () => <InitiativeDiscoveryStory />,
  play: async () => {
    const canvas = within(document.body);
    await userEvent.click(canvas.getByRole("combobox", { name: "Initiative" }));
    const search = await canvas.findByRole("searchbox", { name: "Initiative suchen" });
    await submitCandidateSearch(search, "Säulen");
    await userEvent.click(await canvas.findByRole("option", { name: /Säulen außerhalb des Boards/ }));
    await expect(canvas.getByRole("combobox", { name: "Initiative" })).toHaveTextContent("Säulen außerhalb des Boards");
    await userEvent.click(canvas.getByRole("combobox", { name: "Initiative" }));
    const replacement = canvas.getByRole("searchbox", { name: "Initiative suchen" });
    await submitCandidateSearch(replacement, "Kein Treffer");
    await expect(await canvas.findByText("Keine Initiativen gefunden.")).toBeVisible();
    await expect(canvas.getByRole("combobox", { name: "Initiative" })).toHaveTextContent("Säulen außerhalb des Boards");
    await expect(canvas.getByRole("textbox", { name: /Titel/ })).toHaveValue("Unveränderter Entwurf");
    await userEvent.keyboard("{Escape}");
    await userEvent.click(canvas.getByRole("button", { name: "Deliverable erstellen" }));
    await expect(canvas.getByLabelText("Submitted Initiative")).toHaveTextContent("off-page-initiative");
  },
};

export const InitiativeFurtherPageRetainsSelectionAcrossSearch: Story = {
  render: () => <InitiativeDiscoveryStory paging />,
  play: async () => {
    const canvas = within(document.body);
    await userEvent.click(canvas.getByRole("combobox", { name: "Initiative" }));
    const search = await canvas.findByRole("searchbox", { name: "Initiative suchen" });
    await submitCandidateSearch(search, "Säulen");
    await expect(await canvas.findByRole("option", { name: "Säulen Beispiel 1" })).toBeVisible();
    await userEvent.click(await canvas.findByRole("button", { name: "Weitere Initiativen laden" }));
    await userEvent.click(await canvas.findByRole("option", { name: "Säulen außerhalb des Boards" }));
    await expect(canvas.getByRole("combobox", { name: "Initiative" })).toHaveTextContent("Säulen außerhalb des Boards");
    await userEvent.click(canvas.getByRole("combobox", { name: "Initiative" }));
    const replacement = canvas.getByRole("searchbox", { name: "Initiative suchen" });
    await submitCandidateSearch(replacement, "Kein Treffer");
    await expect(await canvas.findByText("Keine Initiativen gefunden.")).toBeVisible();
    await expect(canvas.getByRole("combobox", { name: "Initiative" })).toHaveTextContent("Säulen außerhalb des Boards");
    await expect(canvas.getByRole("textbox", { name: /Titel/ })).toHaveValue("Unveränderter Entwurf");
    await userEvent.keyboard("{Escape}"); await userEvent.click(canvas.getByRole("button", { name: "Deliverable erstellen" }));
    await expect(canvas.getByLabelText("Submitted Initiative")).toHaveTextContent("off-page-initiative");
  },
};

export const StoredOffPageInitiativeContextRetriesWithoutLosingTheDraft: Story = {
  render: () => <InitiativeDiscoveryStory contextRetry />,
  play: async () => {
    const canvas = within(document.body);
    await expect(await canvas.findByText("Ausgewählte Initiative konnte nicht geladen werden.")).toBeVisible();
    await expect(canvas.getByLabelText("Selected context reads")).toHaveTextContent("1");
    await expect(canvas.getByLabelText("Candidate searches")).toBeEmptyDOMElement();
    await userEvent.click(canvas.getByRole("button", { name: "Ausgewählte Initiative erneut laden" }));
    await waitFor(() => expect(canvas.getByRole("combobox", { name: "Initiative" })).toHaveTextContent("Gespeicherte Initiative"));
    await expect(canvas.getByLabelText("Selected context reads")).toHaveTextContent("2");
    await userEvent.click(canvas.getByRole("combobox", { name: "Initiative" }));
    await expect(await canvas.findByText("Keine Initiativen gefunden.")).toBeVisible();
    await expect(canvas.getByRole("combobox", { name: "Initiative" })).toHaveTextContent("Gespeicherte Initiative");
    await expect(canvas.getByRole("textbox", { name: /Titel/ })).toHaveValue("Unveränderter Entwurf");
    await userEvent.keyboard("{Escape}"); await userEvent.click(canvas.getByRole("button", { name: "Deliverable erstellen" }));
    await expect(canvas.getByLabelText("Submitted Initiative")).toHaveTextContent("saved-off-page-initiative");
  },
};

export const FailedInitiativeSearchRetriesAndSelectsByKeyboard: Story = {
  render: () => <InitiativeDiscoveryStory searchRetry />,
  play: async () => {
    const canvas = within(document.body), trigger = canvas.getByRole("combobox", { name: "Initiative" });
    await userEvent.click(trigger);
    const search = await canvas.findByRole("searchbox", { name: "Initiative suchen" });
    await submitCandidateSearch(search, "Säulen");
    const retry = await canvas.findByRole("button", { name: "Erneut laden" });
    await expect(search).toHaveValue("Säulen");
    await userEvent.tab(); await userEvent.tab(); await expect(retry).toHaveFocus();
    await userEvent.keyboard("{Enter}");
    const option = await canvas.findByRole("option", { name: "Säulen außerhalb des Boards" });
    await waitFor(() => expect(search).toHaveFocus());
    await userEvent.keyboard("{ArrowDown}{ArrowDown}"); await waitFor(() => expect(option).toHaveFocus());
    await userEvent.keyboard("{Escape}"); await waitFor(() => expect(trigger).toHaveFocus());
    await expect(trigger).toHaveTextContent("Freigegebene Initiative");
    await userEvent.keyboard("{Enter}");
    await waitFor(() => expect(canvas.getByRole("searchbox", { name: "Initiative suchen" })).toHaveFocus());
    await userEvent.keyboard("{ArrowDown}{ArrowDown}{Enter}");
    await waitFor(() => expect(trigger).toHaveFocus());
    await expect(trigger).toHaveTextContent("Säulen außerhalb des Boards");
    await expect(canvas.getByLabelText("Candidate searches")).toHaveTextContent("säulen,säulen");
  },
};

function EpicParentProposalStory() {
  const [submitted, setSubmitted] = useState("");
  const [fixture] = useState(() => createEpicParentBrowserFixture());
  useEffect(() => () => fixture.state.owner.internal.dispose(), [fixture]);
  const data = useSyncExternalStore(fixture.state.owner.planning.subscribe, fixture.state.owner.internal.getSnapshot, fixture.state.owner.internal.getSnapshot);
  return <PlanningBusinessStateContext.Provider value={fixture.state.owner.planning}>
    <output aria-label="Epic proposal parent">{submitted}</output>
    <NewTaskDialog defaults={{ taskType: "initiative", title: "Unveränderter Initiativeentwurf", description: "Ein gültiges strategisches Ziel.", parentTaskId: storedParentEpic.id }}
      data={data} pending={false} currentProfileId={fixture.data.profiles[0].id} onClose={() => undefined} onCreate={draft => setSubmitted(draft.parentTaskId)} />
  </PlanningBusinessStateContext.Provider>;
}

export const InitiativeProposalRetainsItsStoredAndSearchedEpic: Story = {
  render: () => <EpicParentProposalStory />,
  play: async () => {
    const canvas = within(document.body), trigger = canvas.getByRole("combobox", { name: "Parent-Epic" });
    await waitFor(() => expect(trigger).toHaveTextContent(storedParentEpic.title));
    await userEvent.click(trigger);
    const search = await canvas.findByRole("searchbox", { name: "Epic suchen" });
    await expect(canvas.getByRole("option", { name: "Ohne Epic – als Vorschlag" })).toBeVisible();
    await submitCandidateSearch(search, "Fern");
    const choice = await canvas.findByRole("option", { name: searchedParentEpic.title });
    await expect(trigger).toHaveTextContent(storedParentEpic.title);
    await userEvent.click(choice); await expect(trigger).toHaveTextContent(searchedParentEpic.title);
    await userEvent.click(trigger);
    const replacement = canvas.getByRole("searchbox", { name: "Epic suchen" });
    await submitCandidateSearch(replacement, "Kein Treffer");
    await expect(await canvas.findByText("Keine Epics gefunden.")).toBeVisible();
    await expect(trigger).toHaveTextContent(searchedParentEpic.title);
    await expect(canvas.getByRole("textbox", { name: /Titel/ })).toHaveValue("Unveränderter Initiativeentwurf");
    await userEvent.keyboard("{Escape}"); await userEvent.click(canvas.getByRole("button", { name: "Initiative vorschlagen" }));
    await expect(canvas.getByLabelText("Epic proposal parent")).toHaveTextContent(searchedParentEpic.id);
  },
};
export const SavingLocksTheSubmittedDraftUntilRejection: Story = {
  args: { delayed: true },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const title = canvas.getByRole("textbox", { name: /Titel/ });
    const evidence = canvas.getByRole("textbox", { name: "Nachweis-Link 1" });
    await userEvent.click(canvas.getByRole("button", { name: "Deliverable erstellen" }));
    await waitFor(() => expect(canvas.getByLabelText("Create requests")).toHaveTextContent("1"));
    await expect(title).toBeDisabled();
    await expect(evidence).toBeDisabled();
    rejectCreation!();
    await waitFor(() => expect(title).toBeEnabled());
    await userEvent.type(title, " aktualisiert");
    await expect(title).toHaveValue("Mein neuer Vorschlag aktualisiert");
    await expect(evidence).toBeEnabled();
    await expect(canvas.getByLabelText("Create requests")).toHaveTextContent(/^1$/);
  },
};

export const LostCreationResponseRetainsDraftWithoutReplay: Story = {
  play: async () => {
    const canvas = within(document.body);
    await userEvent.click(canvas.getByRole("button", { name: "Deliverable erstellen" }));
    await expect(await canvas.findByText("Erstellung unklar")).toBeVisible();
    await expect(canvas.getByRole("button", { name: "Deliverable erstellen" })).toBeDisabled();
    await expect(canvas.getByRole("textbox", { name: /Titel/ })).toHaveValue("Mein neuer Vorschlag");
    await userEvent.click(canvas.getByRole("button", { name: "Ergebnis prüfen" }));
    await expect(await canvas.findByText(/Ob die Änderung vollständig ausgeführt wurde, bleibt unklar/)).toBeVisible();
    await expect(canvas.getByRole("button", { name: "Deliverable erstellen" })).toBeDisabled();
    await expect(canvas.getByRole("textbox", { name: /Titel/ })).toHaveValue("Mein neuer Vorschlag");
    await expect(canvas.getByLabelText("Create requests")).toHaveTextContent("1");
    await expect(canvas.getByLabelText("Check reads")).toHaveTextContent("1");
    await expect(canvas.getByLabelText("Confirmed task count")).toHaveTextContent("1");
  },
};
export const CreationInBacklogWithEvidence: Story = {
  args: { saved: true },
  play: async () => {
    const canvas = within(document.body);
    const evidenceLinks = ["https://example.test/first", "https://example.test/second"];
    const first = canvas.getByRole("textbox", { name: "Nachweis-Link 1" });
    await userEvent.type(first, evidenceLinks[0]);
    const second = canvas.getByRole("textbox", { name: "Nachweis-Link 2" });
    await userEvent.type(second, evidenceLinks[1]);
    await expect(first).toHaveValue(evidenceLinks[0]);
    await expect(second).toHaveValue(evidenceLinks[1]);
    await expect(canvas.getByRole("textbox", { name: /Titel/ })).toHaveValue("Mein neuer Vorschlag");
    await userEvent.click(canvas.getByRole("button", { name: "Deliverable erstellen" }));
    await waitFor(() => expect(canvas.queryByRole("dialog", { name: "Neues Deliverable" })).toBeNull());
    await expect(JSON.parse(canvas.getByLabelText("Submitted tasks").textContent || "[]")).toEqual([{ path: "/api/tasks", evidenceLinks }]);
    await expect(canvas.getByLabelText("Create requests")).toHaveTextContent(/^1$/);
    await expect(canvas.getByLabelText("Confirmed task count")).toHaveTextContent(/^2$/);
    await expect(JSON.parse(canvas.getByLabelText("Confirmed deliverable").textContent || "null")).toEqual({
      id: "created",
      title: "Mein neuer Vorschlag",
      taskType: "deliverable",
      parentTaskId: "",
      placement: "backlog",
      evidenceLinks,
      updatedAt: "opaque/created",
    });
  },
};

function SubIssueParentDiscoveryStory() {
  const [writtenParent, setWrittenParent] = useState("");
  const [fixture] = useState(() => createEpicParentBrowserFixture({ parentKind: "deliverable" }));
  useEffect(() => () => fixture.state.owner.internal.dispose(), [fixture]);
  const data = useSyncExternalStore(fixture.state.owner.planning.subscribe, fixture.state.owner.internal.getSnapshot, fixture.state.owner.internal.getSnapshot);
  return <PlanningBusinessStateContext.Provider value={fixture.state.owner.planning}>
    <output aria-label="Sub-Issue submitted parent">{writtenParent}</output>
    <NewTaskDialog defaults={{ taskType: "sub_issue", parentTaskId: storedParentDeliverable.id, title: "Unveränderter Sub-Issueentwurf", description: "Ein gültiger Arbeitsschritt." }}
      data={data} pending={false} currentProfileId={fixture.data.profiles[0].id} onClose={() => {}} onCreate={draft => { setWrittenParent(draft.parentTaskId); }} />
  </PlanningBusinessStateContext.Provider>;
}
export const SubIssueDiscoversUnapprovedDeliverablesAndRetainsStoredContext: Story = {
  render: () => <SubIssueParentDiscoveryStory />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement), page = within(document.body);
    const trigger = canvas.getByRole("combobox", { name: "Übergeordnetes Deliverable, Pflichtfeld" });
    await waitFor(() => expect(trigger).toHaveTextContent(storedParentDeliverable.title));
    await userEvent.click(trigger);
    const search = await page.findByRole("searchbox", { name: "Deliverable suchen" });
    await submitCandidateSearch(search, "Fern");
    const option = await page.findByRole("option", { name: /Fernes Deliverable.*Initiative mit Parent/ });
    await userEvent.click(option);
    await expect(trigger).toHaveTextContent(searchedParentDeliverable.title);
    await userEvent.click(trigger);
    const replacement = page.getByRole("searchbox", { name: "Deliverable suchen" });
    await submitCandidateSearch(replacement, "Kein Treffer");
    await expect(await page.findByText("Keine Deliverables gefunden.")).toBeVisible();
    await expect(trigger).toHaveTextContent(searchedParentDeliverable.title);
    await expect(canvas.getByRole("textbox", { name: /Titel/ })).toHaveValue("Unveränderter Sub-Issueentwurf");
    await userEvent.keyboard("{Escape}");
    await userEvent.click(canvas.getByRole("button", { name: "Sub-Issue erstellen" }));
    await waitFor(() => expect(canvas.getByLabelText("Sub-Issue submitted parent")).toHaveTextContent(searchedParentDeliverable.id));
  },
};

function CreationRelationshipDiscoveryStory({ subIssue }: { subIssue: boolean }) {
  const [submitted,setSubmitted] = useState(""), [contextReads,setContextReads] = useState(0);
  const [fixture] = useState(()=>createEpicParentBrowserFixture({parentKind:"relationship", onTargetRead:id=>{if(id===storedRelationshipTarget.id)setContextReads(count=>count+1);}}));
  useEffect(()=>()=>fixture.state.owner.internal.dispose(),[fixture]);
  const data=useSyncExternalStore(fixture.state.owner.planning.subscribe,fixture.state.owner.internal.getSnapshot,fixture.state.owner.internal.getSnapshot);
  return <PlanningBusinessStateContext.Provider value={fixture.state.owner.planning}>
    <output aria-label="Relationship selection context reads">{contextReads}</output>
    <output aria-label="Submitted relationship draft">{submitted}</output>
    <NewTaskDialog defaults={{taskType:subIssue?"sub_issue":"deliverable",title:"Unveränderter Beziehungsentwurf",description:"Ein gültiger Arbeitsschritt.",parentTaskId:subIssue?storedParentDeliverable.id:epicDetailInitiative.id,relatedTaskId:storedRelationshipTarget.id}}
      data={data} pending={false} currentProfileId={fixture.data.profiles[0].id} onClose={()=>{}} onCreate={draft=>{setSubmitted(JSON.stringify({target:draft.relatedTaskId,type:draft.relationType,note:draft.relationNote,parent:draft.parentTaskId,title:draft.title}));}} />
  </PlanningBusinessStateContext.Provider>;
}
async function exerciseCreationRelationship(canvasElement:HTMLElement,subIssue:boolean) {
  const canvas=within(canvasElement),page=within(document.body),trigger=canvas.getByRole("combobox",{name:"Verknüpfte Aufgabe"});
  await waitFor(()=>expect(trigger).toHaveTextContent(storedRelationshipTarget.title));
  await expect(canvas.getByLabelText("Relationship selection context reads")).toHaveTextContent("1");
  if (subIssue) {
    const dialog = canvas.getByRole("dialog", { name: "Neues Sub-Issue" });
    await waitFor(() => expect(within(dialog).getByRole("button", { name: "Dialog schließen" })).toHaveFocus());
  }
  await userEvent.type(canvas.getByPlaceholderText("Optionaler Hinweis zur Abhängigkeit"),"Mein erhaltener Hinweis");
  await userEvent.click(canvas.getByRole("combobox",{name:"Beziehungstyp"}));
  await userEvent.click(await page.findByRole("option",{name:"Blockiert"}));
  await userEvent.click(trigger);
  const search=await page.findByRole("searchbox",{name:"Item suchen"});await submitCandidateSearch(search, "Fern");
  await userEvent.click(await page.findByRole("option",{name:"Fernes verknüpftes Item · CEO"}));
  await userEvent.click(trigger);const replacement=page.getByRole("searchbox",{name:"Item suchen"});await submitCandidateSearch(replacement, "Kein Treffer");
  await expect(await page.findByText("Keine Items gefunden.")).toBeVisible();await expect(trigger).toHaveTextContent(searchedRelationshipTarget.title);
  await expect(canvas.getByPlaceholderText("Optionaler Hinweis zur Abhängigkeit")).toHaveValue("Mein erhaltener Hinweis");
  await expect(canvas.getByRole("textbox",{name:/Titel/})).toHaveValue("Unveränderter Beziehungsentwurf");
  await userEvent.keyboard("{Escape}");await userEvent.click(canvas.getByRole("button",{name:subIssue?"Sub-Issue erstellen":"Deliverable erstellen"}));
  await waitFor(()=>expect(canvas.getByLabelText("Submitted relationship draft")).toHaveTextContent(JSON.stringify({target:searchedRelationshipTarget.id,type:"blocks",note:"Mein erhaltener Hinweis",parent:subIssue?storedParentDeliverable.id:epicDetailInitiative.id,title:"Unveränderter Beziehungsentwurf"})));
  await expect(canvas.getByLabelText("Relationship selection context reads")).toHaveTextContent("1");
}
export const NewDeliverableDiscoversAndRetainsRelationshipContext:Story={render:()=> <CreationRelationshipDiscoveryStory subIssue={false}/>,play:async({canvasElement})=>exerciseCreationRelationship(canvasElement,false)};
export const NewSubIssueDiscoversAndRetainsRelationshipContext:Story={render:()=> <CreationRelationshipDiscoveryStory subIssue/>,play:async({canvasElement})=>exerciseCreationRelationship(canvasElement,true)};

function CandidateOpenSchedulingStory() {
  const [queries,setQueries]=useState<string[]>([]),[selected,setSelected]=useState("");
  const [fixture]=useState(()=>createEpicParentBrowserFixture({parentKind:"initiative",candidateTtlMs:500,onRead:query=>setQueries(current=>[...current,query.query])}));
  useEffect(()=>()=>fixture.state.owner.internal.dispose(),[fixture]);
  return <><output aria-label="Candidate dispatched queries">{JSON.stringify(queries)}</output>
    <PlanningItemCandidateSelect owner={fixture.state.owner.planning} value={selected} onChange={setSelected}/></>;
}
export const ExplicitCandidateOpenIsImmediateWhileTypingAndClearingRemainDebounced:Story={
  render:()=> <CandidateOpenSchedulingStory/>,
  play:async({canvasElement})=>{
    const canvas=within(canvasElement),page=within(canvasElement.ownerDocument.body);
    const dispatched=()=>JSON.parse(canvas.getByLabelText("Candidate dispatched queries").textContent || "[]");
    const input=(element:HTMLInputElement,value:string)=>{
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value")!.set!.call(element,value);
      element.dispatchEvent(new Event("input",{bubbles:true}));
    };
    vi.useFakeTimers();
    try {
      await act(async()=>{canvas.getByRole("combobox",{name:"Initiative"}).click();});
      schedulingExpect(dispatched()).toEqual([""]);
      const search=page.getByRole("searchbox",{name:"Initiative suchen"}) as HTMLInputElement;
      await act(async()=>{input(search,"Fern");});
      await act(async()=>{await vi.advanceTimersByTimeAsync(249);});
      schedulingExpect(dispatched()).toEqual([""]);
      await act(async()=>{await vi.advanceTimersByTimeAsync(1);});
      schedulingExpect(dispatched()).toEqual(["","fern"]);
      // Expire query receipts while keeping the original Actor/session authority valid.
      await act(async()=>{await vi.advanceTimersByTimeAsync(501);});
      await act(async()=>{input(search,"");});
      await act(async()=>{await vi.advanceTimersByTimeAsync(249);});
      schedulingExpect(dispatched()).toEqual(["","fern"]);
      await act(async()=>{await vi.advanceTimersByTimeAsync(1);});
      schedulingExpect(dispatched()).toEqual(["","fern",""]);
      await act(async()=>{input(search,"Noch");});
      await act(async()=>{search.dispatchEvent(new KeyboardEvent("keydown",{key:"Enter",bubbles:true,cancelable:true}));});
      schedulingExpect(dispatched()).toEqual(["","fern","","noch"]);
    } finally { vi.clearAllTimers();vi.useRealTimers(); }
  },
};
