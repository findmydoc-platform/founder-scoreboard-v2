"use client";

import type { InitiativeApprovalOperation } from "../model/internal/initiative-approval-operations";
import { UiButton, UiNotice } from "@/shared/atoms/ui-primitives";

export function InitiativeApprovalOperationNotice({ operation, onCheck }: {
  operation: InitiativeApprovalOperation;
  onCheck(id: string): void;
}) {
  if (operation.phase === "confirmed") return null;
  const { task, action, note } = operation.submitted;
  const unknown = operation.phase === "unconfirmed";
  const phase = {
    saving: "wird gespeichert",
    unconfirmed: "Ergebnis unklar",
    conflict: "Stand wurde geändert",
    blocked: "noch nicht gesendet",
    rejected: "nicht gespeichert",
  }[operation.phase];

  return (
    <UiNotice role="status" tone={unknown || operation.phase === "saving" ? "info" : "warning"} className="my-4 min-w-0 [overflow-wrap:anywhere]">
      <h2 className="font-semibold">Freigabe der Initiative {phase}</h2>
      {unknown
        ? <p className="mt-2">Ob die Entscheidung gespeichert wurde, ist noch unklar. Deine Eingaben bleiben erhalten. Prüfen lädt nur die aktuellen Daten.</p>
        : operation.error && <p className="mt-2">{operation.error}</p>}
      <details className="mt-2">
        <summary className="cursor-pointer py-3 font-semibold">Eingaben anzeigen</summary>
        <p className="font-medium">{task.title}</p>
        <dl className="mt-2 space-y-2 whitespace-pre-wrap">
          <dt className="font-semibold">Entscheidung</dt>
          <dd>{action === "approve" ? "Freigeben" : "Zur Überarbeitung"}</dd>
          {note && <><dt className="font-semibold">Begründung</dt><dd>{note}</dd></>}
        </dl>
      </details>
      {operation.serverTask && <dl className="mt-3 space-y-1">
        <dt className="font-semibold">Aktueller Stand</dt>
        <dd>{operation.serverTask.title}</dd>
        <dd>Status {operation.serverTask.status}</dd>
      </dl>}
      {operation.readStatus === "current" && <p className="mt-2">{unknown
        ? "Ob die Änderung vollständig gespeichert wurde, bleibt unklar."
        : "Vergleiche die Angaben vor dem erneuten Senden."}</p>}
      {operation.readStatus === "unavailable" && <p className="mt-2">Die aktuellen Daten konnten nicht geladen werden. Deine Eingaben bleiben erhalten.</p>}
      {["unconfirmed", "conflict", "blocked"].includes(operation.phase) &&
        <UiButton size="lg" className="mt-3" disabled={operation.checking} onClick={() => onCheck(operation.id)}>
          {operation.checking ? "Stand wird geprüft …" : "Aktuellen Stand prüfen"}
        </UiButton>}
    </UiNotice>
  );
}
