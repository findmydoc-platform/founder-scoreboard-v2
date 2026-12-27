import "server-only";
import { buildNotificationDigest } from "@/features/notifications/model/notification-digest";
import { ACTIVE_TASKS_TABLE } from "../../planning-read-model";
import type { NotificationDigestInput } from "../notification-delivery-types";
import { authorizeDeliveryAdmission, deliveryStore, DeliveryAdmissionDenied } from "./delivery-admission";
import { deliveryLimit } from "./notification-delivery";

type DigestCounts = {
  checked: number;
  considered: number;
  created: number;
  skippedDedupe: number;
  candidates: { type: string; entityType: string; entityId: string; title: string; dedupeKey: string }[];
};

export async function authorizeNotificationDigest(input: NotificationDigestInput) {
  const limit = deliveryLimit(input.limit);
  const dryRun = input.dryRun === true;
  const admission = await authorizeDeliveryAdmission(input.credential.request, "notifications.digest.generate");
  if (!admission.ok) return admission;

  const data = deliveryStore(admission);
  let started = false;
  const digest = Object.freeze({
    async generate() {
      if (started) throw new DeliveryAdmissionDenied({ ok: false, status: 403, error: "Dieser Auftrag wurde bereits ausgeführt." });
      started = true;
      const now = new Date();
      const [tasks, blockers, events] = await Promise.all([
        data.from(ACTIVE_TASKS_TABLE)
          .select("id,title,description,status,priority,assignee,owner,fixed_date,task_type,approval_status,proposed_by,approval_revision")
          .order("updated_at", { ascending: false }).order("id").limit(200),
        data.from("task_blockers")
          .select("id,task_id,profile_id,reason,impact,status")
          .eq("status", "open").order("created_at", { ascending: false }).order("id").limit(100),
        data.from("founder_events")
          .select("id,title,starts_at,location,description,reminder_days_before,reminder_generated_at,reminder_revision,status")
          .eq("status", "planned").is("reminder_generated_at", null).order("starts_at").order("id").limit(100),
      ]);
      if (tasks.error || blockers.error || events.error) {
        (await admission.reassert())();
        throw new Error("Erinnerungen konnten nicht geladen werden.");
      }
      const { dateKey, entries } = buildNotificationDigest(tasks.data, blockers.data, events.data, now);
      const { data: counts, error } = await data.rpc("generate_notification_digest", {
        p_entries: entries, p_limit: limit, p_dry_run: dryRun,
      }).returns<DigestCounts>();
      if (error || !counts) {
        (await admission.reassert())();
        throw new Error("Erinnerungen konnten nicht erstellt werden.");
      }
      return { dryRun, dateKey, ...counts };
    },
  });
  return { ok: true as const, digest };
}
