"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import {
  inactiveAdministratorAccess,
  sessionAuthority,
  type AdministratorAccessSnapshot,
} from "@/features/administrator-access/model/administrator-access";
import {
  createAdministratorAccessSynchronizer,
  type AdministratorAccessReadToken,
} from "@/features/administrator-access/model/administrator-access-synchronizer";
import { createBrowserApiClient, type BrowserApiClient } from "@/lib/browser-api-client";
import type { PlatformRole } from "@/lib/types";

const channelName = "founderops-administrator-access";
const revalidationIntervalMs = 15_000;

type AccessResponse = {
  administratorAccess?: AdministratorAccessSnapshot;
  error?: string;
  code?: string;
};

function normalizedSnapshot(snapshot: AdministratorAccessSnapshot): AdministratorAccessSnapshot {
  const expiresAt = snapshot.expiresAt;
  const active = snapshot.eligible && Boolean(expiresAt) && new Date(expiresAt || 0).getTime() > Date.now();
  return { eligible: snapshot.eligible, active, expiresAt: active ? expiresAt : null };
}

export function useAdministratorAccessController({
  apiClient: providedApiClient,
  initialAccess = inactiveAdministratorAccess,
  platformRole,
}: {
  apiClient?: BrowserApiClient;
  initialAccess?: AdministratorAccessSnapshot;
  platformRole?: PlatformRole | null;
}) {
  const fallbackApiClient = useMemo(() => createBrowserApiClient(), []);
  const apiClient = providedApiClient || fallbackApiClient;
  const pathname = usePathname();
  const router = useRouter();
  const [administratorAccess, setAdministratorAccess] = useState(() => normalizedSnapshot(initialAccess));
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [now, setNow] = useState(() => Date.now());
  const channelRef = useRef<BroadcastChannel | null>(null);
  const synchronizerRef = useRef(createAdministratorAccessSynchronizer());
  const pendingRead = useRef<{ token: AdministratorAccessReadToken; automatic: boolean; startedAt: number } | null>(null);
  const pendingChange = useRef<{ method: "POST" | "DELETE" } | null>(null);
  const authority = useMemo(() => sessionAuthority({
    platformRole: platformRole || "viewer",
    credentialKind: "session",
    administratorAccess,
  }), [administratorAccess, platformRole]);

  const leaveAdministration = useCallback(() => {
    if (pathname === "/administration") router.replace("/planning");
  }, [pathname, router]);

  const applySnapshot = useCallback((snapshot: AdministratorAccessSnapshot, broadcast = false) => {
    const next = normalizedSnapshot(snapshot);
    setAdministratorAccess(next);
    if (!next.active && platformRole !== "ceo") leaveAdministration();
    if (broadcast) channelRef.current?.postMessage(next);
    return next;
  }, [leaveAdministration, platformRole]);

  const finishChange = useCallback(() => {
    if (!pendingChange.current) return;
    pendingChange.current = null;
    setBusy(false);
  }, []);

  const applyAuthoritativeSnapshot = useCallback((snapshot: AdministratorAccessSnapshot, broadcast = false) => {
    synchronizerRef.current.recordAuthoritativeChange();
    finishChange();
    return applySnapshot(snapshot, broadcast);
  }, [applySnapshot, finishChange]);

  const readAccess = useCallback(async (automatic: boolean) => {
    const pending = pendingRead.current;
    if (automatic && pending && synchronizerRef.current.acceptsRead(pending.token)
      && Date.now() - pending.startedAt < revalidationIntervalMs) return null;
    const readToken = synchronizerRef.current.beginRead();
    pendingRead.current = { token: readToken, automatic, startedAt: Date.now() };
    try {
      const { response, body } = await apiClient.requestJson<AccessResponse>("/api/administrator-access", {
        useDevProfileOverride: false,
      });
      if (!response.ok || !body?.administratorAccess) return null;
      if (!synchronizerRef.current.acceptsRead(readToken)) return null;
      if (!automatic && !body.administratorAccess.active) finishChange();
      return applySnapshot(body.administratorAccess);
    } catch {
      return null;
    } finally {
      if (pendingRead.current?.token === readToken) pendingRead.current = null;
    }
  }, [apiClient, applySnapshot, finishChange]);
  const revalidate = useCallback(() => {
    // A newer authority check supersedes an unconfirmed grant, never a pending revocation.
    if (pendingChange.current?.method === "POST") finishChange();
    return readAccess(false);
  }, [finishChange, readAccess]);

  const changeAccess = useCallback(async (method: "POST" | "DELETE") => {
    const change = { method };
    pendingChange.current = change;
    const fallback = method === "POST" ? "Adminzugang konnte nicht aktiviert werden." : "Adminzugang konnte nicht beendet werden.";
    synchronizerRef.current.recordAuthoritativeChange();
    setBusy(true);
    setMessage("");
    try {
      const { response, body } = await apiClient.requestJson<AccessResponse>("/api/administrator-access", {
        method,
        useDevProfileOverride: false,
      });
      if (pendingChange.current !== change) return;
      if (!response.ok || !body?.administratorAccess) throw new Error(body?.error || fallback);
      applyAuthoritativeSnapshot(body.administratorAccess, true);
    } catch (error) {
      if (pendingChange.current === change) setMessage(error instanceof Error ? error.message : fallback);
    } finally {
      if (pendingChange.current === change) finishChange();
    }
  }, [apiClient, applyAuthoritativeSnapshot, finishChange]);
  const activate = useCallback(() => changeAccess("POST"), [changeAccess]);
  const end = useCallback(() => changeAccess("DELETE"), [changeAccess]);

  useEffect(() => {
    if (typeof BroadcastChannel === "undefined") return;
    const channel = new BroadcastChannel(channelName);
    channelRef.current = channel;
    channel.onmessage = (event) => {
      if (!event.data || typeof event.data !== "object") return;
      synchronizerRef.current.recordAuthoritativeChange();
      void revalidate();
    };
    return () => {
      channelRef.current = null;
      channel.close();
    };
  }, [revalidate]);

  useEffect(() => {
    const tick = window.setInterval(() => {
      setNow(Date.now());
      if (administratorAccess.active && administratorAccess.expiresAt && new Date(administratorAccess.expiresAt).getTime() <= Date.now()) {
        applyAuthoritativeSnapshot({ ...administratorAccess, active: false, expiresAt: null });
      }
    }, 1_000);
    return () => window.clearInterval(tick);
  }, [administratorAccess, applyAuthoritativeSnapshot]);

  useEffect(() => {
    const synchronizer = synchronizerRef.current;
    let disposed = false;
    let hidden = document.visibilityState === "hidden";
    const verify = () => void readAccess(true);
    const onVisibility = () => {
      if (document.visibilityState !== "visible") {
        hidden = true;
        return;
      }
      if (hidden && pendingRead.current?.automatic) pendingRead.current = null;
      hidden = false;
      verify();
    };
    window.addEventListener("focus", onVisibility);
    document.addEventListener("visibilitychange", onVisibility);
    queueMicrotask(() => { if (!disposed) verify(); });
    const interval = window.setInterval(verify, revalidationIntervalMs);
    return () => {
      disposed = true;
      synchronizer.recordAuthoritativeChange();
      finishChange();
      window.removeEventListener("focus", onVisibility);
      document.removeEventListener("visibilitychange", onVisibility);
      window.clearInterval(interval);
    };
  }, [finishChange, readAccess]);

  const remainingSeconds = administratorAccess.active && administratorAccess.expiresAt
    ? Math.max(0, Math.ceil((new Date(administratorAccess.expiresAt).getTime() - now) / 1_000))
    : 0;

  return {
    administratorAccess,
    authority,
    busy,
    message,
    remainingSeconds,
    activate,
    end,
    revalidate,
    setMessage,
  };
}

export type AdministratorAccessController = ReturnType<typeof useAdministratorAccessController>;
