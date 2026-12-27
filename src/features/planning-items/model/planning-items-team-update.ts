import type { AuthenticatedProfile } from "@/lib/types";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { ContentLengthError } from "@/lib/github-issue-content";
import type { ActorContext } from "./actor-context";
import type { PlanningInvocation, PlanningError } from "./planning-items";
import { TEAM_PLANNING_ITEM_PATCH_FIELDS, type PlanningItemGitHubSyncResult } from "./planning-items-contract";
import { DELIVERABLE_PARENT_UNAVAILABLE_MESSAGE } from "./planning-item-domain";
import {
  persistTeamPlanningItemRevision,
  prepareTeamPlanningItemRevision,
  planningItemUpdateHash,
  teamRevisionConflict,
  teamReviseTransactionFromResult,
  type PlanningItemReplayType,
  type PlanningItemUpdatePreview,
  type parsePlanningItemPatchPayload,
} from "@/features/planning-items/model/planning-item-update";
import {
  changePlanningParentCommand,
  createPlanningReparentPlanningItems,
  planningReparentError,
  planningReparentHash,
} from "@/features/planning-items/model/planning-items-reparent";
import {
  commitTeamPlanningDependency,
  planningDependencyUpdateHash,
  type TeamPlanningDependencyChange,
} from "@/features/planning-items/model/planning-items-team-dependency";

type SupabaseServer = SupabaseClient;
type ParsedUpdate = Extract<ReturnType<typeof parsePlanningItemPatchPayload>, { ok: true }>;

type UpdateTransaction = {
  replayed?: boolean;
  commandKind?: "changeParent" | "dependency";
  itemType?: PlanningItemReplayType;
  item?: Record<string, unknown>;
  changedFields?: readonly string[];
  systemEffects?: readonly unknown[];
  warnings?: readonly string[];
  githubSync?: PlanningItemGitHubSyncResult;
  projectionOperationId?: string;
  dependencyChange?: TeamPlanningDependencyChange;
};

export type TeamPlanningItemUpdateTransaction = UpdateTransaction & {
  itemType: PlanningItemReplayType;
  item: Record<string, unknown>;
};

type UpdateFailure = Readonly<{
  ok: false;
  status: number;
  error: string;
  code?: string;
  details?: Readonly<{
    errors: readonly string[];
    warnings: readonly string[];
    lengthErrors?: readonly ContentLengthError[];
  }>;
}>;

type UpdateResult = Readonly<{ ok: true; transaction: TeamPlanningItemUpdateTransaction }> | UpdateFailure;
type StoredUpdate = Readonly<{
  request_hash: string;
  response: UpdateTransaction | null;
  contract_version: number | null;
}>;

type UpdateDependencies = Readonly<{
  supabase: SupabaseServer;
  dispatchGitHubProjections: (supabase: SupabaseServer, operationId: string) => Promise<Map<string, PlanningItemGitHubSyncResult>>;
  scheduleAfter: (callback: () => Promise<void>) => void;
}>;

function failure(error: string, status: number, code?: string): UpdateFailure {
  return { ok: false, error, status, ...(code ? { code } : {}) };
}

function completed(transaction: UpdateTransaction): UpdateResult {
  if (!transaction.item || !transaction.itemType) throw new Error("Planning-Items-Update lieferte kein Element zurück.");
  return { ok: true, transaction: { ...transaction, item: transaction.item, itemType: transaction.itemType } };
}

function invalidPreview(preview: Pick<PlanningItemUpdatePreview, "errors" | "warnings" | "lengthErrors">): UpdateFailure {
  return {
    ok: false,
    status: 400,
    error: "Planning-Items-Update enthält ungültige Felder.",
    details: {
      errors: preview.errors,
      warnings: preview.warnings,
      ...(preview.lengthErrors?.length ? { lengthErrors: preview.lengthErrors } : {}),
    },
  };
}

function reviseFailure(error: PlanningError, warnings: string[] = []): UpdateFailure {
  if (error.code === "forbidden" && error.reason === "planningTokenInactive") {
    return failure("Planning-API-Token ist nicht mehr aktiv.", 401, "TOKEN_INACTIVE");
  }
  if (error.code === "conflict") {
    if (error.reason === "idempotency") return failure("Idempotency-Key wurde mit anderen Daten wiederverwendet.", 409);
    if (error.reason === "revision") return failure("Planungselement wurde zwischenzeitlich geändert. Bitte Kontext erneut laden.", 409);
    const conflict = teamRevisionConflict(error);
    if (conflict) return conflict;
    if (error.details?.parentUnavailable) return failure(DELIVERABLE_PARENT_UNAVAILABLE_MESSAGE, 409);
    if (error.details?.githubProjection) return failure("GitHub-Sync ist für dieses Planungselement im aktuellen Zustand nicht möglich.", 409);
    return failure("Planungselement kann im aktuellen Zustand nicht geändert werden.", 409);
  }
  if (error.code === "forbidden") return failure("Planning-API-Berechtigung ist nicht mehr gültig.", 403);
  if (error.code === "notFound") return failure("Planungselement wurde nicht gefunden oder ist im Papierkorb.", 404);
  if (error.code === "invalidCommand") return invalidPreview({ errors: error.issues.map((issue) => issue.reason), warnings });
  throw new Error("Planning-Items-Update konnte nicht gespeichert werden.");
}

export async function commitTeamPlanningItemUpdate(
  { actor, itemId, parsed, idempotencyKey, requestMetadata }: Readonly<{
    actor: ActorContext;
    itemId: string;
    parsed: ParsedUpdate;
    idempotencyKey: string;
    requestMetadata: PlanningInvocation["requestMetadata"];
  }>,
  { supabase, dispatchGitHubProjections, scheduleAfter }: UpdateDependencies,
): Promise<UpdateResult> {
  if (actor.credential.kind !== "planningToken") return failure("Planning-API-Berechtigung ist nicht mehr gültig.", 403);
  const tokenId = actor.credential.tokenId;
  const operationId = `team-update:${tokenId}:${idempotencyKey}`;
  const reparentField = Object.hasOwn(parsed.raw, "parentTaskId") ? "parentTaskId" : null;

  const loadStoredRequest = async (): Promise<StoredUpdate | null> => {
    const result = await supabase
      .from("team_planning_item_update_requests")
      .select("request_hash,response,contract_version")
      .eq("token_id", tokenId)
      .eq("idempotency_key", idempotencyKey)
      .maybeSingle();
    if (result.error) throw Object.assign(new Error(result.error.message), { code: result.error.code });
    return result.data as StoredUpdate | null;
  };

  const validateReplay = (stored: StoredUpdate): UpdateResult => {
    // Parent-change transactions still write version 2 receipts.
    if (Number(stored.contract_version || 1) < 2) return failure("Idempotency-Key gehört zu einem älteren API-Vertrag.", 409);
    const itemType = stored.response?.itemType;
    if (!itemType) throw new Error("Gespeicherte Planning-Items-Wiederholung ist unvollständig.");
    if (String(stored.response?.item?.id || "") !== itemId) return failure("Planungselement wurde nicht gefunden.", 404);
    if (itemType === "epic" && !["ceo", "deputy"].includes(actor.platformRole)) {
      return failure("Nur CEO oder Deputy können Epics bearbeiten.", 403);
    }
    const requestHash = stored.response?.commandKind === "changeParent" && reparentField && parsed.presentFields.length === 1
      ? planningReparentHash(itemId, parsed.expectedUpdatedAt, String(parsed.raw[reparentField] || "") || null)
      : stored.response?.commandKind === "dependency" && parsed.dependency
        ? planningDependencyUpdateHash(itemId, parsed.expectedUpdatedAt, parsed.dependency)
        : planningItemUpdateHash({ itemId, itemType, expectedUpdatedAt: parsed.expectedUpdatedAt, patch: parsed.raw });
    if (requestHash !== stored.request_hash) return failure("Idempotency-Key wurde mit anderen Daten wiederverwendet.", 409);
    return completed({ ...stored.response, replayed: true });
  };

  const finishProjection = async (transaction: UpdateTransaction, projectionOperationId: string, schedule: boolean): Promise<UpdateResult> => {
    if (parsed.githubSyncMode === "wait") {
      const results = await dispatchGitHubProjections(supabase, projectionOperationId);
      return completed({ ...transaction, projectionOperationId, githubSync: results.get(itemId) || transaction.githubSync });
    }
    if (schedule) scheduleAfter(async () => { await dispatchGitHubProjections(supabase, projectionOperationId); });
    return completed({ ...transaction, projectionOperationId });
  };

  const replay = async (stored: StoredUpdate): Promise<UpdateResult> => {
    const received = validateReplay(stored);
    if (!received.ok) return received;
    const checked = await persistTeamPlanningItemRevision(supabase, {
      actor, tokenId, itemType: received.transaction.itemType, itemId,
      expectedUpdatedAt: parsed.expectedUpdatedAt, idempotencyKey,
      requestHash: stored.request_hash, requestMetadata,
      projectionCommand: parsed.githubSync,
    });
    if (!checked.ok) return reviseFailure(checked.error);
    if (!checked.transaction.replayed) throw new Error("Planning-Items-Wiederholung wurde nicht bestätigt.");
    const transaction = { ...received.transaction, ...checked.transaction };
    const { itemType, item } = received.transaction;
    if ((itemType === "deliverable" || itemType === "sub_issue")
      && Object.hasOwn(item, "sprint_id") && !Object.hasOwn(item, "placement")) {
      return completed({
        ...transaction,
        changedFields: transaction.changedFields?.filter(field => TEAM_PLANNING_ITEM_PATCH_FIELDS.some(key => key === field)),
        systemEffects: transaction.systemEffects?.filter(effect =>
          effect && typeof effect === "object" && "field" in effect && effect.field === "githubIssueSyncStatus"),
      });
    }
    return parsed.githubSyncMode
      ? finishProjection(transaction, transaction.projectionOperationId || operationId, false)
      : completed(transaction);
  };

  const existing = await loadStoredRequest();
  if (existing) return replay(existing);

  if (parsed.dependency) {
    const result = await commitTeamPlanningDependency({
      actor,
      itemId,
      expectedUpdatedAt: parsed.expectedUpdatedAt,
      dependency: parsed.dependency,
      supabase,
      tokenId,
      requestHash: planningDependencyUpdateHash(itemId, parsed.expectedUpdatedAt, parsed.dependency),
      idempotencyKey,
      requestMetadata: requestMetadata || {},
    });
    if (!result.ok) {
      if (result.code === "TOKEN_INACTIVE") return failure("Planning-API-Token ist nicht mehr aktiv.", 401, result.code);
      return failure(result.error, result.status, result.code);
    }
    return completed(result.transaction as UpdateTransaction);
  }

  if (reparentField && parsed.presentFields.length !== 1) {
    return failure("Ändere die übergeordnete Planungsebene separat von weiteren Feldern.", 409);
  }
  const prepared = await prepareTeamPlanningItemRevision({
    actor: { id: actor.profileId, platformRole: actor.platformRole } as AuthenticatedProfile,
    tokenId,
    itemId,
    parsed,
    supabase,
  });
  if (!prepared.ok) {
    if (!reparentField && prepared.status === 409) {
      const concurrentReplay = await loadStoredRequest();
      if (concurrentReplay) return replay(concurrentReplay);
    }
    return failure(prepared.error, prepared.status, prepared.code);
  }
  const { preview } = prepared.revision;
  if (preview.errors.length) return invalidPreview(preview);

  if (reparentField) {
    const result = await createPlanningReparentPlanningItems(supabase, "any", parsed.githubSync).run({
      actor,
      mode: "commit",
      command: changePlanningParentCommand(itemId, String(parsed.raw[reparentField] || "") || null, parsed.expectedUpdatedAt),
      idempotencyKey,
      requestMetadata,
    });
    if (!result.ok) {
      if (result.error.code === "forbidden" && result.error.reason === "planningTokenInactive") {
        return failure("Planning-API-Token ist nicht mehr aktiv.", 401, "TOKEN_INACTIVE");
      }
      if (result.error.code === "conflict" && result.error.reason === "idempotency") return failure("Idempotency-Key wurde mit anderen Daten wiederverwendet.", 409);
      const mapped = planningReparentError(result.error, "task");
      return failure(mapped.message, mapped.status);
    }
    if (result.status !== "committed") throw new Error("Planning-Items-Parent-Wechsel wurde nicht bestätigt.");
    const committed = await loadStoredRequest();
    const transaction = committed?.response;
    if (!transaction?.item || !transaction.itemType) throw new Error("Planning-Items-Parent-Wechsel lieferte kein Ergebnis zurück.");
    const saved = { ...transaction, replayed: result.replayed };
    return parsed.githubSync && parsed.githubSyncMode
      ? finishProjection(saved, operationId, transaction.githubSync?.status === "accepted")
      : completed(saved);
  }

  const result = await prepared.revision.run({
    actor,
    mode: "commit",
    idempotencyKey,
    requestMetadata,
  });
  if (!result.ok) return reviseFailure(result.error, preview.warnings);
  const transaction = teamReviseTransactionFromResult(result);
  if (!transaction) throw new Error("Planning-Items-Update lieferte kein Ergebnis zurück.");
  return parsed.githubSyncMode && transaction.projectionOperationId
    ? finishProjection(transaction, transaction.projectionOperationId, !transaction.replayed)
    : completed(transaction);
}
