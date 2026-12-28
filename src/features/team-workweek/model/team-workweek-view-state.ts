export type PublishedTeamWorkweekViewState =
  | "loading"
  | "initial-error"
  | "empty"
  | "matrix"
  | "stale-matrix";

export function resolvePublishedTeamWorkweekViewState({
  hasLoadedSuccessfully,
  message,
  workweekCount,
}: {
  hasLoadedSuccessfully: boolean;
  message: string;
  pending: boolean;
  workweekCount: number;
}): PublishedTeamWorkweekViewState {
  if (!hasLoadedSuccessfully) return message ? "initial-error" : "loading";
  if (message) return "stale-matrix";
  if (workweekCount === 0) return "empty";
  return "matrix";
}
