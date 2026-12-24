import { expect, test, vi } from "vitest";
import { importTestModule } from "../helpers/vitest-module.mjs";
import { withPlanningCredentialDatabase } from "./helpers/planning-credential-database";

test("detail evidence is scoped to active direct Sub-Issues and rejects a superseded link read", () => withPlanningCredentialDatabase(async fixture => {
  const { db, prefix, initiativeId } = fixture;
  const [parent, otherParent, source, empty, outside, missing] = ["parent", "other-parent", "source", "empty", "outside", "missing"].map(suffix => `${prefix}-${suffix}`);
  const owner = fixture.actors.founder.profileId;
  await db.query(`insert into public.tasks(id,project_id,title,task_type,parent_task_id,status,priority,owner,assignee)
    values ($1,'findmydoc-founder-execution','Result','deliverable',$6,'Offen','P2',$7,$7),
    ($2,'findmydoc-founder-execution','Other result','deliverable',$6,'Offen','P2',$7,$7),
    ($3,'findmydoc-founder-execution','Synthetic source','sub_issue',$1,'Offen','P2',$7,$7),
    ($4,'findmydoc-founder-execution','Without proof','sub_issue',$1,'Offen','P2',$7,$7),
    ($5,'findmydoc-founder-execution','Outside source','sub_issue',$2,'Offen','P2',$7,$7)`,
  [parent, otherParent, source, empty, outside, initiativeId, owner]);
  const firstUrl = "https://proof.example/current";
  const updatedUrl = "https://proof.example/updated";
  const prUrl = "https://github.com/example/project/pull/42";
  await db.query(`insert into public.task_links(task_id,type,label,url,position,metadata)
    values ($1,'evidence','Manual evidence',$3,0,'{}'),
    ($1,'github_pull_request','Relevant PR',$4,0,'{"repository":"example/project","number":42,"status":"merged"}'),
    ($2,'evidence','Unrelated proof','https://proof.example/unrelated',0,'{}')`, [source, outside, firstUrl, prUrl]);

  const { GET } = await importTestModule("src/app/api/tasks/[id]/detail-data/route.ts", { "server-only": {} });
  const read = (id: string, area: string, actor: "founder" | "unmapped" = "founder"): Promise<Response> =>
    GET(fixture.request(actor, `/api/tasks/${id}/detail-data?area=${area}`), { params: Promise.resolve({ id }) });
  const previous = await read(parent, "child-evidence");
  expect(previous.status).toBe(200);
  const old = await previous.json();
  expect(old.taskDetail).toMatchObject({
    readArea: "child-evidence",
    children: [],
    childEvidence: { count: 2, groups: [{ source: { id: source, title: "Synthetic source" } }] },
  });
  const initialEntries = old.taskDetail.childEvidence.groups[0].entries;
  expect(initialEntries.map((entry: { url: string }) => entry.url)).toEqual([prUrl, firstUrl]);
  expect(initialEntries[0].pullRequest).toMatchObject({ number: 42, status: "merged" });
  expect(old.taskDetail.authorityDeadline).toEqual(old.readAuthority.deadline);
  expect((await (await read(parent, "children")).json()).taskDetail).not.toHaveProperty("childEvidence");
  expect((await (await read(empty, "child-evidence")).json()).taskDetail.childEvidence).toEqual({ count: 0, groups: [] });
  expect((await read(missing, "child-evidence")).status).toBe(404);
  expect((await read(parent, "child-evidence", "unmapped")).status).toBe(403);

  const transport = globalThis.fetch;
  let entered!: () => void;
  let release!: () => void;
  const contentRead = new Promise<void>(resolve => { entered = resolve; });
  const continuePublication = new Promise<void>(resolve => { release = resolve; });
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const request = new Request(input, init);
    const response = await transport(request);
    if (new URL(request.url).pathname.endsWith("/task_links")) {
      entered();
      await continuePublication;
    }
    return response;
  });

  const pending = read(parent, "child-evidence");
  try {
    expect(await Promise.race([contentRead.then(() => "read"), pending.then(response => response.status)])).toBe("read");
    await db.query("update public.task_links set url=$2 where task_id=$1 and type='evidence'", [source, updatedUrl]);
  } finally { release(); }
  const rejected = await pending;
  expect(rejected.status).toBe(409);
  expect(await rejected.json()).not.toHaveProperty("taskDetail");

  const latest = await read(parent, "child-evidence");
  expect(latest.status).toBe(200);
  const refreshed = await latest.json();
  expect(refreshed.taskDetail.sourceRevision).not.toBe(old.taskDetail.sourceRevision);
  expect(refreshed.taskDetail.childEvidence.groups[0].entries.map((entry: { url: string }) => entry.url)).toEqual([prUrl, updatedUrl]);
}), 60_000);
