"use client";

import { useEffect, useRef, useSyncExternalStore, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { usePlanningBusinessState } from "@/features/planning/hooks/use-planning-business-state";
import { unloadedPlatformReleaseReferences, type PlatformReleaseContent } from "../model/platform-release-model";
import { PlatformReleaseDetail } from "./platform-release-detail";

const subscribeWithoutOwner = () => () => undefined;
const noInitialReferences = () => unloadedPlatformReleaseReferences;

export function PlatformReleaseOwnedDetail({ release, technicalInitiallyOpen, serverEntryId, children }: { release: PlatformReleaseContent; technicalInitiallyOpen?: boolean; serverEntryId?: string; children?: ReactNode }) {
  const planning = usePlanningBusinessState();
  const router = useRouter();
  const visibleScope = useRef<{ planning: typeof planning; version: string; manifestDigest: string; serverEntryId?: string }>(undefined);
  const { version, manifestDigest } = release;
  const references = useSyncExternalStore(
    planning?.subscribe || subscribeWithoutOwner,
    () => planning?.releasePlanningReferences({ version, manifestDigest }) || unloadedPlatformReleaseReferences,
    noInitialReferences,
  );
  useEffect(() => {
    if (references.status === "not-loaded" && document.visibilityState === "visible") {
      void planning?.loadReleasePlanningReferences({ version, manifestDigest });
    }
  }, [planning, version, manifestDigest, references.status]);
  useEffect(() => {
    if (!planning) return;
    const key = { version, manifestDigest };
    visibleScope.current = { planning, ...key, serverEntryId };
    let interval: number | undefined;
    const stop = () => {
      if (interval !== undefined) window.clearInterval(interval);
      interval = undefined;
    };
    const check = () => {
      if (document.visibilityState !== "visible") { stop(); planning.cancelReleasePlanningReferences(key); return; }
      interval ??= window.setInterval(check, 60_000);
      if (planning.releasePlanningReferences(key).status === "not-loaded") void planning.loadReleasePlanningReferences(key);
      else void planning.checkReleasePlanningReferences(key);
    };
    check();
    document.addEventListener("visibilitychange", check);
    window.addEventListener("online", check);
    return () => {
      stop();
      visibleScope.current = undefined;
      document.removeEventListener("visibilitychange", check);
      window.removeEventListener("online", check);
      // Strict Mode immediately reattaches the same view. Route departure does not.
      queueMicrotask(() => {
        const next = visibleScope.current;
        if (next?.planning !== planning || next.version !== version || next.manifestDigest !== manifestDigest) {
          planning.cancelReleasePlanningReferences(key);
        }
        if (serverEntryId && (next?.planning !== planning || next.serverEntryId !== serverEntryId)) {
          planning.cancelReleaseReferenceEntry(serverEntryId);
        }
      });
    };
  }, [planning, version, manifestDigest, serverEntryId]);
  return <><PlatformReleaseDetail
    key={`${version}:${manifestDigest}`}
    release={release} technicalInitiallyOpen={technicalInitiallyOpen} referenceState={references}
    onRetryReferences={() => { void planning?.loadReleasePlanningReferences({ version, manifestDigest }); }}
    onReloadRelease={() => router.refresh()}
  />{children}</>;
}
