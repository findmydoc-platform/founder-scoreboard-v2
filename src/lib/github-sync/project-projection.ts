import { fieldContextQuery, updateProjectFieldMutation, clearProjectFieldMutation, setIssueFieldMutation, projectMembershipQuery, addProjectItemMutation, unarchiveProjectItemMutation } from "../github-graphql-documents";
import type { GitHubResourceCredential } from "../github-http";
import type { SupabaseClient } from "@supabase/supabase-js";
import { githubGraphql } from "../github-graphql";
import {
  validGitHubProjectNumber,
  validGitHubProjectOwner,
} from "../github-project-config";
import { splitGitHubRepository } from "../github-repositories";
import type { Task } from "../types";
import {
  githubIssuePriorityOption,
  githubProjectStatusOption,
  type GitHubIssueField,
  type GitHubIssueFieldValue,
  type GitHubProjectField,
  type GitHubProjectItemFieldValue,
} from "./project-field-context";

type FieldContextData = {
  organization?: {
    projectV2?: {
      id: string;
      closed: boolean;
      fields: { nodes: Array<GitHubProjectField | null> };
    } | null;
    issueFields: { nodes: Array<GitHubIssueField | null> };
  } | null;
  node?: {
    id: string;
    project: { id: string };
    content?: {
      id: string;
      issueFieldValues: { nodes: Array<GitHubIssueFieldValue | null> };
    } | null;
    fieldValues: { nodes: Array<GitHubProjectItemFieldValue | null> };
  } | null;
};

type FounderOpsGitHubProjectFieldInput = {
  dryRun?: boolean;
  requireStatus?: boolean;
  itemId: string;
  projectId: string;
  projectNumber: number;
  projectOwner: string;
  issueId: string;
  task: Pick<Task, "fixedDate" | "evidenceLink" | "priority" | "status" | "placement" | "taskType" | "workstream">;
  token: GitHubResourceCredential;
};

function sameCaseInsensitive(left: string, right: string) {
  return left.trim().localeCompare(right.trim(), undefined, { sensitivity: "accent" }) === 0;
}

function warningMessage(field: string, error: unknown) {
  const message = error instanceof Error ? error.message : "unbekannter Fehler";
  return `${field} konnte nicht synchronisiert werden: ${message}`;
}

async function syncFounderOpsGitHubProjectFields(input: FounderOpsGitHubProjectFieldInput) {
  const changes: string[] = [];
  const warnings: string[] = [];
  function statusFailure(message: string) {
    if (input.requireStatus) throw new Error(message);
    warnings.push(message);
  }
  let data: FieldContextData;
  try {
    data = await githubGraphql<FieldContextData>({
      query: fieldContextQuery,
      variables: {
        owner: input.projectOwner,
        number: input.projectNumber,
        itemId: input.itemId,
      },
      token: input.token,
      operation: "read",
      errorMessage: "GitHub Project-Felder konnten nicht gelesen werden",
      missingDataMessage: "GitHub Project-Felder lieferten keine Daten.",
    });
  } catch (error) {
    statusFailure(warningMessage("GitHub Project-Felder", error));
    return { changes, warnings };
  }

  const project = data.organization?.projectV2;
  const item = data.node;
  if (!project || project.closed || project.id !== input.projectId || !item || item.id !== input.itemId || item.project.id !== project.id || item.content?.id !== input.issueId) {
    statusFailure("GitHub Project-Felder konnten nicht synchronisiert werden: Project-Item oder Issue-Kontext ist nicht mehr erreichbar.");
    return { changes, warnings };
  }

  const projectFields = new Map(
    project.fields.nodes.filter((field): field is GitHubProjectField => Boolean(field?.id && field.name)).map((field) => [field.name, field]),
  );
  const projectValues = new Map(
    item.fieldValues.nodes.filter((value): value is GitHubProjectItemFieldValue => Boolean(value?.field?.name)).map((value) => [value.field!.name, value]),
  );
  const issueFields = new Map(
    (data.organization?.issueFields.nodes || []).filter((field): field is GitHubIssueField => Boolean(field?.id && field.name)).map((field) => [field.name, field]),
  );
  const issueValues = new Map(
    item.content.issueFieldValues.nodes.filter((value): value is GitHubIssueFieldValue => Boolean(value?.field?.name)).map((value) => [value.field!.name, value]),
  );

  const updateProjectField = async (fieldName: string, expectedType: string, value: Record<string, unknown> | null, current: unknown) => {
    const field = projectFields.get(fieldName);
    if (!field || field.dataType !== expectedType) throw new Error(`Feld ${fieldName} (${expectedType}) fehlt.`);
    if (value === null) {
      if (current === undefined || current === null || current === "") return;
      changes.push(fieldName);
      if (input.dryRun) return;
      await githubGraphql({
        query: clearProjectFieldMutation,
        variables: {
          projectId: project.id,
          itemId: item.id,
          fieldId: field.id,
        },
        token: input.token,
        operation: "mutation",
        errorMessage: "GitHub Project-Feld konnte nicht entfernt werden",
      });
      return;
    }
    const desired = Object.values(value)[0];
    if (current === desired) return;
    changes.push(fieldName);
    if (input.dryRun) return;
    await githubGraphql({
      query: updateProjectFieldMutation,
      variables: {
        projectId: project.id,
        itemId: item.id,
        fieldId: field.id,
        value,
      },
      token: input.token,
      operation: "mutation",
      errorMessage: "GitHub Project-Feld konnte nicht aktualisiert werden",
    });
  };

  const reconcileProject = async (fieldName: string, expectedType: string, value: Record<string, unknown> | null, current: unknown) => {
    try {
      await updateProjectField(fieldName, expectedType, value, current);
    } catch (error) {
      if (fieldName === "Status") statusFailure(warningMessage(fieldName, error));
      else warnings.push(warningMessage(fieldName, error));
    }
  };

  const statusName = githubProjectStatusOption(input.task.status, input.task.taskType === "deliverable" ? input.task.placement : null);
  if (!statusName) {
    statusFailure(`Status konnte nicht synchronisiert werden: Unbekannter FounderOps-Status ${input.task.status}.`);
  } else {
    const field = projectFields.get("Status");
    const options = field?.options?.filter((candidate) => candidate.name === statusName) || [];
    if (options.length === 1) {
      const [option] = options;
      await reconcileProject("Status", "SINGLE_SELECT", { singleSelectOptionId: option.id }, projectValues.get("Status")?.optionId);
    } else {
      statusFailure(`Status konnte nicht synchronisiert werden: Option ${statusName} ist nicht eindeutig verfügbar.`);
    }
  }

  if (input.task.taskType === "sub_issue") {
    return { changes, warnings };
  }

  const workstreamName = input.task.workstream.trim();
  const workstreamField = projectFields.get("Workstream");
  const workstreamOption = workstreamName
    ? workstreamField?.options?.find((candidate) => sameCaseInsensitive(candidate.name, workstreamName))
    : null;
  await reconcileProject("Workstream", "SINGLE_SELECT", workstreamOption ? { singleSelectOptionId: workstreamOption.id } : null, projectValues.get("Workstream")?.optionId);
  if (workstreamName && !workstreamOption) {
    warnings.push(`Workstream konnte nicht synchronisiert werden: Option ${workstreamName} fehlt; alter Wert wurde entfernt.`);
  }

  const evidenceUrl = input.task.evidenceLink.trim();
  await reconcileProject("Evidence URL", "TEXT", evidenceUrl ? { text: evidenceUrl } : null, projectValues.get("Evidence URL")?.text);

  const updateIssueField = async (fieldName: string, expectedType: string, value: Record<string, unknown> | null, current: unknown) => {
    const field = issueFields.get(fieldName);
    if (!field || field.dataType !== expectedType) throw new Error(`Issue Field ${fieldName} (${expectedType}) fehlt.`);
    const desired = value ? Object.values(value)[0] : null;
    if (value === null && (current === undefined || current === null || current === "")) return;
    if (value !== null && current === desired) return;
    changes.push(fieldName);
    if (input.dryRun) return;
    await githubGraphql({
      query: setIssueFieldMutation,
      variables: {
        issueId: item.content!.id,
        issueFields: [{ fieldId: field.id, ...(value || { delete: true }) }],
      },
      token: input.token,
      operation: "mutation",
      errorMessage: "GitHub Issue-Feld konnte nicht aktualisiert werden",
    });
  };

  const reconcileIssue = async (fieldName: string, expectedType: string, value: Record<string, unknown> | null, current: unknown) => {
    try {
      await updateIssueField(fieldName, expectedType, value, current);
    } catch (error) {
      warnings.push(warningMessage(fieldName, error));
    }
  };

  const priorityName = githubIssuePriorityOption(input.task.priority);
  if (!priorityName) {
    warnings.push(`Priority konnte nicht synchronisiert werden: Unbekannte FounderOps-Priorität ${input.task.priority}.`);
  } else {
    const field = issueFields.get("Priority");
    const option = field?.options?.find((candidate) => candidate.name === priorityName);
    if (option) {
      await reconcileIssue("Priority", "SINGLE_SELECT", { singleSelectOptionId: option.id }, issueValues.get("Priority")?.optionId);
    } else {
      warnings.push(`Priority konnte nicht synchronisiert werden: Option ${priorityName} fehlt.`);
    }
  }

  const targetDate = input.task.fixedDate.trim();
  await reconcileIssue("Target date", "DATE", targetDate ? { dateValue: targetDate } : null, issueValues.get("Target date")?.value);

  return { changes, warnings };
}

const founderOpsProjectId = "findmydoc-founder-execution";

type ProjectMembershipData = {
  organization?: {
    projectV2?: { id: string; closed: boolean } | null;
  } | null;
  repository?: {
    issue?: {
      id: string;
      projectItems: {
        nodes: Array<{ id: string; isArchived: boolean; project: { id: string } }>;
      };
    } | null;
  } | null;
};

export async function loadGitHubProjectSettings(supabase: SupabaseClient) {
  const { data, error } = await supabase
    .from("projects")
    .select("github_project_owner,github_project_number")
    .eq("id", founderOpsProjectId)
    .single<{ github_project_owner: string | null; github_project_number: number | null }>();
  if (error || !data) throw new Error("FounderOps GitHub-Project-Konfiguration konnte nicht geladen werden.");
  if (!validGitHubProjectOwner(data.github_project_owner) || !validGitHubProjectNumber(data.github_project_number)) {
    throw new Error("FounderOps GitHub-Project-Konfiguration fehlt oder ist ungültig.");
  }
  return {
    owner: data.github_project_owner,
    number: data.github_project_number,
  };
}

export const loadFounderOpsGitHubProjectSettings = loadGitHubProjectSettings;

async function ensureProjectMembership({
  issueNumber,
  projectNumber,
  projectOwner,
  repository,
  token,
}: {
  issueNumber: number;
  projectNumber: number;
  projectOwner: string;
  repository: string;
  token: GitHubResourceCredential;
}) {
  const { owner: repositoryOwner, repo: repositoryName } = splitGitHubRepository(repository);
  const observed = await githubGraphql<ProjectMembershipData>({
    query: projectMembershipQuery,
    variables: {
      projectOwner,
      projectNumber,
      repositoryOwner,
      repositoryName,
      issueNumber,
    },
    token,
    operation: "read",
    errorMessage: "GitHub Project-Mitgliedschaft konnte nicht gelesen werden",
  });
  const project = observed.organization?.projectV2;
  if (!project) throw new Error(`GitHub Project ${projectOwner}#${projectNumber} wurde nicht gefunden oder ist für die App nicht erreichbar.`);
  if (project.closed) throw new Error(`GitHub Project ${projectOwner}#${projectNumber} ist geschlossen.`);
  const issue = observed.repository?.issue;
  if (!issue) throw new Error(`GitHub Issue ${repository}#${issueNumber} konnte für die Project-Aufnahme nicht gelesen werden.`);

  const existing = issue.projectItems.nodes.find((item) => item.project.id === project.id);
  if (existing) {
    if (existing.isArchived) {
      const unarchived = await githubGraphql<{
        unarchiveProjectV2Item?: { item?: { id: string } | null } | null;
      }>({
        query: unarchiveProjectItemMutation,
        variables: { projectId: project.id, itemId: existing.id },
        token,
        operation: "mutation",
        errorMessage: "GitHub Project-Mitgliedschaft konnte nicht wiederhergestellt werden",
      });
      if (unarchived.unarchiveProjectV2Item?.item?.id !== existing.id) {
        throw new Error(`GitHub Project-Item ${existing.id} wurde nicht wiederhergestellt.`);
      }
    }
    return { itemId: existing.id, projectId: project.id, issueId: issue.id };
  }

  const mutation = await githubGraphql<{
    addProjectV2ItemById?: { item?: { id: string } | null } | null;
  }>({
    query: addProjectItemMutation,
    variables: { projectId: project.id, contentId: issue.id },
    token,
    operation: "mutation",
    errorMessage: "GitHub Project-Mitgliedschaft konnte nicht erstellt werden",
  });
  const itemId = mutation.addProjectV2ItemById?.item?.id;
  if (!itemId) {
    throw new Error(
      `GitHub Issue ${repository}#${issueNumber} wurde nicht in Project ${projectOwner}#${projectNumber} aufgenommen.`,
    );
  }
  return { itemId, projectId: project.id, issueId: issue.id };
}

export async function projectTaskToFounderOpsGitHubProject({
  supabase,
  task,
  issueNumber,
  repository,
  token,
  requireStatus = false,
}: {
  supabase: SupabaseClient;
  task: Task;
  requireStatus?: boolean;
  issueNumber: number;
  repository: string;
  token: GitHubResourceCredential;
}) {
  const project = await loadGitHubProjectSettings(supabase);
  const item = await ensureProjectMembership({
    issueNumber,
    projectNumber: project.number,
    projectOwner: project.owner,
    repository,
    token,
  });
  return syncFounderOpsGitHubProjectFields({
    itemId: item.itemId,
    projectId: item.projectId,
    projectNumber: project.number,
    projectOwner: project.owner,
    issueId: item.issueId,
    requireStatus,
    task,
    token,
  }).catch((error) => {
    if (requireStatus) throw error;
    return { changes: [], warnings: [warningMessage("GitHub Project-Felder", error)] };
  });
}
