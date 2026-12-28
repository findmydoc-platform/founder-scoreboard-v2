"use client";

import { useEffect, useEffectEvent } from "react";

export function useApplicationHelpNavigation(onNavigate: (href: string) => void) {
  const navigate = useEffectEvent(onNavigate);
  useEffect(() => {
    let active = true;
    const continueInPlanning = (event: Event) => {
      queueMicrotask(() => {
        if (!active || event.defaultPrevented) return;
        const params = new URLSearchParams({ help: event.type === "fmd:start-feature-tour" ? "tour" : "updates" });
        const tourId = (event as CustomEvent<{ tourId?: unknown }>).detail?.tourId;
        if (typeof tourId === "string" && tourId) params.set("tourId", tourId);
        navigate(`/planning?${params}`);
      });
    };
    window.addEventListener("fmd:start-feature-tour", continueInPlanning);
    window.addEventListener("fmd:open-product-updates", continueInPlanning);

    // Let the mounted listeners claim the request before removing it from the URL.
    queueMicrotask(() => {
      if (!active || window.location.pathname !== "/planning") return;
      const params = new URLSearchParams(window.location.search);
      const request = params.get("help");
      if (request !== "tour" && request !== "updates") return;
      const tourId = params.get("tourId") || undefined;
      params.delete("help");
      params.delete("tourId");
      window.history.replaceState(window.history.state, "", `${window.location.pathname}${params.size ? `?${params}` : ""}${window.location.hash}`);
      window.dispatchEvent(new CustomEvent(request === "tour" ? "fmd:start-feature-tour" : "fmd:open-product-updates", { cancelable: true, detail: { tourId } }));
    });
    return () => {
      active = false;
      window.removeEventListener("fmd:start-feature-tour", continueInPlanning);
      window.removeEventListener("fmd:open-product-updates", continueInPlanning);
    };
  }, []);
}
