import { backlogStoryReads } from "../../../../tests/helpers/backlog-story-reads";
import { createBrowserPlanningLifetime } from "@/features/planning/model/internal/browser-planning-lifetime";
import { buildBacklogTableViewModel } from "../../../../tests/helpers/backlog-reference";
import { DEFAULT_BACKLOG_FILTERS } from "../model/backlog-view-model";
import { useEffect, useState, useSyncExternalStore } from "react";
import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { expect, fireEvent, userEvent, waitFor, within } from "storybook/test";
import { BacklogOverview } from "./backlog-overview";
import { createBrowserPlanningState } from "@/features/planning/model/internal/browser-planning-state";
import { emptyPlanningShellState } from "@/features/planning/model/planning-shell-state";
import { emptyPlanningHeaderData } from "@/lib/planning-header-data";
import { taskDetailStoryTask } from "@/features/tasks/molecules/task-detail-story-fixtures";
import type { TaskUpdateCommand } from "@/features/tasks/hooks/task-mutation-command-types";
import type { BrowserApiClient, BrowserApiJsonResult } from "@/lib/browser-api-client";
import type { BacklogModel } from "../model/backlog-read-model";
import type { AuthenticatedProfile, Task } from "@/lib/types";
const tasks = [taskDetailStoryTask({ id: "a", title: "Deliverable Alpha", taskType: "deliverable", placement: "backlog", approvalStatus: "approved", parentTaskId: "initiative", parentApprovalStatus: "approved", assigneeId: "founder", ownerId: "founder", updatedAt: "2026-11-01T12:00:00Z", order: 10 }), taskDetailStoryTask({ id: "b", title: "Deliverable Beta", taskType: "deliverable", placement: "backlog", approvalStatus: "approved", parentTaskId: "initiative", parentApprovalStatus: "approved", assigneeId: "founder", ownerId: "founder", updatedAt: "2026-11-01T12:00:00Z", order: 20 }), taskDetailStoryTask({ id: "initiative", title: "Approved Initiative", taskType: "initiative", approvalStatus: "approved", parentTaskId: "", updatedAt: "2026-11-01T12:00:00Z" })];
const lead: AuthenticatedProfile = { id: "founder", platformRole: "ceo", name: "CEO", githubLogin: "" };
const model: BacklogModel = { revision: "initial", items: tasks, people: [], coverage: { items: "complete", people: "complete", strategies: "complete", raci: "complete", links: "complete" } };
const unexpectedTaskUpdate: TaskUpdateCommand = async () => { throw new Error("Unexpected task update"); };
const controls = new Map<string, { completeRead(): void; completeMove(): void; writes(): number }>();
function Fixture({ scenario = "success" }: { scenario?: string }) {
 const [network] = useState(() => {
   let writes = 0, reads = 0, completeRead = () => {}, completeMove = () => {};
   const page = backlogStoryReads("backlog-user", lead, model);
   const current = backlogStoryReads("backlog-user", lead, {
     ...model,
     items: scenario === "rank-reconciliation"
       ? [{ ...tasks[1], order: 10, updatedAt: "confirmed-r3" }, { ...tasks[0], order: 20, updatedAt: "confirmed-r3" }, tasks[2]]
       : tasks.map(task => ({ ...task, updatedAt: task.id === (scenario === "order-basis" ? "b" : "a") ? "2026-11-01T12:00:01Z" : task.updatedAt })),
   });
   const client: BrowserApiClient = {
     async requestJson<T>(url: Parameters<BrowserApiClient["requestJson"]>[0], options?: Parameters<BrowserApiClient["requestJson"]>[1]) {
       if (!options?.method) {
         const path = new URL(String(url), "http://localhost:3000");
         if (path.pathname.endsWith("/detail-data")) {
           const item = tasks.find(task => path.pathname === "/api/tasks/" + task.id + "/detail-data")!;
           return new Promise<BrowserApiJsonResult<T>>(resolve => {
             completeRead = () => resolve({ response: new Response(null), body: { taskDetail: {
               revision: "concurrent", project: emptyPlanningShellState.project, item: { ...item, updatedAt: "2026-11-01T12:00:01Z" },
               ancestors: [], children: [], relatedItems: [], people: [], discussion: { comments: [], externalComments: [] }, blockers: [], relationships: [], activity: [],
             } } as T });
           });
         }
         const scope = JSON.parse(path.searchParams.get("scope") || "null");
         if (scope?.view === "backlog" && (++reads > 1 || scenario === "initial-loading")) {
           return new Promise<BrowserApiJsonResult<T>>(resolve => {
             if (scenario === "level-change" || scenario === "sort-retry" && reads === 2) {
               completeRead = () => resolve({ response: new Response(null, { status: 503 }), body: { error: "Unavailable" } as T });
               return;
             }
             completeRead = () => resolve(current.response(url) as BrowserApiJsonResult<T>);
           });
         }
         return page.response(url) as BrowserApiJsonResult<T>;
       }
       writes++; if (scenario === "order-unknown") return { response: new Response(null, { status: 503 }), body: { error: "Bestätigung verloren" } as T };
       if (scenario === "order-denied") return { response: new Response(null, { status: 403 }), body: { error: "Keine Berechtigung" } as T };
       if (String(url).includes("backlog-order")) {
         const body = { completeness: scenario === "order-partial" ? "partial" : "complete", updates: scenario === "order-partial" ? [{ id: "b", sortOrder: 10, updatedAt: "confirmed-r3" }] : [{ id: "a", sortOrder: 20, updatedAt: "confirmed-r3" }, { id: "b", sortOrder: 10, updatedAt: "confirmed-r3" }] };
         if (scenario === "order-delayed") return new Promise<BrowserApiJsonResult<T>>(resolve => { completeMove = () => resolve({ response: new Response(null), body: body as T }); });
         return { response: new Response(null), body: body as T };
       }
       throw new Error("Unexpected Backlog write");
     }, requestForm: async () => { throw new Error("Unexpected upload"); }, requestBlob: async () => { throw new Error("Unexpected blob"); },
   };
   const value = { client, session: page.session, completeRead: () => completeRead(), completeMove: () => completeMove(), writes: () => writes }; controls.set(scenario, value); return value;
 });
 const [owner] = useState(() => { const value = createBrowserPlanningState({ initialData: { ...emptyPlanningShellState, tasks }, initialWorkspace: "backlog", initialUserId: "backlog-user", initialHeaderData: emptyPlanningHeaderData, initialCurrentProfile: lead }); value.runtime.session = network.session; value.owner.internal.bindSession(network.session); value.runtime.apiClient = network.client; return value.owner; });
 useSyncExternalStore(owner.planning.subscribe, owner.internal.getSnapshot, owner.internal.getSnapshot);
 const [showBacklog, setShowBacklog] = useState(true);
 return <main><button onClick={() => setShowBacklog(value => !value)}>Ansicht wechseln</button><h1>Backlog ordering</h1><button onClick={() => void owner.planning.loadTaskDetail(scenario === "order-basis" ? "b" : "a")}>Start background read</button><p>Detail Alpha version: {owner.planning.taskDetail("a").task?.updatedAt}</p><p>Detail Alpha order: {owner.planning.taskDetail("a").task?.order}</p><p>Detail Beta version: {owner.planning.taskDetail("b").task?.updatedAt}</p><p>Detail Beta order: {owner.planning.taskDetail("b").task?.order}</p>{showBacklog ? <BacklogOverview planningState={owner.planning} currentProfile={lead} updateTask={unexpectedTaskUpdate} onOpenTask={() => {}} onCreatePlanningItem={() => {}} /> : <p>Andere Planning-Ansicht</p>}</main>;
}
const meta = { title: "Planning/Backlog/CoordinatedOrdering", component: Fixture } satisfies Meta<typeof Fixture>; export default meta; type Story = StoryObj<typeof meta>;
async function openBetaRankMenu(canvasElement: HTMLElement) {
 const canvas = within(canvasElement); await canvas.findByText("Deliverable-Rangfolge"); await userEvent.click(canvas.getByText("Deliverable-Rangfolge")); await userEvent.click(canvas.getAllByRole("button", { name: "Backlog-Aktionen für Deliverable Beta" })[0]); return canvas;
}
async function sortByTitle(canvasElement: HTMLElement) {
  const canvas = within(canvasElement);
  const summary = await canvas.findByText("Deliverable-Rangfolge");
  await userEvent.click(summary);
  const rank = within(summary.closest("details")!);
  const desktop = rank.queryByRole("button", { name: "Titel sortieren" });
  const control = desktop || rank.getByRole("combobox", { name: "Backlog-Rangfolge sortieren" });
  await userEvent.click(control);
  if (!desktop) await userEvent.click(await within(document.body).findByRole("option", { name: "Titel aufsteigend" }));
  return { canvas, summary, rank, control };
}
export const FirstLoadKeepsOneWorkingFilterAboveTheReservedList: Story = {
  args: { scenario: "initial-loading" },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const search = await canvas.findByRole("searchbox", { name: "Backlog durchsuchen" });
    await userEvent.click(search);
    const pending = canvas.getByRole("status", { name: "Backlog wird geladen" });
    await expect(pending).toHaveAttribute("aria-busy", "true");
    await expect(pending).toBeVisible();
    await expect(canvas.queryByText("Backlog wird geladen.")).not.toBeInTheDocument();
    controls.get("initial-loading")!.completeRead();
    await canvas.findByText("Deliverable-Rangfolge");
    await expect(pending).not.toBeInTheDocument();
    await expect(search).toHaveFocus();
  },
};

export const SortingPreservesTheOpenRankingAndFocus: Story = {
  args: { scenario: "sort" },
  play: async ({ canvasElement }) => {
    const { rank, canvas, summary, control } = await sortByTitle(canvasElement);
    await expect(canvas.queryByRole("status", { name: "Backlog wird geladen" })).not.toBeInTheDocument();
    await expect(summary.closest("details")).toHaveAttribute("open");
    await expect(control).toHaveFocus();
    await expect(rank.getByRole("link", { name: "Deliverable Alpha" })).toBeVisible();
    controls.get("sort")!.completeRead();
    await canvas.findByText("Detail Alpha version: 2026-11-01T12:00:01Z");
    await expect(control).toHaveFocus();
    await expect(rank.getByRole("link", { name: "Deliverable Alpha" })).toBeVisible();
  },
};

export const FailedSortKeepsThePreviousRowsUntilRetry: Story = {
  args: { scenario: "sort-retry" },
  play: async ({ canvasElement }) => {
    const { rank, canvas, control } = await sortByTitle(canvasElement);
    controls.get("sort-retry")!.completeRead();
    const retry = await canvas.findByRole("button", { name: "Backlog erneut laden" });
    await expect(control).toBeVisible();
    await expect(rank.getByRole("link", { name: "Deliverable Alpha" })).toBeVisible();
    await expect(canvas.getByRole("button", { name: "Aufs Board: Deliverable Alpha" })).toBeDisabled();
    await userEvent.click(retry);
    await expect(canvas.getByRole("combobox", { name: "Planungsebene im Backlog" })).toHaveFocus();
    controls.get("sort-retry")!.completeRead();
    await canvas.findByText("Detail Alpha version: 2026-11-01T12:00:01Z");
    await expect(canvas.getByRole("button", { name: "Aufs Board: Deliverable Alpha" })).toBeEnabled();
    await expect(control).toBeVisible();
  },
};

export const PendingLevelNeverPromotesParentContextToResults: Story = {
  args: { scenario: "level-change" },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await canvas.findByText("Deliverable-Rangfolge");
    await userEvent.click(canvas.getByRole("combobox", { name: "Planungsebene im Backlog" }));
    await userEvent.click(await within(document.body).findByRole("option", { name: /^Initiativen/ }));
    const pending = await canvas.findByRole("status", { name: "Backlog wird geladen" });
    await expect(pending).toHaveAttribute("aria-busy", "true");
    await expect(canvas.queryByText("Backlog wird geladen.")).not.toBeInTheDocument();
    const expectNoResultsYet = async () => {
      await expect(canvas.queryByRole("link", { name: "Approved Initiative" })).not.toBeInTheDocument();
      await expect(canvas.queryByText("Noch keine Initiativen vorhanden.")).not.toBeInTheDocument();
    };
    await expectNoResultsYet();
    controls.get("level-change")!.completeRead();
    await expect(await canvas.findByRole("button", { name: "Backlog erneut laden" })).toBeVisible();
    await expect(pending).not.toBeInTheDocument();
    await expectNoResultsYet();
  },
};

export const AConfirmedMoveKeepsTheRankingOpenDuringReconciliation: Story = {
  args: { scenario: "rank-reconciliation" },
  play: async ({ canvasElement }) => {
    const canvas = await openBetaRankMenu(canvasElement);
    const ranking = canvas.getByText("Deliverable-Rangfolge").closest("details")!;
    await userEvent.click(within(document.body).getByRole("menuitem", { name: "Ganz nach oben" }));
    await canvas.findByText("2 Positionen gespeichert.");
    await expect(ranking).toBeVisible();
    await expect(ranking).toHaveAttribute("open");
    await expect(within(ranking).getByRole("link", { name: "Deliverable Alpha" })).toBeVisible();
    await expect(canvas.getByRole("button", { name: "Aufs Board: Deliverable Alpha" })).toBeDisabled();
    controls.get("rank-reconciliation")!.completeRead();
    await waitFor(() => expect(canvas.getByRole("button", { name: "Aufs Board: Deliverable Alpha" })).toBeEnabled());
    await expect(ranking).toHaveAttribute("open");
    await expect(within(ranking).getAllByRole("link")[0]).toHaveTextContent("Deliverable Beta");
  },
};

export const PendingRankSurvivesNavigationAndAcceptsActualRows: Story = { args: { scenario: "order-delayed" }, play: async ({ canvasElement }) => {
 const canvas = await openBetaRankMenu(canvasElement); await userEvent.click(within(document.body).getByRole("menuitem", { name: "Ganz nach oben" })); await expect(canvas.getByText("Detail Beta order: 20")).toBeVisible(); await expect(canvas.getByText("Rangfolge wird gespeichert …")).toBeVisible(); await userEvent.click(canvas.getByRole("button", { name: "Ansicht wechseln" })); controls.get("order-delayed")!.completeMove(); await waitFor(() => expect(canvas.getByText("Detail Alpha order: 20")).toBeVisible()); await userEvent.click(canvas.getByRole("button", { name: "Ansicht wechseln" })); await expect(canvas.queryByText("Rangfolge wird gespeichert …")).not.toBeInTheDocument(); expect(controls.get("order-delayed")!.writes()).toBe(1);
} };
export const RankConfirmationRejectsOlderWorkspaceResponse: Story = { args: { scenario: "order-success" }, play: async ({ canvasElement }) => {
 const canvas = within(canvasElement); await canvas.findByText("Deliverable-Rangfolge"); await userEvent.click(canvas.getByRole("button", { name: "Start background read" })); await openBetaRankMenu(canvasElement); await userEvent.click(within(document.body).getByRole("menuitem", { name: "Ganz nach oben" })); await expect(canvas.getByText("2 Positionen gespeichert.")).toBeVisible(); controls.get("order-success")!.completeRead(); await expect(canvas.getByText("Detail Alpha order: 20")).toBeVisible(); await expect(canvas.getByText("Detail Beta order: 10")).toBeVisible(); expect(controls.get("order-success")!.writes()).toBe(1);
} };
export const RankMenuRejectsAnOutdatedSource: Story = { args: { scenario: "order-basis" }, play: async ({ canvasElement }) => {
 const canvas = within(canvasElement); await canvas.findByText("Deliverable-Rangfolge"); await userEvent.click(canvas.getByRole("button", { name: "Start background read" })); await openBetaRankMenu(canvasElement); controls.get("order-basis")!.completeRead(); await canvas.findByText("Detail Beta version: 2026-11-01T12:00:01Z");
 await expect(within(document.body).queryByRole("menuitem", { name: "Ganz nach oben" })).not.toBeInTheDocument();
 expect(controls.get("order-basis")!.writes()).toBe(0);
} };
export const UnknownRankSurvivesNavigationAndChecksWithoutReplay: Story = {
  args: { scenario: "order-unknown" },
  play: async ({ canvasElement }) => {
    const canvas = await openBetaRankMenu(canvasElement);
    await userEvent.click(within(document.body).getByRole("menuitem", { name: "Ganz nach oben" }));
    await expect(canvas.getByText("Bestätigung verloren")).toBeVisible();
    await userEvent.click(canvas.getByRole("button", { name: "Ansicht wechseln" }));
    await userEvent.click(canvas.getByRole("button", { name: "Ansicht wechseln" }));
    await expect(canvas.getByText(/Verschiebung: Deliverable Beta vor Deliverable Alpha/)).toBeVisible();
    await userEvent.click(canvas.getByRole("button", { name: "Reihenfolge prüfen" }));
    controls.get("order-unknown")!.completeRead();
    await expect(canvas.getByText("Bestätigung verloren")).toBeVisible();
    expect(controls.get("order-unknown")!.writes()).toBe(1);
  },
};
export const RejectedRankRestoresOnlyItsOwnPosition: Story = { args: { scenario: "order-denied" }, play: async ({ canvasElement }) => {
 const canvas = await openBetaRankMenu(canvasElement); await userEvent.click(within(document.body).getByRole("menuitem", { name: "Ganz nach oben" })); await expect(canvas.getByText("Keine Berechtigung")).toBeVisible(); await expect(canvas.getByText("Detail Alpha order: 10")).toBeVisible(); await expect(canvas.getByText("Detail Beta order: 20")).toBeVisible(); expect(controls.get("order-denied")!.writes()).toBe(1);
} };
export const PartialRankReceiptRemainsUnconfirmed: Story = { args: { scenario: "order-partial" }, play: async ({ canvasElement }) => {
 const canvas = await openBetaRankMenu(canvasElement); await userEvent.click(within(document.body).getByRole("menuitem", { name: "Ganz nach oben" })); await expect(canvas.getByText(/1 Positionsänderung bestätigt/)).toBeVisible(); await expect(canvas.getByText("Detail Beta order: 10")).toBeVisible(); await expect(canvas.getByRole("button", { name: "Reihenfolge prüfen" })).toBeVisible(); expect(controls.get("order-partial")!.writes()).toBe(1);
} };


export const RankDragStopsWhenTheDisplayedTargetChanges: Story = { globals: { viewport: { value: "rankDesktop" } }, parameters: { viewport: { options: { rankDesktop: { name: "Desktop rank drag", styles: { width: "1440px", height: "900px" } } } } }, args: { scenario: "order-drag-basis" }, play: async ({ canvasElement }) => {
 const canvas = within(canvasElement); await canvas.findByText("Deliverable-Rangfolge"); await userEvent.click(canvas.getByText("Deliverable-Rangfolge")); await userEvent.click(canvas.getByRole("button", { name: "Start background read" }));
 const source = canvas.getAllByRole("button", { name: "Backlog-Aktionen für Deliverable Beta" })[0]; await expect(source).toHaveAttribute("draggable", "true"); const dataTransfer = new DataTransfer(); source.dispatchEvent(new DragEvent("dragstart", { bubbles: true, cancelable: true, dataTransfer })); expect(dataTransfer.getData("text/plain")).toBe("b"); await waitFor(() => expect(source.closest("tr")).toHaveClass("opacity-55")); controls.get("order-drag-basis")!.completeRead();
 await waitFor(() => expect(canvas.getByText("Detail Alpha version: 2026-11-01T12:00:01Z")).toBeVisible());
 await expect(source).not.toBeInTheDocument();
 source.dispatchEvent(new DragEvent("dragend", { bubbles: true, cancelable: true, dataTransfer }));
 expect(controls.get("order-drag-basis")!.writes()).toBe(0);
} };

const childAreaParent = taskDetailStoryTask({ id:"selected-backlog-initiative",title:"Ausgewählte Backlog-Initiative",taskType:"initiative",parentTaskId:"",approvalStatus:"approved",updatedAt:"2026-11-01T12:00:00Z" });
const childAreaPreview = taskDetailStoryTask({ id:"backlog-preview-deliverable",title:"Sichtbares Vorschau-Deliverable",parentTaskId:childAreaParent.id,placement:"backlog",approvalStatus:"approved",updatedAt:"2026-11-01T12:00:00Z" });
const childAreaOffPage = taskDetailStoryTask({ id:"backlog-off-page-deliverable",title:"Vollständig geladenes Backlog-Kind",parentTaskId:childAreaParent.id,placement:"backlog",approvalStatus:"approved",status:"Offen",updatedAt:"2026-11-01T12:00:00Z" });
const childAreaCompleted = taskDetailStoryTask({ id:"backlog-completed-context",title:"Erledigtes Kind nur für Rollup",parentTaskId:childAreaParent.id,placement:"backlog",approvalStatus:"approved",status:"Erledigt",updatedAt:"2026-11-01T12:00:00Z" });
const childAreaControls = new Map<string,{fail():void;resolve():void}>();
function IndependentBacklogChildrenStory() {
 const [requests,setRequests]=useState(0);
 const [bundle]=useState(()=>{
  const profile={id:"backlog-child-founder",name:"Synthetic Founder",platformRole:"ceo" as const,orgRole:"CEO",githubLogin:""};
  const source=[childAreaParent,childAreaPreview],data={...emptyPlanningShellState,tasks:source,profiles:[profile]};
  const initial:BacklogModel={revision:"backlog-selected-source",items:source,people:[profile],coverage:{items:"partial",people:"complete",strategies:"complete",raci:"complete",links:"complete"}};
  const deadline=Date.now()+60_000,userId="backlog-child-user";
  const page = backlogStoryReads(userId, profile, initial);
  let fail=()=>{},resolve=()=>{};
  const omitted:(keyof Task)[]=["description","problemStatement","intendedOutcome","scopeConstraints","acceptanceCriteria","note","strategy","raciAssignments","evidenceLinks","linkedPullRequests","githubIssueSyncError","decisionNote","dependsOn","evidenceLink","assignee","owner","createdBy"];
  const compact=(task:Task)=>{const row={...task,detailAvailability:"summary" as const};omitted.forEach(field=>{delete row[field];});return row;};
  const childResponse=()=>({response:new Response(null),body:{readAuthority:{userId,deadline},taskDetail:{revision:childAreaParent.updatedAt,sourceRevision:JSON.stringify(["backlog-selected-source","0",null,null]),observedAt:new Date().toISOString(),validUntil:new Date(deadline).toISOString(),authorityDeadline:deadline,readActor:{profileId:profile.id,platformRole:profile.platformRole},readArea:"children",supportingData:"omitted",taskOmittedFields:omitted,
    item:compact(childAreaParent),ancestors:[],children:[childAreaPreview,childAreaOffPage,childAreaCompleted].map(compact),childProgress:{completed:1,total:3,unfinished:2,percentage:33},coverage:{children:"complete"},relatedItems:[],discussion:{comments:[],externalComments:[]},blockers:[],relationships:[],activity:[]}}});
  let childReads=0;
  const client:BrowserApiClient={async requestJson<T>(input:Parameters<BrowserApiClient["requestJson"]>[0]){
    const url=new URL(String(input),"http://localhost:3000");
    if(url.pathname==="/api/backlog-data") return page.response(input) as BrowserApiJsonResult<T>;
    if(url.pathname===`/api/tasks/${childAreaParent.id}/detail-data`&&url.searchParams.get("area")==="children"){
      setRequests(++childReads);
      return new Promise<BrowserApiJsonResult<T>>(done=>{fail=()=>done({response:new Response(null,{status:503}),body:{error:"Synthetic child read unavailable"} as T});resolve=()=>done(childResponse() as BrowserApiJsonResult<T>);});
    }
    throw new Error("Unexpected Backlog child demand");
  },requestForm:async()=>{throw new Error("Unexpected form");},requestBlob:async()=>{throw new Error("Unexpected blob");}};
  const browser=createBrowserPlanningState({initialData:data,initialWorkspace:"backlog",initialUserId:userId,initialHeaderData:emptyPlanningHeaderData,initialCurrentProfile:profile});
  browser.runtime.session=page.session;browser.owner.internal.bindSession(page.session);browser.runtime.apiClient=client;
  return{browser,fail:()=>fail(),resolve:()=>resolve()};
 });
 useEffect(()=>()=>bundle.browser.owner.internal.dispose(),[bundle]);
 useSyncExternalStore(bundle.browser.owner.planning.subscribe,bundle.browser.owner.internal.getSnapshot,bundle.browser.owner.internal.getSnapshot);
 childAreaControls.set("independent",bundle);
 return <><output aria-label="Backlog child requests">{requests}</output><BacklogOverview planningState={bundle.browser.owner.planning} currentProfile={null} updateTask={unexpectedTaskUpdate} onOpenTask={()=>{}} onCreatePlanningItem={()=>{}}/></>;
}
export const OpenBacklogGroupLoadsChildrenIndependentlyAndRetriesWithoutLosingItsParent:Story={
 render:()=> <IndependentBacklogChildrenStory/>,
 play:async({canvasElement})=>{
  const canvas=within(canvasElement);
  await waitFor(()=>expect(canvas.getByLabelText("Backlog child requests")).toHaveTextContent("1"));
  const group=canvas.getByRole("region",{name:childAreaParent.title}),area=within(group);
  await expect(area.getByRole("link",{name:childAreaPreview.title})).toBeVisible();
  await expect(area.getByText("Fortschritt noch nicht verfügbar.")).toBeVisible();
  await expect(area.queryByRole("progressbar")).not.toBeInTheDocument();
  const search=canvas.getByRole("searchbox",{name:"Backlog durchsuchen"});await userEvent.click(search);
  childAreaControls.get("independent")!.fail();
  await expect(await area.findByText("Unteraufgaben konnten nicht geladen werden.")).toBeVisible();
  await expect(search).toHaveFocus();await expect(area.getByRole("link",{name:childAreaPreview.title})).toBeVisible();
  await userEvent.click(area.getByRole("button",{name:"Erneut laden"}));
  await waitFor(()=>expect(canvas.getByLabelText("Backlog child requests")).toHaveTextContent("2"));
  childAreaControls.get("independent")!.resolve();
  await expect(await area.findByRole("progressbar",{name:"1 von 3 Deliverables erledigt"})).toBeVisible();
  await expect(area.queryByRole("link",{name:childAreaOffPage.title})).not.toBeInTheDocument();
  await expect(area.getByRole("link",{name:childAreaPreview.title})).toBeVisible();
  await expect(area.queryByRole("link",{name:childAreaCompleted.title})).not.toBeInTheDocument();
 },
};

const scopedBacklogChecks = new Map<string, { connectSession(): void }>();
function SelectedBacklogScopeStory({ parentRollups = false, smallComplete = false, fromDecisionLog = false }: { parentRollups?: boolean; smallComplete?: boolean; fromDecisionLog?: boolean } = {}) {
 const [requests,setRequests]=useState({selected:0,controls:0,sprints:0,legacy:0,children:0});
 const [bundle]=useState(()=>{
  const profile={id:"scoped-backlog-ceo",name:"Synthetic CEO",platformRole:"ceo" as const,orgRole:"CEO",githubLogin:""};
  const parent=taskDetailStoryTask({id:"scoped-backlog-parent",title:"Vollständiger ausgewählter Kontext",taskType:"initiative",parentTaskId:"",updatedAt:"2026-11-01T12:00:00Z"});
  const rows=Array.from({length:smallComplete?2:1008},(_,index)=>{const n=index+1;return taskDetailStoryTask({id:`scoped-candidate-${n}`,title:n===1008?"Nur über Beschreibung gefunden":`Backlog-Zeile ${n}`,
    placement:"backlog",description:n===1008?"Verdeckter Suchtext":"Ordinary description",parentTaskId:parent.id,order:n*10,approvalStatus:n%3===1?"proposed":"approved",
    assigneeId:profile.id,ownerId:profile.id,assignee:profile.name,owner:profile.name,updatedAt:"2026-11-01T12:00:00Z"});});
  const done=taskDetailStoryTask({id:"scoped-completed",title:"Erledigter Kontext",parentTaskId:parent.id,placement:"board",status:"Erledigt"});
  const fullModel:BacklogModel={revision:"scoped-source",items:[parent,...rows,done],people:[profile],
    coverage:{items:"complete",people:"complete",strategies:"complete",raci:"complete",links:"complete"}};
  const deadline=Date.now()+60_000,userId="scoped-backlog-user";
  const receipt=(scope:string)=>({coverage:"complete" as const,scopeRevision:scope,sourceRevision:"scoped-source",observedAt:new Date().toISOString(),validUntil:new Date(deadline).toISOString()});
  const omitted:(keyof Task)[]=["description","problemStatement","intendedOutcome","scopeConstraints","acceptanceCriteria","note","strategy","raciAssignments","evidenceLinks","linkedPullRequests","githubIssueSyncError","decisionNote"];
  const compact=(task:Task)=>{const value={...task,detailAvailability:"summary" as const};omitted.forEach(field=>{delete value[field];});return value;};
  const partial={items:"partial" as const,people:"partial" as const,strategies:"partial" as const,raci:"partial" as const,links:"partial" as const};
  const empty:BacklogModel={revision:"scoped-source",items:[],people:[],coverage:partial};
  const response=(model:BacklogModel)=>({response:new Response(null),body:{model,readAuthority:{userId,deadline},readActor:{profileId:profile.id,platformRole:profile.platformRole}}});
  const client:BrowserApiClient={async requestJson<T>(input:Parameters<BrowserApiClient["requestJson"]>[0]){
    const url=new URL(String(input),"http://localhost:3000"),raw=url.searchParams.get("scope");
    if(url.pathname==="/api/backlog-data"){
      const scope=raw?JSON.parse(raw) as {view:string;area?:string;day?:string;filters?:typeof DEFAULT_BACKLOG_FILTERS;limit?:number;continuation?:string}:null;
      if(!scope){setRequests(value=>({...value,legacy:value.legacy+1}));return{response:new Response(null,{status:503}),body:{error:"Unscoped Backlog is not the selected read contract"} as T};}
      if(scope.view==="backlog-support"&&scope.area==="controls"){
        setRequests(value=>({...value,controls:value.controls+1}));
        const controlData={...receipt("controls"),levelTotals:{epic:0,initiative:1,deliverable:rows.length},statuses:{epic:[],initiative:["Offen"],deliverable:["Offen","Erledigt"]},
          epics:[],initiatives:[{value:parent.id,label:parent.title}],assignees:[{value:profile.id,label:profile.name}],scopeCounts:{all:rows.length,proposals:0,ready:0,unscheduled:rows.length}};
        return response({...empty,controls:controlData}) as BrowserApiJsonResult<T>;
      }
      if(scope.view==="backlog-support"&&scope.area==="sprints"){
        setRequests(value=>({...value,sprints:value.sprints+1}));
        throw new Error("Backlog does not request Sprint support");
      }
      if(scope.view==="backlog"&&scope.filters){
        setRequests(value=>({...value,selected:value.selected+1}));
        const query={view:"backlog" as const,filters:{...scope.filters,level:"deliverable" as const},limit:scope.limit||20,...(scope.continuation?{continuation:scope.continuation}:{})};
        const selected=buildBacklogTableViewModel(fullModel,query.filters).visibleItems,chosen=selected.slice(0,query.limit);
        return response({...empty,items:[...(chosen.length?[parent]:[]),...chosen.map(item=>item.task)].map(compact),people:[profile],taskOmittedFields:omitted,
          selection:{...receipt("selected"),query,itemIds:chosen.map(item=>item.task.id),contextIds:chosen.length?[parent.id]:[],rankById:Object.fromEntries(chosen.map(item=>[item.task.id,item.rank])),
            ...(parentRollups?{parentProgressById:chosen.length?{[parent.id]:{total:rows.length+1,completed:1,unfinished:rows.length,percentage:Math.round(100/(rows.length+1))}}:{}}:{}),
            total:selected.length,coverage:chosen.length===selected.length?"complete":"partial",continuation:chosen.length===selected.length?null:"selected-next"}}) as BrowserApiJsonResult<T>;
      }
    }
    if(url.pathname===`/api/tasks/${parent.id}/detail-data`){setRequests(value=>({...value,children:value.children+1}));return{response:new Response(null,{status:503}),body:{error:"Synthetic independent child basis unavailable"} as T};}
    throw new Error("Unexpected selected Backlog request");
  },requestForm:async()=>{throw new Error("Unexpected form");},requestBlob:async()=>{throw new Error("Unexpected blob");}};
  const session={userId,revision:"scoped-backlog-session",expiresAt:deadline/1000,user:{id:userId}};
  let connectSession=()=>{};
  const sessionReady=new Promise<typeof session>(resolve=>{connectSession=()=>resolve(session);});
  const lifetime=createBrowserPlanningLifetime({current:()=>sessionReady,subscribe:()=>()=>{}});
  const browser=lifetime.page({initialData:emptyPlanningShellState,initialWorkspace:fromDecisionLog ? "decision-log" : "backlog",initialUserId:userId,initialHeaderData:emptyPlanningHeaderData,initialCurrentProfile:profile})!;
  browser.runtime.apiClient=client;
  return{browser,lifetime,connectSession:()=>connectSession()};
 });
 useEffect(() => {
  if (fromDecisionLog) bundle.browser.acceptProtectedData(emptyPlanningShellState, bundle.browser.runtime.userId, "backlog");
 }, [bundle, fromDecisionLog]);
 useEffect(()=>{const disconnect=bundle.lifetime.connect();return()=>{disconnect();bundle.browser.owner.internal.dispose();};},[bundle]);
 useSyncExternalStore(bundle.browser.owner.planning.subscribe,bundle.browser.owner.internal.getSnapshot,bundle.browser.owner.internal.getSnapshot);
 scopedBacklogChecks.set("selected",bundle);
 return <main><output aria-label="Ausgewählte Backlog-Abfragen">{requests.selected}</output><output aria-label="Backlog-Filterabfragen">{requests.controls}</output>
  <output aria-label="Vollständige Parent-Kinderabfragen">{requests.children}</output><output aria-label="Sprintbasis-Abfragen">{requests.sprints}</output><output aria-label="Unbegrenzte Backlog-Abfragen">{requests.legacy}</output>
  <BacklogOverview planningState={bundle.browser.owner.planning} currentProfile={null} updateTask={unexpectedTaskUpdate} onOpenTask={()=>{}} onCreatePlanningItem={()=>{}}/></main>;
}
export const WarmBacklogWaitsForBrowserSession: Story = {
 render: () => <SelectedBacklogScopeStory parentRollups smallComplete fromDecisionLog />,
 play: async ({ canvasElement }) => {
  const canvas = within(canvasElement);
  await expect(canvas.getByLabelText("Ausgewählte Backlog-Abfragen")).toHaveTextContent("0");
  await expect(canvas.getByLabelText("Backlog-Filterabfragen")).toHaveTextContent("0");
  scopedBacklogChecks.get("selected")!.connectSession();
  const group = within(await canvas.findByRole("region", { name: "Vollständiger ausgewählter Kontext" }));
  await expect(group.getByRole("link", { name: "Backlog-Zeile 1" })).toBeVisible();
  await expect(canvas.getByLabelText("Ausgewählte Backlog-Abfragen")).toHaveTextContent("1");
  await expect(canvas.getByLabelText("Backlog-Filterabfragen")).toHaveTextContent("1");
  await expect(canvas.getByLabelText("Unbegrenzte Backlog-Abfragen")).toHaveTextContent("0");
 },
};

export const SelectedBacklogSearchUsesScopedRowsAndIndependentControls: Story = {
 render: () => <SelectedBacklogScopeStory parentRollups />,
 beforeEach: () => {
  const previous = window.location.href, url = new URL(previous);
  for (const key of [...url.searchParams.keys()]) if (key.startsWith("backlog.")) url.searchParams.delete(key);
  window.history.replaceState(null, "", url);
  return () => window.history.replaceState(null, "", previous);
 },
 play: async ({ canvasElement }) => {
  const canvas = within(canvasElement);
  await expect(canvas.getByLabelText("Ausgewählte Backlog-Abfragen")).toHaveTextContent("0");
  await expect(canvas.getByLabelText("Backlog-Filterabfragen")).toHaveTextContent("0");
  scopedBacklogChecks.get("selected")!.connectSession();
  await waitFor(() => expect(canvas.getByLabelText("Ausgewählte Backlog-Abfragen")).toHaveTextContent("1"));
  await waitFor(() => expect(canvas.getByLabelText("Backlog-Filterabfragen")).toHaveTextContent("1"));
  await expect(canvas.getByRole("combobox", { name: "Planungsebene im Backlog" })).toHaveTextContent("1008");
  await expect(canvas.queryByRole("link", { name: "Nur über Beschreibung gefunden" })).not.toBeInTheDocument();
  await userEvent.click(canvas.getByRole("button", { name: "Filter" }));
  await expect(canvas.queryByRole("combobox", { name: /Planungsstatus/ })).not.toBeInTheDocument();
  const search = canvas.getByRole("searchbox", { name: "Backlog durchsuchen" });
  await userEvent.click(search);
  fireEvent.change(search, { target: { value: "Verdeckter Suchtext" } });
  const group = within(await canvas.findByRole("region", { name: "Vollständiger ausgewählter Kontext" }));
  await expect(await group.findByRole("link", { name: "Nur über Beschreibung gefunden" })).toHaveAttribute("href", "/tasks/scoped-candidate-1008");
  await expect(canvas.getByRole("combobox", { name: "Planungsebene im Backlog" })).toHaveTextContent("1008");
  await expect(search).toHaveFocus();
  await expect(canvas.getByLabelText("Backlog-Filterabfragen")).toHaveTextContent("1");
  await expect(canvas.getByLabelText("Sprintbasis-Abfragen")).toHaveTextContent("0");
  await expect(canvas.getByLabelText("Unbegrenzte Backlog-Abfragen")).toHaveTextContent("0");
 },
};

function SelectedInitiativeBacklogStory({ stalePage = false }: { stalePage?: boolean }) {
 const [counts,setCounts]=useState({selected:0,legacy:0});
 const [bundle]=useState(()=>{
  const userId="strategic-backlog-user",deadline=Date.now()+300_000;
  const profile={id:"strategic-backlog-founder",name:"Synthetic founder",platformRole:"founder" as const,orgRole:"Founder",githubLogin:""};
  const parent=taskDetailStoryTask({id:"strategic-parent",title:"Ausgewähltes Epic",taskType:"epic",updatedAt:"2026-11-01T12:00:00Z"});
  const rows=Array.from({length:21},(_,index)=>taskDetailStoryTask({id:`strategic-initiative-${index+1}`,title:index===20?"Erledigte Initiative jenseits der Seite":`Ausgewählte Initiative ${String(index+1).padStart(2,"0")}`,
   taskType:"initiative",parentTaskId:parent.id,status:index===20?"Erledigt":"Offen",description:"Strategischer Suchtext",ownerId:profile.id,assigneeId:profile.id,owner:profile.name,assignee:profile.name,order:index+1,updatedAt:"2026-11-01T12:00:00Z"}));
  const omitted:(keyof Task)[]=["description","problemStatement","intendedOutcome","scopeConstraints","acceptanceCriteria","note","strategy","raciAssignments","evidenceLinks","linkedPullRequests","githubIssueSyncError","decisionNote"];
  const compact=(task:Task)=>{const row={...task,detailAvailability:"summary" as const};omitted.forEach(field=>{delete row[field];});return row;};
  const empty:BacklogModel={revision:"strategic-source",items:[],people:[],coverage:{items:"partial",people:"partial",strategies:"partial",raci:"partial",links:"partial"}};
  let invalidated = false;
  const receipt=(scopeRevision:string)=>({scopeRevision,sourceRevision:invalidated ? "strategic-source-current" : "strategic-source",observedAt:"2026-11-01T12:00:00Z",validUntil:new Date(deadline).toISOString()});
  const response=(model:BacklogModel)=>({response:new Response(null),body:{model,readAuthority:{userId,deadline},readActor:{profileId:profile.id,platformRole:profile.platformRole}}});
  const client:BrowserApiClient={async requestJson<T>(input:Parameters<BrowserApiClient["requestJson"]>[0]){
   const url=new URL(String(input),"http://localhost:3000"),raw=url.searchParams.get("scope");
   if(url.pathname!=="/api/backlog-data")throw new Error("Unexpected strategic Backlog request");
   if(!raw){setCounts(value=>({...value,legacy:value.legacy+1}));return{response:new Response(null,{status:503}),body:{error:"Legacy discovery is not a strategic selected scope"} as T};}
   const query=JSON.parse(raw);
   if(query.view==="backlog-support"&&query.area==="controls")return response({...empty,controls:{...receipt("controls"),coverage:"complete",levelTotals:{epic:1,initiative:21,deliverable:0},statuses:{epic:["Offen"],initiative:["Offen","Erledigt"],deliverable:[]},assignees:[{value:profile.id,label:profile.name}],epics:[{value:parent.id,label:parent.title}],initiatives:rows.map(row=>({value:row.id,label:row.title})),scopeCounts:{all:0,proposals:0,ready:0,unscheduled:0}}}) as BrowserApiJsonResult<T>;
   if(query.view!=="backlog"||query.filters.level!=="initiative")throw new Error("Unexpected selected strategic class");
   setCounts(value=>({...value,selected:value.selected+1}));
   if(stalePage && query.continuation && !invalidated){invalidated=true;return {response:new Response(null,{status:409}),body:{error:"Changed selection source",code:"stale_continuation"} as T};}
   const offset=query.continuation?20:0,chosen=rows.slice(offset,offset+query.limit);
   return response({...empty,items:[parent,...chosen].map(compact),people:[profile],taskOmittedFields:omitted,selection:{...receipt("initiatives"),query,itemIds:chosen.map(row=>row.id),contextIds:[parent.id],rankById:Object.fromEntries(chosen.map(row=>[row.id,row.order])),total:21,coverage:offset+chosen.length===21?"complete":"partial",continuation:offset+chosen.length===21?null:invalidated?"strategic-next-current":"strategic-next"}}) as BrowserApiJsonResult<T>;
  },requestForm:async()=>{throw new Error("Unexpected form");},requestBlob:async()=>{throw new Error("Unexpected blob");}};
  const session={userId,revision:"strategic-session",expiresAt:deadline/1000,user:{id:userId}};
  const lifetime=createBrowserPlanningLifetime({current:async()=>session,subscribe:()=>()=>{}});
  const browser=lifetime.page({initialData:emptyPlanningShellState,initialWorkspace:"backlog",initialUserId:userId,initialHeaderData:emptyPlanningHeaderData,initialCurrentProfile:profile})!;
  browser.runtime.apiClient=client;return{browser,lifetime};
 });
 useEffect(()=>{const disconnect=bundle.lifetime.connect();return()=>{disconnect();bundle.browser.owner.internal.dispose();};},[bundle]);
 useSyncExternalStore(bundle.browser.owner.planning.subscribe,bundle.browser.owner.internal.getSnapshot,bundle.browser.owner.internal.getSnapshot);
 return <main><output aria-label="Ausgewählte Initiative-Abfragen">{counts.selected}</output><output aria-label="Unbegrenzte Initiative-Abfragen">{counts.legacy}</output>
  <BacklogOverview planningState={bundle.browser.owner.planning} currentProfile={null} updateTask={unexpectedTaskUpdate} onOpenTask={()=>{}} onCreatePlanningItem={()=>{}}/></main>;
}

export const SelectedInitiativeBacklogTraversesCompactPagesWithoutLosingCompletedMembership:Story={
 name:"Selected Initiative Backlog traverses compact pages including completed membership",render:()=> <SelectedInitiativeBacklogStory/>,
 parameters:{nextjs:{appDirectory:true,navigation:{pathname:"/backlog",query:{"backlog.level":"initiative","backlog.query":"Strategischer Suchtext"}}}},
 beforeEach:()=>{const previous=window.location.href,url=new URL(previous);for(const key of [...url.searchParams.keys()])if(key.startsWith("backlog."))url.searchParams.delete(key);url.searchParams.set("backlog.level","initiative");url.searchParams.set("backlog.query","Strategischer Suchtext");window.history.replaceState(null,"",url);return()=>window.history.replaceState(null,"",previous);},
 play:async({canvasElement})=>{
  const canvas=within(canvasElement);
  await waitFor(()=>expect(canvas.getByLabelText("Ausgewählte Initiative-Abfragen")).toHaveTextContent("1"));
  await expect(canvas.getByLabelText("Unbegrenzte Initiative-Abfragen")).toHaveTextContent("0");
  const group=within(await canvas.findByRole("region",{name:"Ausgewähltes Epic"}));
  const first=await group.findByRole("link",{name:"Ausgewählte Initiative 01"});await expect(first).toHaveAttribute("href","/tasks/strategic-initiative-1");
  await expect(group.queryByRole("link",{name:"Erledigte Initiative jenseits der Seite"})).not.toBeInTheDocument();
  await userEvent.click(canvas.getByRole("button",{name:"Weitere Initiativen laden"}));
  const completed=await group.findByRole("link",{name:"Erledigte Initiative jenseits der Seite"});await expect(completed).toHaveAttribute("href","/tasks/strategic-initiative-21");
  await expect(first).toBeVisible();await expect(canvas.getByLabelText("Ausgewählte Initiative-Abfragen")).toHaveTextContent("2");
  await expect(canvas.getByLabelText("Unbegrenzte Initiative-Abfragen")).toHaveTextContent("0");await expect(canvas.getByRole("searchbox",{name:"Backlog durchsuchen"})).toHaveValue("Strategischer Suchtext");
 },
};

export const TypedStalePageRestartsOnlyTheSelectedQueryAndPreservesSearchFocus: Story = {
 render:()=> <SelectedInitiativeBacklogStory stalePage/>,
 parameters:{nextjs:{appDirectory:true,navigation:{pathname:"/backlog",query:{"backlog.level":"initiative","backlog.query":"Strategischer Suchtext"}}}},
 play:async({canvasElement})=>{
  const canvas=within(canvasElement);
  await waitFor(()=>expect(canvas.getByLabelText("Ausgewählte Initiative-Abfragen")).toHaveTextContent("1"));
  const search=canvas.getByRole("searchbox",{name:"Backlog durchsuchen"});
  await userEvent.click(canvas.getByRole("button",{name:"Weitere Initiativen laden"}));
  await userEvent.click(search);
  await waitFor(()=>expect(canvas.getByLabelText("Ausgewählte Initiative-Abfragen")).toHaveTextContent("3"));
  await expect(search).toHaveValue("Strategischer Suchtext");await expect(search).toHaveFocus();
  await expect(canvas.getByLabelText("Unbegrenzte Initiative-Abfragen")).toHaveTextContent("0");
  const group=within(await canvas.findByRole("region",{name:"Ausgewähltes Epic"}));
  await expect(await group.findByRole("link",{name:"Ausgewählte Initiative 01"})).toHaveAttribute("href","/tasks/strategic-initiative-1");
  await expect(canvas.queryByText("Weitere Einträge konnten nicht geladen werden.")).not.toBeInTheDocument();
  await userEvent.click(canvas.getByRole("button",{name:"Weitere Initiativen laden"}));
  await expect(await group.findByRole("link",{name:"Erledigte Initiative jenseits der Seite"})).toHaveAttribute("href","/tasks/strategic-initiative-21");
  await expect(canvas.getByLabelText("Ausgewählte Initiative-Abfragen")).toHaveTextContent("4");
 },
};

export const FilteredParentProgressDoesNotEnumerateUnusedChildren:Story={
 name:"Filtered Parent progress avoids unused complete Children reads",render:()=> <SelectedBacklogScopeStory parentRollups/>,
 parameters:{nextjs:{appDirectory:true,navigation:{pathname:"/backlog",query:{"backlog.query":"Verdeckter Suchtext"}}}},
 beforeEach:()=>{const previous=window.location.href,url=new URL(previous);for(const key of [...url.searchParams.keys()])if(key.startsWith("backlog."))url.searchParams.delete(key);url.searchParams.set("backlog.query","Verdeckter Suchtext");window.history.replaceState(null,"",url);return()=>window.history.replaceState(null,"",previous);},
 play:async({canvasElement})=>{
  const canvas=within(canvasElement);scopedBacklogChecks.get("selected")!.connectSession();
  const group=within(await canvas.findByRole("region",{name:"Vollständiger ausgewählter Kontext"}));
  await expect(await group.findByRole("link",{name:"Nur über Beschreibung gefunden"})).toBeVisible();
  await expect(canvas.getByLabelText("Vollständige Parent-Kinderabfragen")).toHaveTextContent("0");
  await expect(group.getByRole("progressbar",{name:"1 von 1009 Deliverables erledigt"})).toBeVisible();
  await expect(group.queryByRole("link",{name:"Erledigter Kontext"})).not.toBeInTheDocument();
  await expect(canvas.getByLabelText("Ausgewählte Backlog-Abfragen")).toHaveTextContent("1");
  await expect(canvas.getByLabelText("Unbegrenzte Backlog-Abfragen")).toHaveTextContent("0");
 },
};

export const CompleteSmallParentMembershipDoesNotReloadChildren:Story={
 name:"Complete small Parent membership avoids a redundant Children read",render:()=> <SelectedBacklogScopeStory parentRollups smallComplete/>,
 parameters:{nextjs:{appDirectory:true,navigation:{pathname:"/backlog",query:{}}}},
 beforeEach:()=>{const previous=window.location.href,url=new URL(previous);for(const key of [...url.searchParams.keys()])if(key.startsWith("backlog."))url.searchParams.delete(key);window.history.replaceState(null,"",url);return()=>window.history.replaceState(null,"",previous);},
 play:async({canvasElement})=>{
  const canvas=within(canvasElement);scopedBacklogChecks.get("selected")!.connectSession();
  const group=within(await canvas.findByRole("region",{name:"Vollständiger ausgewählter Kontext"}));
  await expect(await group.findByRole("link",{name:"Backlog-Zeile 1"})).toBeVisible();
  await expect(group.getByRole("link",{name:"Backlog-Zeile 2"})).toBeVisible();
  await expect(group.queryByRole("link",{name:"Erledigter Kontext"})).not.toBeInTheDocument();
  await expect(group.getByRole("progressbar",{name:"1 von 3 Deliverables erledigt"})).toBeVisible();
  await expect(canvas.getByLabelText("Vollständige Parent-Kinderabfragen")).toHaveTextContent("0");
  await expect(canvas.getByLabelText("Ausgewählte Backlog-Abfragen")).toHaveTextContent("1");
  await expect(canvas.getByLabelText("Unbegrenzte Backlog-Abfragen")).toHaveTextContent("0");
 },
};
