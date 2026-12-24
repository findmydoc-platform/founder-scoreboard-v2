import { act, useEffect, useState, useSyncExternalStore } from "react";
import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { expect, fireEvent, waitFor, within } from "storybook/test";
import { vi } from "vitest";
import { PlanningApp } from "./PlanningApp";
import { PlanningStateProvider } from "./organisms/planning-state-provider";
import { usePlanningBusinessState } from "./hooks/use-planning-business-state";
import { emptyPlanningShellState } from "./model/planning-shell-state";
import { productUpdates } from "@/features/product-updates/model/product-update-registry";
import { taskDetailStoryTask } from "@/features/tasks/molecules/task-detail-story-fixtures";
import { itemPageProfile, itemPageUser, itemPageHeaderData, mockItemPageBrowser } from "../../../tests/helpers/task-detail-page-browser-fixture";
import type { Task } from "@/lib/types";

const parent = taskDetailStoryTask({ id: "observed-parent", title: "Observed parent", taskType: "initiative", updatedAt: "2026-11-01T12:00:00Z" });
const item = taskDetailStoryTask({ id: "observed-deliverable", title: "Observed Deliverable", placement: "backlog", parentTaskId: parent.id, approvalStatus: "approved", ownerId: itemPageProfile.id, assigneeId: itemPageProfile.id, assignee: itemPageProfile.name, updatedAt: parent.updatedAt });
const omitted: (keyof Task)[] = ["description","note","strategy","problemStatement","intendedOutcome","scopeConstraints","acceptanceCriteria","evidenceRequired","definitionOfDone","raciAssignments","evidenceLinks","linkedPullRequests","reviewEvidenceExceptionNote","githubIssueSyncError","decisionNote","carryoverReason"];
const compact = (task: Task) => { const row={...task,detailAvailability:"summary" as const};for(const field of omitted)Reflect.deleteProperty(row,field);return row; };

let clock: { now: number; advance(milliseconds: number): void };
let sourceResponses: Promise<void>[] = [];
let scenario = { version: "1", failSource: false, memberDeadline: "" };
function ReceiptProbe() {
  const state = usePlanningBusinessState();
  const snapshot = () => {
    if (!state) return "not-loaded:none";
    const selected = state.backlog();
    const until = selected.model.selection?.validUntil;
    const support = selected.supportReadStatus;
    return `${selected.readStatus}:${until && until === scenario.memberDeadline ? "original" : "none"}:${support.controls}`;
  };
  const value = useSyncExternalStore(state?.subscribe || (() => () => {}), snapshot, snapshot);
  return <output aria-label="Current receipt evidence">{value}</output>;
}
function ScopedRefreshFlow() {
  const [ready,setReady]=useState(false),[counts,setCounts]=useState({source:0,membership:0,controls:0,hidden:0});
  useEffect(()=>{
    let active=true,restore:(()=>void)|undefined;
    const key=`founderops.product-updates.seen.${itemPageProfile.id}`,previous=localStorage.getItem(key);
    localStorage.setItem(key,JSON.stringify(productUpdates.map(update=>update.id)));
    void mockItemPageBrowser({respond:input=>{
      const url=new URL(String(input),"http://localhost:3000");
      if(url.pathname==="/api/planning-source-version"){
        setCounts(value=>({...value,source:value.source+1}));
        let consumed!:()=>void;sourceResponses.push(new Promise<void>(resolve=>{consumed=resolve;}));
        const track=(response:Response):Response=>{const json=response.json.bind(response),clone=response.clone.bind(response);response.json=async()=>{try{return await json();}finally{consumed();}};response.clone=()=>track(clone());return response;};
        return track(scenario.failSource?Response.json({error:"Source unavailable"},{status:503}):Response.json({version:scenario.version}));
      }
      if(url.pathname!=="/api/backlog-data"&&url.pathname!=="/api/planning-board-data")return undefined;
      const raw=url.searchParams.get("scope"),query=raw?JSON.parse(raw):null;
      const selectedBacklog=url.pathname==="/api/backlog-data"&&query?.view==="backlog";
      const support=url.pathname==="/api/backlog-data"&&query?.view==="backlog-support";
      if(!selectedBacklog&&!support){setCounts(value=>({...value,hidden:value.hidden+1}));return Response.json({error:"Unselected workspace"},{status:503});}
      const deadline=Date.now()+(180_000),receipt={sourceRevision:scenario.version,scopeRevision:query.area||"members",observedAt:new Date(Date.now()).toISOString(),validUntil:new Date(deadline).toISOString()};
      const frame={readAuthority:{userId:itemPageUser.id,deadline},readActor:{profileId:itemPageProfile.id,platformRole:itemPageProfile.platformRole}};
      const coverage={items:"partial",people:"partial",sprints:"partial",commitments:"partial",strategies:"partial",raci:"partial",links:"partial"} as const;
      const base={revision:scenario.version,items:[],people:[],sprints:[],commitments:[],coverage};
      if(selectedBacklog){
        setCounts(value=>({...value,membership:value.membership+1}));scenario.memberDeadline=receipt.validUntil;
        return Response.json({...frame,model:{...base,items:[compact(parent),compact(item)],people:[itemPageProfile],taskOmittedFields:omitted,selection:{...receipt,query,itemIds:[item.id],contextIds:[parent.id],rankById:{[item.id]:1},total:1,coverage:"complete",continuation:null}}});
      }
      if(support&&query.area==="controls"){
        setCounts(value=>({...value,controls:value.controls+1}));return Response.json({...frame,model:{...base,controls:{...receipt,coverage:"complete",levelTotals:{epic:0,initiative:1,deliverable:1},statuses:{epic:[],initiative:["Offen"],deliverable:["Offen"]},assignees:[{value:itemPageProfile.id,label:itemPageProfile.name}],epics:[],initiatives:[{value:parent.id,label:parent.title}],scopeCounts:{all:1,proposals:0,ready:1,unscheduled:1},orphanProgress:{orphanInitiatives:{total:0,completed:0,unfinished:0},orphanDeliverables:{total:0,completed:0,unfinished:0}}}}});
      }
      setCounts(value=>({...value,hidden:value.hidden+1}));
      return Response.json({error:"Unexpected Backlog support scope"},{status:503});
    }}).then(cleanup=>{if(!active)cleanup();else{restore=cleanup;setReady(true);}});
    return()=>{active=false;restore?.();if(previous===null)localStorage.removeItem(key);else localStorage.setItem(key,previous);};
  },[]);
  return <>{Object.entries(counts).map(([key,count])=><output key={key} aria-label={`Scoped ${key} reads`}>{count}</output>)}{ready?<PlanningStateProvider><PlanningApp initialWorkspace="backlog" initialBacklogModel={{revision:"",items:[],people:[itemPageProfile],sprints:[],commitments:[],coverage:{items:"partial",people:"partial",sprints:"partial",commitments:"partial",strategies:"partial",raci:"partial",links:"partial"}}} initialData={{...emptyPlanningShellState,profiles:[itemPageProfile]}} initialHeaderData={itemPageHeaderData} initialAuthUser={itemPageUser} initialCurrentProfile={itemPageProfile} initialProtectedDataLoaded authRequired source="supabase"><ReceiptProbe/></PlanningApp></PlanningStateProvider>:null}</>;
}
const meta={title:"Planning/Visible scoped source refresh",component:ScopedRefreshFlow,parameters:{layout:"fullscreen",nextjs:{appDirectory:true,navigation:{pathname:"/backlog"}}},beforeEach:()=>{
  const originalInterval=window.setInterval,originalClearInterval=window.clearInterval,originalTimeout=window.setTimeout,originalClearTimeout=window.clearTimeout;
  const visibility=Object.getOwnPropertyDescriptor(document,"visibilityState");
  const timers=new Map<number,{callback:()=>void;at:number;interval:boolean}>();let nextId=-1;
  clock={now:Date.now(),advance(milliseconds){clock.now+=milliseconds;for(const [id,timer]of [...timers])if(timer.at<=clock.now){if(timer.interval)timer.at=clock.now+60_000;else timers.delete(id);timer.callback();}}};
  scenario={version:"1",failSource:false,memberDeadline:""};sourceResponses=[];
  const now=vi.spyOn(Date,"now").mockImplementation(()=>clock.now);
  window.setInterval=((handler:TimerHandler,delay?:number,...args:unknown[])=>{if(delay!==60_000||typeof handler!=="function")return originalInterval(handler,delay,...args);const id=nextId--;timers.set(id,{callback:()=>handler(...args),at:clock.now+delay,interval:true});return id;}) as typeof window.setInterval;
  window.clearInterval=((id?:number)=>{if(id!==undefined&&timers.delete(id))return;originalClearInterval(id);}) as typeof window.clearInterval;
  window.setTimeout=((handler:TimerHandler,delay?:number,...args:unknown[])=>{if(delay!==500||typeof handler!=="function")return originalTimeout(handler,delay,...args);const id=nextId--;timers.set(id,{callback:()=>handler(...args),at:clock.now+delay,interval:false});return id;}) as typeof window.setTimeout;
  window.clearTimeout=((id?:number)=>{if(id!==undefined&&timers.delete(id))return;originalClearTimeout(id);}) as typeof window.clearTimeout;
  Object.defineProperty(document,"visibilityState",{configurable:true,value:"visible"});
  return()=>{window.setInterval=originalInterval;window.clearInterval=originalClearInterval;window.setTimeout=originalTimeout;window.clearTimeout=originalClearTimeout;now.mockRestore();timers.clear();if(visibility)Object.defineProperty(document,"visibilityState",visibility);else Reflect.deleteProperty(document,"visibilityState");};
}} satisfies Meta<typeof ScopedRefreshFlow>;
export default meta;type Story=StoryObj<typeof meta>;
const advance=async(milliseconds:number)=>{await act(async()=>clock.advance(milliseconds));};
const settleSource=async(count:number)=>{await sourceResponses[count-1];await act(async()=>{});};
const visibility=(value:"visible"|"hidden")=>{Object.defineProperty(document,"visibilityState",{configurable:true,value});fireEvent(document,new Event("visibilitychange"));};
export const ActiveBacklogChecksSourceAndRefreshesOnlyNeededScopesWithoutRenewingReceipts:Story={
 play:async({canvasElement})=>{
  const canvas=within(canvasElement),reads=(key:string,count:number)=>waitFor(()=>expect(canvas.getByLabelText(`Scoped ${key} reads`)).toHaveTextContent(String(count)));
  await canvas.findByRole("searchbox",{name:"Backlog durchsuchen"},{timeout:5000});
  await reads("membership",1);await reads("controls",1);
  await waitFor(()=>expect(canvas.getByLabelText("Current receipt evidence")).toHaveTextContent("current:original:current"));
  await advance(59_999);await reads("source",0);await advance(1);await reads("source",1);await settleSource(1);await reads("membership",1);
  scenario.version="2";await advance(60_000);await reads("source",2);await settleSource(2);
  await waitFor(()=>expect(canvas.getByLabelText("Current receipt evidence")).toHaveTextContent("stale:none"));
  await advance(499);await reads("membership",1);await reads("controls",1);
  await advance(1);await reads("membership",2);await reads("controls",2);
  await expect(canvas.getByLabelText("Current receipt evidence")).toHaveTextContent("current:original");
  scenario.failSource=true;await advance(60_000);await reads("source",3);await settleSource(3);await reads("membership",2);
  await expect(canvas.getByLabelText("Current receipt evidence")).toHaveTextContent("current:original");
  visibility("hidden");await advance(60_000);fireEvent(window,new Event("online"));await reads("source",3);
  visibility("visible");await reads("source",4);await settleSource(4);scenario.failSource=false;fireEvent(window,new Event("online"));await reads("source",5);await settleSource(5);await reads("membership",2);
  await expect(canvas.getByLabelText("Current receipt evidence")).toHaveTextContent("current:original");await reads("hidden",0);
 },
};
