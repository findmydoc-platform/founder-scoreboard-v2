import { PLANNING_SCOPES } from "./actor-context";
import { DELIVERABLE_STATUSES, PLANNING_ITEM_KINDS, STRATEGIC_PLANNING_STATUSES } from "./planning-item-domain";
import type { ContentLengthError } from "@/lib/github-issue-content";
export const TEAM_PLANNING_ITEMS_MAX_BATCH_SIZE = 30;
export const TEAM_PLANNING_ITEMS_MAX_ACTIVE_TOKENS = 3;
export const TEAM_PLANNING_ITEMS_TOKEN_HISTORY_LIMIT = 20;
export const TEAM_PLANNING_ITEMS_TOKEN_TTL_DAYS = 90;
export const FOUNDEROPS_PLANNING_PROJECT_ID = "findmydoc-founder-execution";

export const TEAM_PLANNING_ITEM_TYPES = PLANNING_ITEM_KINDS;
export const TEAM_PLANNING_ITEM_GENERIC_TASK_TYPES = ["deliverable", "sub_issue"] as const;
export const TEAM_PLANNING_STRATEGIC_STATUSES = STRATEGIC_PLANNING_STATUSES;
export const TEAM_PLANNING_TASK_STATUSES = DELIVERABLE_STATUSES;

export const TEAM_PLANNING_ITEM_SCOPES = PLANNING_SCOPES;
export const TEAM_PLANNING_ITEM_GITHUB_SYNC_MODES = ["async", "wait"] as const;
export const TEAM_PLANNING_ITEMS_FORBIDDEN_WRITES = [
  "approval",
] as const;

export const TEAM_PLANNING_ITEM_CREATE_FIELDS = [
  "itemType",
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
  "evidenceLinks",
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

export type TeamPlanningItemPatchField = (typeof TEAM_PLANNING_ITEM_PATCH_FIELDS)[number];
export type TeamPlanningItemGitHubSyncMode =
  (typeof TEAM_PLANNING_ITEM_GITHUB_SYNC_MODES)[number];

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
