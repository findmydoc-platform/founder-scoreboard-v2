import { expect, test } from "vitest";
import { createPlanningState } from "@/features/planning/model/internal/planning-state-owner";
import { emptyPlanningShellState } from "@/features/planning/model/planning-shell-state";
import { taskDetailStoryTask } from "@/features/tasks/molecules/task-detail-story-fixtures";
const epic=taskDetailStoryTask({id:"epic",taskType:"epic",approvalStatus:null,updatedAt:"shown-r1"});
const draft = { title: "Milestone", description: "Goal", targetDate: "", status: "Offen" as const };
test("an Epic form opened under an earlier session cannot submit after replacement", async () => {
  let writes = 0;
  const { planning, internal } = createPlanningState({
    userId: "user", initialData: emptyPlanningShellState,
    adapter: {
      readWorkspace: async () => null,
      createTask: async () => { writes++; return { task: epic }; },
      saveTask: async () => { throw new Error("Unexpected save"); },
    },
  });
  const create = planning.beginEpicCreation("request");
  internal.sessionChanged("replacement");
  expect(await create(draft)).toMatchObject({ ok: false, kind: "sessionSuperseded" });
  expect(writes).toBe(0);
});

const initiative=taskDetailStoryTask({id:"initiative",taskType:"initiative",parentTaskId:epic.id,approvalStatus:"proposed",approvalRevision:1,updatedAt:"original/source"});
test("Initiative approval propagates only derived direct-child context without inventing child revisions",async()=>{
 const child=taskDetailStoryTask({id:"deliverable",taskType:"deliverable",parentTaskId:initiative.id,parentApprovalStatus:"proposed",updatedAt:"child/original"});
 const sub=taskDetailStoryTask({id:"sub",taskType:"sub_issue",parentTaskId:child.id,parentApprovalStatus:"draft",updatedAt:"sub/original"});
 const {planning}=createPlanningState({userId:"user",initialData:{...emptyPlanningShellState,tasks:[initiative,child,sub]},adapter:{saveTask:async()=>{throw new Error("Unexpected save");},readWorkspace:async()=>null,decideInitiativeApproval:async basis=>{expect(basis.approvalRevision).toBe(initiative.approvalRevision);return{task:{id:initiative.id,approvalStatus:"approved",approvalRevision:2,updatedAt:"approval/actual"}};}}});
 expect(await planning.decideInitiativeApproval(initiative,"approve")).toMatchObject({ok:true});
 expect(planning.taskDetail(child.id).task).toMatchObject({parentApprovalStatus:"approved",updatedAt:"child/original"});
 expect(planning.taskDetail(sub.id).task).toMatchObject({parentApprovalStatus:"draft",updatedAt:"sub/original"});
});

test("a delayed direct-child creation cannot restore the old Initiative approval context",async()=>{
 let finish!:(receipt:import("@/features/planning/model/planning-task-lifecycle").PlanningTaskCreationConfirmation)=>void;
 const {planning}=createPlanningState({userId:"user",initialData:{...emptyPlanningShellState,tasks:[initiative]},adapter:{readWorkspace:async()=>null,saveTask:async()=>{throw new Error("Unexpected save");},createTask:()=>new Promise(resolve=>{finish=resolve;}),decideInitiativeApproval:async()=>({task:{id:initiative.id,approvalStatus:"approved",approvalRevision:2,updatedAt:"root/approved"}})}});
 const pending=planning.createTask({creationRequestId:"late-creation",taskType:"deliverable",parentTaskId:initiative.id,title:"Child",description:"Goal",ownerId:""});
 await planning.decideInitiativeApproval(initiative,"approve");
 finish({task:taskDetailStoryTask({id:"late-child",taskType:"deliverable",parentTaskId:initiative.id,parentApprovalStatus:"proposed",updatedAt:"actual/child"})});await pending;
 expect(planning.taskDetail("late-child").task).toMatchObject({parentApprovalStatus:"approved",updatedAt:"actual/child"});
});
