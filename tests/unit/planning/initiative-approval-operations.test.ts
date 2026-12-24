import { expect, test } from "vitest";
import { createPlanningState, type PlanningStateAdapter } from "@/features/planning/model/internal/planning-state-owner";
import { emptyPlanningShellState } from "@/features/planning/model/planning-shell-state";
import { taskDetailStoryTask } from "@/features/tasks/molecules/task-detail-story-fixtures";
import type { TaskDetailModel } from "@/features/tasks/model/task-detail-read-model";
import type { Task } from "@/lib/types";
const task = taskDetailStoryTask({ id: "task", title: "Original", status: "Offen", taskType: "initiative", approvalStatus: "proposed", approvalRevision: 3, updatedAt: "2026-10-28T10:00:00Z" });
function deferred<T>() { let resolve!: (value:T)=>void; let reject!: (error:unknown)=>void; const promise = new Promise<T>((yes,no)=>{resolve=yes;reject=no;}); return {promise,resolve,reject}; }
function fixture(adapter: Partial<PlanningStateAdapter> = {}) { return createPlanningState({ userId: "user", initialData: {...emptyPlanningShellState,tasks:[task]}, adapter:{ saveTask:async(_,patch)=>({task:{...patch,updatedAt:"2026-10-28T10:02:00Z"}}),readWorkspace:async()=>null,...adapter} }); }
test("approval publishes its actual revision and related child status while pending display stays out of cache", async()=>{
 const response=deferred<{task:Partial<Task>}>(); const child={...task,id:"child",taskType:"deliverable" as const,parentTaskId:task.id,parentApprovalStatus:"proposed" as const};
 const owner=createPlanningState({userId:"user",initialData:{...emptyPlanningShellState,tasks:[{...task,approvalStatus:"proposed"},child]},adapter:{saveTask:async()=>({task:{}}),readWorkspace:async()=>null,decideInitiativeApproval:()=>response.promise}});
 const writing=owner.planning.decideInitiativeApproval({...task,approvalStatus:"proposed"},"approve");
 expect(owner.planning.board().tasks[0].approvalStatus).toBe("approved"); expect(owner.planning.protectedCache()?.tasks[0].approvalStatus).toBe("proposed");
 response.resolve({task:{id:task.id,approvalStatus:"approved",approvalRevision:4,updatedAt:"2026-10-28T10:01:00Z"}});
 expect(await writing).toMatchObject({ok:true}); expect(owner.planning.protectedCache()?.tasks[0]).toMatchObject({approvalRevision:4,approvalStatus:"approved"}); expect(owner.planning.board().tasks[1].parentApprovalStatus).toBe("approved");
});
function detail(patch:Partial<Task>={}):TaskDetailModel{return {revision:"detail",project:emptyPlanningShellState.project,item:{...task,...patch},ancestors:[],children:[],relatedItems:[],people:[],sprints:[],discussion:{comments:[],externalComments:[]},blockers:[],relationships:[],activity:[],reviews:[],coverage:{timeline:"complete"}};}
test("unknown approval pauses dependent child edits and creation while independent tasks remain writable",async()=>{
 const parent={...task,approvalStatus:"proposed" as const};const child={...task,id:"child",parentTaskId:task.id,taskType:"deliverable" as const};const other={...task,id:"other"};let writes=0;
 const {planning}=createPlanningState({userId:"user",initialData:{...emptyPlanningShellState,tasks:[parent,child,other]},adapter:{readWorkspace:async()=>null,saveTask:async(_,patch)=>{writes++;return {task:{...patch,updatedAt:"2026-10-28T10:01:00Z"}};},decideInitiativeApproval:async()=>{throw new Error("Lost");},createTask:async()=>{throw new Error("Must not send");}}});
 await planning.decideInitiativeApproval(parent,"approve");expect(await planning.saveTask(child,{title:"Dependent"})).toMatchObject({kind:"unconfirmed"});expect(await planning.createTask({creationRequestId:"new",taskType:"deliverable",parentTaskId:parent.id,ownerId:"owner",title:"Dependent child",description:""})).toMatchObject({kind:"unconfirmed"});expect(await planning.saveTask(other,{title:"Independent"})).toMatchObject({ok:true});expect(writes).toBe(1);
});

test("approval-derived child state survives a pre-decision detail read",async()=>{
 const held=deferred<{model:TaskDetailModel}>();const parent={...task,approvalStatus:"proposed" as const};const child={...task,id:"child",parentTaskId:task.id,taskType:"deliverable" as const,parentApprovalStatus:"proposed" as const};
 const {planning}=createPlanningState({userId:"user",initialData:{...emptyPlanningShellState,tasks:[parent,child]},adapter:{saveTask:async()=>({task:{}}),readWorkspace:async()=>null,readTaskDetail:()=>held.promise,decideInitiativeApproval:async()=>({task:{id:task.id,approvalRevision:4,approvalStatus:"approved",updatedAt:"2026-10-28T10:01:00Z"}})}});
 const reading=planning.loadTaskDetail(task.id);await planning.decideInitiativeApproval(parent,"approve");held.resolve({model:{...detail(parent),children:[child]}});await reading;expect(planning.taskDetail(child.id).task?.parentApprovalStatus).toBe("approved");
});

test("a child dependency check follows its unresolved parent approval without inventing a child operation",async()=>{
 const child={...task,id:"child",parentTaskId:task.id,taskType:"deliverable" as const};let reads=0;
 const {planning}=createPlanningState({userId:"user",initialData:{...emptyPlanningShellState,tasks:[task,child]},adapter:{saveTask:async()=>({task:{}}),readWorkspace:async()=>null,decideInitiativeApproval:async()=>{throw new Error("Lost");},readTaskDetail:async id=>{expect(id).toBe(task.id);reads++;return {model:{...detail(),children:[child]}};}}});
 await planning.decideInitiativeApproval(task,"approve");expect(await planning.checkTaskSave(child.id)).toMatchObject({outcome:"unconfirmed",readStatus:"current"});expect(reads).toBe(1);expect(planning.initiativeApprovalOperations(child.id)).toEqual([]);
});

test("an approval refreshes an already loaded timeline without undoing its confirmed decision when that read fails",async()=>{
 let reads=0;const {planning}=fixture({readTaskDetail:async()=>{if(++reads>1)throw new Error("Timeline unavailable");return {model:detail()};},decideInitiativeApproval:async()=>({task:{id:task.id,approvalStatus:"draft",approvalRevision:4,updatedAt:"2026-10-28T10:01:00Z"}})});
 await planning.loadTaskDetail(task.id);expect(await planning.decideInitiativeApproval(task,"return_to_draft","Need scope revision")).toMatchObject({ok:true});await Promise.resolve();expect(reads).toBe(2);expect(planning.taskDetail(task.id).task).toMatchObject({approvalStatus:"draft",approvalRevision:4});expect(planning.initiativeApprovalOperations(task.id)[0].phase).toBe("confirmed");
});

test("a successful HTTP-style response without the real approval revision remains unconfirmed",async()=>{
 const {planning}=fixture({decideInitiativeApproval:async()=>({task:{id:task.id,updatedAt:"2026-10-28T10:01:00Z"}})});expect(await planning.decideInitiativeApproval(task,"approve")).toMatchObject({kind:"unconfirmed"});expect(planning.protectedCache()?.tasks[0].approvalRevision).toBe(3);expect(planning.initiativeApprovalOperations(task.id)[0].phase).toBe("unconfirmed");
});

test("an unavailable unknown check does not present a previously cached Task as newly verified server data",async()=>{
 const {planning}=fixture({decideInitiativeApproval:async()=>{throw new Error("Lost");},readTaskDetail:async()=>{throw new Error("Read unavailable");}});await planning.decideInitiativeApproval(task,"approve");const id=planning.initiativeApprovalOperations(task.id)[0].id;await planning.checkInitiativeApproval(id);expect(planning.initiativeApprovalOperations(task.id)[0]).toMatchObject({phase:"unconfirmed",readStatus:"unavailable",serverTask:null});
});


test("approval commands cannot write a Deliverable or obsolete Review request", async () => {
  let writes = 0;
  const item = { ...task, taskType: "deliverable" as const, approvalStatus: null };
  const { planning } = createPlanningState({
    userId: "user", initialData: { ...emptyPlanningShellState, tasks: [item] },
    adapter: {
      readWorkspace: async () => null,
      saveTask: async () => { writes++; return { task: {} }; },
      decideInitiativeApproval: async () => { writes++; return { task: {} }; },
    },
  });
  expect(await planning.decideInitiativeApproval(item, "approve")).toMatchObject({ ok: false });
  expect(await planning.saveTask(item, { status: "Review" })).toMatchObject({ ok: false, kind: "rejected" });
  expect(writes).toBe(0);
});

test.each([null, "replacement"])("a held approval cannot publish into session %s", async user => {
  const held = deferred<{ task: Partial<Task> }>();
  const owner = fixture({ decideInitiativeApproval: () => held.promise });
  const writing = owner.planning.decideInitiativeApproval(task, "approve");
  owner.internal.sessionChanged(user);
  held.resolve({ task: { id: task.id, updatedAt: "2026-10-28T10:01:00Z", approvalStatus: "approved", approvalRevision: 4 } });
  expect(await writing).toMatchObject({ kind: "sessionSuperseded" });
  expect(owner.planning.initiativeApprovalOperations()).toEqual([]);
  expect(owner.planning.protectedCache()).toBeNull();
});
