import { observeRuntimeHandler, observeRuntimePreparation } from "@/lib/runtime-logging";
import { resolveTaskGitHubRepository } from "@/lib/github-repositories";
import { NextResponse, type NextRequest } from "next/server";
import { requirePlanningContext } from "@/features/planning/server/planning-api-context";
import { getGitHubIssue, isGitHubIssueApiUrl, listGitHubIssueComments } from "@/lib/github";
import { authorizeCredentialAction, type GitHubInstallationCapability } from "@/lib/credentials";
import { parseGitHubIssueUrl, resolveGitHubIssueNumber } from "@/lib/github-issue-reference";
import { resolveGitHubCommentMentionSnapshot } from "@/lib/github-comment-mention-snapshot";
import { apiError } from "@/lib/api-response";
import { taskDetailPermissions } from "@/features/tasks/model/task-detail-permissions";
import { isRetiredReviewMirror } from "@/lib/github-retired-review-comments";
import { githubCommentMarkerId } from "@/features/tasks/model/github-comment-delivery-policy";

function extractEvidenceFromIssueBody(body: string) {
  const match = body.match(/##\s*Evidence Link[^\n]*\n([\s\S]*?)(?=\n##\s+|$)/i);
  if (!match) return "";
  const evidence = match[1].trim();
  if (!evidence || /^_?No response\.?_?$/i.test(evidence)) return "";
  try {
    const url = new URL(evidence);
    return evidence.length <= 2048 && !/\s/u.test(evidence) && (url.protocol === "https:" || url.protocol === "http:") ? evidence : "";
  } catch {
    return "";
  }
}

async function handlePOST(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  const apiContext = await requirePlanningContext(request, "planning.github-comments.import", id);
  if (!apiContext.ok) return apiContext.response;

  const { permission, planning } = apiContext;

  const activeItem = await planning.ensureCollaborationActive();
  if (!activeItem.ok) return apiError(activeItem.error, activeItem.status);

  const { data: task, error: taskError } = await planning.readCollaborationTask();

  if (taskError || !task) return apiError("Aufgabe wurde nicht gefunden.", 404);
  if (task.task_type === "epic" || task.task_type === "initiative") {
    return apiError("Strategische Planungselemente haben keine GitHub-Kommentare.", 400);
  }

  const target = resolveTaskGitHubRepository(task.task_type, task.github_repo);
  if (!target.ok) return apiError(target.error, 409);
  const repositoryFullName = target.repository;
  let issueNumber: number | null;
  try {
    issueNumber = resolveGitHubIssueNumber(task, { repository: repositoryFullName, requireConsistent: true });
  } catch {
    return apiError("GitHub-Issue-Verknüpfung ist widersprüchlich.", 409);
  }
  if (!issueNumber) return apiError("Diese Aufgabe hat noch kein GitHub Issue.", 409);

  let githubInstallationToken: GitHubInstallationCapability;
  try {
    githubInstallationToken = (await authorizeCredentialAction({ credential: { kind: "github-installation" }, action: "github.issue.read", target: { repositories: [repositoryFullName] } })).github;
  } catch (tokenError) {
    const message = tokenError instanceof Error ? tokenError.message : "GitHub-Verbindung konnte nicht geprüft werden.";
    return apiError(message, 401);
  }

  let githubComments: Awaited<ReturnType<typeof listGitHubIssueComments>>;
  let importedEvidenceLink = "";
  try {
    const [issue, comments] = await Promise.all([
      getGitHubIssue(issueNumber, githubInstallationToken, repositoryFullName),
      listGitHubIssueComments(issueNumber, githubInstallationToken, repositoryFullName),
    ]);
    const reference = parseGitHubIssueUrl(issue.html_url);
    if (issue.pull_request || issue.number !== issueNumber || reference?.number !== issueNumber || reference.repository.toLowerCase() !== repositoryFullName.toLowerCase()) {
      return apiError("Geladenes GitHub Issue stimmt nicht mit der Aufgabe überein.", 409);
    }
    githubComments = comments.filter((comment) => isGitHubIssueApiUrl(comment.issue_url || "", issueNumber, repositoryFullName));
    importedEvidenceLink = extractEvidenceFromIssueBody(issue.body || "");
    const evidenceIssue = parseGitHubIssueUrl(importedEvidenceLink);
    if (evidenceIssue?.number === issueNumber && evidenceIssue.repository.toLowerCase() === repositoryFullName.toLowerCase()) importedEvidenceLink = "";
  } catch (githubError) {
    const message = githubError instanceof Error ? githubError.message : "GitHub-Kommentare konnten nicht geladen werden.";
    return observeRuntimePreparation(() => NextResponse.json(
      {
        error: `${message}. Falls es danach weiter fehlschlägt, muss die GitHub App Zugriff auf findmydoc-platform/management haben.`,
      },
      { status: 502 },
    ));
  }

  const { data: retiredReviews, error: retiredReviewsError } = await planning.readRetiredReviewCommentMappings();
  if (retiredReviewsError) return apiError(retiredReviewsError.message, 500);

  const currentEvidence = String(task.evidence_link || "").trim();
  const evidencePermissions = taskDetailPermissions({
    task: {
      assignee: task.assignee || "",
      assigneeId: task.assignee || "",
      owner: task.owner || "",
      ownerId: task.owner || "",
      status: task.status || "",
      taskType: task.task_type === "sub_issue" ? "sub_issue" : "deliverable",
    },
    profile: permission.profile,
    unrestricted: !permission.profile,
  });
  if (task.task_type === "deliverable" && importedEvidenceLink && evidencePermissions.canEditEvidence && (!currentEvidence || currentEvidence === String(task.issue_url || "").trim())) {
    const { error: evidenceError } = await planning.updateImportedEvidence(importedEvidenceLink);
    if (evidenceError) return evidenceError.code === "import_evidence_stale"
      ? NextResponse.json({ error: evidenceError.message, code: "github_import_evidence_stale" }, { status: 409 })
      : apiError(evidenceError.message, 500);
  } else {
    importedEvidenceLink = "";
  }
  const [{ data: profiles, error: profilesError }, mentionTeam] = await Promise.all([
    planning.readGitHubImportProfiles(),
    planning.readGitHubMentionTeam(),
  ]);
  if (profilesError) return apiError(profilesError.message, 500);
  const mentionProfiles = (profiles || []).map((profile) => ({
    id: profile.id,
    name: profile.name,
    githubLogin: profile.github_login,
  }));
  const importableComments = githubComments.filter((comment) => comment.body?.trim() && !githubCommentMarkerId(comment.body)
    && !isRetiredReviewMirror(retiredReviews || [], { repositoryFullName, issueNumber }, comment));
  const externalIds = importableComments.map((comment) => String(comment.id));
  let existingCommentRows: Array<{
    external_id: string;
    author_login: string;
    body: string;
    source_updated_at: string;
    mention_recipient_profile_ids: string[];
    mention_recipients_initialized: boolean;
  }> = [];
  if (externalIds.length) {
    const { data: existingComments, error: existingCommentsError } = await planning.readExistingExternalComments(externalIds);
    if (existingCommentsError) return apiError(existingCommentsError.message, 500);
    existingCommentRows = existingComments || [];
  }
  const existingCommentsByExternalId = new Map(existingCommentRows.map((comment) => [comment.external_id, comment]));
  const importedAt = new Date().toISOString();
  const externalRows = importableComments
    .map((comment) => {
      const authorLogin = comment.user?.login || "github-user";
      const existing = existingCommentsByExternalId.get(String(comment.id));
      const mentionSnapshot = resolveGitHubCommentMentionSnapshot({
        authorLogin,
        body: comment.body,
        profiles: mentionProfiles,
        team: mentionTeam,
        existing: existing ? {
          authorLogin: existing.author_login,
          body: existing.body,
          sourceUpdatedAt: existing.source_updated_at,
          mentionRecipientProfileIds: existing.mention_recipient_profile_ids || [],
          mentionRecipientsInitialized: existing.mention_recipients_initialized,
        } : undefined,
      });
      return {
        externalId: String(comment.id),
        authorLogin,
        authorAvatarUrl: comment.user?.avatar_url || "",
        actorProfileId: mentionSnapshot.actorProfileId,
        mentionRecipientProfileIds: mentionSnapshot.mentionRecipientProfileIds,
        baselineMentionRecipientProfileIds: mentionSnapshot.baselineMentionRecipientProfileIds,
        baselineSourceUpdatedAt: mentionSnapshot.baselineSourceUpdatedAt,
        body: mentionSnapshot.normalizedBody.trim(),
        htmlUrl: comment.html_url || "",
        createdAt: comment.created_at,
        sourceUpdatedAt: comment.updated_at || comment.created_at,
        importedAt,
      };
    });

  const { data: importResult, error: importError } = await planning.importExternalComments(externalRows);
  if (importError) return apiError(importError.message, 500);

  const { data: importedComments, error: importedError, count: importedCount } = await planning.readImportedComments();

  if (importedError) return apiError(importedError.message, 500);

  return observeRuntimePreparation(() => NextResponse.json({
    ok: true,
    imported: Number(importResult?.imported || 0),
    evidenceLink: importedEvidenceLink,
    commentsCoverage: typeof importedCount === "number" && importedCount === (importedComments || []).length ? "complete" : "partial",
    comments: (importedComments || []).map((comment) => ({
      id: comment.id,
      taskId: comment.task_id,
      source: comment.source,
      externalId: comment.external_id,
      authorLogin: comment.author_login,
      authorAvatarUrl: comment.author_avatar_url || "",
      body: comment.body,
      htmlUrl: comment.html_url || "",
      createdAt: comment.created_at,
      importedAt: comment.imported_at,
    })),
  }));
}

export const POST = observeRuntimeHandler("task.github-comments", handlePOST);
