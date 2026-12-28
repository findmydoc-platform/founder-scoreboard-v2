import { randomUUID } from "node:crypto";
import { loadPlanningTeamMetrics } from "@/features/planning-items/server/planning-team-metrics-read-source";
import "server-only";
import { disconnectBookkeeping } from "./disconnect-bookkeeping";
import { getGoogleWorkspaceDisconnectView, disconnectGoogleWorkspace } from "@/features/team-workweek/server/google-workspace-disconnect";
import { boundGoogleConnectionStatus } from "./google-calendar";
import { authorizeGitHubInstallation } from "./github-installation";
import { githubConnectionSession } from "./github-user";
import { getGitHubUserConnectionStatus } from "./github-user-vault";
import { runWithDeliveryAdmission } from "./delivery-admission-scope";
import { countWaitingGitHubCommentsForAuthor } from "../../github-comment-delivery";
import { FOUNDEROPS_GITHUB_REPOSITORIES } from "../../github-project-config";
import { allowedGitHubAssetUrl } from "../../github-asset-policy";
import type { ResourceCredentialInput, EventWrite, ResourceAuditMetadata } from "../resource-types";
import { canManageNotificationEvent, type NotificationUserAction } from "../../notification-lifecycle";
import { loadFmdToolMetadata } from "../../fmd-tool-metadata";
import { persistTool, type ToolValues } from "@/features/tools/model/tool-persistence";
import type { DbFmdTool } from "../../planning-row-types";
import type { DbFounderEvent } from "../../planning-row-types";
import { assertFounderEventParticipantsExist, founderEventSelect, validateFounderEventRow } from "@/features/events/model/event-api";
import { resourceAuthority } from "./resource-authority";

import { createSupabaseEventsReadModel } from "@/features/events/server/events-read-model-supabase";
import { createSupabaseToolsReadModel } from "@/features/tools/server/tools-read-model-supabase";
import { createSupabaseStrategicPlanningReadModel } from "@/features/projects/server/strategic-planning-read-model-supabase";
import { planningPublicationSource, planningService } from "./planning-service";
import { loadSupabaseTeamPeople } from "@/features/team/server/team-read-model-supabase";
import { createSupabaseNotificationsReadModel, hydrateNotificationInbox, projectNotificationPreview } from "@/features/notifications/server/notifications-read-model-supabase";
import { emptyPlanningHeaderData, loadPlanningHeaderData, maxHeaderNotifications } from "../../planning-header-data";
import { planningHeaderSlotLoaders } from "./planning-header-cache";
import { reconcileNotificationEvents } from "../../notification-resolution";
import { notificationReconciliationKey, shareNotificationReconciliation } from "./notification-reconciliation-flight";
import { createNotificationContinuation, readNotificationContinuation } from "@/features/notifications/server/notification-inbox-continuation";
import { resolveSessionRequest } from "./session-request";

const actions = new Set(["events.read", "tools.read", "strategic.read", "team.read", "notifications.read", "events.create", "events.update", "tools.create", "tools.update", "tools.metadata", "notification.status.write", "connection.github.read", "connection.github.disconnect", "assets.github.read", "connection.google.read", "connection.google.disconnect.preview", "connection.google.disconnect"]);
export const isResourceAction = (value: string) => actions.has(value);
const eventFields = ["title", "category", "starts_at", "ends_at", "location", "description", "audience_mode", "participant_profile_ids", "reminder_days_before", "status", "updated_at"] as const;
const notificationInboxPageSize = 40;
const denied = () => ({ data: null, error: { code: "42501", message: "Keine Berechtigung für diese Aktion." } });

export async function authorizeResource(input: ResourceCredentialInput) {
  const startedAt = Date.now(), action = input.action;
  const target = "targetId" in input ? input.targetId || "" : "";
  const context = await resourceAuthority(input, startedAt);
  if (!context.ok) return context;
  const { profile, service, followup, correction, userData } = context;
  const bound = context;
  async function load<M>(readModel: { load(context: { authorized: boolean; actorProfileId: string | null }): Promise<{ status: "ready"; model: M } | { status: "forbidden" } | { status: "unavailable" } | { status: "staleContinuation" }> }, headerSlots?: readonly import("../../planning-header-data").PlanningHeaderSlotKey[]) {
      // Admission runs outside the shared data cache on hits and misses.
      try { await bound.current(); bound.assertCurrent(); }
      catch { return { status: "unavailable" as const }; }
      const [result, headerData] = await Promise.all([
        readModel.load({ authorized: true, actorProfileId: profile?.id || null }),
        loadPlanningHeaderData(service, { currentProfileId: profile?.id || null, platformRole: profile?.platformRole || null, slots: headerSlots, sharedSlotLoaders: planningHeaderSlotLoaders(service) }),
      ]);
      return result.status === "ready" ? { ...result, headerData } : result.status === "staleContinuation" ? { status: "unavailable" as const } : result;
  }
  async function loadTeamPeopleRead(options?: { signal?: AbortSignal }) {
    if (action !== "team.read" || !profile) return { status: "forbidden" as const };
    const readAuthority = bound.readAuthority;
    if (!readAuthority) return { status: "unavailable" as const };
    let admissionChecked = false;
    let admissionFailure: "forbidden" | "unavailable" | undefined;
    const admitPeople = async () => {
      admissionChecked = true;
      admissionFailure = "unavailable";
      try {
        await bound.current();
        bound.assertCurrent();
        admissionFailure = undefined;
        return null;
      } catch (error) {
        const status = error instanceof Error && "status" in error && (error.status === 401 || error.status === 403) ? 403 : 503;
        admissionFailure = status === 403 ? "forbidden" : "unavailable";
        return { status, message: "Team konnte nicht autorisiert werden." };
      }
    };
    try {
      const deadlineSignal = AbortSignal.timeout(Math.max(0, Math.ceil(readAuthority.deadline - Date.now())));
      const signal = options?.signal ? AbortSignal.any([options.signal, deadlineSignal]) : deadlineSignal;
      // Every directory page keeps fresh admission; local failures must also be admitted.
      const peopleService = planningService(false, admitPeople, bound.assertCurrent, signal);
      const result = peopleService ? await loadSupabaseTeamPeople(peopleService, { authorized: true, actorProfileId: profile.id,
        authorityDeadline: readAuthority.deadline, publicationSource: planningPublicationSource(userData, profile, bound.assertCurrent), signal }) : { status: "unavailable" as const };
      if (!admissionChecked) await admitPeople();
      if (readAuthority.deadline <= Date.now()) return { status: "forbidden" as const };
      if (admissionFailure) return { status: admissionFailure };
      bound.assertCurrent();
      return result.status === "ready" ? { ...result, readAuthority } : result;
    } catch (error) {
      if (!admissionChecked) await admitPeople();
      if (readAuthority.deadline <= Date.now()) return { status: "forbidden" as const };
      if (admissionFailure) return { status: admissionFailure };
      return { status: error instanceof Error && "status" in error && (error.status === 401 || error.status === 403) ? "forbidden" as const : "unavailable" as const };
    }
  }
  async function observeNotificationPublication(signal: AbortSignal) {
    const readAuthority = bound.readAuthority;
    if (!profile || !userData || !readAuthority || readAuthority.deadline <= Date.now()) return { status: "forbidden" as const };
    const result = await userData.rpc("notification_publication_context").abortSignal(signal);
    if (readAuthority.deadline <= Date.now()) return { status: "forbidden" as const };
    if (result.error) return { status: result.status === 401 || result.status === 403 ? "forbidden" as const : "unavailable" as const };
    if (!result.data || result.data.profile_id !== profile.id || result.data.platform_role !== profile.platformRole) return { status: "forbidden" as const };
    if (typeof result.data.source_revision !== "string" || !result.data.source_revision) return { status: "unavailable" as const };
    return { status: "ready" as const, revision: result.data.source_revision as string };
  }
  let observedNotification: { id: number; recipient_profile_id: string | null; status: string; seen_at: string | null; dismissed_at: string | null } | null = null;
  let observedTool: DbFmdTool | null = null;
  let observedEvent: DbFounderEvent | null = null;
  return { ok: true as const, profile, readAuthority: bound.readAuthority, readSession: bound.readSession, resource: {
    async observeNotificationSource(options?: { signal?: AbortSignal }) {
      if (action !== "notifications.read" || !profile || !userData) return { status: "forbidden" as const };
      const readAuthority = bound.readAuthority;
      if (!readAuthority || readAuthority.deadline <= Date.now()) return { status: "forbidden" as const };
      const deadline = AbortSignal.timeout(Math.max(0, Math.ceil(readAuthority.deadline - Date.now())));
      const signal = options?.signal ? AbortSignal.any([options.signal, deadline]) : deadline;
      if (signal.aborted) return { status: "unavailable" as const };
      try {
        const observation = await observeNotificationPublication(signal);
        if (observation.status !== "ready") return observation;
        bound.assertCurrent();
        if (readAuthority.deadline <= Date.now()) return { status: "forbidden" as const };
        if (signal.aborted) return { status: "unavailable" as const };
        return { status: "ready" as const, sourceRevision: observation.revision, readAuthority,
          readActor: { profileId: profile.id, platformRole: profile.platformRole } };
      } catch (error) {
        return { status: readAuthority.deadline <= Date.now() || error instanceof Error && "status" in error && (error.status === 401 || error.status === 403)
          ? "forbidden" as const : "unavailable" as const };
      }
    },
    async loadNotificationScope(area: "preview" | "count" | "inbox", options?: { signal?: AbortSignal; continuation?: string }) {
      if (action !== "notifications.read" || !profile || !userData) return { status: "forbidden" as const };
      const readAuthority = bound.readAuthority;
      if (!readAuthority) return { status: "unavailable" as const };
      const deadlineSignal = AbortSignal.timeout(Math.max(0, Math.ceil(readAuthority.deadline - Date.now())));
      const signal = options?.signal ? AbortSignal.any([options.signal, deadlineSignal]) : deadlineSignal;
      const token = resolveSessionRequest(bound.request).token;
      const secret = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SECRET_KEY || token;
      const binding = token && secret ? { token, secret, userId: readAuthority.userId, profileId: profile.id, platformRole: profile.platformRole } : null;
      if (area === "inbox" && !binding) return { status: "unavailable" as const };
      const publication = () => observeNotificationPublication(signal);
      try {
        if (area === "inbox" && options?.continuation) {
          const before = await publication();
          if (before.status !== "ready") return before;
          const cursor = readNotificationContinuation(binding!, options.continuation);
          if (!cursor) return { status: "staleContinuation" as const };
          if (before.revision !== cursor.source) return { status: "staleContinuation" as const };
          const result = await createSupabaseNotificationsReadModel(service).loadInbox({ authorized: true, actorProfileId: profile.id, platformRole: profile.platformRole, limit: notificationInboxPageSize, position: cursor, signal });
          if (result.status !== "ready") return result;
          const after = await publication();
          if (after.status !== "ready") return after;
          if (after.revision !== cursor.source) return { status: "staleContinuation" as const };
          bound.assertCurrent();
          const deadline = Math.min(readAuthority.deadline, cursor.deadline);
          if (signal.aborted || Date.now() >= Math.min(deadline, Date.parse(cursor.validUntil))) return { status: "staleContinuation" as const };
          const { next, ...page } = result;
          return { ...page, continuation: next ? createNotificationContinuation(binding!, { ...cursor, ...next, deadline }) : null,
            readAuthority: { ...readAuthority, deadline }, readActor: { profileId: profile.id, platformRole: profile.platformRole },
            sourceRevision: cursor.source, observedAt: cursor.observedAt, validUntil: cursor.validUntil };
        }
        for (let attempt = 0; attempt < 3; attempt++) {
          if (readAuthority.deadline <= Date.now()) return { status: "forbidden" as const };
          if (signal.aborted) return { status: "unavailable" as const };
          const before = await publication();
          if (before.status !== "ready") return before;
          if (bound.strictService && bound.readSessionId) {
            const identity = {
              p_user_id: readAuthority.userId,
              p_session_id: bound.readSessionId,
              p_profile_id: profile.id,
              p_platform_role: profile.platformRole,
              p_deadline: new Date(readAuthority.deadline).toISOString(),
            };
            const readContext = { authorized: true, actorProfileId: profile.id, platformRole: profile.platformRole, signal };
            const fast = await (area === "count"
              ? bound.strictService.rpc("notification_count_fast_path", identity)
              : bound.strictService.rpc("notification_content_fast_path", { ...identity, p_area: area,
                p_limit: area === "preview" ? maxHeaderNotifications : notificationInboxPageSize })).abortSignal(signal);
            if (readAuthority.deadline <= Date.now()) return { status: "forbidden" as const };
            if (signal.aborted) return { status: "unavailable" as const };
            if (fast.status === 401 || fast.status === 403 || fast.data?.status === "forbidden") return { status: "forbidden" as const };
            if (fast.error || !fast.data || (fast.data.status !== "ready" && fast.data.status !== "needs_reconcile")
              || typeof fast.data.source_revision !== "string" || !fast.data.source_revision) return { status: "unavailable" as const };
            if (fast.data.source_revision !== before.revision) continue;
            const payload = fast.data.status === "ready" && area !== "count"
              ? area === "preview" ? projectNotificationPreview(fast.data.rows, readContext)
                : await hydrateNotificationInbox(service, fast.data.rows, { ...readContext, limit: notificationInboxPageSize })
              : null;
            if (payload && payload.status !== "ready") return payload;
            const current = await publication();
            if (current.status !== "ready") return current;
            if (current.revision !== before.revision) continue;
            bound.assertCurrent();
            if (signal.aborted) return { status: "unavailable" as const };
            if (fast.data.status === "ready") {
              const observedAt = fast.data.observed_at, validUntil = fast.data.valid_until;
              if (typeof observedAt !== "string" || typeof validUntil !== "string"
                || !Number.isFinite(Date.parse(observedAt)) || !(Date.parse(validUntil) > Math.max(Date.now(), Date.parse(observedAt)))) return { status: "unavailable" as const };
              const receipt = { readAuthority, readActor: { profileId: profile.id, platformRole: profile.platformRole },
                sourceRevision: current.revision, observedAt, validUntil };
              if (payload && "events" in payload) {
                const { next, ...page } = payload;
                return { ...page, ...receipt, continuation: next ? createNotificationContinuation(binding!, {
                  ...next, source: current.revision, observedAt, validUntil, deadline: readAuthority.deadline,
                }) : null };
              }
              if (payload) return { ...payload, ...receipt };
              const unreadCount = fast.data.unread_count;
              if (!Number.isSafeInteger(unreadCount) || unreadCount < 0) return { status: "unavailable" as const };
              return { status: "ready" as const, unreadCount, ...receipt };
            }
          }
          const runReconciliation = (runSignal: AbortSignal, readOnlyShared = false) => reconcileNotificationEvents(service, { currentProfileId: profile.id, platformRole: profile.platformRole, requireCompleteBasis: true, readOnlyShared, signal: runSignal });
          const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SECRET_KEY || "";
          const serviceUrl = process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.SUPABASE_URL || "";
          const flightKey = token && serviceKey && serviceUrl ? notificationReconciliationKey(token, serviceKey, serviceUrl, profile.id, profile.platformRole, readAuthority.deadline, before.revision) : null;
          let reconciliation;
          let retried = false;
          try {
            reconciliation = flightKey ? await shareNotificationReconciliation(flightKey, signal, sharedSignal => runReconciliation(sharedSignal, true)) : await runReconciliation(signal);
          } catch (error) {
            if (!flightKey || signal.aborted) throw error;
            retried = true;
            reconciliation = await runReconciliation(signal);
          }
          if (!reconciliation.ok && flightKey && !retried && !signal.aborted) reconciliation = await runReconciliation(signal);
          if (!reconciliation.ok) {
            const current = await publication();
            return current.status === "forbidden" ? current : { status: "unavailable" as const };
          }
          if (!("observedAt" in reconciliation) || !("validUntil" in reconciliation) || typeof reconciliation.observedAt !== "string" || !reconciliation.observedAt || typeof reconciliation.validUntil !== "string" || !reconciliation.validUntil) return { status: "unavailable" as const };
          const after = await publication();
          if (after.status !== "ready") return after;
          if (after.revision !== before.revision) continue;
          const model = createSupabaseNotificationsReadModel(service);
          const readContext = { authorized: true, actorProfileId: profile.id, platformRole: profile.platformRole, signal };
          const result = area === "preview" ? await model.loadPreview(readContext) : area === "count" ? await model.loadUnreadCount(readContext) : await model.loadInbox({ ...readContext, limit: notificationInboxPageSize });
          if (result.status !== "ready") return result;
          const final = await publication();
          if (final.status !== "ready") return final;
          if (final.revision !== after.revision) continue;
          bound.assertCurrent();
          if (signal.aborted || Date.now() >= Math.min(readAuthority.deadline, Date.parse(reconciliation.validUntil))) return { status: "unavailable" as const };
          if ("events" in result) {
            const { next, ...page } = result;
            return { ...page, continuation: next ? createNotificationContinuation(binding!, { ...next, source: final.revision, observedAt: reconciliation.observedAt,
              validUntil: reconciliation.validUntil, deadline: readAuthority.deadline }) : null, readAuthority,
              readActor: { profileId: profile.id, platformRole: profile.platformRole }, sourceRevision: final.revision,
              observedAt: reconciliation.observedAt, validUntil: reconciliation.validUntil };
          }
          return { ...result, readAuthority, readActor: { profileId: profile.id, platformRole: profile.platformRole }, sourceRevision: final.revision,
            observedAt: reconciliation.observedAt, validUntil: reconciliation.validUntil };
        }
      } catch (error) {
        return { status: readAuthority.deadline <= Date.now() || error instanceof Error && "status" in error && (error.status === 401 || error.status === 403) ? "forbidden" as const : "unavailable" as const };
      }
      return { status: "unavailable" as const };
    },
    loadTeamPeople(options?: { signal?: AbortSignal }) { return loadTeamPeopleRead(options); },
    async loadTeamPeoplePage(options?: { signal?: AbortSignal }) {
      if (action !== "team.read" || !profile) return { status: "forbidden" as const };
      const readAuthority = bound.readAuthority, readSession = bound.readSession;
      if (!readAuthority || !readSession) return { status: "unavailable" as const };
      const serverHeaderRead = { ...readAuthority, id: randomUUID(), sessionRevision: readSession.revision,
        timeoutAt: Math.min(readAuthority.deadline, Date.now() + 15_000) };
      const loaders = planningHeaderSlotLoaders(service);
      const admitted = bound.current();
      const start = (slot: "quickLinks" | "calendarEvents") => {
        const execute = async () => {
          await admitted;
          const data = await loaders[slot]();
          bound.assertCurrent();
          return { headerData: { ...emptyPlanningHeaderData, [slot]: data } };
        };
        let timeout: ReturnType<typeof setTimeout> | undefined;
        return Promise.race([execute(), new Promise<never>((_, reject) => {
          timeout = setTimeout(() => reject(new Error("Header read timed out.")), Math.max(0, serverHeaderRead.timeoutAt - Date.now()));
        })]).catch(() => ({ headerData: { ...emptyPlanningHeaderData, [slot]: { ...emptyPlanningHeaderData[slot], state: "error" as const,
          error: slot === "quickLinks" ? "Kuratierte Links konnten nicht geladen werden." : "Kalenderdaten konnten nicht geladen werden." } } }))
          .finally(() => { if (timeout) clearTimeout(timeout); });
      };
      const headerSlots = { quickLinks: start("quickLinks"), calendarEvents: start("calendarEvents") };
      try {
        const people = await loadTeamPeopleRead(options);
        if (people.status !== "ready") return people;
        if (options?.signal?.aborted) return { status: "unavailable" as const };
        if (people.readAuthority.deadline <= Date.now()) return { status: "forbidden" as const };
        bound.assertCurrent();
        return { ...people, headerData: emptyPlanningHeaderData, readSession, serverHeaderRead, headerSlots };
      } catch (error) {
        return { status: error instanceof Error && "status" in error && (error.status === 401 || error.status === 403) ? "forbidden" as const : "unavailable" as const };
      }
    },
    async loadTeamMetrics(options?: { signal?: AbortSignal }) {
      if (action !== "team.read" || !profile) return { status: "forbidden" as const };
      const readAuthority = context.readAuthority;
      if (!readAuthority) return { status: "unavailable" as const };
      let admissionChecked = false;
      let admissionFailure: "forbidden" | "unavailable" | undefined;
      const admitMetrics = async () => {
        admissionChecked = true;
        admissionFailure = "unavailable";
        try {
          await bound.current();
          bound.assertCurrent();
          admissionFailure = undefined;
          return null;
        } catch (error) {
          const status = error instanceof Error && "status" in error && (error.status === 401 || error.status === 403) ? 403 : 503;
          admissionFailure = status === 403 ? "forbidden" : "unavailable";
          return { status, message: "Team konnte nicht autorisiert werden." };
        }
      };
      try {
        const deadlineSignal = AbortSignal.timeout(Math.max(0, Math.ceil(readAuthority.deadline - Date.now())));
        const signal = options?.signal ? AbortSignal.any([options.signal, deadlineSignal]) : deadlineSignal;
        // The RPC checks fresh authority; local rejection still needs admission before disclosure.
        const metricsService = planningService(false, admitMetrics, bound.assertCurrent, signal);
        const result = metricsService ? await loadPlanningTeamMetrics(metricsService, { authorized: true, actorProfileId: profile.id, actorUserId: readAuthority.userId,
          authorityDeadline: readAuthority.deadline, publicationSource: planningPublicationSource(userData, profile, bound.assertCurrent), signal }) : { status: "unavailable" as const };
        if (!admissionChecked) await admitMetrics();
        if (readAuthority.deadline <= Date.now()) return { status: "forbidden" as const };
        if (admissionFailure) return { status: admissionFailure };
        bound.assertCurrent();
        return result.status === "ready" ? { ...result, readAuthority } : result;
      } catch (error) {
        if (!admissionChecked) await admitMetrics();
        if (readAuthority.deadline <= Date.now()) return { status: "forbidden" as const };
        if (admissionFailure) return { status: admissionFailure };
        return { status: error instanceof Error && "status" in error && (error.status === 401 || error.status === 403) ? "forbidden" as const : "unavailable" as const };
      }
    },
    loadStrategic(options?: { headerSlots?: readonly import("../../planning-header-data").PlanningHeaderSlotKey[] }) {
      if (action !== "strategic.read") return Promise.resolve({ status: "forbidden" as const });
      return load(createSupabaseStrategicPlanningReadModel(service), options?.headerSlots);
    },
    loadWorkspace(options?: { eventsRange?: import("@/features/events/model/event-state").EventRange | null; headerSlots?: readonly import("../../planning-header-data").PlanningHeaderSlotKey[] }) {
      if (action === "events.read") return load(createSupabaseEventsReadModel(service, options?.eventsRange), options?.headerSlots);
      if (action === "tools.read") return load(createSupabaseToolsReadModel(service), options?.headerSlots);
      if (action === "strategic.read") return load(createSupabaseStrategicPlanningReadModel(service), options?.headerSlots);
      if (action === "notifications.read") return load(createSupabaseNotificationsReadModel(service), options?.headerSlots);
      return Promise.resolve({ status: "forbidden" as const });
    },
    async readGoogleConnection() {
      if (action !== "connection.google.read" || !profile || !context.strictService) throw new Error("Google-Verbindungsstatus ist nicht verfügbar.");
      const [connection, cleanup] = await Promise.all([
        boundGoogleConnectionStatus({ ...context, profile }),
        context.strictService.from("google_workspace_disconnect_operations").select("id").eq("owner_profile_id", profile.id).neq("state", "completed").limit(1),
      ]);
      if (cleanup.error) throw new Error("Google-Verbindungsstatus ist nicht verfügbar.");
      return { connection, disconnectPending: Boolean(cleanup.data?.length) };
    },
    async readGoogleDisconnect() {
      if (action !== "connection.google.disconnect.preview" || !profile || !context.strictService) throw new Error("Trennungsvorschau ist nicht verfügbar.");
      return getGoogleWorkspaceDisconnectView(context.strictService, profile.id);
    },
    async disconnectGoogle() {
      if (action !== "connection.google.disconnect" || !profile || !context.strictService) throw new Error("Trennung ist nicht verfügbar.");
      return disconnectGoogleWorkspace({ request: context.request, ownerProfileId: profile.id, serviceSupabase: context.strictService, bookkeeping: disconnectBookkeeping(context.strictService, context.strictFollowup!, profile.id) });
    },
    async readGitHubConnection() {
      if (action !== "connection.github.read" || !profile) throw new Error("Keine Berechtigung für diese Aktion.");
      const user = await getGitHubUserConnectionStatus(service, profile);
      const waitingCommentCount = await countWaitingGitHubCommentsForAuthor(service, profile.id).catch(() => null);
      await context.current(); context.assertCurrent();
      return { user, waitingCommentCount };
    },
    async disconnectGitHub() {
      if (action !== "connection.github.disconnect" || !profile) throw new Error("Keine Berechtigung für diese Aktion.");
      return githubConnectionSession({ credential: { kind: "session-request", request: context.request }, action: "github.connection.disconnect" }, { profileId: profile.id, vault: service });
    },
    async readGitHubAsset() {
      if (action !== "assets.github.read" || !allowedGitHubAssetUrl(target)) throw new Error("Keine Berechtigung für diese Aktion.");
      return runWithDeliveryAdmission(async () => { await context.current(); return context.assertCurrent; }, async () => {
        let permission;
        try { permission = await authorizeGitHubInstallation({ credential: { kind: "github-installation" }, action: "github.asset.read", target: { repositories: [...FOUNDEROPS_GITHUB_REPOSITORIES], assetUrl: target } }); }
        catch (error) { return { kind: "acquisition-failed" as const, message: error instanceof Error ? error.message : "GitHub-Verbindung konnte nicht geprüft werden." }; }
        try { return { kind: "response" as const, response: await permission.github.asset(target) }; }
        catch { return { kind: "request-failed" as const }; }
      });
    },
    async readNotification() {
      if (action !== "notification.status.write" || !Number.isInteger(Number(target)) || Number(target) <= 0) return denied();
      const result = await service.from("notification_events").select("id,recipient_profile_id,status,seen_at,dismissed_at").eq("id", Number(target)).single();
      if (result.data) observedNotification = structuredClone(result.data);
      return result;
    },
    async saveNotificationStatus(operation: NotificationUserAction) {
      const event = observedNotification && structuredClone(observedNotification);
      if (action !== "notification.status.write" || !event || event.id !== Number(target) || !["seen", "dismiss"].includes(operation) || !canManageNotificationEvent(profile, event.recipient_profile_id)) return { error: { code: "42501", message: "Keine Berechtigung für diese Notification." } };
      if (event.status !== "pending" || operation === "seen" && event.seen_at) return { error: null, status: event.status };
      const now = new Date().toISOString();
      const update = {
        ...(!event.seen_at ? { seen_at: now } : {}),
        ...(operation === "dismiss" ? { status: "dismissed", dismissed_at: event.dismissed_at || now } : {}),
      };
      const pending = service.from("notification_events").update(update).eq("id", Number(target)).eq("status", "pending");
      const owned = event.recipient_profile_id === null
        ? pending.is("recipient_profile_id", null)
        : pending.eq("recipient_profile_id", event.recipient_profile_id);
      const result = await (event.seen_at ? owned : owned.is("seen_at", null)).select("status").maybeSingle();
      return { error: result.error, status: result.data?.status };
    },
    async loadMetadata(url: string) {
      if (action !== "tools.metadata") throw new Error("Keine Berechtigung für diese Aktion.");
      return loadFmdToolMetadata(url, { current: context.current, assertCurrent: context.assertCurrent });
    },
    async readTool() {
      if (action !== "tools.update") return denied();
      const result = await service.from("fmd_tools").select("id,name,category,kind,description,url,owner,status,is_curated,preview_image_url,preview_image_source,sort_order,updated_at").eq("id", target).single<DbFmdTool>();
      if (result.data) observedTool = structuredClone(result.data);
      return result;
    },
    async saveTool(supplied: ToolValues, suppliedMetadata: ResourceAuditMetadata, expectedUpdatedAt?: string) {
      const fields = ["name", "category", "kind", "description", "url", "owner", "status", "is_curated", "preview_image_url", "preview_image_source"] as const;
      const values = structuredClone(Object.fromEntries(fields.map(field => [field, supplied[field]]))) as ToolValues;
      const metadata = { request_ip: suppliedMetadata.request_ip || null, user_agent: suppliedMetadata.user_agent || null };
      if ((action !== "tools.create" && action !== "tools.update") || (action === "tools.update" && !observedTool)) return { ok: false as const, status: 403, error: "Keine Berechtigung für diese Aktion." };
      const operation = action === "tools.create" ? "create" : "update";
      const select = "id,name,category,kind,description,url,owner,status,is_curated,preview_image_url,preview_image_source,sort_order,updated_at";
      return persistTool(values, operation, {
        countCurated: () => {
          const query = service.from("fmd_tools").select("id", { count: "exact", head: true }).eq("is_curated", true).not("url", "is", null);
          return operation === "update" ? query.neq("id", target) : query;
        },
        maximumOrder: () => service.from("fmd_tools").select("sort_order").order("sort_order", { ascending: false }).limit(1).maybeSingle(),
        async save(row) {
          if (operation === "create") return service.from("fmd_tools").insert(row).select(select).single<DbFmdTool>();
          let query = service.from("fmd_tools").update(row).eq("id", target);
          if (expectedUpdatedAt !== undefined) query = query.eq("updated_at", expectedUpdatedAt);
          const result = await query.select(select).maybeSingle<DbFmdTool>();
          if (!result.error && !result.data && expectedUpdatedAt !== undefined) return { data: null, error: { code: "tool_version_conflict", message: "Der Link wurde zwischenzeitlich geändert. Bitte den aktuellen Aktuellen Stand prüfen." } };
          return result;
        },
        audit: (row, saved) => followup.from("audit_log").insert({ actor_profile_id: profile?.id || null, action: operation === "create" ? "fmd_tool.create" : "fmd_tool.update",
          entity_type: "fmd_tool", entity_id: saved.id, ...(operation === "update" ? { before_data: observedTool } : {}), after_data: row, ...metadata }),
      });
    },
    async readEvent() {
      if (action !== "events.update" || !Number.isFinite(Number(target))) return denied();
      const result = await service.from("founder_events").select(founderEventSelect).eq("id", Number(target)).single<DbFounderEvent>();
      if (result.data) observedEvent = structuredClone(result.data);
      return result;
    },
    async saveEvent(supplied: EventWrite, suppliedMetadata: ResourceAuditMetadata, expectedUpdatedAt?: string) {
      const row = structuredClone(Object.fromEntries(eventFields.map(field => [field, supplied[field]]))) as EventWrite;
      const metadata = { request_ip: suppliedMetadata.request_ip || null, user_agent: suppliedMetadata.user_agent || null };
      if ((action !== "events.create" && action !== "events.update") || !profile || (action === "events.update" && !observedEvent)) return denied();
      const validation = validateFounderEventRow(row);
      if (validation) return { data: null, error: null, participantError: validation.message, validationStatus: validation.status };
      const participantError = await assertFounderEventParticipantsExist(service, row.participant_profile_ids || []);
      if (participantError) return { data: null, error: null, participantError };
      const write = correction ? userData : service;
      if (!write) return { data: null, error: { code: "42501", message: "Anmeldung erforderlich." } };
      // User-bound administrator writes keep the distinct table permit, rather than replacing the effect with an RPC.
      if (correction) {
        try { await context.current(); context.assertCurrent(); }
        catch { return denied(); }
      }
      const values = action === "events.create" ? { ...row, created_by: profile.id } : row;
      let result;
      if (action === "events.create") result = await write.from("founder_events").insert(values).select(founderEventSelect).single<DbFounderEvent>();
      else {
        let query = write.from("founder_events").update(values).eq("id", Number(target));
        if (expectedUpdatedAt !== undefined) query = query.eq("updated_at", expectedUpdatedAt);
        result = await query.select(founderEventSelect).maybeSingle<DbFounderEvent>();
        if (!result.error && !result.data) return { data: null, error: { code: "event_version_conflict", message: "Event wurde zwischenzeitlich geändert. Bitte den aktuellen Stand prüfen." } };
      }
      if (!result.error && result.data) {
        try {
          const audit = await followup.from("audit_log").insert({ actor_profile_id: profile.id, action: action === "events.create" ? "founder_event.create" : "founder_event.update",
            entity_type: "founder_event", entity_id: String(result.data.id), ...(action === "events.update" ? { before_data: observedEvent } : {}), after_data: values, ...metadata });
          if (audit.error) return { ...result, auditUnconfirmed: true };
        } catch { return { ...result, auditUnconfirmed: true }; }
      }
      return result;
    },
  } };
}
