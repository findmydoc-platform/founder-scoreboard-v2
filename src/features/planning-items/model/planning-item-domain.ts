export const PLANNING_ITEM_KINDS = ["epic", "initiative", "deliverable", "sub_issue"] as const;
export const STRATEGIC_PLANNING_STATUSES = ["Offen", "In Arbeit", "Pausiert", "Blockiert", "Erledigt"] as const;
export const DELIVERABLE_STATUSES = ["Offen", "In Arbeit", "Blockiert", "Erledigt"] as const;

export const COMPLETION_EVIDENCE_REQUIRED_MESSAGE = "Hinterlege einen Nachweis-Link oder verknüpfe einen Pull Request, bevor du diese Aufgabe abschließt.";
export const COMPLETED_BACKLOG_CONFLICT_MESSAGE = "Öffne diese Aufgabe zuerst wieder, bevor du sie ins Backlog verschiebst.";
export const COMPLETED_ITEM_LOCKED_MESSAGE = "Öffne diese Aufgabe zuerst wieder, bevor du sie bearbeitest.";
export const DELIVERABLE_PARENT_UNAVAILABLE_MESSAGE = "Das übergeordnete Deliverable ist nicht mehr verfügbar. Bitte Kontext erneut laden.";

export type PlanningItemKind = (typeof PLANNING_ITEM_KINDS)[number];
export type StrategicPlanningStatus = (typeof STRATEGIC_PLANNING_STATUSES)[number];
type DeliverablePlacement = "backlog" | "board";
export type DeliverableStatus = (typeof DELIVERABLE_STATUSES)[number];
export type SubIssueStatus = DeliverableStatus;
export type PlanningApprovalStatus = "draft" | "proposed" | "approved" | "rejected";
type PlanningRaciRole = "accountable" | "responsible" | "consulted" | "informed";
type GitHubProjectionStatus = "not_synced" | "pending" | "synced" | "failed";

export type PlanningItemId = string;
export type PlanningRevision = string;
export type ProfileId = string;

type PlanningItemBase<K extends PlanningItemKind> = Readonly<{
  id: PlanningItemId;
  kind: K;
  title: string;
  revision: PlanningRevision;
  createdAt: string;
  updatedAt: string;
}>;

type PlanningParentReference<K extends PlanningItemKind> = Readonly<{
  id: PlanningItemId;
  kind: K;
}>;

type PlanningApproval = Readonly<{
  status: PlanningApprovalStatus;
  revision: number;
  proposedById: ProfileId | null;
  proposedAt: string | null;
  decidedById: ProfileId | null;
  decidedAt: string | null;
  decisionNote: string | null;
}>;

export type PlanningStrategy = Readonly<{
  goal: string;
  successCriteria: string;
  scopeConstraints: string;
}>;

export type PlanningRaciAssignment = Readonly<{
  profileId: ProfileId;
  role: PlanningRaciRole;
  sortOrder: number;
}>;

type GitHubProjection = Readonly<{
  repository: string;
  issueNumber: number | null;
  issueUrl: string;
  status: GitHubProjectionStatus;
  lastSyncedAt: string | null;
  error: string | null;
}>;

export type PlanningBrief = Readonly<{
  description: string;
  problemStatement: string;
  intendedOutcome: string;
  scopeConstraints: string;
  acceptanceCriteria: string;
}>;

export type Epic = PlanningItemBase<"epic"> & Readonly<{
  description: string;
  ownerId: ProfileId | null;
  status: StrategicPlanningStatus;
  targetDate: string | null;
}>;

export type Initiative = PlanningItemBase<"initiative"> & Readonly<{
  description: string;
  ownerId: ProfileId | null;
  status: StrategicPlanningStatus;
  parent: PlanningParentReference<"epic"> | null;
  approval: PlanningApproval;
  strategy: PlanningStrategy;
  raciAssignments: readonly PlanningRaciAssignment[];
  targetDate: string | null;
}>;

export type Deliverable = PlanningItemBase<"deliverable"> & Readonly<{
  brief: PlanningBrief;
  ownerId: ProfileId | null;
  status: DeliverableStatus;
  placement: DeliverablePlacement;
  parent: PlanningParentReference<"initiative"> | null;
  githubProjection: GitHubProjection;
  fixedDate: string | null;
  priority: string;
}>;

export type SubIssue = PlanningItemBase<"sub_issue"> & Readonly<{
  brief: PlanningBrief;
  ownerId: ProfileId | null;
  status: SubIssueStatus;
  parent: PlanningParentReference<"deliverable">;
  githubProjection: GitHubProjection;
}>;

export type PlanningItem = Epic | Initiative | Deliverable | SubIssue;

export function isDeliverablePlacement(value: unknown): value is DeliverablePlacement {
  return value === "backlog" || value === "board";
}

export function effectivePlanningOwnerId(assignee: string | null | undefined, owner: string | null | undefined) {
  return assignee?.trim() || owner?.trim() || null;
}
