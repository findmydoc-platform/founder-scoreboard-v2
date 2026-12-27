import type { BacklogModel } from "@/features/backlog/model/backlog-read-model";
import type { BacklogSelectionQuery } from "@/features/backlog/model/backlog-selection";
import type { BacklogRankQuery } from "@/features/backlog/model/backlog-rank-target";
import type { BacklogSupportQuery } from "@/features/backlog/model/backlog-support";
import type { AuthenticatedProfile } from "@/lib/types";

export function backlogStoryReads(userId: string, profile: AuthenticatedProfile, model: BacklogModel) {
  const deadline = Date.now() + 300_000;
  const session = { userId, revision: "story-session", expiresAt: deadline / 1000, user: { id: userId } };
  const receipt = {
    scopeRevision: "backlog-page", sourceRevision: model.revision,
    observedAt: new Date().toISOString(), validUntil: new Date(deadline).toISOString(),
  };
  const readActor = { profileId: profile.id, platformRole: profile.platformRole };
  const readAuthority = { userId, deadline };
  const deliverables = model.items.filter(task => task.taskType === "deliverable" && task.placement === "backlog");
  const parents = model.items.filter(task => task.taskType === "initiative");
  const controls = {
    ...receipt, coverage: "complete" as const, levelTotals: { epic: 0, initiative: parents.length, deliverable: deliverables.length },
    statuses: { epic: [], initiative: [], deliverable: ["Offen", "Blockiert", "Erledigt"] },
    epics: [], initiatives: parents.map(task => ({ value: task.id, label: task.title })),
    assignees: model.people.map(person => ({ value: person.id, label: person.name })),
    scopeCounts: { all: deliverables.length, proposals: 0, ready: 0, unscheduled: deliverables.length },
  };
  function selection(query: BacklogSelectionQuery) {
    return {
      ...receipt, query, itemIds: deliverables.map(task => task.id), contextIds: parents.map(task => task.id),
      rankById: Object.fromEntries(deliverables.map((task, index) => [task.id, index + 1])),
      total: deliverables.length, coverage: "complete" as const, continuation: null,
    };
  }
  function response(input: string | URL) {
    const raw = new URL(String(input), "http://localhost:3000").searchParams.get("scope");
    if (!raw) throw new Error("Unscoped Backlog read");
    const scope = JSON.parse(raw) as BacklogSelectionQuery | BacklogRankQuery | BacklogSupportQuery;
    const empty = { ...model, items: [], people: [] };
    const envelope = (page: BacklogModel) => ({ response: new Response(null), body: { model: page, readActor, readAuthority } });
    if (scope.view === "backlog-support") return envelope({ ...empty, controls });
    if (scope.view === "backlog-rank") {
      const first = deliverables[0];
      if (scope.action !== "top" || !first || scope.sourceId === first.id) throw new Error("Unexpected rank target");
      return envelope({ ...empty, items: [first], rankTarget: { ...receipt, ...scope, targetId: first.id, placement: "before", noop: false } });
    }
    return envelope({ ...model, selection: selection(scope) });
  }
  return { session, response, readActor, readAuthority, selection, controls };
}
