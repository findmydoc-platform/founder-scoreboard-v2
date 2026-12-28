import type { NotionDecisionLogResult } from "@/lib/notion-decision-log";
import type { PlanningDecisionLogView } from "../planning-decision-log";

const empty: PlanningDecisionLogView = { result: null, readStatus: "not-loaded", completeness: "none" };

function published(result: NotionDecisionLogResult, previous: PlanningDecisionLogView): PlanningDecisionLogView {
  if (result.ok) return { result, readStatus: "current", completeness: "complete" };
  return { ...previous, result: previous.result?.ok ? previous.result : result, readStatus: "unavailable" };
}

export function createDecisionLogState(options: { initial?: NotionDecisionLogResult; active(): boolean; generation(): number; changed(): void; read?: () => Promise<NotionDecisionLogResult> }) {
  let snapshot = options.initial ? published(options.initial, empty) : empty;
  // Both server paths stamp the start of the Notion query, including failed attempts.
  let latestReadAt = options.initial ? Date.parse(options.initial.fetchedAt) : -Infinity;
  let pending: Promise<boolean> | undefined;
  let epoch = 0;

  function hydrate(result?: NotionDecisionLogResult) {
    if (!options.active() || !result || snapshot.readStatus === "forbidden") return;
    const time = Date.parse(result.fetchedAt);
    if (!Number.isFinite(time) || time <= latestReadAt) return;
    latestReadAt = time;
    snapshot = published(result, snapshot);
    options.changed();
  }

  function load(): Promise<boolean> {
    if (!options.active() || !options.read) return Promise.resolve(false);
    if (pending) return pending;
    const generation = options.generation(), started = epoch;
    const current = () => options.active() && generation === options.generation() && started === epoch;
    const previous = snapshot;
    const loading: PlanningDecisionLogView = previous.readStatus === "forbidden" ? previous : { ...previous, readStatus: "loading" };
    snapshot = loading;
    options.changed();
    pending = (async () => {
      try {
        const result = await options.read!();
        if (!current()) return false;
        const time = Date.parse(result.fetchedAt);
        if (!result.ok && previous.readStatus === "forbidden") return false;
        if (snapshot !== loading && (!Number.isFinite(time) || time <= latestReadAt)) return false;
        if (time < latestReadAt) {
          snapshot = previous;
          options.changed();
          return false;
        }
        if (Number.isFinite(time)) latestReadAt = time;
        snapshot = published(result, snapshot);
        options.changed();
        return result.ok;
      } catch (error) {
        if (!current()) return false;
        const status = (error as { status?: number })?.status;
        if (status === 401 || status === 403) snapshot = { ...empty, readStatus: "forbidden" };
        else if (snapshot === loading && previous.readStatus !== "forbidden") snapshot = { ...previous, readStatus: "unavailable" };
        else return false;
        options.changed();
        return false;
      } finally { if (started === epoch) pending = undefined; }
    })();
    return pending;
  }
  return {
    view: (): PlanningDecisionLogView => options.active() ? snapshot : empty,
    load,
    hydrate,
    clear() { epoch++; pending = undefined; snapshot = empty; latestReadAt = -Infinity; },
  };
}
