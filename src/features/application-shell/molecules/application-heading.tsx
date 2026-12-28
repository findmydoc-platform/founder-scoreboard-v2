import type { ReactNode } from "react";
import type { ApplicationHeaderProps } from "../model/application-header";

export function ApplicationHeading({ area, focused, navigation, actions }: {
  area: ApplicationHeaderProps["area"];
  focused?: boolean;
  navigation: ReactNode;
  actions: ReactNode;
}) {
  const AreaHeading = area.heading === false ? "p" : "h1";
  return (
    <div className={focused ? "flex min-h-12 items-center justify-between gap-2 px-4 py-2 lg:px-6" : "grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-2 gap-y-1 px-4 py-3 sm:flex sm:items-start sm:justify-between sm:gap-4 sm:py-5 lg:px-6"}>
      <div className={focused ? "min-w-0" : "contents min-w-0 flex-1 gap-3 sm:flex"}>
        {!focused && navigation}
        <div className={focused ? "min-w-0" : "contents min-w-0 flex-1 sm:block"}>
          <div className="min-w-0">
            <div className="text-xs font-medium text-slate-500">{focused ? "Fokusmodus" : "FounderOps"}</div>
            <AreaHeading title={area.title} className={focused ? "truncate text-sm font-semibold text-slate-800" : "truncate text-lg font-semibold tracking-tight text-slate-950 sm:text-3xl"}>
              {area.shortTitle ? <><span className="sm:hidden" aria-hidden="true">{area.shortTitle}</span><span className="max-sm:sr-only">{area.title}</span></> : area.title}
            </AreaHeading>
          </div>
          {!focused && (area.supportingContext || area.status) ? (
            <div className="col-span-full flex min-h-11 min-w-0 items-center gap-2 max-sm:-mb-3 sm:mt-1 sm:min-h-7 pointer-coarse:min-h-11">
              {area.supportingContext && <div title={typeof area.supportingContext === "string" ? area.supportingContext : undefined} className="truncate text-xs font-medium text-slate-600 sm:text-sm">{area.supportingContext}</div>}
              {area.status}
            </div>
          ) : null}
          {!focused && area.description ? <p className="mt-1.5 hidden max-w-2xl text-sm leading-6 text-slate-500 sm:block">{area.description}</p> : null}
        </div>
      </div>
      <div className={focused ? "flex shrink-0 items-center gap-2" : "relative col-start-3 row-start-1 flex shrink-0 items-center gap-1 sm:min-w-0 sm:flex-wrap sm:gap-2 sm:justify-end min-[1200px]:ml-auto min-[1200px]:max-w-[52%]"}>
        {actions}
      </div>
    </div>
  );
}
