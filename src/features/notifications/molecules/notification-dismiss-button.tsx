import { X } from "lucide-react";
import type { RefObject } from "react";

export function NotificationDismissButton({ onDismiss, focusFallback, pending, preview }: {
  onDismiss: () => void;
  focusFallback?: RefObject<HTMLElement | null>;
  pending?: boolean;
  preview?: boolean;
}) {
  return (
    <button
      type="button"
      aria-label={preview ? "Notification schließen" : "Benachrichtigung schließen"}
      aria-disabled={pending || undefined}
      onClick={event => {
        if (pending) return;
        const row = event.currentTarget.closest("article");
        // In the "All" view the row stays, only its dismiss button disappears.
        const nextRow = focusFallback
          ? [row?.nextElementSibling, row?.previousElementSibling].find(element => element?.matches("article"))
          : row;
        const target = nextRow?.querySelector<HTMLElement>("a, button") ?? focusFallback?.current;
        target?.focus({ preventScroll: true });
        onDismiss();
      }}
      className={`grid size-11 shrink-0 place-items-center rounded-md text-slate-600 hover:bg-slate-100 focus-visible:ring-2 focus-visible:ring-blue-500 pointer-coarse:size-11 aria-disabled:cursor-wait ${preview ? "sm:size-7" : "absolute right-2 top-2 sm:size-8"}`}
    >
      <X size={14} aria-hidden="true" />
    </button>
  );
}
