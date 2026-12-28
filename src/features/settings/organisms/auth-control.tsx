"use client";

import { SiGithub, SiGoogle } from "@icons-pack/react-simple-icons";
import type { ServerSessionView } from "@/lib/credentials/session-types";
import type { User } from "@supabase/supabase-js";
type DisplayUser = ServerSessionView["user"] | User;
import { Check, Settings, ShieldCheck } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { AdministratorAccessSnapshot } from "@/features/administrator-access/model/administrator-access";
import { AdministratorCountdown } from "@/features/administrator-access/molecules/administrator-countdown";
import { UiButton } from "@/shared/atoms/ui-primitives";

export type TestProfileMenuOption = {
  id: string;
  initials: string;
  label: string;
};

type WorkspaceAccount = {
  userId: string;
  linked: boolean | null;
  workspaceEmail?: string;
  workspaceAvatarUrl?: string;
};

function accountAddress(mode: string | null, user: DisplayUser | null, account: WorkspaceAccount | null) {
  if (mode === "legacy") return user?.email || "GitHub angemeldet";
  if (!account) return "Workspace-Adresse wird geprüft";
  if (account.linked === false) return "Google nicht verbunden";
  return account.workspaceEmail || "Adresse nicht verfügbar";
}

function getUserMetadataString(user: DisplayUser | null, key: string) {
  const value = user && "user_metadata" in user ? user.user_metadata?.[key] : undefined;
  return typeof value === "string" ? value : "";
}

export function AuthControl({
  user,
  busy,
  onSignIn,
  onSignOut,
  onOpenProfile,
  administratorAccess,
  administratorAccessBusy = false,
  administratorRemainingSeconds = 0,
  canOpenAdministration = false,
  onActivateAdministrator,
  onEndAdministrator,
  onOpenAdministration,
  testProfileOptions = [],
  activeTestProfileId = "",
  onTestProfileChange,
  variant = "header",
}: {
  user: DisplayUser | null;
  busy: boolean;
  onSignIn: () => void;
  onSignOut: () => void;
  onOpenProfile?: () => void;
  administratorAccess?: AdministratorAccessSnapshot;
  administratorAccessBusy?: boolean;
  administratorRemainingSeconds?: number;
  canOpenAdministration?: boolean;
  onActivateAdministrator?: () => void;
  onEndAdministrator?: () => void;
  onOpenAdministration?: () => void;
  testProfileOptions?: TestProfileMenuOption[];
  activeTestProfileId?: string;
  onTestProfileChange?: (profileId: string) => void;
  variant?: "header" | "gate";
}) {
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const returnFocusRef = useRef<HTMLElement | null>(null);
  const [open, setOpen] = useState(false);
  const [loginMode, setLoginMode] = useState<string | null>(null);
  const modeRead = useRef<Promise<string> | null>(null);
  const [workspaceAccountResult, setWorkspaceAccountResult] = useState<WorkspaceAccount | null>(null);
  const userId = user?.id;
  if (workspaceAccountResult && workspaceAccountResult.userId !== userId) setWorkspaceAccountResult(null);
  useEffect(() => {
    let active = true;
    modeRead.current ??= fetch("/api/auth/login-mode", { cache: "no-store" })
      .then(response => response.json()).then(data => data.mode || "unavailable").catch(() => "unavailable");
    void modeRead.current.then(mode => { if (active) setLoginMode(mode); });
    return () => { active = false; };
  }, []);
  useEffect(() => {
    if (!userId || !loginMode || loginMode === "legacy") return;
    const controller = new AbortController();
    const { signal } = controller;
    fetch("/api/auth/account-state", { cache: "no-store", signal })
      .then(response => response.ok ? response.json() : null)
      .catch(() => null)
      .then(data => {
        if (!signal.aborted) setWorkspaceAccountResult(data ? { ...data, userId } : { userId, linked: null });
      });
    return () => controller.abort();
  }, [userId, loginMode]);
  const loginReady = loginMode === "legacy" || loginMode === "linking" || loginMode === "google";
  const googleLogin = loginMode !== "legacy";
  const workspaceAccount = workspaceAccountResult?.userId === user?.id ? workspaceAccountResult : null;
  const address = accountAddress(loginMode, user, workspaceAccount);

  const githubLogin = (user && "githubLogin" in user ? user.githubLogin : "") || getUserMetadataString(user, "user_name") || getUserMetadataString(user, "preferred_username");
  const avatarUrl = loginMode === "legacy" ? (user && "avatarUrl" in user ? user.avatarUrl : "") || getUserMetadataString(user, "avatar_url") : workspaceAccount?.linked ? workspaceAccount.workspaceAvatarUrl || "" : "";
  const avatarAlt = loginMode === "legacy" ? "" : "Google-Profilbild";
  const [failedAvatarUrl, setFailedAvatarUrl] = useState("");
  const visibleAvatarUrl = avatarUrl === failedAvatarUrl ? "" : avatarUrl;
  const displayName = (user && "displayName" in user ? user.displayName : "") || getUserMetadataString(user, "full_name") || getUserMetadataString(user, "name") || githubLogin || user?.email || "";
  const activeTestProfile = testProfileOptions.find((profile) => profile.id === activeTestProfileId) || null;

  useEffect(() => {
    if (!open) return;

    const closeOnOutside = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      setOpen(false);
      window.requestAnimationFrame(() => returnFocusRef.current?.focus());
    };
    const focusFrame = window.requestAnimationFrame(() => {
      menuRef.current?.querySelector<HTMLElement>("[data-account-menu-autofocus]")?.focus();
    });

    window.addEventListener("pointerdown", closeOnOutside);
    document.addEventListener("keydown", closeOnEscape, true);
    return () => {
      window.cancelAnimationFrame(focusFrame);
      window.removeEventListener("pointerdown", closeOnOutside);
      document.removeEventListener("keydown", closeOnEscape, true);
    };
  }, [open]);

  useEffect(() => {
    const openAccountMenu = () => {
      returnFocusRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      setOpen(true);
    };
    window.addEventListener("fmd:open-account-menu", openAccountMenu);
    return () => window.removeEventListener("fmd:open-account-menu", openAccountMenu);
  }, []);

  if (!user) {
    return (
      <div className="grid gap-4">
      <button
        type="button"
        onClick={onSignIn}
        disabled={busy || !loginReady}
        className={variant === "gate"
          ? "inline-flex h-12 w-full items-center justify-center gap-3 rounded-[5px] bg-[#1557ff] px-4 text-base font-medium text-white shadow-sm transition hover:bg-[#0d47e5] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1557ff] disabled:cursor-not-allowed disabled:opacity-60"
          : "inline-flex h-9 items-center gap-2 rounded-md border border-slate-200 bg-white px-3 text-sm font-medium text-slate-700 transition hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 disabled:cursor-not-allowed disabled:opacity-60"}
      >
        {googleLogin ? <SiGoogle size={variant === "gate" ? 21 : 17} aria-hidden="true" /> : <SiGithub size={variant === "gate" ? 21 : 17} aria-hidden="true" />}
        {!loginReady ? loginMode === "unavailable" ? "Anmeldung nicht verfügbar" : "Anmeldung wird geprüft..." : busy ? "Anmeldung wird geöffnet..." : googleLogin ? "Mit Google anmelden" : "Mit GitHub anmelden"}
      </button>
      {loginMode === "linking" && <a className="inline-flex min-h-11 items-center text-sm text-blue-700 underline" href="/auth/link-google">Bestehendes Konto mit Google verknüpfen</a>}
      </div>
    );
  }

  if (variant === "gate") {
    return (
      <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
        <div className="flex min-w-0 items-center gap-3">
          {visibleAvatarUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={visibleAvatarUrl} alt={avatarAlt} onError={() => setFailedAvatarUrl(visibleAvatarUrl)} className="h-10 w-10 shrink-0 rounded-full border border-slate-200 bg-white object-cover" />
          ) : (
            <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full border border-slate-200 bg-white text-sm font-semibold text-slate-700">
              {displayName.slice(0, 1).toUpperCase() || "?"}
            </span>
          )}
          <div className="min-w-0 flex-1">
            <div className="truncate text-sm font-semibold text-slate-950">{displayName}</div>
            <div className="truncate text-xs text-slate-500">{address}</div>
          </div>
          <button
            type="button"
            onClick={onSignOut}
            disabled={busy}
            className="h-9 shrink-0 rounded-md border border-slate-200 bg-white px-3 text-sm font-semibold text-slate-700 transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-60"
          >
            Abmelden
          </button>
        </div>
      </div>
    );
  }

  return (
    <div ref={rootRef} className="relative">
      <button
        ref={triggerRef}
        type="button"
        onClick={() => {
          if (open) {
            setOpen(false);
            return;
          }
          returnFocusRef.current = triggerRef.current;
          setOpen(true);
        }}
        aria-label={activeTestProfile
          ? `Account-Menü öffnen. Testprofil ${activeTestProfile.label} aktiv`
          : "Account-Menü öffnen"}
        aria-expanded={open}
        aria-controls="founderops-account-menu"
        data-tour-id="account-menu-trigger"
        className={`grid h-9 w-9 place-items-center rounded-full border bg-white p-0.5 shadow-sm transition focus-visible:outline-none focus-visible:ring-2 [@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:w-11 ${
          activeTestProfile
            ? "border-emerald-400 ring-2 ring-emerald-200 hover:border-emerald-500 focus-visible:ring-emerald-500"
            : "border-slate-200 hover:border-slate-300 hover:bg-slate-50 focus-visible:ring-blue-500"
        }`}
      >
        {activeTestProfile ? (
          <span className="grid h-8 w-8 place-items-center rounded-full bg-emerald-50 text-[10px] font-bold text-emerald-800">
            {activeTestProfile.initials}
          </span>
        ) : visibleAvatarUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={visibleAvatarUrl}
            alt={avatarAlt}
            onError={() => setFailedAvatarUrl(visibleAvatarUrl)}
            className="h-8 w-8 rounded-full bg-slate-100 object-cover"
          />
        ) : (
          <span className="grid h-8 w-8 place-items-center rounded-full bg-slate-100 text-xs font-semibold text-slate-700">
            {displayName.slice(0, 1).toUpperCase() || "?"}
          </span>
        )}
      </button>
      {open && (
        <div
          ref={menuRef}
          id="founderops-account-menu"
          role="dialog"
          aria-label="Account und Testprofil"
          className="fixed right-4 top-14 z-[80] max-h-[calc(100dvh-4.5rem)] w-[min(20rem,calc(100vw-2rem))] overflow-y-auto rounded-lg border border-slate-200 bg-white p-4 text-sm shadow-xl xl:absolute xl:right-0 xl:top-11 xl:max-h-[calc(100dvh-5rem)]"
        >
          <div className="grid gap-4">
            <div className="flex min-w-0 items-center gap-3">
              {visibleAvatarUrl ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={visibleAvatarUrl}
                  alt={avatarAlt}
                  onError={() => setFailedAvatarUrl(visibleAvatarUrl)}
                  className="h-11 w-11 shrink-0 rounded-full border border-slate-200 bg-slate-100 object-cover"
                />
              ) : (
                <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-slate-200 bg-slate-100 text-sm font-semibold text-slate-600">
                  {displayName.slice(0, 1).toUpperCase() || "?"}
                </div>
              )}
              <div className="min-h-18 min-w-0">
                <div className="text-xs font-semibold uppercase tracking-wide text-slate-500">FounderOps-Konto</div>
                <div className="mt-1 truncate font-semibold text-slate-950">{displayName}</div>
                {workspaceAccount?.linked && <div className="truncate text-xs text-emerald-700">Google verbunden</div>}
                <div className="truncate text-xs text-slate-500">{address}</div>
              </div>
            </div>
            {testProfileOptions.length > 0 && onTestProfileChange ? (
              <div className="grid gap-2 border-y border-slate-100 py-3">
                <div className="px-1 text-xs font-semibold uppercase tracking-wide text-slate-500">Testprofil wechseln</div>
                <div className="grid gap-1" role="listbox" aria-label="Lokales Testprofil">
                  <button
                    type="button"
                    data-account-menu-autofocus
                    role="option"
                    aria-selected={!activeTestProfileId}
                    onClick={() => {
                      onTestProfileChange("");
                      setOpen(false);
                      window.requestAnimationFrame(() => returnFocusRef.current?.focus());
                    }}
                    className={`flex min-h-11 items-center gap-3 rounded-md px-2.5 text-left transition ${
                      !activeTestProfileId ? "bg-blue-50 text-blue-800" : "text-slate-700 hover:bg-slate-50"
                    }`}
                  >
                    <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-slate-100 text-xs font-semibold text-slate-700">EA</span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-semibold">Eigene Ansicht</span>
                      <span className="block truncate text-xs text-slate-500">Mit deinem eigenen Konto</span>
                    </span>
                    {!activeTestProfileId ? <Check size={16} className="shrink-0 text-blue-700" aria-hidden="true" /> : null}
                  </button>
                  {testProfileOptions.map((profile) => {
                    const active = profile.id === activeTestProfileId;
                    return (
                      <button
                        key={profile.id}
                        type="button"
                        role="option"
                        aria-selected={active}
                        onClick={() => {
                          onTestProfileChange(profile.id);
                          setOpen(false);
                          window.requestAnimationFrame(() => returnFocusRef.current?.focus());
                        }}
                        className={`flex min-h-11 items-center gap-3 rounded-md px-2.5 text-left transition ${
                          active ? "bg-emerald-50 text-emerald-900" : "text-slate-700 hover:bg-slate-50"
                        }`}
                      >
                        <span className={`grid h-8 w-8 shrink-0 place-items-center rounded-full text-[10px] font-bold ${
                          active ? "bg-white text-emerald-800 ring-1 ring-emerald-300" : "bg-slate-100 text-slate-700"
                        }`}>
                          {profile.initials}
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="block truncate font-semibold">{profile.label}</span>
                          <span className="block truncate text-xs text-slate-500">Lokales Testprofil</span>
                        </span>
                        {active ? <Check size={16} className="shrink-0 text-emerald-700" aria-hidden="true" /> : null}
                      </button>
                    );
                  })}
                </div>
              </div>
            ) : null}
            {(administratorAccess?.eligible || canOpenAdministration) ? (
              <div className="grid gap-2 border-y border-slate-100 py-3">
                <div className="px-1 text-xs font-semibold uppercase tracking-wide text-slate-500">Administration</div>
                {administratorAccess?.active ? (
                  <>
                    <AdministratorCountdown remainingSeconds={administratorRemainingSeconds} className="text-red-950 [&_svg]:text-red-600" />
                    <div className="grid grid-cols-2 gap-2">
                      <UiButton variant="blue" disabled={administratorAccessBusy} onClick={() => { setOpen(false); onOpenAdministration?.(); }}>
                        <ShieldCheck size={16} aria-hidden="true" />Öffnen
                      </UiButton>
                      <UiButton variant="red" disabled={administratorAccessBusy} onClick={() => { setOpen(false); onEndAdministrator?.(); }}>
                        Adminzugang beenden
                      </UiButton>
                    </div>
                  </>
                ) : (
                  <>
                    {administratorAccess?.eligible && (
                      <UiButton variant="primary" size="lg" disabled={administratorAccessBusy} onClick={() => { setOpen(false); onActivateAdministrator?.(); }} data-tour-id="activate-administrator-access">
                        <ShieldCheck size={16} aria-hidden="true" />Adminzugang für 60 Minuten aktivieren
                      </UiButton>
                    )}
                    {canOpenAdministration && (
                      <UiButton disabled={administratorAccessBusy} onClick={() => { setOpen(false); onOpenAdministration?.(); }}>
                        Personen & Zugänge öffnen
                      </UiButton>
                    )}
                  </>
                )}
              </div>
            ) : null}
            <button
              type="button"
              data-account-menu-autofocus={testProfileOptions.length > 0 ? undefined : true}
              onClick={() => {
                setOpen(false);
                onOpenProfile?.();
              }}
              data-tour-id="profile-menu-link"
              className="inline-flex h-9 items-center gap-2 rounded-md border border-slate-200 bg-white px-3 text-sm font-semibold text-slate-700 transition hover:bg-slate-50"
            >
              <Settings size={16} />
              Mein Profil
            </button>
            <button
              type="button"
              onClick={onSignOut}
              disabled={busy}
              className="h-9 rounded-md bg-slate-900 px-3 text-sm font-semibold text-white disabled:opacity-60"
            >
              Abmelden
            </button>
            {loginMode === "linking" && workspaceAccount?.linked === false && <a className="min-h-11 rounded border border-blue-200 p-3 text-blue-800" href="/auth/link-google">Google-Konto verknüpfen</a>}
          </div>
        </div>
      )}
    </div>
  );
}
