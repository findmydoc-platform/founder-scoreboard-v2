import { fromMarkdown } from "mdast-util-from-markdown";
import { parseEvidenceUrl } from "@/features/tasks/model/task-evidence-links";
import {
  codepointLength,
  contentLengthError,
  renderGitHubIssueContent,
  validateGitHubIssueContent,
  type ContentLengthError,
  type IssueContentContext,
  type IssueContentTask,
} from "@/lib/github-issue-content";

import { PLANNING_LONG_TEXT_LIMIT, PLANNING_TITLE_LIMIT } from "./planning-content-limits";
const briefFieldLabels = {
  description: "Kontext",
  problemStatement: "Problem",
  intendedOutcome: "Zielbild",
  scopeConstraints: "Umfang & Grenzen",
  acceptanceCriteria: "Abnahmekriterien",
} as const;

export function planningText(value: unknown): string {
  return typeof value === "string" || typeof value === "number" ? String(value).trim() : "";
}

export function planningCriteria(value: unknown): string {
  return Array.isArray(value) ? value.map(planningText).filter(Boolean).join("\n") : planningText(value);
}

type BriefMarkdownNode = {
  type: string;
  value?: string;
  url?: string;
  children?: readonly BriefMarkdownNode[];
};

function briefMarkdownLinks(value: string) {
  const links = new Set<string>();
  const include = (raw: string) => {
    const url = parseEvidenceUrl(raw);
    if (url) links.add(url.href);
  };
  const visit = (node: BriefMarkdownNode) => {
    if (node.url) include(node.url);
    if (node.type === "text" && node.value) {
      for (const match of node.value.matchAll(/https?:\/\/[^\s<>"\]]+/gi)) {
        const candidate = match[0].replace(/[.,;:!?]+$/, "");
        include(candidate.endsWith(")") && !candidate.includes("(") ? candidate.slice(0, -1) : candidate);
      }
    }
    node.children?.forEach(visit);
  };
  visit(fromMarkdown(value));
  return links;
}

export function preserveBriefLinks(previous: unknown, replacement: unknown) {
  const text = typeof replacement === "string" ? replacement : "";
  if (typeof previous !== "string" || !previous || previous === text || !/https?:\/\//i.test(previous)) return replacement;
  const updatedLinks = briefMarkdownLinks(text);
  const restored = [...briefMarkdownLinks(previous)].filter((link) => !updatedLinks.has(link));
  return restored.length ? [text, ...restored.map((url) => `<${url}>`)].filter(Boolean).join("\n\n") : replacement;
}

export function validatePlanningFields(task: IssueContentTask): ContentLengthError[] {
  const errors: ContentLengthError[] = [];
  const title = task.title.trim();
  const titleError = contentLengthError("title", title, PLANNING_TITLE_LIMIT, "Der Titel");
  if (titleError) errors.push(titleError);
  const titleLength = codepointLength(title);
  if (titleLength < 3) {
    errors.push({
      field: "title", actual: titleLength, maximum: PLANNING_TITLE_LIMIT, excess: 0,
      message: "Der Titel muss mindestens 3 Zeichen enthalten.",
    });
  }
  for (const [field, label] of Object.entries(briefFieldLabels)) {
    const value = task[field as keyof typeof briefFieldLabels]?.trim() || "";
    const error = contentLengthError(field, value, PLANNING_LONG_TEXT_LIMIT, `Das Feld "${label}"`);
    if (error) errors.push(error);
  }
  return errors;
}

export function validatePlanningContent(task: IssueContentTask, context: IssueContentContext = {}): ContentLengthError[] {
  const errors = validatePlanningFields(task);
  if (task.taskType === "deliverable" || task.taskType === "sub_issue") {
    errors.push(...validateGitHubIssueContent(renderGitHubIssueContent(task, context)));
  }
  return errors;
}

export function planningContentFromRow(row: Record<string, unknown>): IssueContentTask & { evidenceLinks: string[] } {
  const evidenceLinks = Array.isArray(row.evidence_links)
    ? row.evidence_links.filter((link): link is string => typeof link === "string")
    : typeof row.evidence_link === "string" && row.evidence_link ? [row.evidence_link] : [];
  return {
    id: String(row.id || ""),
    title: String(row.title || ""),
    taskType: row.task_type as IssueContentTask["taskType"],
    description: String(row.description || ""),
    problemStatement: String(row.problem_statement || ""),
    intendedOutcome: String(row.intended_outcome || ""),
    scopeConstraints: String(row.scope_constraints || ""),
    acceptanceCriteria: String(row.acceptance_criteria || ""),
    evidenceLink: evidenceLinks[0] || "",
    evidenceLinks,
    githubRepo: String(row.github_repo || ""),
  };
}
