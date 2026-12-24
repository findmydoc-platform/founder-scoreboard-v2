import { NextResponse, type NextRequest } from "next/server";
import { apiError } from "@/lib/api-response";
import { requirePlanningContext } from "@/features/planning/server/planning-api-context";

type StoredSprintLockResult = {
  sprint?: { id?: string; status?: string; scoreLocked?: boolean };
  carryover?: { nextSprintId?: string; created?: number; evaluated?: number };
  scoring?: { scores?: number; strikeEvents?: number; governanceReviews?: number };
  replayed?: boolean;
};

const complete = (result:{data:unknown;count?:number|null}) => Array.isArray(result.data) && result.count === result.data.length;
function mapSprint(row:{id:string;name:string;status:string;start_date:string|null;end_date:string|null;review_due_at:string|null;score_locked:boolean;updated_at:string}) { return {id:row.id,name:row.name,status:row.status,startDate:row.start_date||"",endDate:row.end_date||"",reviewDueAt:row.review_due_at||"",scoreLocked:row.score_locked,updatedAt:row.updated_at}; }
function conflict(error:string,code:string,status=409){return NextResponse.json({error,code},{status});}
const completionHeaders = { "Cache-Control": "private, no-store" };
const completionFailures = {
  forbidden: { status: 403, code: "sprint_lock_denied", error: "Sprint-Abschluss darf nicht geladen werden." },
  notFound: { status: 404, code: "sprint_lock_not_found", error: "Sprint wurde nicht gefunden." },
  stale: { status: 409, code: "sprint_lock_basis_stale", error: "Die Grundlage für den Sprint-Abschluss hat sich geändert." },
  unavailable: { status: 503, code: "sprint_lock_incomplete", error: "Der Sprint-Abschluss konnte nicht vollständig geprüft werden." },
} as const;

function completionFailure(status: keyof typeof completionFailures) {
  const result = completionFailures[status];
  return NextResponse.json({ error: result.error, code: result.code }, { status: result.status, headers: completionHeaders });
}
export async function GET(request:NextRequest,context:{params:Promise<{id:string}>}) {
 const {id}=await context.params;const authorized=await requirePlanningContext(request,"planning.sprint.completion.read",id);if(!authorized.ok)return authorized.response;
 const {planning}=authorized;
 const area = request.nextUrl.searchParams.get("area");
 if (area === "completion" || area === "completion-source") {
   const result = area === "completion"
     ? await planning.loadSprintCompletion(request.signal)
     : await planning.observeSprintCompletion(request.signal);
   return result.status === "ready" ? NextResponse.json(result.read, { headers: completionHeaders }) : completionFailure(result.status);
 }
 const observed=await planning.readSprintLock();if(observed.error||!observed.data)return apiError("Sprint-Abschluss kann nicht geladen werden.", observed.error?.code === "42501" ? 403 : 404);
 const sprint=observed.data;const stored=sprint.lock_result as StoredSprintLockResult|null;
 const receipt=sprint.score_locked&&stored?.sprint?.id===id&&stored.sprint.scoreLocked&&stored.sprint.status==="closed"?stored:null;
 if(receipt)return NextResponse.json({basis:{sprint:mapSprint(sprint),tasks:[]},tasksComplete:false,receipt});
 const tasks=await planning.readSprintTaskRows();if(tasks.error)return apiError("Sprint-Aufgaben können nicht geladen werden.",503);if(!complete(tasks))return conflict("Die Aufgaben sind nicht vollständig geladen. Der Sprint wurde nicht abgeschlossen.","sprint_lock_incomplete");
 return NextResponse.json({basis:{sprint:mapSprint(sprint),tasks:(tasks.data||[]).map(task=>({id:task.id,title:task.title,updatedAt:task.updated_at}))},tasksComplete:true,receipt:null});
}
