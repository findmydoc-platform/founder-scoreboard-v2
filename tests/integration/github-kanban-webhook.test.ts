import { createHmac, randomInt, randomUUID } from "node:crypto";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { NextRequest } from "next/server";
import { expect, test, vi } from "vitest";
import { importTestModule } from "../helpers/vitest-module.mjs";
import { projectObservation, syntheticGitHubProjection } from "./helpers/github-projection";
import { withPlanningCredentialDatabase } from "./helpers/planning-credential-database";

const repository = "findmydoc-platform/management";
const webhookSecret = "synthetic-kanban-webhook-secret";
const { projectId, statusFieldId } = projectObservation;
const options = [
  { id: "backlog-id", name: "Backlog", color: "GRAY", description: "" },
  { id: "progress", name: "In Progress", color: "YELLOW", description: "" },
  { id: "done", name: "Done", color: "GREEN", description: "" },
];

async function webhookIntake() {
  vi.stubEnv("GITHUB_APP_WEBHOOK_SECRET", webhookSecret);
  vi.stubEnv("GITHUB_APP_INSTALLATION_ID", "42");
  vi.stubEnv("GITHUB_WEBHOOK_ORGANIZATION_ID", "606");
  const next = await import("next/server");
  const route = await importTestModule("src/app/api/github/webhooks/route.ts", {
    "server-only": {},
    "next/server": { ...next, after: () => undefined },
  });
  return async (event: string, deliveryId: string, payload: unknown) => {
    const body = JSON.stringify(payload);
    const signature = createHmac("sha256", webhookSecret).update(body).digest("hex");
    return route.POST(new NextRequest("https://app.example.test/api/github/webhooks", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-github-delivery": deliveryId,
        "x-github-event": event,
        "x-hub-signature-256": `sha256=${signature}`,
      },
      body,
    }));
  };
}

async function simulateCorrectiveGitHubDispatch({ supabase, operationId }: { supabase: SupabaseClient; operationId: string }) {
  const lockToken = randomUUID();
  const queued = await supabase.rpc("claim_planning_github_projection_requests", {
    p_lock_token: lockToken, p_operation_id: operationId, p_limit: 10,
  });
  if (queued.error) throw queued.error;
  for (const job of queued.data || []) {
    const finalization = await supabase.rpc("finalize_planning_github_projection_request", {
      p_request_id: job.id, p_lock_token: lockToken, p_succeeded: true, p_result: { status: "synced" },
    });
    if (finalization.error) throw finalization.error;
  }
}

async function projectStatusChange(
  send: Awaited<ReturnType<typeof webhookIntake>>,
  deliveryId: string,
  projectItemId: string,
  contentId: string,
  issueNumber: number,
  time: string,
  from: number,
  to: number,
  senderId: number,
  signedOptions = true,
) {
  const payload = {
    action: "edited", organization: { id: 606, login: "findmydoc-platform" },
    projects_v2_item: { node_id: projectItemId, project_node_id: projectId, content_node_id: contentId, content_type: "Issue", updated_at: time },
    changes: { field_value: { field_node_id: statusFieldId, field_type: "single_select", field_name: "Status", project_number: 21,
      ...(signedOptions ? { from: options[from], to: options[to] } : { from: null, to: options[to] }),
    } },
    sender: { id: senderId, login: "mutable-login-is-not-used", type: "User" },
  };
  const observation = {
    repositoryFullName: repository, issueNumber, projectNodeId: projectId, projectItemNodeId: projectItemId,
    contentNodeId: contentId, projectItemActive: true, projectItemUpdatedAt: time, changedFieldName: "Status",
    changedFieldValue: options[to].name, changedFieldOptionId: options[to].id, changedFieldOptions: options,
  };
  expect((await send("projects_v2_item", deliveryId, payload)).status).toBe(202);
  return { payload, observation };
}

test.each(["same Issue", "relinked Issue"])("a rejected Project change retries after a concurrent edit: %s", scenario => withPlanningCredentialDatabase(async fixture => {
  const taskId = `${fixture.prefix}-concurrent-correction`;
  const deliveryId = randomUUID();
  const issueNumber = randomInt(1_000_000_000, 2_000_000_000);
  const issueUrl = `https://github.com/${repository}/issues/${issueNumber}`;
  const { projectItemId, contentId } = projectObservation;
  const time = new Date(Date.now() + 10_000).toISOString();
  const send = await webhookIntake();
  const { handle, providerWrites, issueTitles, statusOptions } = syntheticGitHubProjection(taskId, repository, issueNumber, "done");
  vi.stubGlobal("fetch", (input: RequestInfo | URL, init?: RequestInit) => handle(new Request(input, init)));
  const actor = fixture.actors.founder.profileId;
  const project = (await fixture.db.query("select github_project_owner,github_project_number from public.projects where id='findmydoc-founder-execution'")).rows[0];
  const state = async () => (await fixture.db.query(`select journal.status as delivery, job.status as projection,
    job.result->>'status' as result, job.attempts, task.status, task.placement, task.title
    from public.github_planning_webhook_deliveries journal
    join public.planning_github_projection_outbox job on job.source_delivery_id=journal.delivery_id
    join public.tasks task on task.id=job.task_id where journal.delivery_id=$1`, [deliveryId])).rows;
  const browser = await importTestModule("src/app/api/tasks/[id]/route.ts", { "server-only": {} });
  let editStatus = 0;
  const supabase = createClient(fixture.local.API_URL, fixture.local.SERVICE_ROLE_KEY, {
    // Let the real claim commit, then save an authorized board edit before the worker reads the task.
    global: { fetch: async (input, init) => {
      const request = new Request(input, init);
      const response = await handle(request);
      if (!editStatus && response.ok && new URL(request.url).pathname.endsWith("/rpc/claim_planning_github_projection_requests")) {
        const revision = (await fixture.db.query("select to_jsonb(updated_at) as revision from public.tasks where id=$1", [taskId])).rows[0].revision;
        const edit = await browser.PATCH(fixture.request("founder", `/api/tasks/${taskId}`, "PATCH", {
          expectedUpdatedAt: revision, title: "Current local title", placement: "board", status: "In Arbeit",
        }), { params: Promise.resolve({ id: taskId }) });
        editStatus = edit.status;
      }
      return response;
    } },
  });
  const processor = await importTestModule("src/lib/github-planning-webhook.ts", { "server-only": {} });
  try {
    await fixture.db.query("update public.projects set github_project_owner='findmydoc-platform',github_project_number=21 where id='findmydoc-founder-execution'");
    await fixture.db.query(`insert into public.tasks
      (id, project_id, title, task_type, status, placement, priority, owner, assignee, github_repo, github_issue_number, github_issue_url)
      values ($1,'findmydoc-founder-execution','Initial title','deliverable','Offen','backlog','P2',$2,$2,$3,$4,$5)`,
    [taskId, actor, repository, issueNumber, issueUrl]);
    const { observation } = await projectStatusChange(send, deliveryId, projectItemId, contentId, issueNumber, time, 0, 2, 606060);
    const processDelivery = () => processor.processGitHubPlanningWebhookDelivery({ deliveryId, supabase, loadProject: async () => observation });
    const latest = { status: "In Arbeit", placement: "board", title: "Current local title" };
    const first = await processDelivery();
    expect(editStatus).toBe(200);
    expect(await state()).toEqual([{ ...latest, delivery: "retry_scheduled", projection: "retry_scheduled", result: "failed", attempts: 1 }]);
    expect(first.kind).toBe("retry_scheduled");
    expect(providerWrites).toEqual([]);
    const makeReady = () => fixture.db.query("update public.planning_github_projection_outbox set available_at=now() where source_delivery_id=$1", [deliveryId]);
    if (scenario === "relinked Issue") {
      const replacement = issueNumber + 1;
      await fixture.db.query(`update public.tasks set github_issue_number=$1, github_issue_url=$2, updated_at=clock_timestamp()
        where id=$3`, [replacement, `https://github.com/${repository}/issues/${replacement}`, taskId]);
      const { dispatchPlanningGitHubProjections } = await importTestModule("src/features/planning-items/model/planning-items-github-projection.ts", { "server-only": {} });
      for (let attempt = 2; attempt <= 5; attempt++) {
        await makeReady();
        const report = await dispatchPlanningGitHubProjections({ supabase, operationId: `github-webhook:${deliveryId}` });
        expect(report.claimed).toBe(1);
        expect(report.results.get(taskId).code).toBe("github_sync_stale");
      }
      expect(await state()).toEqual([{ ...latest, delivery: "retry_scheduled", projection: "failed", result: "failed", attempts: 5 }]);
      await makeReady();
      expect((await dispatchPlanningGitHubProjections({ supabase, operationId: `github-webhook:${deliveryId}` })).claimed).toBe(0);
      expect(providerWrites).toEqual([]);
      return;
    }
    await makeReady();
    await fixture.db.query("update public.github_planning_webhook_deliveries set available_at=now() where delivery_id=$1", [deliveryId]);
    expect(await processDelivery()).toEqual({ kind: "processed", reason: "corrected_in_github" });
    expect(await state()).toEqual([{ ...latest, delivery: "processed", projection: "completed", result: "synced", attempts: 2 }]);
    expect(await processDelivery()).toEqual({ kind: "skipped" });
    expect(providerWrites).toEqual(["issue", "status"]);
    expect(statusOptions).toEqual(["progress"]);
    expect(issueTitles).toEqual([expect.stringContaining(latest.title)]);
  } finally {
    await fixture.db.query("delete from public.planning_github_projection_outbox where source_delivery_id=$1", [deliveryId]);
    await fixture.db.query("delete from public.github_planning_webhook_deliveries where delivery_id=$1", [deliveryId]);
    await fixture.db.query("update public.projects set github_project_owner=$1,github_project_number=$2 where id='findmydoc-founder-execution'", [project.github_project_owner, project.github_project_number]);
  }
}), 60_000);

test("signed Project status intent admits only the current Owner and preserves Backlog state on rejected or replayed changes", () => withPlanningCredentialDatabase(async fixture => {
  const supabase = createClient(fixture.local.API_URL, fixture.local.SERVICE_ROLE_KEY);
  const send = await webhookIntake();
  const processor = await importTestModule("src/lib/github-planning-webhook.ts", {
    "server-only": {},
    "@/features/planning-items/model/planning-items-github-projection": {
      dispatchPlanningGitHubProjections: simulateCorrectiveGitHubDispatch,
    },
  });
  const taskId = `${fixture.prefix}-github-deliverable`;
  const issueNumber = randomInt(1_000_000_000, 2_000_000_000);
  const issueUrl = `https://github.com/${repository}/issues/${issueNumber}`;
  const projectItemId = `PVTI_${fixture.prefix}`;
  const contentId = `I_${fixture.prefix}`;
  const ownerId = randomInt(1_000_000_000, 1_500_000_000);
  const otherId = randomInt(1_500_000_000, 2_000_000_000);
  const deliveryIds: string[] = [];
  await fixture.db.query(`insert into public.tasks
    (id, project_id, title, task_type, status, placement, priority, sort_order, owner, assignee, github_repo, github_issue_number, github_issue_url)
    values ($1, 'findmydoc-founder-execution', 'Synthetic GitHub Deliverable', 'deliverable', 'Blockiert', 'backlog', 'P3', 17, $2, $2, $3, $4, $5)`,
  [taskId, fixture.actors.founder.profileId, repository, issueNumber, issueUrl]);
  await fixture.db.query(`insert into public.github_app_user_tokens (profile_id, github_login, github_user_id, encrypted_access_token)
    values ($1, 'synthetic-owner', $2, $3), ($4, 'synthetic-other', $5, $6)`,
  [fixture.actors.founder.profileId, ownerId, fixture.encrypt("owner-fixture"), fixture.actors.other.profileId, otherId, fixture.encrypt("other-fixture")]);
  const task = async () => (await fixture.db.query("select status,placement,priority,sort_order,updated_at::text from public.tasks where id=$1", [taskId])).rows[0];
  const journal = async (deliveryId: string) => (await fixture.db.query("select status_reason from public.github_planning_webhook_deliveries where delivery_id=$1", [deliveryId])).rows[0].status_reason;
  const apply = async (from: number, to: number, senderId = ownerId, signedOptions = true) => {
    const time = new Date(Date.parse((await task()).updated_at) + 10_000).toISOString();
    const deliveryId = randomUUID();
    deliveryIds.push(deliveryId);
    const { payload, observation } = await projectStatusChange(send, deliveryId, projectItemId, contentId, issueNumber, time, from, to, senderId, signedOptions);
    const result = await processor.processGitHubPlanningWebhookDelivery({ deliveryId, supabase, loadProject: async () => observation });
    return { deliveryId, payload, observation, result };
  };
  try {
    const entered = await apply(0, 1);
    expect(entered.result).toEqual({ kind: "processed", reason: "founderops_updated" });
    expect(await task()).toMatchObject({ status: "In Arbeit", placement: "board", priority: "P3", sort_order: 17 });

    const unauthorized = await apply(1, 0, otherId);
    expect(unauthorized.result).toEqual({ kind: "processed", reason: "corrected_in_github" });
    expect(await task()).toMatchObject({ status: "In Arbeit", placement: "board" });
    expect(await journal(unauthorized.deliveryId)).toBe("change_not_authorized");

    const noEvidence = await apply(1, 2);
    expect(noEvidence.result).toEqual({ kind: "processed", reason: "corrected_in_github" });
    expect(await task()).toMatchObject({ status: "In Arbeit", placement: "board" });

    const parked = await apply(1, 0);
    expect(parked.result).toEqual({ kind: "processed", reason: "founderops_updated" });
    const saved = await task();
    expect(saved).toMatchObject({ status: "In Arbeit", placement: "backlog", priority: "P3", sort_order: 17 });
    expect((await send("projects_v2_item", entered.deliveryId, entered.payload)).status).toBe(200);
    expect(await processor.processGitHubPlanningWebhookDelivery({ deliveryId: entered.deliveryId, supabase, loadProject: async () => parked.observation })).toEqual({ kind: "skipped" });
    const stale = randomUUID();
    deliveryIds.push(stale);
    expect((await send("projects_v2_item", stale, entered.payload)).status).toBe(202);
    expect(await processor.processGitHubPlanningWebhookDelivery({ deliveryId: stale, supabase, loadProject: async () => parked.observation })).toEqual({ kind: "ignored", reason: "superseded" });
    expect(await task()).toEqual(saved);

    const unconfirmed = await apply(0, 1, ownerId, false);
    expect(await journal(unconfirmed.deliveryId)).toBe("project_status_intent_unconfirmed");
    expect(await task()).toEqual(saved);
    const browser = await importTestModule("src/app/api/tasks/[id]/route.ts", { "server-only": {} });
    const proof = ["https://example.test/first-proof", "https://example.test/second-proof"];
    const recorded = await browser.PATCH(fixture.request("founder", `/api/tasks/${taskId}`, "PATCH", {
      expectedUpdatedAt: (await fixture.db.query("select to_jsonb(updated_at) as revision from public.tasks where id=$1", [taskId])).rows[0].revision, evidenceLinks: proof,
    }), { params: Promise.resolve({ id: taskId }) });
    expect(recorded.status).toBe(200);
    expect((await apply(0, 1)).result).toEqual({ kind: "processed", reason: "founderops_updated" });
    const finished = await apply(1, 2);
    expect(finished.result).toEqual({ kind: "processed", reason: "founderops_updated" });
    expect(await task()).toMatchObject({ status: "Erledigt", placement: "board", priority: "P3", sort_order: 17 });
    expect((await fixture.db.query("select after_data from public.audit_log where entity_id=$1 and action='planning_item.completed'", [taskId])).rows).toMatchObject([
      { after_data: { completionEvidence: { url: proof[0], sourceTaskId: taskId } } },
    ]);
    expect((await fixture.db.query("select url from public.task_links where task_id=$1 and type='evidence' order by position,id", [taskId])).rows.map(({ url }) => url)).toEqual(proof);
    expect((await apply(2, 0)).result).toEqual({ kind: "processed", reason: "corrected_in_github" });
    expect(await task()).toMatchObject({ status: "Erledigt", placement: "board" });

    expect((await fixture.db.query("select count(*)::int as count from public.planning_github_projection_outbox where source_delivery_id=$1", [parked.deliveryId])).rows).toEqual([{ count: 1 }]);
  } finally {
    await fixture.db.query("delete from public.planning_github_projection_outbox where source_delivery_id=any($1)", [deliveryIds]);
    await fixture.db.query("delete from public.github_planning_webhook_deliveries where delivery_id=any($1)", [deliveryIds]);
  }
}), 60_000);

test("an old Review delivery without text never reappears or deletes its retained raw projection", () => withPlanningCredentialDatabase(async fixture => {
  const supabase = createClient(fixture.local.API_URL, fixture.local.SERVICE_ROLE_KEY);
  const send = await webhookIntake();
  const processor = await importTestModule("src/lib/github-issue-comment-webhook.ts", { "server-only": {} });
  const taskId = `${fixture.prefix}-review-history`;
  const issueNumber = randomInt(1_000_000_000, 2_000_000_000);
  const commentId = randomInt(3_000_000_000, 4_000_000_000);
  const oldReviewId = randomInt(4_000_000_000, 5_000_000_000);
  const url = `https://github.com/${repository}/issues/${issueNumber}#issuecomment-${commentId}`;
  const time = "2026-10-17T10:00:00Z";
  const deliveryId = randomUUID();
  await fixture.db.query(`insert into public.tasks (id, project_id, title, task_type, status, priority, owner, github_repo, github_issue_number)
    values ($1,'findmydoc-founder-execution','Synthetic retained history','deliverable','Offen','P2',$2,$3,$4)`,
  [taskId, fixture.actors.founder.profileId, repository, issueNumber]);
  await fixture.db.query(`insert into public.task_review_comment_imports (task_review_id,task_id,github_issue_number,github_comment_id,github_comment_url)
    values ($1,$2,$3,$4,$5)`, [oldReviewId, taskId, issueNumber, commentId, url]);
  await fixture.db.query(`insert into public.task_external_comments (task_id,source,external_id,author_login,body,html_url,created_at)
    values ($1,'github',$2,'synthetic-reviewer','Markerless copied text',$3,$4)`, [taskId, String(commentId), url, time]);
  const payload = {
    action: "edited", installation: { id: 42 }, repository: { id: 101, full_name: repository },
    issue: { id: 202, node_id: "I_review_fixture", number: issueNumber, updated_at: time },
    comment: { id: commentId, node_id: "IC_review_fixture", updated_at: time },
    sender: { id: 303, login: "synthetic-reviewer", type: "User" },
  };
  try {
    expect((await send("issue_comment", deliveryId, payload)).status).toBe(202);
    expect(await processor.processGitHubIssueCommentWebhookDelivery({ deliveryId,
      store: processor.createSupabaseGitHubIssueCommentWebhookStore(supabase),
      loadComment: async () => { throw new Error("Confirmed historical mirror reached the provider"); },
    })).toEqual({ kind: "ignored", reason: "app_mirrored_comment" });
    expect((await fixture.db.query("select body from public.task_external_comments where task_id=$1", [taskId])).rows).toEqual([{ body: "Markerless copied text" }]);
    expect((await fixture.db.query("select body from public.planning_visible_external_comments where task_id=$1", [taskId])).rows).toEqual([]);
    expect((await send("issue_comment", deliveryId, payload)).status).toBe(200);
  } finally {
    await fixture.db.query("delete from public.github_webhook_deliveries where delivery_id=$1", [deliveryId]);
  }
}), 60_000);
