import type { AppWorkspace } from "@/features/planning/model/workspace-routes";
import { DEFAULT_GITHUB_PROJECT_NUMBER, DEFAULT_GITHUB_PROJECT_OWNER, validGitHubProjectNumber, validGitHubProjectOwner } from "@/lib/github-project-config";
export { profileColor } from "@/lib/profile-style";
import type { PlanningShellState, Profile, Task } from "@/lib/types";

type Workspace = AppWorkspace;

export function normalizePlanningShellState(data: PlanningShellState): PlanningShellState {
  const githubProjectOwner = validGitHubProjectOwner(data.project?.githubProjectOwner)
    ? data.project.githubProjectOwner
    : DEFAULT_GITHUB_PROJECT_OWNER;
  const githubProjectNumber = validGitHubProjectNumber(data.project?.githubProjectNumber)
    ? data.project.githubProjectNumber
    : DEFAULT_GITHUB_PROJECT_NUMBER;

  return {
    ...data,
    project: {
      ...data.project,
      githubProjectOwner,
      githubProjectNumber,
    },
    profiles: data.profiles || [],
    tasks: data.tasks || [],
    sprints: data.sprints || [],
    sprintCommitments: data.sprintCommitments || [],
    founderSprintScores: data.founderSprintScores || [],
    founderStrikeStates: data.founderStrikeStates || [],
    strikeEvents: data.strikeEvents || [],
    scoreObjections: data.scoreObjections || [],
    taskComments: data.taskComments || [],
    taskExternalComments: data.taskExternalComments || [],
    taskBlockers: data.taskBlockers || [],
    taskRelations: data.taskRelations || [],
    taskActivity: data.taskActivity || [],
    taskReviews: data.taskReviews || [],
    taskFocusItems: data.taskFocusItems || [],
    notificationEvents: data.notificationEvents || [],
    notificationDeliveries: data.notificationDeliveries || [],
    notificationPreferences: data.notificationPreferences || [],
    profileUiPreferences: data.profileUiPreferences || [],
    profileFeatureTourAcknowledgements: data.profileFeatureTourAcknowledgements || [],
    fmdTools: data.fmdTools || [],
    events: data.events || [],
    meetings: data.meetings || [],
    meetingAttendance: data.meetingAttendance || [],
    audit: data.audit || [],
  };
}


export const workspaceLabels: Record<Workspace, string> = {
  planning: "Kanban",
  backlog: "Backlog",
  "decision-log": "Decision Log",
  events: "Termine & Erinnerungen",
  projects: "Strategische Planung",
  tools: "Links & Tools",
  team: "Team",
  notifications: "Benachrichtigungen",
  administration: "Administration",
  profile: "Mein Profil",
};

export const workspaceDescriptions: Record<Workspace, string> = {
  planning: "Eingeplante Aufgaben nach Arbeitsstatus.",
  backlog: "Sammelt Aufgaben, zeigt ihre Hierarchie und bereitet sie fürs Kanban vor.",
  "decision-log": "Unternehmensentscheidungen · Notion ist die Quelle der Wahrheit.",
  events: "Zeigt wichtige Termine, Zielgruppen und Erinnerungen.",
  projects: "Leitet auf den strategischen Bereich des Backlogs weiter.",
  tools: "Zeigt kuratierte externe Links und weitere Linkziele für das Team.",
  team: "Zeigt Rollen, Vertretungen und offene Aufgaben im Team.",
  notifications: "Persönliche Hinweise.",
  administration: "Technik verwalten und korrigieren, ohne fachliche Entscheidungen zu verändern.",
  profile: "Zeigt deine persönlichen Einstellungen für Profil, Hinweise und Planungs-Defaults.",
};

export const planningWorkspaces: Workspace[] = ["planning"];

export const quickFilters = [
  { id: "open", label: "Offen" },
  { id: "critical", label: "Kritisch" },
  { id: "blocked", label: "Blockiert" },
  { id: "high", label: "Hohe Priorität" },
];

export function profileForAssigneeValue(profiles: Profile[], value?: string) {
  return profiles.find((profile) => profile.id === value || profile.name === value) || null;
}

export function taskAssigneePatch(assigneeValue: string, profiles: Profile[]): Partial<Task> {
  const profile = profileForAssigneeValue(profiles, assigneeValue);
  const assigneeId = profile?.id || "";
  const assignee = profile?.name || assigneeValue || "";
  return {
    assigneeId,
    assignee,
    ownerId: assigneeId,
    owner: assignee,
  };
}

export function initiativePlanningItems(items: readonly Task[]) {
  return items.filter((item) => item.taskType === "initiative");
}

export function epicPlanningItems(items: readonly Task[]) {
  return items.filter((item) => item.taskType === "epic");
}

export function planningItemById(items: readonly Task[], id: string) {
  return items.find((item) => item.id === id);
}

export function initiativeForPlanningItem(items: readonly Task[], item?: Task | null) {
  if (!item) return undefined;
  if (item.taskType === "initiative") return item;
  const parent = planningItemById(items, item.parentTaskId);
  if (parent?.taskType === "initiative") return parent;
  if (parent?.taskType === "deliverable") {
    const initiative = planningItemById(items, parent.parentTaskId);
    return initiative?.taskType === "initiative" ? initiative : undefined;
  }
  return undefined;
}

export function taskText(task: Task) {
  const githubIssueNumber = task.githubIssueNumber ? String(task.githubIssueNumber) : "";
  const legacyIssueNumber = task.issueNumber ? String(task.issueNumber) : "";
  return [
    task.title,
    task.description,
    task.assignee,
    task.workstream,
    task.priority,
    task.fixedDate,
    task.githubRepo,
    task.githubIssueUrl,
    task.issueUrl,
    githubIssueNumber,
    githubIssueNumber ? `#${githubIssueNumber}` : "",
    legacyIssueNumber,
    legacyIssueNumber ? `#${legacyIssueNumber}` : "",
  ]
    .join(" ")
    .toLowerCase();
}

export function sortTasks(tasks: Task[]) {
  const priorityRank: Record<string, number> = { P0: 0, P1: 1, P2: 2, P3: 3, P4: 4 };
  return [...tasks].sort((a, b) => {
    const priority = (priorityRank[a.priority] ?? 9) - (priorityRank[b.priority] ?? 9);
    if (priority) return priority;
    return a.order - b.order;
  });
}

export function taskWorkflowForbiddenMessage() {
  return "Deine Rolle oder Zuständigkeit erlaubt diese Änderung nicht.";
}
