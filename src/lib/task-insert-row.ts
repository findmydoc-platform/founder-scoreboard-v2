import { defaultGitHubRepository } from "@/lib/github-repositories";

type BuildTaskInsertRowInput = {
  id: string;
  creationRequestId: string;
  title: string;
  description: string;
  problemStatement: string;
  intendedOutcome: string;
  scopeConstraints: string;
  acceptanceCriteria: string;
  priority: string;
  owner: string | null;
  assignee: string | null;
  createdBy: string | null;
  workstream: string;
  fixedDate: string | null;
  githubRepo: string;
  taskType: "deliverable" | "sub_issue";
  parentTaskId: string;
  evidenceLinks: string[];
};

export function buildTaskInsertRow(input: BuildTaskInsertRowInput) {
  return {
    id: input.id,
    creation_request_id: input.creationRequestId,
    project_id: "findmydoc-founder-execution",
    title: input.title,
    description: input.description,
    problem_statement: input.problemStatement,
    intended_outcome: input.intendedOutcome,
    scope_constraints: input.scopeConstraints,
    acceptance_criteria: input.acceptanceCriteria,
    status: "Offen",
    priority: input.priority,
    owner: input.owner,
    assignee: input.assignee,
    created_by: input.createdBy,
    workstream: input.workstream,
    sort_order: 0,
    fixed_date: input.fixedDate,
    github_repo: input.githubRepo || defaultGitHubRepository,
    task_type: input.taskType,
    parent_task_id: input.parentTaskId || null,
    ...(input.evidenceLinks.length ? { evidence_links: input.evidenceLinks } : {}),
  };
}
