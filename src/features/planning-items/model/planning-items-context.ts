import type { PlanningPromptTemplate } from "./planning-prompt-templates";
import { normalizeStatus, normalizeSubIssueStatus } from "@/lib/status";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { AuthenticatedProfile, LinkedPullRequest } from "@/lib/types";
import { isDeliverablePlacement } from "./planning-item-domain";
import {
  FOUNDEROPS_PLANNING_PROJECT_ID,
  TEAM_PLANNING_ITEMS_FORBIDDEN_WRITES,
  TEAM_PLANNING_ITEMS_MAX_BATCH_SIZE,
  TEAM_PLANNING_ITEM_TYPES,
} from "@/features/planning-items/model/planning-items-contract";
import { loadAllSupabaseRows } from "@/features/planning-items/model/supabase-pagination";
import { ACTIVE_TASKS_TABLE } from "@/lib/planning-read-model";
import { canonicalPlanningDependency } from "@/features/planning-items/model/planning-items-team-dependency-contract";
import { parseEvidenceUrl } from "@/features/tasks/model/task-evidence-links";

type SupabaseServer = SupabaseClient;

type TaskContextRow = {
  id: string;
  title: string;
  description: string | null;
  problem_statement: string | null;
  intended_outcome: string | null;
  scope_constraints: string | null;
  acceptance_criteria: string | null;
  task_type: "epic" | "initiative" | "deliverable" | "sub_issue" | null;
  parent_task_id: string | null;
  status: string | null;
  priority: string | null;
  placement: string | null;
  owner: string | null;
  assignee: string | null;
  created_by: string | null;
  workstream: string | null;
  fixed_date: string | null;
  evidence_link: string | null;
  github_repo: string | null;
  github_issue_sync_status: string | null;
  approval_status: string | null;
  approval_revision: number | null;
  target_date: string | null;
  sort_order: number | null;
  updated_at: string | null;
};

type StrategyRow = {
  task_id: string;
  goal: string | null;
  success_criteria: string | null;
  scope_constraints: string | null;
};

type RaciRow = {
  task_id: string;
  profile_id: string;
  role: "accountable" | "responsible" | "consulted" | "informed";
  sort_order: number;
};

type RelationshipContextRow = {
  id: number;
  task_id: string;
  related_task_id: string;
  relation_type: string;
  note: string | null;
};

type TaskEvidenceLinkRow = {
  task_id: string;
  type: string;
  url: string;
  label: string;
  metadata: Record<string, unknown> | null;
};

function readTaskEvidence(task: TaskContextRow, links: TaskEvidenceLinkRow[]) {
  const manual = new Map<string, string>();
  const pullRequests: LinkedPullRequest[] = [];
  for (const link of links) {
    if (link.type === "evidence") {
      const key = link.url.toLowerCase();
      if (!manual.has(key)) manual.set(key, link.url);
    } else if (link.type === "github_pull_request" && link.metadata && parseEvidenceUrl(link.url)) {
      const { repository, number, status, mergedAt } = link.metadata;
      const pullNumber = typeof number === "number" || typeof number === "string" ? Number(number) : NaN;
      if (typeof repository !== "string" || !repository.trim() || !Number.isInteger(pullNumber) || pullNumber <= 0) continue;
      if (status !== "open" && status !== "merged" && status !== "closed") continue;
      pullRequests.push({
        url: link.url,
        title: link.label,
        repository,
        number: pullNumber,
        status,
        ...(typeof mergedAt === "string" && mergedAt ? { mergedAt } : {}),
      });
    }
  }
  const legacy = task.evidence_link?.trim();
  const evidenceLinks = manual.size ? [...manual.values()] : legacy ? [legacy] : [];
  return {
    evidenceLinks,
    evidenceLink: evidenceLinks[0] || "",
    linkedPullRequests: pullRequests,
    valid: evidenceLinks.some(parseEvidenceUrl) || pullRequests.length > 0,
  };
}

function countByTask(rows: Array<{ task_id: string }>) {
  const counts = new Map<string, number>();
  for (const row of rows) counts.set(row.task_id, (counts.get(row.task_id) || 0) + 1);
  return counts;
}

function groupByTask<T extends { task_id: string }>(rows: T[]) {
  const grouped = new Map<string, T[]>();
  for (const row of rows) {
    const bucket = grouped.get(row.task_id) || [];
    bucket.push(row);
    grouped.set(row.task_id, bucket);
  }
  return grouped;
}

export function relationStatsByTask(rows: Array<{ task_id: string; related_task_id: string; relation_type: string }>) {
  const stats = new Map<string, { count: number; blocks: number; blockedBy: number }>();
  const ensure = (taskId: string) => {
    const current = stats.get(taskId) || { count: 0, blocks: 0, blockedBy: 0 };
    stats.set(taskId, current);
    return current;
  };
  for (const relation of rows) {
    ensure(relation.task_id).count += 1;
    if (relation.related_task_id !== relation.task_id) ensure(relation.related_task_id).count += 1;
    if (relation.relation_type === "blocks") {
      ensure(relation.task_id).blocks += 1;
      if (relation.related_task_id !== relation.task_id) ensure(relation.related_task_id).blockedBy += 1;
    }
    if (relation.relation_type === "blocked_by") {
      ensure(relation.task_id).blockedBy += 1;
      if (relation.related_task_id !== relation.task_id) ensure(relation.related_task_id).blocks += 1;
    }
  }
  return stats;
}

function strategyFor(task: TaskContextRow, strategy?: StrategyRow) {
  if (task.task_type !== "initiative") return undefined;
  return {
    goal: strategy?.goal || task.description || "",
    successCriteria: strategy?.success_criteria || "",
    scopeConstraints: strategy?.scope_constraints || task.scope_constraints || "",
  };
}

function raciFor(rows: RaciRow[] = []) {
  return rows
    .slice()
    .sort((left, right) => left.sort_order - right.sort_order || left.profile_id.localeCompare(right.profile_id))
    .map((row) => ({ profileId: row.profile_id, role: row.role, sortOrder: row.sort_order }));
}

async function readPromptTemplates(supabase: SupabaseServer, profileId: string) {
  const { data, error } = await supabase.rpc("planning_prompt_templates_for_profile", {
    p_profile_id: profileId,
  }).returns<PlanningPromptTemplate[]>();
  if (error) throw error;
  return data ?? [];
}

export async function buildPlanningItemsContext(supabase: SupabaseServer, actor: AuthenticatedProfile) {
  const [profiles, tasks, strategies, raciAssignments, blockers, relations, comments, externalComments, evidenceLinks, promptTemplates] = await Promise.all([
    loadAllSupabaseRows((from, to) => supabase.from("profiles").select("id,name").order("name").order("id").range(from, to)),
    loadAllSupabaseRows<TaskContextRow>((from, to) => supabase
      .from(ACTIVE_TASKS_TABLE)
      .select("id,title,description,problem_statement,intended_outcome,scope_constraints,acceptance_criteria,task_type,parent_task_id,status,placement,priority,owner,assignee,created_by,workstream,fixed_date,evidence_link,github_repo,github_issue_sync_status,approval_status,approval_revision,target_date,sort_order,updated_at")
      .eq("project_id", FOUNDEROPS_PLANNING_PROJECT_ID)
      .order("sort_order")
      .order("id")
      .range(from, to)),
    loadAllSupabaseRows<StrategyRow>((from, to) => supabase
      .from("planning_item_strategy")
      .select("task_id,goal,success_criteria,scope_constraints")
      .order("task_id")
      .range(from, to)),
    loadAllSupabaseRows<RaciRow>((from, to) => supabase
      .from("planning_item_raci_assignments")
      .select("task_id,profile_id,role,sort_order")
      .order("task_id")
      .order("sort_order")
      .range(from, to)),
    loadAllSupabaseRows((from, to) => supabase.from("task_blockers").select("task_id,status,reason,impact,created_at").order("created_at", { ascending: false }).order("id", { ascending: false }).range(from, to)),
    loadAllSupabaseRows<RelationshipContextRow>((from, to) => supabase.from("task_relationship_edges").select("id,task_id,related_task_id,relation_type,note").order("id").range(from, to)),
    loadAllSupabaseRows((from, to) => supabase.from("task_comments").select("task_id").order("id").range(from, to)),
    loadAllSupabaseRows((from, to) => supabase.from("planning_visible_external_comments").select("task_id").order("id").range(from, to)),
    loadAllSupabaseRows<TaskEvidenceLinkRow>((from, to) => supabase
      .from("task_links")
      .select("task_id,type,url,label,metadata")
      .in("type", ["evidence", "github_pull_request"])
      .order("task_id")
      .order("position")
      .order("id")
      .range(from, to)),
    readPromptTemplates(supabase, actor.id),
  ]);

  const blockersByTaskId = groupByTask(blockers);
  const strategiesByTaskId = new Map(strategies.map((strategy) => [strategy.task_id, strategy]));
  const raciByTaskId = groupByTask(raciAssignments);
  const evidenceLinksByTaskId = groupByTask(evidenceLinks);
  const evidenceByTaskId = new Map(tasks.map((task) => [task.id, readTaskEvidence(task, evidenceLinksByTaskId.get(task.id) || [])]));
  const parentsWithChildEvidence = new Set(tasks
    .filter((task) => task.task_type === "sub_issue" && evidenceByTaskId.get(task.id)?.valid)
    .map((task) => task.parent_task_id));
  const relationStats = relationStatsByTask(relations);
  const planningItemIds = new Set(tasks.map((task) => task.id));
  const dependencies = relations.flatMap((relation) => {
    if (!planningItemIds.has(relation.task_id) || !planningItemIds.has(relation.related_task_id)) return [];
    const dependency = canonicalPlanningDependency({
      id: relation.id,
      taskId: relation.task_id,
      relatedTaskId: relation.related_task_id,
      relationType: relation.relation_type,
      note: relation.note,
    });
    return dependency ? [dependency] : [];
  });
  const internalCommentCounts = countByTask(comments);
  const externalCommentCounts = countByTask(externalComments);
  const items = tasks.map((task) => {
    const itemType = task.task_type || "deliverable";
    const isSubIssue = itemType === "sub_issue";
    const isStrategic = itemType === "epic" || itemType === "initiative";
    const description = isSubIssue && !task.description?.trim()
      ? task.problem_statement || ""
      : task.description || "";
    const taskBlockers = blockersByTaskId.get(task.id) || [];
    const openBlockers = taskBlockers.filter((blocker) => blocker.status === "open");
    const taskRelationStats = relationStats.get(task.id) || { count: 0, blocks: 0, blockedBy: 0 };
    const strategy = strategyFor(task, strategiesByTaskId.get(task.id));
    const raciAssignmentsForItem = raciFor(raciByTaskId.get(task.id));
    const evidence = evidenceByTaskId.get(task.id)!;
    const status = isStrategic ? normalizeStatus(task.status || "") : normalizeSubIssueStatus(task.status || "");

    return {
      id: task.id,
      itemType,
      title: task.title,
      description,
      parentTaskId: task.parent_task_id || "",
      status,
      ...(itemType === "deliverable" && isDeliverablePlacement(task.placement) ? { placement: task.placement } : {}),
      priority: itemType === "epic" ? "" : task.priority || "P2",
      ownerId: task.owner || "",
      assigneeId: task.assignee || "",
      createdById: task.created_by || "",
      targetDate: task.target_date || "",
      sortOrder: task.sort_order || 0,
      strategy,
      raciAssignments: raciAssignmentsForItem,
      ...(itemType === "initiative" ? {
        approvalStatus: task.approval_status || "proposed",
        approvalRevision: Number(task.approval_revision || 1),
      } : {}),
      workstream: isStrategic || isSubIssue ? "" : task.workstream || "",
      fixedDate: itemType === "deliverable" ? task.fixed_date || "" : "",
      problemStatement: task.problem_statement || (isSubIssue ? "" : task.description || ""),
      intendedOutcome: task.intended_outcome || "",
      scopeConstraints: task.scope_constraints || "",
      acceptanceCriteria: task.acceptance_criteria || "",
      ...(!isStrategic ? {
        evidenceLinks: evidence.evidenceLinks,
        evidenceLink: evidence.evidenceLink,
        linkedPullRequests: evidence.linkedPullRequests,
      } : {}),
      githubRepo: isStrategic ? "" : task.github_repo || "",
      githubIssueSyncStatus: isStrategic ? "not_applicable" : task.github_issue_sync_status || "not_synced",
      updatedAt: task.updated_at || "",
      evidencePresent: itemType === "deliverable" && Boolean(evidence.valid || parentsWithChildEvidence.has(task.id)),
      canCreateSubIssue: itemType === "deliverable" && status !== "Erledigt",
      blockers: {
        openCount: openBlockers.length,
        latestReason: openBlockers[0]?.reason || "",
        latestImpact: openBlockers[0]?.impact || "",
      },
      comments: {
        internalCount: internalCommentCounts.get(task.id) || 0,
        externalCount: externalCommentCounts.get(task.id) || 0,
      },
      relations: taskRelationStats,
    };
  });

  const epics = items.filter((item) => item.itemType === "epic");
  const initiatives = items.filter((item) => item.itemType === "initiative");
  const deliveryItems = items.filter((item) => item.itemType === "deliverable" || item.itemType === "sub_issue");

  return {
    actor: { id: actor.id, name: actor.name, platformRole: actor.platformRole },
    constraints: {
      allowedItemTypes: ["ceo", "deputy"].includes(actor.platformRole)
        ? TEAM_PLANNING_ITEM_TYPES
        : TEAM_PLANNING_ITEM_TYPES.filter((itemType) => itemType === "deliverable" || itemType === "sub_issue"),
      maxBatchSize: TEAM_PLANNING_ITEMS_MAX_BATCH_SIZE,
      forbiddenWrites: TEAM_PLANNING_ITEMS_FORBIDDEN_WRITES,
      subIssuePolicy: "open-deliverable",
    },
    profiles: profiles.map((profile) => ({ id: profile.id, name: profile.name })),
    dependencies,
    promptTemplates,
    items,
    epics,
    initiatives,
    tasks: deliveryItems,
  };
}
