import { DELIVERABLE_PLACEMENTS, DELIVERABLE_STATUSES, STRATEGIC_PLANNING_STATUSES, SUB_ISSUE_STATUSES } from "./planning-item-domain";
import type { ContentLengthError } from "@/lib/github-issue-content";
import { PLANNING_LONG_TEXT_LIMIT } from "./planning-content-limits";
export const TEAM_PLANNING_ITEMS_MAX_BATCH_SIZE = 30;
export const TEAM_PLANNING_ITEMS_MAX_ACTIVE_TOKENS = 3;
export const TEAM_PLANNING_ITEMS_TOKEN_HISTORY_LIMIT = 20;
export const TEAM_PLANNING_ITEMS_TOKEN_TTL_DAYS = 90;
export const FOUNDEROPS_PLANNING_PROJECT_ID = "findmydoc-founder-execution";

export const TEAM_PLANNING_ITEM_TYPES = ["epic", "initiative", "deliverable", "sub_issue"] as const;
export const TEAM_PLANNING_ITEM_GENERIC_TASK_TYPES = ["deliverable", "sub_issue"] as const;
export const TEAM_PLANNING_STRATEGIC_STATUSES = STRATEGIC_PLANNING_STATUSES;
export const TEAM_PLANNING_TASK_STATUSES = DELIVERABLE_STATUSES;
export const TEAM_PLANNING_SUB_ISSUE_STATUSES = SUB_ISSUE_STATUSES;
export const TEAM_PLANNING_ITEM_SCOPES = [
  "read:planning-context",
  "write:planning-items:create",
  "write:planning-items:update",
  "write:planning-items:delete-empty",
  "write:planning-items:github-sync",
] as const;
export const TEAM_PLANNING_ITEM_GITHUB_SYNC_MODES = ["async", "wait"] as const;
export const TEAM_PLANNING_ITEMS_FORBIDDEN_WRITES = [
  "approval",
  "score",
  "final-review",
  "review-owner",
  "sprint-configuration",
] as const;

export const PLANNING_ITEM_FIELD_RULES = {
  title: { kind: "string", required: true, minLength: 3, maxLength: 240 },
  description: { kind: "string", maxLength: PLANNING_LONG_TEXT_LIMIT },
  problemStatement: { kind: "string", maxLength: PLANNING_LONG_TEXT_LIMIT },
  intendedOutcome: { kind: "string", maxLength: PLANNING_LONG_TEXT_LIMIT },
  scopeConstraints: { kind: "string", maxLength: PLANNING_LONG_TEXT_LIMIT },
  acceptanceCriteria: { kind: "string-or-string-array", maxLength: PLANNING_LONG_TEXT_LIMIT },
  evidenceRequired: { kind: "string", maxLength: PLANNING_LONG_TEXT_LIMIT },
  definitionOfDone: { kind: "string", maxLength: PLANNING_LONG_TEXT_LIMIT },
  taskType: { kind: "enum", values: TEAM_PLANNING_ITEM_TYPES },
  parentTaskId: { kind: "string", maxLength: 120 },
  sprintId: { kind: "string", maxLength: 120 },
  assignee: { kind: "string", maxLength: 120 },
  owner: { kind: "string", maxLength: 120 },
  ownerId: { kind: "string", maxLength: 120 },
  accountableProfileId: { kind: "string", maxLength: 120 },
  responsibleProfileIds: { kind: "string-array", maxLength: 120 },
  consultedProfileIds: { kind: "string-array", maxLength: 120 },
  informedProfileIds: { kind: "string-array", maxLength: 120 },
  priority: { kind: "enum", values: ["P0", "P1", "P2", "P3", "P4"] },
  status: { kind: "enum", values: TEAM_PLANNING_STRATEGIC_STATUSES },
  placement: { kind: "enum", values: DELIVERABLE_PLACEMENTS },
  targetDate: { kind: "date" },
  workstream: { kind: "string", maxLength: 120 },
  fixedDate: { kind: "date" },
  hours: { kind: "number", minimum: 0, maximum: 200 },
  githubRepo: { kind: "string", maxLength: 120 },
  evidenceLink: { kind: "string", maxLength: 2_048 },
  evidenceLinks: { kind: "string-array", maxLength: 2_048 },
  evidenceExceptionNote: { kind: "string", maxLength: 2_000 },
} as const;

export const TEAM_PLANNING_ITEM_CREATE_FIELDS = [
  "itemType",
  "title",
  "description",
  "problemStatement",
  "intendedOutcome",
  "scopeConstraints",
  "acceptanceCriteria",
  "evidenceRequired",
  "definitionOfDone",
  "parentTaskId",
  "ownerId",
  "accountableProfileId",
  "responsibleProfileIds",
  "consultedProfileIds",
  "informedProfileIds",
  "priority",
  "workstream",
  "fixedDate",
  "hours",
  "githubRepo",
  "targetDate",
  "status",
] as const;

export const TEAM_PLANNING_ITEM_PATCH_FIELDS = [
  "title",
  "description",
  "problemStatement",
  "intendedOutcome",
  "scopeConstraints",
  "acceptanceCriteria",
  "parentTaskId",
  "ownerId",
  "accountableProfileId",
  "responsibleProfileIds",
  "consultedProfileIds",
  "informedProfileIds",
  "priority",
  "workstream",
  "fixedDate",
  "githubRepo",
  "targetDate",
  "status",
  "placement",
  "evidenceLink",
  "evidenceLinks",
] as const;

export type TeamPlanningItemScope = (typeof TEAM_PLANNING_ITEM_SCOPES)[number];
export type TeamPlanningItemType = (typeof TEAM_PLANNING_ITEM_TYPES)[number];
export type TeamPlanningItemGenericTaskType = (typeof TEAM_PLANNING_ITEM_GENERIC_TASK_TYPES)[number];
export type PlanningItemFieldKey = keyof typeof PLANNING_ITEM_FIELD_RULES;
export type TeamPlanningItemPatchField = (typeof TEAM_PLANNING_ITEM_PATCH_FIELDS)[number];
export type TeamPlanningItemGitHubSyncMode =
  (typeof TEAM_PLANNING_ITEM_GITHUB_SYNC_MODES)[number];

export function normalizeTeamPlanningItemType(value: unknown): TeamPlanningItemType | null {
  return TEAM_PLANNING_ITEM_TYPES.includes(value as TeamPlanningItemType)
    ? value as TeamPlanningItemType
    : null;
}

export function isStrategicPlanningItemType(value: TeamPlanningItemType) {
  return value === "epic" || value === "initiative";
}

export type PlanningItemGitHubSyncCommand = {
  createIfMissing: boolean;
};

export type PlanningItemGitHubSyncResult =
  | { status: "accepted" }
  | {
    status: "synced";
    code: "github_sync_succeeded";
    issue: {
      repository: string;
      number: number;
      url: string;
      recovered: boolean;
      recreated: boolean;
    };
    warnings: string[];
  }
  | {
    status: "notEligible" | "failed";
    code: string;
    error: string;
    retryable: boolean;
    lengthErrors?: ContentLengthError[];
  };

export type TeamPlanningItemTokenRecord = {
  id: string;
  label: string;
  tokenHint: string;
  scopes: TeamPlanningItemScope[];
  expiresAt: string;
  createdAt: string;
  lastUsedAt: string;
  revokedAt: string;
};

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function isUuid(value: string) {
  return uuidPattern.test(value);
}

export function parsePlanningItemGitHubSyncCommand(
  value: unknown,
): { ok: true; command: PlanningItemGitHubSyncCommand } | { ok: false; error: string } {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return { ok: false, error: "githubSync muss ein Objekt sein." };
  }
  const keys = Object.keys(value);
  if (keys.some((key) => key !== "createIfMissing")) {
    return { ok: false, error: "githubSync enthält unbekannte Felder." };
  }
  const createIfMissing = (value as { createIfMissing?: unknown }).createIfMissing;
  if (typeof createIfMissing !== "boolean") {
    return { ok: false, error: "githubSync.createIfMissing muss wahr oder falsch sein." };
  }
  return { ok: true, command: { createIfMissing } };
}

export function parsePlanningItemGitHubSyncMode(
  value: unknown,
): TeamPlanningItemGitHubSyncMode | null {
  return value === "async" || value === "wait" ? value : null;
}
