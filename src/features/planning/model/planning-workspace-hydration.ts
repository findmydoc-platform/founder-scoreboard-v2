import type { ServerSessionView } from "@/lib/credentials/session-types";
import type { PlanningWorkspaceModel } from "@/features/planning-items/model/planning-workspace-model";
import type { PlanningReadCoverage } from "./internal/planning-read-scopes";
import { hierarchyOmittedFields, hierarchyReadCoverage } from "./internal/hierarchy-read-coverage";
import { planningBoardQueryKey } from "./planning-board-query";
import type { AuthenticatedProfile, PlanningHeaderData, Task } from "@/lib/types";
import type { SupportingWorkspaceModel } from "./supporting-planning-shell-projection";
import { supportingOmittedFields, supportingReadCoverage } from "./internal/supporting-read-coverage";

export type PlanningWorkspaceHydration = Readonly<{
  workspace: "planning" | "projects" | "team" | "events" | "tools" | "profile";
  readActor?: Pick<AuthenticatedProfile, "platformRole"> & { profileId: string };
  eventCoverage?: import("@/features/events/model/event-state").EventCoverage;
  toolCoverage?: "complete" | "partial";
  headerData?: PlanningHeaderData;
  queryKey: string;
  query?: import("./planning-board-query").PlanningBoardQuery;
  queryRevision?: string;
  scopeRevision?: string;
  board?: import("./planning-board-query").PlanningBoardResult;
  session: ServerSessionView;
  readAuthority?: import("./planning-server-header-read").PlanningReadAuthority;
  revision: string;
  coverage: PlanningReadCoverage;
  taskOmittedFields: readonly (keyof Task)[];
}>;

export function planningWorkspaceHydration(workspace: "planning" | "projects", model: PlanningWorkspaceModel, session?: ServerSessionView, readAuthority?: import("./planning-server-header-read").PlanningReadAuthority): PlanningWorkspaceHydration | undefined {
  if (!session) return undefined;
  return { workspace, queryKey: model.query ? planningBoardQueryKey(model.query) : model.board?.queryKey || "workspace", query: model.query || model.board?.query, queryRevision: model.queryRevision || model.board?.revision, scopeRevision: model.scopeRevision, board: model.board, session, readAuthority, revision: model.revision, coverage: hierarchyReadCoverage(model), taskOmittedFields: hierarchyOmittedFields(model) };
}

export function supportingWorkspaceHydration(workspace: "events" | "tools" | "profile",
  page: { model: SupportingWorkspaceModel; headerData: PlanningHeaderData },
  permission: { readSession?: ServerSessionView; readAuthority?: import("./planning-server-header-read").PlanningReadAuthority | null; profile?: AuthenticatedProfile | null },
): PlanningWorkspaceHydration | undefined {
  const { readSession: session, readAuthority, profile } = permission;
  const { model, headerData } = page;
  if (!session?.revision || !profile || !readAuthority || session.userId !== readAuthority.userId
    || !Number.isFinite(readAuthority.deadline) || readAuthority.deadline <= Date.now() || session.expiresAt * 1000 <= Date.now()) return undefined;
  return { workspace, session, readAuthority, readActor: { profileId: profile.id, platformRole: profile.platformRole },
    queryKey: "workspace", revision: model.revision, coverage: supportingReadCoverage(workspace, model),
    taskOmittedFields: supportingOmittedFields(model), headerData,
    eventCoverage: workspace === "events" && "events" in model && model.coverage && "range" in model.coverage ? model.coverage : undefined,
    toolCoverage: "tools" in model && workspace === "tools" ? model.coverage : undefined };
}

export function teamWorkspaceHydration(model: import("@/features/team/model/team-read-model").TeamWorkspaceModel, session?: ServerSessionView, readAuthority?: import("./planning-server-header-read").PlanningReadAuthority): PlanningWorkspaceHydration | undefined {
  const now = Date.now();
  if (!session || !readAuthority || session.userId !== readAuthority.userId || !session.revision || session.expiresAt * 1000 <= now
    || !Number.isFinite(readAuthority.deadline) || readAuthority.deadline <= now || !model.scopeRevision
    || model.revision !== model.scopeRevision || !model.observedAt || !Number.isFinite(Date.parse(model.observedAt)) || model.readCoverage?.people !== "complete") return undefined;
  return { workspace: "team", queryKey: "workspace", session, readAuthority, revision: model.revision, scopeRevision: model.scopeRevision,
    coverage: { profiles: "complete" }, taskOmittedFields: [] };
}
