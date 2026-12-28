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
import type { Profile, TaskActivity } from "@/lib/types";
const task=taskDetailStoryTask({id:"attachment-task",updatedAt:"r1"});
const profile:Profile={id:"author",name:"Author",platformRole:"ceo",orgRole:"CEO",githubLogin:"author"};
const markdown="[proof.txt](https://files.example.test/proof.txt)";
const activity:TaskActivity={id:7,taskId:task.id,action:"task.attachment_uploaded",actorProfileId:profile.id,message:"",beforeData:null,afterData:{filename:"proof.txt",url:"https://files.example.test/proof.txt"},createdAt:"2026-10-28T00:00:00Z"};
const controls=new Map<string,{finish():void;end():void;writes():number;reads():number}>();
function Discussion({browser,sharedDraft}:{browser:BrowserPlanningState;sharedDraft:boolean}) {
 const owner=browser.owner,data=owner.internal.getSnapshot(),current=owner.planning.taskDetail(task.id);
 const commands=useTaskCollaborationCommands({planningState:owner.planning,apiClient:browser.runtime.apiClient,currentProfile:profile,githubInstallationAvailable:false,githubUserConnected:false,selectedTask:current.task,data,source:"supabase",setSaveError:()=>{},startTransition:callback=>callback(),canChangeTaskStatus:()=>true,canCorrectOperationally:false,canManageFinalTaskStatus:true,canManageTaskMeta:true});
 return current.task?<TaskCommentThread commentDraft={sharedDraft?owner.planning.taskCommentDraft(task.id):undefined} comments={[]} activities={[...current.activities]} attachmentUploads={owner.planning.taskAttachmentUploads(task.id)} onCheckAttachmentUpload={id=>{void owner.planning.checkTaskAttachmentUpload(id);}} profiles={[profile]} tasks={[current.task]} onAddComment={value=>commands.addTaskComment(current.task!,value)} onUploadAttachment={file=>commands.uploadTaskAttachment(current.task!,file)}/>:<p>Keine Aufgabe</p>;
}
function Fixture({scenario="success"}:{scenario?:string}) {
 const[network]=useState(()=>{
  let reads=0,writes=0,finish=()=>{};
  const client:BrowserApiClient={async requestForm<T>(_url:Parameters<BrowserApiClient["requestForm"]>[0],form:FormData,options?:Parameters<BrowserApiClient["requestForm"]>[2]){
   writes++;const file=form.get("file") as File;expect(file.name).toBe("proof.txt");expect(await file.text()).toBe("proof");expect(new Headers(options?.headers).get("Idempotency-Key")).toMatch(/^[a-f0-9-]{36}$/);expect(options?.expectedSession).toMatchObject({userId:"user",revision:"session"});
   const body=scenario==="unknown"?{error:"Upload response lost"}:scenario==="rejected"?{error:"Unsupported file"}:{filename:file.name,contentType:file.type,size:file.size,markdown,path:`.fmd-attachments/tasks/${task.id}/proof.txt`,url:"https://files.example.test/proof.txt",htmlUrl:"https://github.com/example/repo/blob/main/proof.txt",activity:scenario==="partial"?null:activity,effects:scenario==="partial"?"unconfirmed":"confirmed",warning:scenario==="partial"?"Anhang hochgeladen. Protokollierung bleibt unbestätigt.":""};
   const result={response:new Response(null,{status:scenario==="unknown"?503:scenario==="rejected"?415:200}),body:body as T};
   if(["pending","session","return"].includes(scenario))return new Promise<BrowserApiJsonResult<T>>(resolve=>{finish=()=>resolve(result);});return result;
  },async requestJson<T>(){reads++;return{response:new Response(null),body:{taskDetail:{revision:"read",project:emptyPlanningShellState.project,item:{...task,updatedAt:scenario==="partial"?"r1":"r2",githubIssueSyncStatus:scenario==="partial"?task.githubIssueSyncStatus:"not_synced"},ancestors:[],children:[],relatedItems:[],people:[profile],discussion:{comments:[],externalComments:[]},blockers:[],relationships:[],activity:scenario==="partial"?[]:[activity],coverage:{timeline:"complete"}}} as T};},requestBlob:async()=>{throw new Error("Unexpected blob");}};
  return{client,finish:()=>finish(),reads:()=>reads,writes:()=>writes};
 });
 const[browser]=useState(()=>{const value=createBrowserPlanningState({initialData:{...emptyPlanningShellState,tasks:[task],profiles:[profile]},initialWorkspace:"planning",initialUserId:"user",initialCurrentProfile:profile,initialHeaderData:emptyPlanningHeaderData});value.runtime.apiClient=network.client;value.runtime.session={userId:"user",revision:"session",expiresAt:4102444800,user:{id:"user"}};return value;});
 useSyncExternalStore(browser.owner.planning.subscribe,browser.owner.internal.getSnapshot,browser.owner.internal.getSnapshot);const[shown,setShown]=useState(true);controls.set(scenario,{...network,end:()=>browser.owner.internal.sessionChanged(null)});
 return <main className="mx-auto grid max-w-3xl gap-3 p-4"><h1>Coordinated task attachments</h1><h2>Task discussion</h2><button onClick={()=>setShown(value=>!value)}>Ansicht wechseln</button><p>Task-Version: {browser.owner.planning.protectedCache()?.tasks[0]?.updatedAt||"Unbestätigt"}</p>{shown?<Discussion browser={browser} sharedDraft={scenario==="return"}/>:<p>Andere Planning-Ansicht</p>}</main>;
}
const meta={title:"Features/Tasks/Organisms/CoordinatedTaskAttachments",component:Fixture,parameters:{layout:"fullscreen"}} satisfies Meta<typeof Fixture>;export default meta;type Story=StoryObj<typeof meta>;
async function upload(canvasElement:HTMLElement){const input=canvasElement.querySelector('input[type="file"]') as HTMLInputElement;await userEvent.upload(input,new File(["proof"],"proof.txt",{type:"text/plain"}));return within(canvasElement);}
export const ConfirmedUploadAppendsMarkdownAndReadsTask:Story={args:{scenario:"success"},play:async({canvasElement})=>{const canvas=within(canvasElement);await userEvent.type(canvas.getByRole("textbox",{name:"Kommentar oder Update"}),"Local draft");await upload(canvasElement);await waitFor(()=>expect(canvas.getByRole("textbox",{name:"Kommentar oder Update"})).toHaveValue(`Local draft\n\n${markdown}`));await expect(canvas.getByText("Anhang hochgeladen.")).toBeVisible();await expect(canvas.getByText("Task-Version: r2")).toBeVisible();expect(controls.get("success")!.writes()).toBe(1);expect(controls.get("success")!.reads()).toBe(1);}};
export const ProvenUploadKeepsMarkdownAfterAuditFailure:Story={args:{scenario:"partial"},play:async({canvasElement})=>{const canvas=await upload(canvasElement);await waitFor(()=>expect(canvas.getByRole("textbox",{name:"Kommentar oder Update"})).toHaveValue(markdown));await expect(canvas.getByText("Anhang hochgeladen. Protokollierung bleibt unbestätigt.")).toBeVisible();await expect(canvas.getByText("Task-Version: r1")).toBeVisible();expect(controls.get("partial")!.writes()).toBe(1);expect(controls.get("partial")!.reads()).toBe(1);}};
export const UnknownUploadChecksWithoutResendingFile:Story={args:{scenario:"unknown"},play:async({canvasElement})=>{const canvas=within(canvasElement);await userEvent.type(canvas.getByRole("textbox",{name:"Kommentar oder Update"}),"Unsent draft");await upload(canvasElement);await waitFor(()=>expect(canvas.getByText("Ob der Anhang hochgeladen wurde, ist noch unklar. Nicht erneut hochladen.")).toBeVisible());await expect(canvas.getByRole("textbox",{name:"Kommentar oder Update"})).toHaveValue("Unsent draft");await expect(canvas.getByRole("button",{name:"Datei anhängen"})).toBeDisabled();await userEvent.click(canvas.getByRole("button",{name:"Ansicht wechseln"}));await userEvent.click(canvas.getByRole("button",{name:"Ansicht wechseln"}));await userEvent.click(canvas.getByRole("button",{name:"Anhang prüfen"}));await waitFor(()=>expect(canvas.getByText("Aufgabe geladen. Ob der Anhang hochgeladen wurde, bleibt unklar.")).toBeVisible());await expect(canvas.getByRole("button",{name:"Datei anhängen"})).toBeDisabled();expect(controls.get("unknown")!.writes()).toBe(1);expect(controls.get("unknown")!.reads()).toBe(1);}};
export const PendingUploadRetainsReceiptAcrossNavigation:Story={args:{scenario:"pending"},play:async({canvasElement})=>{const canvas=await upload(canvasElement);await waitFor(()=>expect(controls.get("pending")!.writes()).toBe(1));await userEvent.click(canvas.getByRole("button",{name:"Ansicht wechseln"}));controls.get("pending")!.finish();await userEvent.click(canvas.getByRole("button",{name:"Ansicht wechseln"}));await waitFor(()=>expect(canvas.getByText(markdown)).toBeVisible());await expect(canvas.getByRole("textbox",{name:"Kommentar oder Update"})).toHaveValue("");expect(controls.get("pending")!.writes()).toBe(1);}};
export const RejectedUploadKeepsDraftAndTaskBasis:Story={args:{scenario:"rejected"},play:async({canvasElement})=>{const canvas=within(canvasElement);await userEvent.type(canvas.getByRole("textbox",{name:"Kommentar oder Update"}),"Keep my text");await upload(canvasElement);await waitFor(()=>expect(canvas.getByText("Anhang wurde nicht hochgeladen.")).toBeVisible());await expect(canvas.getByRole("textbox",{name:"Kommentar oder Update"})).toHaveValue("Keep my text");await expect(canvas.getByText("Task-Version: r1")).toBeVisible();expect(controls.get("rejected")!.reads()).toBe(0);}};
export const SessionEndDiscardsLateUploadResult:Story={args:{scenario:"session"},play:async({canvasElement})=>{const canvas=await upload(canvasElement);await waitFor(()=>expect(controls.get("session")!.writes()).toBe(1));controls.get("session")!.end();controls.get("session")!.finish();await waitFor(()=>expect(canvas.getByText("Keine Aufgabe")).toBeVisible());await expect(canvas.queryByText(markdown)).not.toBeInTheDocument();}};

export const ReturningWhileUploadingKeepsTheDraftTogether: Story = {
  args: { scenario: "return" },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const draft = () => canvas.getByRole("textbox", { name: "Kommentar oder Update" });
    const send = () => canvas.getByRole("button", { name: "Kommentieren" });
    await userEvent.type(draft(), "Local draft");
    await upload(canvasElement);
    await waitFor(() => expect(controls.get("return")!.writes()).toBe(1));
    await expect(send()).toBeDisabled();
    await userEvent.click(canvas.getByRole("button", { name: "Ansicht wechseln" }));
    await userEvent.click(canvas.getByRole("button", { name: "Ansicht wechseln" }));
    await expect(send()).toBeDisabled();
    await userEvent.type(draft(), " continued");
    controls.get("return")!.finish();
    await waitFor(() => expect(draft()).toHaveValue(`Local draft continued\n\n${markdown}`));
    await expect(send()).toBeEnabled();
    await expect(controls.get("return")!.writes()).toBe(1);
  },
};
