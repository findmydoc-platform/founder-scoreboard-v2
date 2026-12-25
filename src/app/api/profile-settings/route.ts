import { NextResponse, type NextRequest } from "next/server";
import { auditRequestMetadata, cleanOptionalText } from "@/lib/api-input";
import { authorizeCredentialAction } from "@/lib/credentials";
import type { AccountSettingsExpected } from "@/lib/credentials/account-types";
import { mapNotificationPreference, mapProfile, mapProfileUiPreference } from "@/lib/planning-row-mappers";
import type { DbNotificationPreference, DbProfile, DbProfileUiPreference } from "@/lib/planning-row-types";
import { googleChatDigestEventTypes } from "@/lib/notification-policy";
import { apiError, authzError } from "@/lib/api-response";
import { rootWorkspaceFromPreference } from "@/features/planning/model/workspace-preferences";
import { buildProfileColorPatch, mapProfileColorTransactionError } from "@/features/profile/model/profile-color-api";
import type { PlanningFilterPreferences } from "@/lib/types";
import { normalizePlanningFilters } from "@/features/planning/model/planning-board-query";

type UiPreferencesPayload = Partial<{
  defaultWorkspace: string;
  planningFilters: Partial<PlanningFilterPreferences> & { owner?: unknown; packageId?: unknown };
}>;

type ProfileSettingsPayload = Partial<{
  focus: string;
  color: string;
  profileColorDuplicateMode: boolean;
  notificationsEnabled: boolean;
  notificationEvents: Record<string, boolean>;
  uiPreferences: UiPreferencesPayload;
  expected: AccountSettingsExpected;
}>;

type ProfileSettingsTransactionResult = {
  profile?: DbProfile;
  ui_preference?: DbProfileUiPreference | null;
  notification_preferences?: DbNotificationPreference[];
};

const allowedSelfServiceFields = new Set([
  "focus", "color", "profileColorDuplicateMode", "notificationsEnabled", "notificationEvents", "uiPreferences", "expected",
]);
const allowedEventTypes = new Set<string>(googleChatDigestEventTypes);
function cleanBoolean(value: unknown) {
  return typeof value === "boolean" ? value : undefined;
}

function cleanFilters(value: unknown): PlanningFilterPreferences {
  if (!value || typeof value !== "object") return normalizePlanningFilters(null);
  const candidate = value as Partial<Record<keyof PlanningFilterPreferences, unknown>> & {
    owner?: unknown;
    packageId?: unknown;
  };
  return normalizePlanningFilters({
    query: typeof candidate.query === "string" ? candidate.query.slice(0, 120) : undefined,
    assignee: typeof candidate.assignee === "string"
      ? candidate.assignee.slice(0, 120)
      : typeof candidate.owner === "string"
        ? candidate.owner.slice(0, 120)
        : undefined,
    status: typeof candidate.status === "string" ? candidate.status.slice(0, 80) : undefined,
    priority: typeof candidate.priority === "string" ? candidate.priority.slice(0, 20) : undefined,
    initiativeId: typeof candidate.initiativeId === "string"
      ? candidate.initiativeId.slice(0, 160)
      : typeof candidate.packageId === "string"
        ? candidate.packageId.slice(0, 160)
        : undefined,
    quick: Array.isArray(candidate.quick)
      ? candidate.quick.filter((item): item is string => typeof item === "string").map((item) => item.slice(0, 80)).slice(0, 12)
      : typeof candidate.quick === "string" && candidate.quick
        ? [candidate.quick.slice(0, 80)]
      : undefined,
    workstream: typeof candidate.workstream === "string" ? candidate.workstream.slice(0, 160) : undefined,
    risk: typeof candidate.risk === "string" ? candidate.risk.slice(0, 80) : undefined,
    targetFrom: typeof candidate.targetFrom === "string" ? candidate.targetFrom.slice(0, 10) : undefined,
    targetTo: typeof candidate.targetTo === "string" ? candidate.targetTo.slice(0, 10) : undefined,
  });
}

function cleanDefaultWorkspace(value: unknown) {
  return rootWorkspaceFromPreference(typeof value === "string" ? value : null);
}

export async function PATCH(request: NextRequest) {
  const permission = await authorizeCredentialAction({ credential: { kind: "session-request", request }, action: "account.settings.update" });
  if (!permission.ok) return authzError(permission);
  const payload = await request.json().catch(() => null) as ProfileSettingsPayload | null;
  const profileId = permission.profile?.id || "";
  if (!profileId) return apiError("Profil konnte nicht bestimmt werden.", 403);

  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return apiError("Profileinstellungen sind ungültig.", 400);
  if (Object.keys(payload).some((key) => !allowedSelfServiceFields.has(key))) return apiError("Feld ist nicht im Profil-Self-Service erlaubt.", 400);

  const profileUpdate: Record<string, string | boolean | null> = {};
  if (payload.focus !== undefined) profileUpdate.focus = cleanOptionalText(payload.focus, 240) || null;
  const colorPatch = buildProfileColorPatch({
    color: payload.color,
    profileColorDuplicateMode: payload.profileColorDuplicateMode,
  });
  if (!colorPatch.ok) return apiError(colorPatch.error, colorPatch.status);
  Object.assign(profileUpdate, colorPatch.patch);
  if (payload.notificationsEnabled !== undefined) {
    const value = cleanBoolean(payload.notificationsEnabled);
    if (value === undefined) return apiError("Benachrichtigungsstatus ist ungültig.", 400);
    profileUpdate.notifications_enabled = value;
  }
  let uiPreferenceUpdate: Record<string, unknown> | null = null;
  if (payload.uiPreferences !== undefined) {
    if (!payload.uiPreferences || typeof payload.uiPreferences !== "object" || Array.isArray(payload.uiPreferences)) {
      return apiError("UI-Einstellungen sind ungültig.", 400);
    }
    const previous = payload.expected?.ui;
    if (previous === undefined) return apiError("Der bisherige Stand der Planungseinstellungen fehlt.", 400);
    if (previous && previous.expanded_item_ids !== null && (!Array.isArray(previous.expanded_item_ids) || previous.expanded_item_ids.some(id => typeof id !== "string"))) {
      return apiError("Der bisherige Stand der Planungseinstellungen ist ungültig.", 400);
    }
    const uiPayload = payload.uiPreferences;
    const defaultWorkspace = cleanDefaultWorkspace(uiPayload.defaultWorkspace);
    uiPreferenceUpdate = {
      default_workspace: defaultWorkspace,
      default_task_view: "board",
      planning_filters: cleanFilters(uiPayload.planningFilters),
      expanded_item_ids: previous?.expanded_item_ids ?? [],
    };
  }

  const notificationEvents: Record<string, boolean> = {};
  if (payload.notificationEvents !== undefined) {
    if (!payload.notificationEvents || typeof payload.notificationEvents !== "object") {
      return apiError("Benachrichtigungseinstellungen sind ungültig.", 400);
    }
    for (const [eventType, enabled] of Object.entries(payload.notificationEvents)) {
      if (!allowedEventTypes.has(eventType)) return apiError("Unbekannter Benachrichtigungstyp.", 400);
      if (typeof enabled !== "boolean") return apiError("Benachrichtigungsstatus ist erforderlich.", 400);
      notificationEvents[eventType] = enabled;
    }
  }

  const metadata = auditRequestMetadata(request);
  const { data: transactionData, error: transactionError } = await permission.account.updateSettings({ profilePatch: profileUpdate, uiPreferences: uiPreferenceUpdate, notificationEvents, metadata, expected: payload.expected });

  if (transactionError) {
    if (transactionError.code === "P0004") return NextResponse.json({ error: "Profileinstellungen wurden zwischenzeitlich geändert.", code: "profile_revision_conflict" }, { status: 409 });
    const colorError = mapProfileColorTransactionError(transactionError);
    if (colorError) return NextResponse.json({ error: colorError.error, code: "profile_color_conflict" }, { status: colorError.status });
    if (transactionError.code === "P0002") return apiError("Profil wurde nicht gefunden.", 404);
    if (transactionError.code === "22023" || transactionError.code === "23514") {
      return apiError("Profileinstellungen sind ungültig.", 400);
    }
    return apiError(transactionError.message, transactionError.code === "42P01" ? 503 : 500);
  }

  const result = transactionData as ProfileSettingsTransactionResult | null;
  if (!result?.profile) return apiError("Profil konnte nicht gespeichert werden.", 500);

  const profile = mapProfile(result.profile);
  const uiPreference = result.ui_preference ? mapProfileUiPreference(result.ui_preference) : undefined;
  const savedPreferences = (result.notification_preferences || []).filter(row => allowedEventTypes.has(row.event_type)).map(mapNotificationPreference);

  return NextResponse.json({
    profile,
    uiPreference,
    notificationPreferences: savedPreferences,
  });
}
