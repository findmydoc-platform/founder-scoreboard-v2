import { linkedTaskBrief, type LinkedTaskBrief } from "@/lib/github-brief-references";
import { preserveBriefLinks } from "./planning-item-content";
import { validateStoredPlanningContent } from "./planning-item-content-server";
import { samePlanningRevision } from "./planning-revision-timestamp";
import type { ContentLengthError, IssueContentTask } from "@/lib/github-issue-content";
import { createHash } from "node:crypto";
import type { AuthenticatedProfile } from "@/lib/types";
import { ACTIVE_TASKS_TABLE } from "@/lib/planning-read-model";
import { normalizeEvidenceLinkList } from "@/features/tasks/model/task-evidence-links";
import type { SupabaseClient } from "@supabase/supabase-js";
import { resolveTaskGitHubRepository } from "@/lib/github-repositories";
import {
  COMPLETED_BACKLOG_CONFLICT_MESSAGE,
  COMPLETED_ITEM_LOCKED_MESSAGE,
  COMPLETION_EVIDENCE_REQUIRED_MESSAGE,
  effectivePlanningOwnerId,
  isDeliverablePlacement,
} from "./planning-item-domain";
import { normalizeSubIssueStatus } from "@/lib/status";
import { normalizeFixedDate } from "@/features/planning-items/model/deliverable-schedule";
import {
  FOUNDEROPS_PLANNING_PROJECT_ID,
  TEAM_PLANNING_ITEM_PATCH_FIELDS,
  TEAM_PLANNING_STRATEGIC_STATUSES,
  isStrategicPlanningItemType,
  parsePlanningItemGitHubSyncCommand,
  parsePlanningItemGitHubSyncMode,
  type PlanningItemGitHubSyncCommand,
  type PlanningItemGitHubSyncResult,
  type TeamPlanningItemPatchField,
  type TeamPlanningItemGitHubSyncMode,
  type TeamPlanningItemType,
} from "@/features/planning-items/model/planning-items-contract";
import {
  normalizePatchAcceptanceCriteria,
  normalizePatchDate,
  normalizePatchId,
  normalizePatchPriority,
  normalizePatchStringList,
  normalizePatchTaskStatus,
  normalizePatchText,
} from "@/features/planning-items/model/planning-item-normalization";
import type { PlanningError, PlanningInvocation, PlanningResult } from "./planning-items";
import { parseTeamPlanningDependency } from "./planning-items-team-dependency-contract";

type SupabaseServer = SupabaseClient;
type UnknownRecord = Record<string, unknown>;
type DatabaseRow = Record<string, unknown>;
export type PlanningItemReplayType = TeamPlanningItemType;
type PlanningItemPatchField = TeamPlanningItemPatchField;

type StrategyRow = {
  task_id: string;
  goal: string | null;
  success_criteria: string | null;
  scope_constraints: string | null;
};

type RaciRow = {
  task_id: string;
  profile_id: string;
  role: "accountable" | "responsible" | "consulted" | "informed";
  sort_order: number;
};

type DeliveryEvidencePreview = {
  current: string[];
  effective: string[];
  hasEvidence: boolean;
};

const deliveryConflicts = {
  COMPLETION_EVIDENCE_REQUIRED: COMPLETION_EVIDENCE_REQUIRED_MESSAGE,
  COMPLETED_BACKLOG_CONFLICT: COMPLETED_BACKLOG_CONFLICT_MESSAGE,
  COMPLETED_ITEM_LOCKED: COMPLETED_ITEM_LOCKED_MESSAGE,
} as const;

type DeliveryConflict = keyof typeof deliveryConflicts;

type UpdatePreviewFailure = {
  ok: false;
  status: 403 | 404 | 409;
  error: string;
  code?: DeliveryConflict;
  conflictReason?: "revision";
};

function deliveryConflict(code: DeliveryConflict): UpdatePreviewFailure {
  return { ok: false, status: 409, code, error: deliveryConflicts[code] };
}

type TargetLoadResult =
  | { ok: true; itemType: TeamPlanningItemType; row: DatabaseRow; strategy?: StrategyRow; raciAssignments: RaciRow[] }
  | { ok: false; status: 404; error: string };

export type PlanningItemSystemEffect = {
  field: string;
  before: unknown;
  after: unknown;
  reason: string;
};

export type PlanningItemUpdatePreview = {
  lengthErrors?: ContentLengthError[];
  itemId: string;
  itemType: TeamPlanningItemType;
  expectedUpdatedAt: string;
  currentItem: UnknownRecord;
  normalizedPatch: UnknownRecord;
  resultingItem: UnknownRecord;
  linkedBrief?: LinkedTaskBrief;
  changedFields: string[];
  systemEffects: PlanningItemSystemEffect[];
  warnings: string[];
  errors: string[];
  dbPatch: UnknownRecord;
};

const patchFields = new Set<PlanningItemPatchField>(TEAM_PLANNING_ITEM_PATCH_FIELDS);
const strategicStatuses = new Set<string>(TEAM_PLANNING_STRATEGIC_STATUSES);
const fieldsByType: Record<TeamPlanningItemType, Set<PlanningItemPatchField>> = {
  epic: new Set(["title", "description", "ownerId", "targetDate", "status"]),
  initiative: new Set([
    "title", "description", "intendedOutcome", "scopeConstraints", "acceptanceCriteria", "parentTaskId",
    "ownerId", "accountableProfileId", "responsibleProfileIds", "consultedProfileIds", "informedProfileIds", "priority", "targetDate", "status",
  ]),
  deliverable: new Set([
    "title", "description", "problemStatement", "intendedOutcome", "scopeConstraints", "acceptanceCriteria",
    "parentTaskId", "ownerId", "priority", "workstream", "fixedDate", "evidenceLink", "evidenceLinks", "placement", "status",
  ]),
  sub_issue: new Set([
    "title", "description", "problemStatement", "intendedOutcome", "scopeConstraints", "acceptanceCriteria",
    "parentTaskId", "ownerId", "githubRepo", "evidenceLink", "evidenceLinks", "status",
  ]),
};
const founderInitiativeFields = new Set<PlanningItemPatchField>([
  "title", "description", "intendedOutcome", "scopeConstraints", "acceptanceCriteria", "priority", "responsibleProfileIds",
  "consultedProfileIds", "informedProfileIds", "status",
]);
const founderDeliveryFields = new Set<PlanningItemPatchField>([
  "title", "description", "problemStatement", "intendedOutcome", "scopeConstraints", "acceptanceCriteria",
  "status", "placement", "evidenceLink", "evidenceLinks",
]);
function hasOwn(value: UnknownRecord, key: string) {
  return Object.hasOwn(value, key);
}

function sameValue(before: unknown, after: unknown) {
  return JSON.stringify(before) === JSON.stringify(after);
}

function taskTypeFromRow(row: DatabaseRow): TeamPlanningItemType {
  const value = String(row.task_type || "");
  return value === "epic" || value === "initiative" || value === "sub_issue" ? value : "deliverable";
}

function publicEpic(row: DatabaseRow): UnknownRecord {
  return {
    id: String(row.id || ""),
    itemType: "epic",
    title: String(row.title || ""),
    description: String(row.description || ""),
    targetDate: String(row.target_date || ""),
    status: String(row.status || "Offen"),
    ownerId: String(row.owner || ""),
    sortOrder: Number(row.sort_order || 0),
    approvalStatus: null,
    updatedAt: String(row.updated_at || ""),
  };
}

function publicInitiative(row: DatabaseRow, strategy?: StrategyRow, raciAssignments: RaciRow[] = []): UnknownRecord {
  // The Team API transaction returns the normalized Initiative data inline so
  // an idempotent replay does not need a second read. Context reads still pass
  // the typed rows separately. Keep both response shapes equivalent here.
  const inlineStrategy = strategy || (
    typeof row.goal === "string"
      || typeof row.success_criteria === "string"
      || typeof row.scope_constraints === "string"
      ? {
          task_id: String(row.id || ""),
          goal: typeof row.goal === "string" ? row.goal : null,
          success_criteria: typeof row.success_criteria === "string" ? row.success_criteria : null,
          scope_constraints: typeof row.scope_constraints === "string" ? row.scope_constraints : null,
        }
      : undefined
  );
  const inlineRaciAssignments = raciAssignments.length ? raciAssignments : Array.isArray(row.raci_assignments)
    ? row.raci_assignments.flatMap((assignment) => {
        if (!assignment || typeof assignment !== "object" || Array.isArray(assignment)) return [];
        const candidate = assignment as Record<string, unknown>;
        const profileId = typeof candidate.profile_id === "string"
          ? candidate.profile_id
          : typeof candidate.profileId === "string"
            ? candidate.profileId
            : "";
        const role = candidate.role;
        if (!profileId || !["accountable", "responsible", "consulted", "informed"].includes(String(role))) return [];
        return [{
          task_id: String(row.id || ""),
          profile_id: profileId,
          role: role as RaciRow["role"],
          sort_order: Number.isInteger(candidate.sort_order)
            ? Number(candidate.sort_order)
            : Number.isInteger(candidate.sortOrder)
              ? Number(candidate.sortOrder)
              : 0,
        }];
      })
    : [];
  const byRole = (role: RaciRow["role"]) => inlineRaciAssignments
    .filter((assignment) => assignment.role === role)
    .sort((left, right) => left.sort_order - right.sort_order || left.profile_id.localeCompare(right.profile_id));
  return {
    id: String(row.id || ""),
    itemType: "initiative",
    title: String(row.title || ""),
    description: String(row.description || ""),
    intendedOutcome: String(inlineStrategy?.goal || row.description || ""),
    scopeConstraints: String(inlineStrategy?.scope_constraints || ""),
    acceptanceCriteria: String(inlineStrategy?.success_criteria || ""),
    parentTaskId: String(row.parent_task_id || ""),
    ownerId: String(row.owner || ""),
    accountableProfileId: byRole("accountable")[0]?.profile_id || "",
    responsibleProfileIds: byRole("responsible").map((assignment) => assignment.profile_id),
    consultedProfileIds: byRole("consulted").map((assignment) => assignment.profile_id),
    informedProfileIds: byRole("informed").map((assignment) => assignment.profile_id),
    priority: String(row.priority || "P2"),
    targetDate: String(row.target_date || ""),
    status: String(row.status || "Offen"),
    approvalStatus: row.approval_status || "proposed",
    approvalRevision: Number(row.approval_revision || 1),
    updatedAt: String(row.updated_at || ""),
  };
}

function receiptPlacement(row: DatabaseRow) {
  if (isDeliverablePlacement(row.placement)) return row.placement;
  // Older receipts carry the original sprint and status. A later board move must not change this snapshot.
  if (!Object.hasOwn(row, "sprint_id") || !row.status) return undefined;
  return row.status === "Offen" && row.sprint_id === null ? "backlog" : "board";
}

function publicTask(row: DatabaseRow): UnknownRecord {
  const itemType = taskTypeFromRow(row);
  const isSubIssue = itemType === "sub_issue";
  const placement = isSubIssue ? undefined : receiptPlacement(row);
  const evidenceLinks = Array.isArray(row.evidence_links)
    ? row.evidence_links.filter((link): link is string => typeof link === "string")
    : typeof row.evidence_link === "string" && row.evidence_link.trim() ? [row.evidence_link.trim()] : [];
  const description = isSubIssue && !String(row.description || "").trim()
    ? String(row.problem_statement || "")
    : String(row.description || "");
  return {
    id: String(row.id || ""),
    itemType,
    title: String(row.title || ""),
    description,
    problemStatement: String(row.problem_statement || ""),
    intendedOutcome: String(row.intended_outcome || ""),
    scopeConstraints: String(row.scope_constraints || ""),
    acceptanceCriteria: String(row.acceptance_criteria || ""),
    evidenceLink: evidenceLinks[0] || "",
    evidenceLinks,
    parentTaskId: String(row.parent_task_id || ""),
    ownerId: String(row.owner || row.assignee || ""),
    assigneeId: String(row.assignee || ""),
    ...(placement ? { placement } : {}),
    priority: isSubIssue ? "" : String(row.priority || "P2"),
    workstream: isSubIssue ? "" : String(row.workstream || ""),
    fixedDate: isSubIssue ? "" : String(row.fixed_date || ""),
    status: normalizeSubIssueStatus(String(row.status || "Offen")),
    githubRepo: String(row.github_repo || ""),
    githubIssueSyncStatus: String(row.github_issue_sync_status || "not_synced"),
    updatedAt: String(row.updated_at || ""),
  };
}

export function mapPlanningItemDatabaseRow(itemType: TeamPlanningItemType, row: DatabaseRow, strategy?: StrategyRow, raciAssignments: RaciRow[] = []) {
  if (itemType === "epic") return publicEpic(row);
  if (itemType === "initiative") return publicInitiative(row, strategy, raciAssignments);
  return publicTask(row);
}

function stableJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(",")}]`;
  if (value && typeof value === "object") {
    const record = value as Record<string, unknown>;
    return `{${Object.keys(record).sort().map((key) => `${JSON.stringify(key)}:${stableJson(record[key])}`).join(",")}}`;
  }
  return JSON.stringify(value);
}

export function planningItemUpdateHash({ itemId, itemType, expectedUpdatedAt, patch }: {
  itemId: string;
  itemType: PlanningItemReplayType;
  expectedUpdatedAt: string;
  patch: UnknownRecord;
}) {
  return createHash("sha256").update(stableJson({ itemId, itemType, expectedUpdatedAt, patch }), "utf8").digest("hex");
}

export function parsePlanningItemPatchPayload(
  payload: unknown,
  options: Readonly<{ allowWebhookProjectionFields?: boolean }> = {},
) {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    return { ok: false as const, error: "PATCH-Payload muss ein Objekt sein." };
  }
  const raw = { ...payload } as UnknownRecord;
  if (options.allowWebhookProjectionFields && (raw.evidenceLink === null || (typeof raw.evidenceLink === "string" && !raw.evidenceLink.trim()))) {
    delete raw.evidenceLink;
  }
  if (hasOwn(raw, "evidenceLink") && hasOwn(raw, "evidenceLinks")) {
    return { ok: false as const, error: "Verwende evidenceLink oder evidenceLinks." };
  }
  const unknownKey = Object.keys(raw).find((key) => (
    key !== "expectedUpdatedAt"
    && key !== "itemType"
    && key !== "dependency"
    && key !== "githubSync"
    && key !== "githubSyncMode"
    && !patchFields.has(key as PlanningItemPatchField)
  ));
  if (unknownKey) return { ok: false as const, error: `PATCH-Payload enthält das unbekannte Feld ${unknownKey}.` };
  if (hasOwn(raw, "itemType")) return { ok: false as const, error: "itemType ist unveränderlich und darf nicht gepatcht werden." };
  if (typeof raw.expectedUpdatedAt !== "string" || Number.isNaN(Date.parse(raw.expectedUpdatedAt))) {
    return { ok: false as const, error: "expectedUpdatedAt muss ein gültiger Zeitstempel sein." };
  }
  if (hasOwn(raw, "dependency")) {
    const mixedField = Object.keys(raw).find((key) => key !== "expectedUpdatedAt" && key !== "dependency");
    if (mixedField) {
      return { ok: false as const, error: "Ändere eine Aufgabenabhängigkeit separat von weiteren Feldern." };
    }
    const dependency = parseTeamPlanningDependency(raw.dependency);
    if (!dependency.ok) return { ok: false as const, error: dependency.error };
    return {
      ok: true as const,
      expectedUpdatedAt: raw.expectedUpdatedAt,
      presentFields: [] as PlanningItemPatchField[],
      raw,
      dependency: dependency.dependency,
      githubSync: null,
      githubSyncMode: null,
    };
  }
  const hasGitHubSync = hasOwn(raw, "githubSync");
  let githubSync: PlanningItemGitHubSyncCommand | null = null;
  if (hasGitHubSync) {
    const sync = parsePlanningItemGitHubSyncCommand(raw.githubSync);
    if (!sync.ok) return { ok: false as const, error: sync.error };
    githubSync = sync.command;
  }
  const hasMode = hasOwn(raw, "githubSyncMode");
  const githubSyncMode = parsePlanningItemGitHubSyncMode(raw.githubSyncMode);
  if (hasGitHubSync && !githubSyncMode) return { ok: false as const, error: "githubSyncMode muss bei GitHub-Sync async oder wait sein." };
  if (!hasGitHubSync && hasMode) return { ok: false as const, error: "githubSyncMode ist nur zusammen mit githubSync zulässig." };
  const presentFields = Object.keys(raw).filter(
    (key): key is PlanningItemPatchField => patchFields.has(key as PlanningItemPatchField),
  );
  if (!presentFields.length && !githubSync) return { ok: false as const, error: "PATCH braucht mindestens ein änderbares Feld oder githubSync." };
  return { ok: true as const, expectedUpdatedAt: raw.expectedUpdatedAt, presentFields, raw, dependency: null, githubSync, githubSyncMode: githubSyncMode as TeamPlanningItemGitHubSyncMode | null };
}

export async function loadPlanningItemUpdateTarget(
  supabase: SupabaseServer,
  itemId: string,
): Promise<TargetLoadResult> {
  const taskResult = await supabase
    .from(ACTIVE_TASKS_TABLE)
    .select("id,title,description,problem_statement,intended_outcome,scope_constraints,acceptance_criteria,evidence_link,placement,task_type,parent_task_id,owner,assignee,priority,status,workstream,fixed_date,github_repo,github_issue_number,github_issue_url,github_issue_sync_status,approval_status,approval_revision,target_date,sort_order,updated_at")
    .eq("project_id", FOUNDEROPS_PLANNING_PROJECT_ID)
    .eq("id", itemId)
    .maybeSingle();
  if (taskResult.error) throw new Error(taskResult.error.message);
  if (!taskResult.data) return { ok: false, status: 404, error: "Planungselement wurde nicht gefunden oder ist im Papierkorb." };
  const itemType = taskTypeFromRow(taskResult.data as DatabaseRow);
  if (itemType !== "initiative") return { ok: true, itemType, row: taskResult.data as DatabaseRow, raciAssignments: [] };
  const [strategyResult, raciResult] = await Promise.all([
    supabase.from("planning_item_strategy").select("task_id,goal,success_criteria,scope_constraints").eq("task_id", itemId).maybeSingle<StrategyRow>(),
    supabase.from("planning_item_raci_assignments").select("task_id,profile_id,role,sort_order").eq("task_id", itemId).order("sort_order").returns<RaciRow[]>(),
  ]);
  if (strategyResult.error || raciResult.error) throw new Error(strategyResult.error?.message || raciResult.error?.message || "Initiative konnte nicht geladen werden.");
  return { ok: true, itemType, row: taskResult.data as DatabaseRow, strategy: strategyResult.data || undefined, raciAssignments: raciResult.data || [] };
}

function appendSystemEffect(effects: PlanningItemSystemEffect[], field: string, before: unknown, after: unknown, reason: string) {
  if (!sameValue(before, after)) effects.push({ field, before, after, reason });
}

function validatePermission(actor: AuthenticatedProfile, itemType: TeamPlanningItemType, target: DatabaseRow, presentFields: PlanningItemPatchField[]) {
  const errors: string[] = [];
  if (["ceo", "deputy"].includes(actor.platformRole)) return errors;
  if (itemType === "epic") return ["Nur CEO oder Deputy können Epics bearbeiten."];
  if (actor.platformRole !== "founder") return ["Nur CEO, Deputy oder Founder dürfen Planungselemente bearbeiten."];
  if (itemType === "initiative") {
    if (String(target.owner || "") !== actor.id) return ["Founder können nur eigene Initiativen bearbeiten."];
    const restricted = presentFields.filter((field) => !founderInitiativeFields.has(field));
    if (restricted.length) errors.push(`Diese Initiative-Felder sind geschützt: ${restricted.join(", ")}.`);
    return errors;
  }
  if (effectivePlanningOwnerId(String(target.assignee || ""), String(target.owner || "")) !== actor.id) {
    return ["Founder können nur Aufgaben bearbeiten, für die sie aktuell zuständig sind."];
  }
  const protectedFields = presentFields.filter((field) => !founderDeliveryFields.has(field)
    && !(field === "parentTaskId" && itemType === "sub_issue"));
  if (protectedFields.length) errors.push(`Diese Aufgabenfelder sind geschützt: ${protectedFields.join(", ")}.`);
  return errors;
}

function normalizePatch(raw: UnknownRecord, presentFields: PlanningItemPatchField[], itemType: TeamPlanningItemType) {
  const normalized: UnknownRecord = {};
  const errors: string[] = [];
  for (const field of presentFields) {
    if (!fieldsByType[itemType].has(field)) {
      errors.push(`${field} ist für ${itemType} nicht zulässig.`);
      continue;
    }
    const value = raw[field];
    let result: { ok: true; value: unknown } | { ok: false; error: string };
    switch (field) {
      case "title": result = normalizePatchText(value, undefined, true); break;
      case "description":
      case "problemStatement":
      case "intendedOutcome":
      case "scopeConstraints":
        result = normalizePatchText(value); break;
      case "evidenceLink": {
        const normalized = value === null ? { ok: true as const, links: [] } : normalizeEvidenceLinkList([value]);
        result = normalized.ok ? { ok: true, value: normalized.links[0] ?? null } : normalized;
        break;
      }
      case "evidenceLinks": {
        if (Array.isArray(value) && value.some((entry) => typeof entry === "string" && !entry.trim())) {
          result = { ok: false, error: "darf keine leeren Einträge enthalten" };
          break;
        }
        const normalized = normalizeEvidenceLinkList(value);
        result = normalized.ok ? { ok: true, value: normalized.links } : normalized;
        break;
      }
      case "placement": result = isDeliverablePlacement(value)
        ? { ok: true, value }
        : { ok: false, error: "muss backlog oder board sein" };
        break;
      case "acceptanceCriteria": result = normalizePatchAcceptanceCriteria(value); break;
      case "priority": result = normalizePatchPriority(value); break;
      case "status": {
        if (isStrategicPlanningItemType(itemType)) {
          const status = typeof value === "string" ? value.trim() : "";
          result = strategicStatuses.has(status) ? { ok: true, value: status } : { ok: false, error: "muss Offen, In Arbeit, Pausiert, Blockiert oder Erledigt sein" };
        } else result = normalizePatchTaskStatus(value);
        break;
      }
      case "workstream": result = normalizePatchText(value, 120); break;
      case "targetDate": result = normalizePatchDate(value); break;
      case "fixedDate": {
        const fixedDate = normalizeFixedDate(value);
        result = value === null || value === "" || fixedDate
          ? { ok: true, value: fixedDate }
          : { ok: false, error: "muss ein gültiges Datum im Format YYYY-MM-DD sein" };
        break;
      }
      case "responsibleProfileIds": result = normalizePatchStringList(value); break;
      case "consultedProfileIds":
      case "informedProfileIds": result = normalizePatchStringList(value); break;
      case "accountableProfileId":
      case "parentTaskId":
      case "ownerId": result = normalizePatchId(value); break;
      case "githubRepo": result = normalizePatchText(value, 120, true); break;
      default: result = { ok: false, error: "wird nicht unterstützt" };
    }
    if (!result.ok) errors.push(`${field} ${result.error}.`);
    else normalized[field] = result.value;
  }
  return { normalized, errors };
}

function buildRaciAssignments(item: UnknownRecord) {
  const assignments: Array<{ profileId: string; role: string; sortOrder: number }> = [];
  const accountable = String(item.accountableProfileId || "");
  if (accountable) assignments.push({ profileId: accountable, role: "accountable", sortOrder: 0 });
  for (const [role, key] of [["responsible", "responsibleProfileIds"], ["consulted", "consultedProfileIds"], ["informed", "informedProfileIds"]] as const) {
    const profiles = Array.isArray(item[key]) ? item[key] as unknown[] : [];
    profiles.forEach((profileId, sortOrder) => assignments.push({ profileId: String(profileId), role, sortOrder }));
  }
  return assignments;
}

function buildDbPatch(itemType: TeamPlanningItemType, changedFields: string[], resultingItem: UnknownRecord) {
  const dbPatch: UnknownRecord = {};
  const changed = new Set(changedFields);
  const maps: Array<[string, string]> = [
    ["title", "title"], ["description", "description"], ["status", "status"], ["targetDate", "target_date"],
    ["priority", "priority"], ["parentTaskId", "parent_task_id"], ["workstream", "workstream"],
    ["fixedDate", "fixed_date"],
    ["problemStatement", "problem_statement"], ["intendedOutcome", "intended_outcome"], ["scopeConstraints", "scope_constraints"],
    ["acceptanceCriteria", "acceptance_criteria"],
    ["githubRepo", "github_repo"],
  ];
  for (const [field, column] of maps) if (changed.has(field)) dbPatch[column] = resultingItem[field];
  if (changed.has("ownerId")) {
    dbPatch.owner = resultingItem.ownerId;
    dbPatch.assignee = resultingItem.ownerId;
  }
  if (itemType === "initiative" && changedFields.some((field) => ["intendedOutcome", "scopeConstraints", "acceptanceCriteria"].includes(field))) {
    dbPatch.strategy = {
      goal: resultingItem.intendedOutcome || "",
      successCriteria: resultingItem.acceptanceCriteria || "",
      scopeConstraints: resultingItem.scopeConstraints || "",
    };
  }
  if (itemType === "initiative" && changedFields.some((field) => ["accountableProfileId", "responsibleProfileIds", "consultedProfileIds", "informedProfileIds"].includes(field))) {
    dbPatch.raciAssignments = buildRaciAssignments(resultingItem);
  }
  return dbPatch;
}

export async function buildPlanningItemUpdatePreview({
  actor,
  itemId,
  parsed,
  supabase,
}: {
  actor: AuthenticatedProfile;
  itemId: string;
  parsed: Extract<ReturnType<typeof parsePlanningItemPatchPayload>, { ok: true }>;
  supabase: SupabaseServer;
}): Promise<{ ok: true; preview: PlanningItemUpdatePreview } | UpdatePreviewFailure> {
  const target = await loadPlanningItemUpdateTarget(supabase, itemId);
  if (!target.ok) return target;
  const revision = String(target.row.updated_at || "");
  if (!samePlanningRevision(revision, parsed.expectedUpdatedAt)) {
    return { ok: false, status: 409, conflictReason: "revision", error: "Planungselement wurde zwischenzeitlich geändert. Bitte Kontext erneut laden." };
  }

  const permissionErrors = validatePermission(actor, target.itemType, target.row, parsed.presentFields);
  if (permissionErrors.length) return { ok: false, status: 403, error: permissionErrors[0] };
  const { normalized: normalizedPatch, errors } = normalizePatch(parsed.raw, parsed.presentFields, target.itemType);
  const delivery = !isStrategicPlanningItemType(target.itemType);
  if (delivery) {
    for (const [field, column] of Object.entries({
      description: "description",
      problemStatement: "problem_statement",
      intendedOutcome: "intended_outcome",
      scopeConstraints: "scope_constraints",
      acceptanceCriteria: "acceptance_criteria",
    })) {
      if (hasOwn(normalizedPatch, field)) normalizedPatch[field] = preserveBriefLinks(target.row[column], normalizedPatch[field]);
    }
  }
  if (parsed.githubSync && !delivery) errors.push("GitHub-Sync ist für Epic und Initiative nicht verfügbar.");

  if (parsed.presentFields.includes("parentTaskId") && parsed.presentFields.length > 1) {
    return { ok: false, status: 409, error: "Ändere die übergeordnete Planungsebene separat von weiteren Feldern." };
  }
  const parentPatched = hasOwn(normalizedPatch, "parentTaskId");
  const parentTaskId = String((parentPatched ? normalizedPatch.parentTaskId : target.row.parent_task_id) || "");
  if (parentPatched) normalizedPatch.parentTaskId = parentTaskId;
  const parentChanged = parentPatched && parentTaskId !== String(target.row.parent_task_id || "");
  const profileFields = ["ownerId", "accountableProfileId", "responsibleProfileIds", "consultedProfileIds", "informedProfileIds"] as const;
  const requestedProfiles = [...new Set(profileFields.flatMap((field) => {
    const value = normalizedPatch[field];
    return Array.isArray(value) ? value : value ? [value] : [];
  }))];
  const [profilesResult, parentResult] = await Promise.all([
    requestedProfiles.length ? supabase.from("profiles").select("id").in("id", requestedProfiles) : { data: [], error: null },
    parentTaskId && (parentPatched || target.itemType === "sub_issue") ? supabase.from(ACTIVE_TASKS_TABLE)
      .select("id,task_type,approval_status,status").eq("project_id", FOUNDEROPS_PLANNING_PROJECT_ID).eq("id", parentTaskId).maybeSingle()
      : { data: null, error: null },
  ]);
  if (profilesResult.error || parentResult.error) throw new Error("Planning-Items-Referenzen konnten nicht geladen werden.");
  const profileIds = new Set((profilesResult.data || []).map((profile) => String(profile.id)));
  const parent = parentResult.data;
  if (target.itemType === "initiative" && parentChanged && parentTaskId && parent?.task_type !== "epic") {
    errors.push("Initiative braucht als Parent ein Epic.");
  }
  if (target.itemType === "deliverable" && parentChanged && parentTaskId) {
    if (parent?.task_type !== "initiative") errors.push("Deliverable braucht als Parent eine Initiative.");
    else if (parent.approval_status === "rejected") errors.push("Einer abgelehnten Initiative können keine weiteren Deliverables zugeordnet werden.");
  }
  if (target.itemType === "sub_issue" && parent?.task_type !== "deliverable") {
    errors.push("Sub-Issue braucht ein gültiges Parent-Deliverable.");
  }
  for (const field of profileFields) {
    const value = normalizedPatch[field];
    if (typeof value === "string" && value && !profileIds.has(value)) errors.push(`${field} wurde nicht gefunden.`);
    if (Array.isArray(value) && value.some((id) => !profileIds.has(id))) errors.push(`${field} enthält unbekannte Profile.`);
  }
  if (hasOwn(normalizedPatch, "githubRepo")) {
    const githubRepository = resolveTaskGitHubRepository("sub_issue", String(normalizedPatch.githubRepo || ""));
    if (!githubRepository.ok) errors.push(githubRepository.error);
    if (!["ceo", "deputy"].includes(actor.platformRole)) errors.push("githubRepo darf nur von CEO oder Deputy geändert werden.");
    if (target.row.github_issue_number || target.row.github_issue_url || target.row.github_issue_sync_status !== "not_synced") {
      errors.push("githubRepo kann nur vor der GitHub-Synchronisierung geändert werden.");
    }
  }

  const evidencePatch = hasOwn(normalizedPatch, "evidenceLinks")
    ? { evidence_links: normalizedPatch.evidenceLinks }
    : hasOwn(normalizedPatch, "evidenceLink")
      ? { evidence_link: normalizedPatch.evidenceLink }
      : {};
  let evidence: DeliveryEvidencePreview | undefined;
  if (delivery) {
    const readEvidence = (patch: UnknownRecord) => supabase.rpc("preview_planning_delivery_evidence", { p_task_id: itemId, p_patch: patch });
    const result = await readEvidence(evidencePatch);
    if (result.error?.code === "P0002") return { ok: false, status: 404, error: "Planungselement wurde nicht gefunden oder ist im Papierkorb." };
    if (result.error?.code === "22023" || result.error?.code === "23514") {
      errors.push("Verwende evidenceLinks für die vollständige Nachweisliste. Gib zum Leeren eine leere Liste an.");
      const current = await readEvidence({});
      if (current.error) throw new Error(current.error.message);
      evidence = current.data as DeliveryEvidencePreview;
    } else {
      if (result.error) throw new Error(result.error.message);
      evidence = result.data as DeliveryEvidencePreview;
    }
  }
  const currentItem = mapPlanningItemDatabaseRow(target.itemType, {
    ...target.row, ...(evidence ? { evidence_links: evidence.current } : {}),
  }, target.strategy, target.raciAssignments);
  const resultingItem: UnknownRecord = {
    ...currentItem,
    ...normalizedPatch,
    ...(parentPatched ? { parentTaskId } : {}),
    ...(evidence && Object.keys(evidencePatch).length ? {
      evidenceLinks: evidence.effective,
      evidenceLink: evidence.effective[0] || "",
    } : {}),
  };
  const currentStatus = String(target.row.status || "Offen");
  const nextStatus = normalizedPatch.status ?? currentStatus;
  const statusChanged = nextStatus !== currentStatus;
  const changedFields = parsed.presentFields.filter((field) => {
    if (!hasOwn(normalizedPatch, field)) return false;
    if (field === "status") return statusChanged;
    if (field === "evidenceLinks" || field === "evidenceLink") return !sameValue(evidence?.current, evidence?.effective);
    return !sameValue(currentItem[field], resultingItem[field]);
  });
  const systemEffects: PlanningItemSystemEffect[] = [];
  if (delivery && !errors.length) {
    if (normalizedPatch.placement === "backlog" && (currentStatus === "Erledigt" || nextStatus === "Erledigt")) {
      return deliveryConflict("COMPLETED_BACKLOG_CONFLICT");
    }
    const completedReopen = nextStatus === "Offen" && changedFields.every((field) => field === "status");
    const completedPlacement = nextStatus === "Erledigt" && normalizedPatch.placement === "board" && changedFields.every((field) => field === "placement");
    if ((target.itemType === "sub_issue" && parent?.status === "Erledigt" && changedFields.length)
      || (currentStatus === "Erledigt" && changedFields.length && !completedReopen && !completedPlacement)) {
      return deliveryConflict("COMPLETED_ITEM_LOCKED");
    }
    if (target.itemType === "deliverable" && statusChanged && nextStatus === "Erledigt" && !evidence?.hasEvidence) {
      return deliveryConflict("COMPLETION_EVIDENCE_REQUIRED");
    }
    if (statusChanged) {
      systemEffects.push({
        field: "activity",
        before: null,
        after: { action: "task.status_changed", message: `Status geändert: ${currentStatus} → ${nextStatus}` },
        reason: "Tatsächliche Statusänderung wird in der Aufgabenaktivität erfasst.",
      }, {
        field: "audit",
        before: null,
        after: { action: "team.planning_items.update" },
        reason: "Tatsächliche Statusänderung wird mit Bezug auf das persönliche API-Token auditiert.",
      });
    }
  }

  const githubRepository = resolveTaskGitHubRepository(target.itemType, String(resultingItem.githubRepo || ""));
  const githubRepo = githubRepository.ok ? githubRepository.repository : "";
  const lengthErrors = await validateStoredPlanningContent(supabase, { ...resultingItem, githubRepo, id: itemId, taskType: target.itemType } as IssueContentTask);
  errors.push(...lengthErrors.map((error) => error.message));
  if (target.itemType === "initiative" && parentChanged && currentItem.approvalStatus === "approved") {
    appendSystemEffect(systemEffects, "approvalStatus", currentItem.approvalStatus, "proposed", "Parent-Wechsel benötigt eine neue Freigabe.");
    appendSystemEffect(systemEffects, "approvalRevision", currentItem.approvalRevision, Number(currentItem.approvalRevision || 1) + 1, "Neue Freigabe-Revision.");
    resultingItem.approvalStatus = "proposed";
    resultingItem.approvalRevision = Number(currentItem.approvalRevision || 1) + 1;
  }
  if ((target.itemType === "deliverable" || target.itemType === "sub_issue") && changedFields.length) {
    appendSystemEffect(systemEffects, "githubIssueSyncStatus", currentItem.githubIssueSyncStatus, "not_synced", "Planungsänderung markiert die GitHub-Projektion als erneut zu synchronisieren.");
    resultingItem.githubIssueSyncStatus = "not_synced";
  }

  const linkedBrief = delivery ? linkedTaskBrief(resultingItem, { githubRepo }) : undefined;
  return {
    ok: true,
    preview: {
      itemId: String(target.row.id || itemId),
      itemType: target.itemType,
      expectedUpdatedAt: parsed.expectedUpdatedAt,
      currentItem,
      normalizedPatch,
      ...(lengthErrors.length ? { lengthErrors } : {}),
      resultingItem,
      ...(linkedBrief ? { linkedBrief } : {}),
      changedFields,
      systemEffects,
      warnings: changedFields.length ? [] : ["Die normalisierte Änderung entspricht dem aktuellen Stand."],
      errors,
      // Forward explicit workflow intent even when the preview detects a no-op.
      dbPatch: {
        ...buildDbPatch(target.itemType, changedFields, resultingItem),
        ...(delivery && hasOwn(normalizedPatch, "status") ? { status: normalizedPatch.status } : {}),
        ...(hasOwn(normalizedPatch, "placement") ? { placement: normalizedPatch.placement } : {}),
        ...evidencePatch,
      },
    },
  };
}

export type TeamReviseTransaction = Readonly<{
  replayed?: boolean;
  itemType?: PlanningItemReplayType;
  item?: UnknownRecord;
  changedFields?: string[];
  systemEffects?: unknown[];
  githubSync?: PlanningItemGitHubSyncResult;
  projectionOperationId?: string;
}>;

export function teamRevisionConflict(error: PlanningError) {
  const code = error.code === "conflict" ? error.details?.deliveryCode : null;
  return typeof code === "string" && Object.hasOwn(deliveryConflicts, code) ? deliveryConflict(code as DeliveryConflict) : null;
}

type TeamRevisionDependencies = Readonly<{
  supabase: SupabaseServer;
  actor: AuthenticatedProfile;
  tokenId: string;
  itemId: string;
  parsed: Extract<ReturnType<typeof parsePlanningItemPatchPayload>, { ok: true }>;
}>;

function teamReviseChange(transaction: TeamReviseTransaction) {
  return { field: "teamReviseTransaction", before: null, after: transaction } as const;
}

export function teamReviseTransactionFromResult(result: Extract<PlanningResult, { ok: true }>) {
  return result.changes.find((change) => change.field === "teamReviseTransaction")?.after as TeamReviseTransaction | null || null;
}

function teamReviseProviderError(error: unknown): PlanningError {
  const code = error && typeof error === "object" && "code" in error ? String(error.code || "") : "";
  if (code === "P0001") return { code: "conflict", reason: "revision" };
  if (code === "P0003") return { code: "conflict", reason: "idempotency" };
  if (code === "P0004") return { code: "forbidden", reason: "planningTokenInactive" };
  if (["P0005", "P0006", "P0007", "42501"].includes(code)) return { code: "forbidden", reason: "planningTokenRejected" };
  if (code === "P0008") return { code: "conflict", reason: "state", details: { parentUnavailable: true } };
  if (code === "P0010") return { code: "conflict", reason: "state" };
  if (["P0014", "P0015"].includes(code)) return { code: "conflict", reason: "state", details: { githubProjection: true } };
  const deliveryCodes: Record<string, DeliveryConflict> = {
    P0016: "COMPLETED_ITEM_LOCKED",
    P0017: "COMPLETION_EVIDENCE_REQUIRED",
    P0019: "COMPLETED_BACKLOG_CONFLICT",
  };
  const deliveryCode = deliveryCodes[code];
  if (deliveryCode) return { code: "conflict", reason: "state", details: { deliveryCode } };
  if (code === "P0002") return { code: "notFound", entity: { kind: "deliverable", id: "" } };
  if (["22023", "23514"].includes(code)) return { code: "invalidCommand", issues: [{ path: "command.changes", reason: "persistenceValidation" }] };
  return { code: "dependencyUnavailable", dependency: "database", retryable: true };
}

export async function persistTeamPlanningItemRevision(supabase: SupabaseServer, input: Readonly<{
  actor: PlanningInvocation["actor"];
  tokenId: string;
  itemType: PlanningItemReplayType;
  itemId: string;
  expectedUpdatedAt: string;
  idempotencyKey: string;
  requestHash: string;
  requestMetadata: PlanningInvocation["requestMetadata"];
  projectionCommand: PlanningItemGitHubSyncCommand | null;
  patch?: UnknownRecord;
  changedFields?: string[];
  systemEffects?: PlanningItemSystemEffect[];
}>): Promise<{ ok: true; transaction: TeamReviseTransaction } | { ok: false; error: PlanningError }> {
  const { data, error } = await supabase.rpc("update_team_planning_item_with_projection_transaction", {
    p_token_id: input.tokenId,
    p_profile_id: input.actor.profileId,
    p_item_type: input.itemType,
    p_item_id: input.itemId,
    p_expected_updated_at: input.expectedUpdatedAt,
    p_idempotency_key: input.idempotencyKey,
    p_request_hash: input.requestHash,
    p_patch: input.patch || {},
    p_changed_fields: input.changedFields || [],
    p_system_effects: input.systemEffects || [],
    p_projection_command: input.projectionCommand,
    p_request_ip: input.requestMetadata?.requestIp || null,
    p_user_agent: input.requestMetadata?.userAgent || null,
  });
  if (error) return { ok: false, error: teamReviseProviderError(error) };
  const transaction = data as TeamReviseTransaction | null;
  if (!transaction) return { ok: false, error: { code: "dependencyUnavailable", dependency: "database", retryable: false } };
  return { ok: true, transaction };
}

function teamReviseEffects(preview: PlanningItemUpdatePreview) {
  return [
    { kind: "audit" as const, description: "Record the planning item revision" },
    ...preview.systemEffects.map((effect) => ({ kind: "activity" as const, description: effect.reason })),
    ...(preview.changedFields.length ? [{ kind: "notification" as const, description: "Notify affected planning participants" }] : []),
  ];
}

export type PreparedTeamRevision = Readonly<{
  preview: PlanningItemUpdatePreview;
  run(invocation: Omit<PlanningInvocation, "command">): Promise<PlanningResult>;
}>;

export async function prepareTeamPlanningItemRevision(dependencies: TeamRevisionDependencies) {
  const prepared = await buildPlanningItemUpdatePreview({
    actor: dependencies.actor,
    itemId: dependencies.itemId,
    parsed: dependencies.parsed,
    supabase: dependencies.supabase,
  });
  if (!prepared.ok) return prepared;
  const preview = prepared.preview;
  const revision: PreparedTeamRevision = {
    preview,
    async run(invocation) {
      if (invocation.actor.profileId !== dependencies.actor.id) return { ok: false, error: { code: "forbidden", reason: "actorMismatch" } };
      if (invocation.mode === "commit" && !invocation.idempotencyKey) {
        return { ok: false, error: { code: "invalidCommand", issues: [{ path: "idempotencyKey", reason: "idempotencyKeyRequired" }] } };
      }
      const idempotencyKey = invocation.idempotencyKey || "";
      if (preview.errors.length) {
        return { ok: false, error: { code: "invalidCommand", issues: preview.errors.map((reason: string) => ({ path: "command.changes", reason })) } };
      }
      const effects = teamReviseEffects(preview);
      if (invocation.mode === "preview") return {
        ok: true,
        status: "previewed",
        items: [],
        changes: [{ field: "reviseItem", before: preview.currentItem, after: preview.resultingItem }],
        effects,
        warnings: preview.warnings.map((message, index) => ({ code: `reviseWarning${index + 1}`, message })),
      };

      const requestHash = planningItemUpdateHash({ itemId: preview.itemId, itemType: preview.itemType, expectedUpdatedAt: preview.expectedUpdatedAt, patch: dependencies.parsed.raw });
      const persisted = await persistTeamPlanningItemRevision(dependencies.supabase, {
        actor: invocation.actor,
        tokenId: dependencies.tokenId,
        itemType: preview.itemType,
        itemId: preview.itemId,
        expectedUpdatedAt: preview.expectedUpdatedAt,
        idempotencyKey,
        requestHash,
        requestMetadata: invocation.requestMetadata,
        projectionCommand: dependencies.parsed.githubSync,
        patch: preview.dbPatch,
        changedFields: preview.changedFields,
        systemEffects: preview.systemEffects,
      });
      if (!persisted.ok) return persisted;
      const { transaction } = persisted;

      return {
        ok: true,
        status: "committed",
        items: [],
        changes: [teamReviseChange(transaction)],
        effects: effects.map((effect) => ({ ...effect, status: "applied" as const })),
        replayed: Boolean(transaction.replayed),
      };
    },
  };
  return { ok: true as const, revision };
}
