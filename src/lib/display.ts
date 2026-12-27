import type { Profile, Task, TaskFocusItem, TaskRelationType } from "./types";

export const unassignedAssigneeLabel = "Nicht zugeordnet";

export function formatDate(value: string, options: { includeYear?: boolean } = {}) {
  if (!value) return "ohne Datum";
  if (!/^\d{4}-\d{2}-\d{2}(?:T|$)/.test(value)) return value;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat("de-DE", {
    day: "2-digit",
    month: "short",
    ...(options.includeYear ? { year: "numeric" } : {}),
  }).format(date);
}

export function taskAssigneeLabel(task: Pick<Task, "assignee"> | { assignee: string }) {
  return task.assignee || unassignedAssigneeLabel;
}

export function taskAssigneeOptions(taskType: Task["taskType"], profiles: Array<Pick<Profile, "id" | "name">>) {
  const options = profiles.map((profile) => ({ value: profile.id, label: profile.name }));
  return options;
}

export function initiativeOptionLabel(initiative: Pick<Task, "title">) {
  return initiative.title;
}

export function initiativeStatusLabel(status?: string) {
  if (status === "In Arbeit") return "aktiv";
  if (status === "Erledigt") return "erledigt";
  if (status === "Pausiert") return "pausiert";
  return "offen";
}

export function profileNameById(profiles: Profile[], profileId?: string) {
  return profiles.find((profile) => profile.id === profileId)?.name || "Nicht gesetzt";
}

export function profileNamesByIds(profiles: Profile[], profileIds?: string[]) {
  const names = (profileIds || [])
    .map((profileId) => profiles.find((profile) => profile.id === profileId)?.name || "")
    .filter(Boolean);
  return names.length ? names.join(", ") : "Nicht gesetzt";
}

export function initiativeRaciRows(initiative: Task, profiles: Profile[]) {
  const assignments = initiative.raciAssignments || [];
  const profileIds = (role: "accountable" | "responsible" | "consulted" | "informed") => assignments
    .filter((assignment) => assignment.role === role)
    .sort((left, right) => left.sortOrder - right.sortOrder)
    .map((assignment) => assignment.profileId);
  const accountable = profileIds("accountable")[0] || initiative.ownerId;
  const responsible = profileIds("responsible");
  return [
    { label: "A", title: "Accountable", value: profileNameById(profiles, accountable) },
    { label: "R", title: "Responsible", value: profileNamesByIds(profiles, responsible.length ? responsible : initiative.ownerId ? [initiative.ownerId] : []) },
    { label: "C", title: "Consulted", value: profileNamesByIds(profiles, profileIds("consulted")) },
    { label: "I", title: "Informed", value: profileNamesByIds(profiles, profileIds("informed")) },
  ];
}

export function relationTypeLabel(type: TaskRelationType) {
  if (type === "blocked_by") return "Wartet auf";
  if (type === "blocks") return "Blockiert";
  return "Verknüpft mit";
}

export function relationshipHelpText(title: string) {
  if (title === "Wartet auf") return "Diese Aufgabe kann erst sauber weitergehen, wenn die verknüpfte Aufgabe erledigt oder ausreichend geklärt ist.";
  if (title === "Blockiert") return "Diese Aufgabe hält andere Aufgaben auf. Wenn sie verspätet ist, können die gelisteten Aufgaben ebenfalls nicht sauber abgeschlossen werden.";
  if (title === "Verknüpft mit") return "Diese Aufgaben hängen fachlich zusammen, blockieren sich aber nicht zwingend gegenseitig.";
  return "Zeigt, wie diese Aufgabe mit anderen Aufgaben verbunden ist.";
}

export function focusStatusLabel(status: TaskFocusItem["status"]) {
  if (status === "done") return "Erledigt";
  if (status === "blocked") return "Blockiert";
  if (status === "deferred") return "Verschoben";
  if (status === "needs_decision") return "Entscheidung nötig";
  return "Geplant";
}
