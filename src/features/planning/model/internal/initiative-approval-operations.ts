import type { ApprovalDecisionAction, PlanningShellState, Task } from "@/lib/types";
import type { TaskUpdateResult } from "@/features/tasks/hooks/task-mutation-command-types";
import { applyPlanningItemApprovalPatch, applyOptimisticApprovalDecision, approvalStatusForAction } from "../approval-domain";
import type { PlanningReadStatus, PlanningTaskSaveCheck } from "../planning-state";

type Action = Exclude<ApprovalDecisionAction, "reject">;
type Receipt = { task: Partial<Task> };
export type InitiativeApprovalAdapter = {
  decideInitiativeApproval?: (task: Task, action: Action, note: string) => Promise<Receipt>;
};
export type InitiativeApprovalOperation = {
  id: string;
  taskId: string;
  phase: "saving" | "confirmed" | "conflict" | "rejected" | "unconfirmed" | "blocked";
  submitted: Readonly<{ task: Task; action: Action; note: string }>;
  error: string;
  checking: boolean;
  readStatus: PlanningReadStatus;
  serverTask: Task | null;
};
type Dependencies = {
  adapter: InitiativeApprovalAdapter;
  current(): PlanningShellState;
  active(): boolean;
  generation(): number;
  changed(): void;
  nextSequence(): number;
  canRead(id: string): boolean;
  dependencyPending(task: Task): boolean;
  accept(receipt: { task: Partial<Task> & Pick<Task, "approvalStatus"> }, task: Task, started: number): void;
  refresh(id: string, after: number): Promise<PlanningReadStatus>;
  invalidate(): void;
};

export function createInitiativeApprovalOperations(deps: Dependencies) {
  const operations = new Map<string, InitiativeApprovalOperation>();
  const checks = new Map<string, Promise<PlanningTaskSaveCheck>>();
  const starts = new Map<string, number>();
  const allowed = (id: string) => deps.active() && deps.canRead(id);

  function affects(operation: InitiativeApprovalOperation, id: string) {
    if (operation.phase !== "saving" && operation.phase !== "unconfirmed") return false;
    const seen = new Set<string>();
    const tasks = deps.current().tasks;
    let item = tasks.find(row => row.id === id);
    while (item && !seen.has(item.id)) {
      if (item.id === operation.taskId || item.parentTaskId === operation.taskId) return true;
      seen.add(item.id);
      const parentId: string = item.parentTaskId;
      item = tasks.find(row => row.id === parentId);
    }
    return false;
  }

  const blockingOperation = (id: string, except?: string) =>
    [...operations.values()].find(operation => operation.id !== except && affects(operation, id));
  const blocksTask = (id: string) => Boolean(blockingOperation(id));

  function forget(id: string) {
    operations.delete(id);
    checks.delete(id);
    starts.delete(id);
  }

  async function send(task: Task, action: Action, note: string): Promise<TaskUpdateResult> {
    if (!allowed(task.id)) return { ok: false, kind: "sessionSuperseded", error: "Diese Initiative ist nicht verfügbar." };
    const operation: InitiativeApprovalOperation = {
      id: `approval:${task.id}:${deps.nextSequence()}`, taskId: task.id, phase: "saving",
      submitted: structuredClone({ task, action, note }), error: "", checking: false, readStatus: "not-loaded", serverTask: null,
    };
    operations.set(operation.id, operation);
    function fail(kind: "rejected" | "versionConflict" | "unconfirmed", error: string, status?: number): TaskUpdateResult {
      operation.phase = kind === "versionConflict" ? "conflict" : kind;
      operation.error = error;
      deps.changed();
      return { ok: false, kind, error, status };
    }
    if (blockingOperation(task.id, operation.id) || deps.dependencyPending(task)) {
      operation.phase = "blocked";
      operation.error = "Eine abhängige Änderung ist noch nicht bestätigt. Diese Entscheidung wurde nicht gesendet.";
      deps.changed();
      return { ok: false, kind: "unconfirmed", code: "predecessor_unconfirmed", error: operation.error };
    }
    const current = deps.current().tasks.find(row => row.id === task.id);
    if (current?.taskType !== "initiative") return fail("rejected", "Diese Initiative ist nicht verfügbar.", 404);
    if (current.approvalRevision !== task.approvalRevision) {
      return fail("versionConflict", "Die Initiative wurde zwischenzeitlich geändert. Bitte den aktuellen Stand prüfen.", 409);
    }
    const generation = deps.generation();
    const stillAllowed = () => generation === deps.generation() && operations.has(operation.id) && allowed(task.id);
    const started = deps.nextSequence();
    starts.set(operation.id, started);
    deps.changed();
    try {
      const receipt = await deps.adapter.decideInitiativeApproval?.(structuredClone(task), action, note);
      if (!stillAllowed()) return { ok: false, kind: "sessionSuperseded", error: "Die Sitzung oder Berechtigung wurde ersetzt." };
      if (!receipt?.task.updatedAt || receipt.task.id && receipt.task.id !== task.id
        || !Number.isInteger(receipt.task.approvalRevision) || receipt.task.approvalStatus !== approvalStatusForAction(action)) {
        throw new Error("Die Entscheidung ist noch nicht vollständig bestätigt.");
      }
      deps.accept({ task: { ...receipt.task, approvalStatus: receipt.task.approvalStatus } }, task, started);
      operation.phase = "confirmed";
      for (const [id, previous] of operations) {
        if (previous !== operation && previous.taskId === task.id) forget(id);
      }
      deps.invalidate();
      deps.changed();
      return { ok: true, task: receipt.task };
    } catch (error) {
      if (!stillAllowed()) return { ok: false, kind: "sessionSuperseded", error: "Die Sitzung oder Berechtigung wurde ersetzt." };
      const failure = error && typeof error === "object" ? error as { status?: number; kind?: string } : {};
      const kind = failure.kind === "versionConflict" ? "versionConflict" : failure.status && failure.status < 500 ? "rejected" : "unconfirmed";
      const result = fail(kind, error instanceof Error ? error.message : "Entscheidung konnte nicht gespeichert werden.", failure.status);
      if (kind === "unconfirmed") deps.invalidate();
      if (kind === "versionConflict") void check(operation.id);
      return result;
    }
  }

  async function check(id: string): Promise<PlanningTaskSaveCheck> {
    const operation = operations.get(id);
    if (!operation) return { outcome: "not-pending", readStatus: "not-needed" };
    if (!allowed(operation.taskId)) return { outcome: "session-ended", readStatus: "not-needed" };
    if (!["unconfirmed", "conflict", "blocked"].includes(operation.phase)) return { outcome: "not-pending", readStatus: "not-needed" };
    const current = deps.current().tasks.find(task => task.id === operation.taskId);
    if (operation.phase === "blocked" && current && !blocksTask(operation.taskId) && !deps.dependencyPending(current)) {
      return { outcome: "not-pending", readStatus: "not-needed" };
    }
    const existing = checks.get(id);
    if (existing) return existing;
    const generation = deps.generation();
    operation.checking = true;
    deps.changed();
    const pending = (async (): Promise<PlanningTaskSaveCheck> => {
      const status = await deps.refresh(operation.taskId, starts.get(id) || 0);
      if (!allowed(operation.taskId) || generation !== deps.generation() || !operations.has(id)) return { outcome: "session-ended", readStatus: "not-needed" };
      operation.checking = false;
      operation.readStatus = status;
      operation.serverTask = status === "current" || status === "stale"
        ? structuredClone(deps.current().tasks.find(task => task.id === operation.taskId) || null) : null;
      deps.changed();
      return { outcome: "unconfirmed", readStatus: status };
    })();
    checks.set(id, pending);
    void pending.finally(() => { if (checks.get(id) === pending) checks.delete(id); });
    return pending;
  }

  return {
    blocksTask, blockingOperation, check, send,
    deny(id: string) {
      for (const [key, operation] of operations) if (operation.taskId === id) forget(key);
    },
    clear() {
      operations.clear();
      checks.clear();
      starts.clear();
    },
    views: (id?: string) => [...operations.values()]
      .filter(operation => (!id || operation.taskId === id) && allowed(operation.taskId))
      .map(operation => structuredClone(operation)),
    projectVisible(data: PlanningShellState) {
      for (const operation of operations.values()) {
        if (!["saving", "unconfirmed"].includes(operation.phase) || !allowed(operation.taskId)) continue;
        const { task, action, note } = operation.submitted;
        const { approvalStatus, decisionNote } = applyOptimisticApprovalDecision(task, action, note);
        data = applyPlanningItemApprovalPatch(data, { id: task.id, approvalStatus, decisionNote });
      }
      return data;
    },
  };
}
