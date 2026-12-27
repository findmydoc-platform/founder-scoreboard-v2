import { fromMarkdown } from "mdast-util-from-markdown";
import { linkedTaskBrief } from "./github-brief-references";
import type { Task } from "./types";
import { canonicalizeProfileMentionsForGitHub, type MentionProfile, type MentionTeam } from "./mentions";

export type IssueContentTask = Pick<Task, "id" | "title" | "taskType"> & Partial<Pick<Task,
  "description" | "problemStatement" | "intendedOutcome" | "scopeConstraints" | "acceptanceCriteria" |
  "evidenceLink" | "evidenceLinks" | "githubRepo">>;
export type IssueContentContext = { appUrl?: string; mentionProfiles?: MentionProfile[]; mentionTeam?: MentionTeam };
export const GITHUB_ISSUE_BODY_LIMIT = 65_536;
export const GITHUB_ISSUE_TITLE_LIMIT = 256;

export function codepointLength(value: string) {
  return Array.from(value).length;
}
export type ContentLengthError = {
  field: string;
  actual: number;
  maximum: number;
  excess: number;
  message: string;
};

export function contentLengthError(field: string, value: string, maximum: number, label = field): ContentLengthError | null {
  const actual = codepointLength(value);
  if (actual <= maximum) return null;
  const excess = actual - maximum;
  const format = (number: number) => number.toLocaleString("de-DE");
  return {
    field, actual, maximum, excess,
    message: `${label} enthält ${format(actual)} von maximal ${format(maximum)} Zeichen. Bitte mindestens ${format(excess)} Zeichen kürzen.`,
  };
}

export function taskIssueTitle(task: IssueContentTask) {
  return `[${task.taskType === "sub_issue" ? "Sub-Issue" : "Deliverable"}] ${task.title}`;
}

export function renderGitHubIssueContent(task: IssueContentTask, context: IssueContentContext = {}) {
  return {
    title: taskIssueTitle(task),
    body: canonicalizeProfileMentionsForGitHub(
      taskIssueBody(task.taskType === "deliverable" || task.taskType === "sub_issue"
        ? { ...task, ...linkedTaskBrief(task, { githubRepo: task.githubRepo }) } : task, context.appUrl), context.mentionProfiles || [], context.mentionTeam,
    ),
  };
}

export function validateGitHubIssueContent(content: { title: string; body: string }) {
  return [
    contentLengthError("githubTitle", content.title, GITHUB_ISSUE_TITLE_LIMIT, "Der GitHub-Issue-Titel"),
    contentLengthError("githubBody", content.body, GITHUB_ISSUE_BODY_LIMIT, "Der GitHub-Issue-Body"),
  ].filter((error): error is ContentLengthError => error !== null);
}

export class GitHubContentLengthError extends Error {
  readonly retryable = false;
  constructor(readonly issues: ContentLengthError[]) {
    super(issues.map((issue) => issue.message).join(" "));
  }
}

export function assertGitHubIssueContent(content: { title: string; body: string }) {
  const errors = validateGitHubIssueContent(content);
  if (errors.length) throw new GitHubContentLengthError(errors);
}

function compactSection(title: string, rows: string[]) {
  const content = rows.filter(Boolean);
  return [briefSectionMarker(title), `## ${title}`, ...(content.length ? content : ["_Nicht gesetzt._"])];
}

function lines(value?: string) {
  return (value || "")
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => (line.startsWith("- ") || line.startsWith("* ") ? line : `- ${line}`));
}

function isPrivateHostname(hostname: string) {
  const value = hostname.toLowerCase();
  if (value === "localhost" || value === "0.0.0.0" || value === "::1" || value === "[::1]") return true;
  if (value.endsWith(".local") || value.endsWith(".internal") || value.endsWith(".lan") || value.endsWith(".test") || value.endsWith(".example")) return true;
  if (/^127\./.test(value) || /^10\./.test(value) || /^192\.168\./.test(value)) return true;
  const private172 = value.match(/^172\.(\d{1,2})\./);
  return Boolean(private172 && Number(private172[1]) >= 16 && Number(private172[1]) <= 31);
}

export function founderOpsTaskUrl(taskId: string, appUrl?: string) {
  const configured = appUrl?.trim();
  if (!configured) return "";

  try {
    const url = new URL(configured);
    if (url.protocol !== "https:" || isPrivateHostname(url.hostname)) return "";
    const basePath = url.pathname.replace(/\/$/, "");
    return `${url.origin}${basePath}/tasks/${encodeURIComponent(taskId)}`;
  } catch {
    return "";
  }
}

function sourceLine(task: IssueContentTask, appUrl?: string) {
  const taskUrl = founderOpsTaskUrl(task.id, appUrl);
  const source = taskUrl ? `[Open in FounderOps](${taskUrl})` : "FounderOps";
  return `Planning context: ${source}. GitHub issue sync keeps the working issue aligned.`;
}

function subIssueSourceLine(task: IssueContentTask, appUrl?: string) {
  const taskUrl = founderOpsTaskUrl(task.id, appUrl);
  return taskUrl ? `Source: [FounderOps](${taskUrl}).` : "Source: FounderOps.";
}

export function taskIssueMarker(taskId: string) {
  return `<!-- founderops-task-id:${taskId} -->`;
}

export const githubIssueBriefStart = "<!-- founderops-managed-brief -->";
export const githubIssueBriefHeadings = ["Context", "Problem Statement", "Intended Outcome", "Scope & Constraints", "Acceptance Criteria", "Evidence"] as const;
const briefSectionMarker = (heading: string) => `<!-- founderops-section:${heading} -->`;
const retiredBriefHeadings = new Set(["Evidence Required", "Definition of Done"]);

function optionalBriefSections(task: IssueContentTask) {
  const sections: string[] = [];
  const textSection = (title: string, value?: string) => {
    const content = value?.trim();
    if (content) sections.push(compactSection(title, [content]).join("\n"));
  };
  const listSection = (title: string, value?: string) => {
    const content = lines(value);
    if (content.length) sections.push(compactSection(title, content).join("\n"));
  };

  textSection("Context", task.description);
  textSection("Problem Statement", task.problemStatement);
  textSection("Intended Outcome", task.intendedOutcome);
  listSection("Scope & Constraints", task.scopeConstraints);
  listSection("Acceptance Criteria", task.acceptanceCriteria);
  listSection("Evidence", evidenceLinks(task).join("\n"));
  return sections;
}

function evidenceLinks(task: IssueContentTask) {
  return task.evidenceLinks?.length ? task.evidenceLinks : task.evidenceLink ? [task.evidenceLink] : [];
}

function taskIssueBody(task: IssueContentTask, appUrl?: string) {
  if (task.taskType === "sub_issue") {
    const sections = optionalBriefSections(task);
    return [
      githubIssueBriefStart,
      "",
      ...(sections.length ? [sections.join("\n\n"), ""] : []),
      "---",
      subIssueSourceLine(task, appUrl),
      taskIssueMarker(task.id),
    ].join("\n");
  }
  return [
    githubIssueBriefStart,
    "",
    ...(task.description?.trim() ? [...compactSection("Context", [task.description.trim()]), ""] : []),
    ...compactSection("Problem Statement", [task.problemStatement || ""]),
    "",
    ...compactSection("Intended Outcome", [task.intendedOutcome || ""]),
    "",
    ...compactSection("Scope & Constraints", lines(task.scopeConstraints)),
    "",
    ...compactSection("Acceptance Criteria", lines(task.acceptanceCriteria)),
    "",
    ...compactSection("Evidence", [...evidenceLinks(task)].map((url) => `- ${url}`)),
    "",
    "---",
    sourceLine(task, appUrl),
    taskIssueMarker(task.id),
  ].join("\n");
}

export function hasExactTaskIssueMarker(body: string, taskId: string) {
  const markers = body.match(/<!--\s*founderops-task-id:[^>]+?\s*-->/gi) || [];
  return markers.length === 1 && markers[0] === taskIssueMarker(taskId);
}

export function githubIssueManagedBody(body: string, taskId: string) {
  if (!hasExactTaskIssueMarker(body, taskId)) return null;
  const marker = taskIssueMarker(taskId);
  const end = body.indexOf(marker);
  const beforeMarker = body.slice(0, end);
  const footer = /(?:^|\n)---\r?\n(?:Planning context:|Source:)[^\r\n]*\r?\n$/u.exec(beforeMarker);
  if (!footer) return null;
  const start = body.indexOf(githubIssueBriefStart);
  if (start >= 0 && (start > footer.index || body.lastIndexOf(githubIssueBriefStart) !== start)) return null;
  const legacy = start < 0;
  return {
    legacy,
    before: legacy ? "" : body.slice(0, start).trim(),
    sections: body.slice(legacy ? 0 : start + githubIssueBriefStart.length, footer.index).trim(),
    after: body.slice(end + marker.length).trim(),
  };
}

export function githubIssueBriefSections(body: string, legacy = true) {
  const nodes = fromMarkdown(body).children;
  const boundaries = nodes.flatMap((node) => {
    const start = node.position?.start.offset;
    const end = node.position?.end.offset;
    if (start === undefined || end === undefined) return [];
    if (!legacy && node.type === "html") {
      const marker = /^<!-- founderops-section:([^>]+?) -->$/u.exec(node.value);
      return marker ? [{ name: marker[1], start, end }] : [];
    }
    if (legacy && node.type === "heading" && node.depth === 2) {
      return [{ name: body.slice(start, end).replace(/^##[ \t]+/u, "").trim(), start, end }];
    }
    return [];
  });
  return {
    prefix: body.slice(0, boundaries[0]?.start ?? body.length).trim(),
    sections: boundaries.map(({ name, start, end }, index) => {
      const next = boundaries[index + 1]?.start ?? body.length;
      const content = body.slice(end, next).trim();
      const heading = `## ${name}`;
      const hasHeading = legacy || content === heading || content.startsWith(`${heading}\n`) || content.startsWith(`${heading}\r\n`);
      return {
        name,
        hasHeading,
        value: legacy ? content : content.slice(heading.length).trim(),
        markdown: body.slice(start, next).trim(),
      };
    }),
  };
}

export function taskIssueUpdateBody(task: IssueContentTask, existingBody?: string | null, desiredBody = taskIssueBody(task)) {
  if (!existingBody?.trim()) return desiredBody;
  const marker = taskIssueMarker(task.id);
  const managed = githubIssueManagedBody(existingBody, task.id);
  if (!managed) {
    const start = existingBody.indexOf(githubIssueBriefStart);
    if (start >= 0) {
      const end = existingBody.indexOf(marker);
      if (end < start || existingBody.lastIndexOf(githubIssueBriefStart) !== start || !hasExactTaskIssueMarker(existingBody, task.id)) {
        throw new Error("Der verwaltete Abschnitt des GitHub Issues konnte nicht eindeutig abgegrenzt werden.");
      }
      return [existingBody.slice(0, start).trim(), desiredBody, existingBody.slice(end + marker.length).trim()].filter(Boolean).join("\n\n");
    }
    if (task.taskType === "sub_issue" && !optionalBriefSections(task).length) {
      return existingBody.includes(marker) ? existingBody : `${existingBody.trimEnd()}\n\n${marker}`;
    }
    return [existingBody.replace(marker, "").trim(), desiredBody].filter(Boolean).join("\n\n");
  }
  if (!managed.legacy) return [managed.before, desiredBody, managed.after].filter(Boolean).join("\n\n");

  const brief = githubIssueBriefSections(managed.sections);
  const currentHeadings = new Set<string>(githubIssueBriefHeadings);
  const unmanaged = brief.sections.flatMap((section) => {
    if (currentHeadings.has(section.name)) return [];
    if (!retiredBriefHeadings.has(section.name)) return [section.markdown];
    return (section.value.match(/https?:\/\/[^\s)<>]+/gu) || []).filter((url) => !desiredBody.includes(url));
  });
  return [brief.prefix, desiredBody, ...new Set(unmanaged), managed.after].filter(Boolean).join("\n\n");
}
