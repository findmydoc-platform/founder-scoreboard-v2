"use client";

import { useRef, useState } from "react";
import type { FounderEventDraft, EventResult } from "../model/event-state";
import type { PlanningCommandContext } from "@/features/planning/hooks/planning-command-context";
import type { FounderEvent } from "@/lib/types";

export function useFounderEventCommands({ planningState, setSaveError }: Pick<PlanningCommandContext, "planningState" | "setSaveError">) {
  const [eventMessage, setEventMessage] = useState("");
  const latestSubmission = useRef("");
  function finish(result: EventResult, title: string, submissionId: string) {
    if (result.phase !== "saved") {
      const error = result.error || "Ob das Event gespeichert wurde, ist noch unklar. Deine Eingaben bleiben erhalten. Prüfe den aktuellen Stand.";
      setSaveError(latestSubmission.current === submissionId || result.phase === "session-ended" ? error : `„${title}“ – ${error}`);
      throw new Error(error);
    }
    if (latestSubmission.current === submissionId) setEventMessage(result.warning || `Event gespeichert: ${title}`);
  }
  return {
    eventMessage,
    async createFounderEvent(draft: FounderEventDraft, submissionId: string) {
      latestSubmission.current = submissionId;
      setSaveError(""); setEventMessage("");
      finish(await planningState.createEvent(submissionId, draft), draft.title, submissionId);
    },
    async updateFounderEvent(event: FounderEvent, draft: FounderEventDraft, submissionId: string) {
      latestSubmission.current = submissionId;
      setSaveError(""); setEventMessage("");
      finish(await planningState.updateEvent(submissionId, event, draft), draft.title, submissionId);
    },
  };
}
