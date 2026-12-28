import { expect, test } from "vitest";
import { createPlanningState } from "@/features/planning/model/internal/planning-state-owner";
import { emptyPlanningShellState } from "@/features/planning/model/planning-shell-state";
import type { NotionDecisionLogResult } from "@/lib/notion-decision-log";
const result: NotionDecisionLogResult = { ok: true, entries: [], fetchedAt: "2026-10-28" };
const recent: NotionDecisionLogResult = { ...result, fetchedAt: "2026-10-30" };
const unavailable: NotionDecisionLogResult = { ok: false, code: "missing_configuration", message: "Unavailable", fetchedAt: "2026-10-31" };

function logOwner(initial: NotionDecisionLogResult, readDecisionLog: () => Promise<NotionDecisionLogResult>) {
  return createPlanningState({
    userId: "account", initialData: emptyPlanningShellState, initialDecisionLogResult: initial,
    adapter: { saveTask: async () => ({ task: {} }), readWorkspace: async () => null, readDecisionLog },
  });
}

test.each([result, unavailable])("a failed server delivery does not cause a browser retry after ok=$ok", initial => {
  let reads = 0;
  const owner = logOwner(initial, async () => { reads++; return result; });
  try {
    const failure = { ...unavailable, fetchedAt: "2026-11-02" };
    owner.internal.acceptDecisionLogHydration(failure);
    owner.internal.acceptDecisionLogHydration({ ...failure });
    owner.internal.acceptDecisionLogHydration({ ...result, fetchedAt: "2026-11-01" });
    expect(reads).toBe(0);
    expect(owner.planning.decisionLog()).toEqual({
      result: initial.ok ? initial : failure, readStatus: "unavailable", completeness: initial.ok ? "complete" : "none",
    });
  } finally { owner.internal.dispose(); }
});

test.each(["older", "newer", "offline"] as const)("a returning page and a pending %s browser result keep the newest server read", async outcome => {
  let finish!: () => void;
  const latest = { ...result, fetchedAt: "2026-11-01" };
  const owner = logOwner(result, async () => {
    await new Promise<void>(resolve => { finish = resolve; });
    if (outcome === "offline") throw new Error("Offline");
    return outcome === "newer" ? latest : { ...result, fetchedAt: "2026-10-29" };
  });
  try {
    const refresh = owner.planning.loadDecisionLog();
    owner.internal.acceptDecisionLogHydration(recent);
    expect(owner.planning.decisionLog()).toMatchObject({ result: recent, readStatus: "current" });
    finish();
    await refresh;
    expect(owner.planning.decisionLog()).toMatchObject({ result: outcome === "newer" ? latest : recent, readStatus: "current" });
  } finally { finish(); owner.internal.dispose(); }
});

test.each([401, 403])("only an authorized browser retry restores the Decision Log after status %i", async status => {
  let attempts = 0;
  const owner = logOwner(result, async () => {
    if (++attempts === 1) throw Object.assign(new Error("Denied"), { status });
    if (attempts === 2) throw new Error("Offline");
    return recent;
  });
  try {
    const first = owner.planning.loadDecisionLog();
    owner.internal.acceptDecisionLogHydration({ ...result, fetchedAt: "2026-10-29" });
    expect(await first).toBe(false);
    owner.internal.acceptDecisionLogHydration(recent);
    expect(owner.planning.decisionLog()).toMatchObject({ result: null, readStatus: "forbidden" });
    expect(await owner.planning.loadDecisionLog()).toBe(false);
    owner.internal.acceptDecisionLogHydration({ ...result, fetchedAt: "2026-11-02" });
    expect(attempts).toBe(2);
    expect(owner.planning.decisionLog()).toMatchObject({ result: null, readStatus: "forbidden" });
    expect(await owner.planning.loadDecisionLog()).toBe(true);
    expect(owner.planning.decisionLog()).toMatchObject({ result: recent, readStatus: "current" });
  } finally { owner.internal.dispose(); }
});

test("an older explicit refresh preserves the displayed Decision Log and stops loading", async () => {
  const owner = logOwner(recent, async () => result);
  try {
    expect(await owner.planning.loadDecisionLog()).toBe(false);
    expect(owner.planning.decisionLog()).toEqual({ result: recent, readStatus: "current", completeness: "complete" });
  } finally { owner.internal.dispose(); }
});
test("Decision Log owns complete-empty hydration, coalesces reads, withholds denied and late session results", async () => {
  let reads=0; let reject=false; let resolve!: (value:NotionDecisionLogResult)=>void;
  const owner=createPlanningState({userId:"account",initialData:emptyPlanningShellState,initialDecisionLogResult:result,adapter:{saveTask:async()=>({task:{}}),readWorkspace:async()=>null,readDecisionLog:async()=>{reads++;if(reject)throw Object.assign(new Error("Denied"),{status:403});return new Promise(yes=>{resolve=yes;});}}});
  expect(owner.planning.decisionLog()).toMatchObject({result,readStatus:"current",completeness:"complete"});
  const first=owner.planning.loadDecisionLog();const second=owner.planning.loadDecisionLog();expect(reads).toBe(1);resolve(result);await Promise.all([first,second]);
  reject=true;await owner.planning.loadDecisionLog();expect(owner.planning.decisionLog()).toMatchObject({result:null,readStatus:"forbidden",completeness:"none"});
  reject=false;const late=owner.planning.loadDecisionLog();owner.internal.endSession();resolve(result);await late;expect(owner.planning.decisionLog()).toMatchObject({result:null,readStatus:"not-loaded"});
});
test("Decision Log unavailable refresh retains only its confirmed snapshot without invented completeness",async()=>{
 const owner=createPlanningState({userId:"account",initialData:emptyPlanningShellState,initialDecisionLogResult:result,adapter:{saveTask:async()=>({task:{}}),readWorkspace:async()=>null,readDecisionLog:async()=>({ok:false,code:"notion_unavailable",message:"Unavailable",fetchedAt:"later"})}});
 await owner.planning.loadDecisionLog();expect(owner.planning.decisionLog()).toMatchObject({result,readStatus:"unavailable",completeness:"complete"});
});
