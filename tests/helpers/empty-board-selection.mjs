export function emptyBoardSelection(projectName = "Planning") {
  return {
    status: "ready", source_revision: "42", evaluated_at: new Date().toISOString(), temporal_key: "steady", valid_until: null,
    project: { id: "findmydoc-founder-execution", name: projectName }, rows: [], card_ids: [], profiles: [], sprints: [], preferences: [],
    relationships: [], columns: { Offen: { total: 0 } }, metrics: { total: 0, open: 0, done: 0, blocked: 0 }, level_totals: { deliverable: 0 },
    personal_children: {}, workstreams: [], initiative_options: [], workspace_revision: { activeTaskCount: 0, latestUpdatedAt: "" },
  };
}
