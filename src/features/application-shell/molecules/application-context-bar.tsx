import type { ReactNode } from "react";

export function ApplicationContextBar({ children }: { children: ReactNode }) {
  return <div role="group" aria-label="Bereichskontext" className="min-w-0 border-t border-slate-100 bg-white px-4 py-3 lg:px-6">
    {children}
  </div>;
}
