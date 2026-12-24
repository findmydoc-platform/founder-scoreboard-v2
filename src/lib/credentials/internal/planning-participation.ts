import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { AuthenticatedProfile } from "../../types";
import type { PlanningCredentialInput } from "../types";
import { ACTIVE_TASKS_TABLE } from "../../planning-read-model";
import { rolePermitsAction } from "./session-policy";

type Context = { action: PlanningCredentialInput["action"]; targetId: string; profile: AuthenticatedProfile | null; service: SupabaseClient;
  current(): Promise<{ code?: string; message: string } | null> };
const denied = () => ({ data: null, error: { code: "42501", message: "Keine Berechtigung für diese Aktion." } });
export function planningParticipationOperations({ action, targetId, profile, service, current }: Context) {
  const lead = profile ? rolePermitsAction("operations.lead", profile.platformRole) : false;
  return {
    async readFocusTask() {
      if (action !== "planning.focus.write" || !targetId || await current()) return denied();
      return await service.from(ACTIVE_TASKS_TABLE).select("id,assignee,owner").eq("id", targetId).single();
    },
    async readFocusEntries(profileId: string, date: string) {
      if (action !== "planning.focus.write" || !profile || (!lead && profileId !== profile.id) || await current()) return denied();
      return await service.from("task_focus_items").select("id,task_id").eq("profile_id", profileId).eq("focus_date", date);
    },
    async writeFocus(suppliedValues: { profileId: string; focusDate: string; position: number; nextStep: string; status: string }) {
      const values = structuredClone(suppliedValues);
      if (action !== "planning.focus.write" || !targetId || !profile || (!lead && values.profileId !== profile.id) || await current()) return denied();
      const task = await service.from(ACTIVE_TASKS_TABLE).select("id,assignee,owner").eq("id", targetId).single();
      if (task.error || !task.data) return { data: null, error: task.error || { code: "P0002", message: "Aufgabe wurde nicht gefunden." } };
      if (!lead && (task.data.assignee || task.data.owner) !== profile.id) return denied();
      const entries = await service.from("task_focus_items").select("id,task_id").eq("profile_id", values.profileId).eq("focus_date", values.focusDate);
      if (entries.error) return { data: null, error: entries.error };
      if (!entries.data?.some(row => row.task_id === targetId) && (entries.data || []).length >= 3) return { data: null, error: { code: "23514", message: "Heute-Fokus ist auf drei Aufgaben begrenzt." } };
      return await service.from("task_focus_items").upsert({ profile_id: values.profileId, task_id: targetId, focus_date: values.focusDate,
        position: values.position, next_step: values.nextStep, status: values.status, updated_at: new Date().toISOString() }, { onConflict: "profile_id,task_id,focus_date" })
        .select("id,profile_id,task_id,focus_date,position,next_step,status,created_at,updated_at").single();
    },
    async readFocusEntry() {
      if (action !== "planning.focus.delete" || !targetId || await current()) return denied();
      return await service.from("task_focus_items").select("id,task_id,profile_id").eq("id", Number(targetId)).single();
    },
    async deleteFocus() {
      if (action !== "planning.focus.delete" || !targetId || !profile || await current()) return denied();
      const entry = await service.from("task_focus_items").select("id,task_id,profile_id").eq("id", Number(targetId)).single();
      if (entry.error || !entry.data) return { data: null, error: entry.error || { code: "P0002", message: "Fokus-Eintrag nicht gefunden." } };
      if (!lead && entry.data.profile_id !== profile.id) return denied();
      return await service.from("task_focus_items").delete().eq("id", Number(targetId));
    },
    async readAttendanceMeeting() {
      if (action !== "planning.attendance.read" || !targetId || await current()) return denied();
      return await service.from("meetings").select("id,title").eq("id", Number(targetId)).single();
    },
    async readAttendance(profileId: string) {
      if (action !== "planning.attendance.read" || !targetId || !profile || (!lead && profileId !== profile.id) || await current()) return denied();
      return await service.from("meeting_attendance").select("id,meeting_id,profile_id,status,absence_reason,reason_accepted,written_update,points,created_at,updated_at").eq("meeting_id", Number(targetId)).eq("profile_id", profileId).maybeSingle();
    },
  };
}
