"use client";

import { useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { createBrowserSessionAdapter } from "@/lib/credentials/browser";

export function usePlatformReleaseAuth(initialUserId = "") {
  const lastAccount = useRef(initialUserId);
  const [busy, setBusy] = useState(false);
  const [signOutState, setSignOutState] = useState<"active" | "pending" | "failed" | "ended">("active");
  useEffect(() => {
    const sessions = createBrowserSessionAdapter();
    const unsubscribe = sessions.subscribe(session => {
      const replaced = Boolean(lastAccount.current && session?.userId && lastAccount.current !== session.userId);
      // Clear the old SSR document before navigation can begin or a delayed response arrives.
      flushSync(() => {
        if (session && !replaced) setSignOutState("active");
        else setSignOutState(previous => previous === "pending" ? "pending" : "ended");
      });
      if (replaced) { window.location.reload(); return; }
      if (session?.userId) lastAccount.current = session.userId;
    });
    sessions.refresh().catch(() => undefined);
    return unsubscribe;
  }, []);

  const signOut = async () => {
    setSignOutState("pending");
    setBusy(true);
    const success = await createBrowserSessionAdapter().logout();
    setBusy(false);
    if (success) window.location.assign("/");
    else setSignOutState(previous => previous === "pending" ? "failed" : previous);
  };

  const reconnectGitHub = () => {
    setBusy(true);
    const destination = new URL("/api/github-app/connect", window.location.origin);
    destination.searchParams.set("next", `${window.location.pathname}${window.location.search}${window.location.hash}`);
    window.location.assign(destination.href);
  };

  return { busy, reconnectGitHub, signOut, signOutState };
}
