"use client";

import Image from "next/image";
import type { GitHubUserConnectionState } from "@/features/planning/model/github-app-connection";

export function GitHubSyncTrigger({
  menuItem = false,
  count,
  failedCount,
  installationAvailable,
  localMode = false,
  connectionState,
  open,
  onOpen,
}: {
  menuItem?: boolean;
  count: number;
  failedCount: number;
  installationAvailable: boolean;
  localMode?: boolean;
  connectionState: GitHubUserConnectionState;
  open: boolean;
  onOpen: () => void;
}) {
  const isNeutral = !localMode && (connectionState === "checking" || connectionState === "unknown");
  const connectionNeedsAction = connectionState === "missing" || connectionState === "reconnect_required";
  const statusDotClass = isNeutral
    ? "bg-slate-300"
    : !installationAvailable
      ? "bg-red-500"
      : connectionNeedsAction
      ? "bg-amber-500"
      : connectionState === "connected"
        ? "bg-emerald-500"
        : "bg-slate-300";
  const badgeClass = failedCount > 0
    ? "border-red-200 bg-red-50 text-red-700"
    : "border-amber-200 bg-amber-50 text-amber-700";
  const statusText = localMode && !installationAvailable
    ? "GitHub App lokal nicht verfügbar"
    : connectionState === "unknown"
    ? "Verbindungsstatus nicht verfügbar"
    : isNeutral
    ? "Verbindung wird geprüft"
    : !installationAvailable
      ? "GitHub App nicht verfügbar"
      : connectionState === "connected"
      ? "vollständig verbunden"
      : connectionNeedsAction
        ? "Verbindung unvollständig"
        : "Verbindung wird geprüft";

  return (
    <button
      type="button"
      role={menuItem ? "menuitem" : undefined}
      aria-haspopup="dialog"
      data-tour-id="github-sync-trigger"
      onClick={onOpen}
      aria-expanded={open}
      aria-label={`GitHub öffnen, ${count} ${count === 1 ? "Aktion" : "Aktionen"}, ${statusText}`}
      title="GitHub"
      className={menuItem ? "relative flex min-h-11 w-full items-center gap-3 rounded-md px-3 text-left text-sm font-semibold text-slate-700 hover:bg-slate-50 focus-visible:ring-2 focus-visible:ring-blue-500" : "relative grid h-9 w-9 shrink-0 place-items-center rounded-md border border-slate-200 bg-white text-slate-950 transition hover:border-slate-300 hover:bg-slate-50 focus:outline-none focus:ring-2 focus:ring-blue-500 focus:ring-offset-2 [@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:w-11"}
    >
      <Image src="/github-mark.svg" width={19} height={19} alt="" aria-hidden="true" />
      {menuItem ? <span>GitHub</span> : null}
      <span className={`${menuItem ? "ml-auto" : "absolute bottom-0.5 right-0.5"} size-2.5 rounded-full border-2 border-white ${statusDotClass}`} aria-hidden="true" />
      {count > 0 && (
        <span className={`${menuItem ? "text-center" : "absolute -right-2 -top-2"} min-w-5 rounded-full border px-1.5 py-0.5 text-[10px] font-bold leading-none shadow-sm ${badgeClass}`} aria-hidden="true">
          {count > 99 ? "99+" : count}
        </span>
      )}
    </button>
  );
}
