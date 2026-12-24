import type { SupabaseClient } from "@supabase/supabase-js";
import { githubReviewMarkerId } from "@/features/tasks/model/github-comment-delivery-policy";

export type RetiredReviewComment = Readonly<{
  task_review_id: number;
  github_issue_number: number | null;
  github_comment_id: number | null;
  github_comment_url: string | null;
}>;

type Issue = Readonly<{ repositoryFullName: string; issueNumber: number }>;

export async function loadRetiredReviewComments(supabase: SupabaseClient, taskId: string) {
  const pageSize = 500;
  const mappings: RetiredReviewComment[] = [];
  for (let from = 0; ; from += pageSize) {
    const { data, error } = await supabase.from("task_review_comment_imports")
      .select("task_review_id,github_issue_number,github_comment_id,github_comment_url")
      .eq("task_id", taskId)
      .order("task_review_id")
      .range(from, from + pageSize - 1);
    if (error) throw new Error("Die übernommenen Review-Kommentare konnten nicht abgeglichen werden.");
    const page = (data || []) as RetiredReviewComment[];
    mappings.push(...page);
    if (page.length < pageSize) return mappings;
  }
}

export function isRetiredReviewMirror(
  mappings: readonly RetiredReviewComment[],
  { repositoryFullName, issueNumber }: Issue,
  comment: Readonly<{ id: number; body?: string }>,
) {
  const marker = githubReviewMarkerId(comment.body || "");
  const expectedUrl = `https://github.com/${repositoryFullName}/issues/${issueNumber}#issuecomment-${comment.id}`.toLowerCase();
  return mappings.some((mapping) => {
    if (mapping.github_issue_number !== null && mapping.github_issue_number !== issueNumber) return false;
    if (mapping.github_comment_url && mapping.github_comment_url.trim().toLowerCase() !== expectedUrl) return false;
    return mapping.github_comment_id === null ? marker === mapping.task_review_id : mapping.github_comment_id === comment.id;
  });
}
