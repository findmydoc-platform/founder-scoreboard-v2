import assert from "node:assert/strict";
import { afterEach, test, vi } from "vitest";
import { importTestModule } from "../../helpers/vitest-module.mjs";
afterEach(()=>vi.resetModules());
async function route({count=0,rows=[],stale=false,profilesFail=false,evidence=false,comments=[],reviews=[]}={}) {
 let imports=0,evidenceWrites=0,importedRows=[];
 const planning={ensureCollaborationActive:async()=>({ok:true}),readCollaborationTask:async()=>({data:{id:"task",task_type:"deliverable",assignee:"author",owner:"author",status:"In Arbeit",evidence_link:null,github_repo:"findmydoc-platform/management",github_issue_number:1},error:null}),updateImportedEvidence:async()=>{evidenceWrites++;return{error:stale?{code:"import_evidence_stale",message:"Evidence changed"}:null};},readRetiredReviewCommentMappings:async()=>({data:reviews,error:null}),readGitHubImportProfiles:async()=>({data:[],error:profilesFail?{message:"Profile read unavailable"}:null}),readGitHubMentionTeam:async()=>undefined,readExistingExternalComments:async()=>({data:[],error:null}),importExternalComments:async rows=>{imports++;importedRows=rows;return{data:{imported:0},error:null};},readImportedComments:async()=>({data:rows,error:null,count})};
 const {POST}=await importTestModule("src/app/api/tasks/[id]/github-comments/route.ts",{"server-only":{},"@/features/planning/server/planning-api-context":{requirePlanningContext:async()=>({ok:true,permission:{profile:{id:"author",platformRole:"ceo"}},planning})},"@/lib/credentials":{authorizeCredentialAction:async()=>({github:{}})},"@/lib/github":{getGitHubIssue:async()=>({number:1,html_url:"https://github.com/findmydoc-platform/management/issues/1",body:evidence?"## Evidence Link\nhttps://evidence.example.test":""}),isGitHubIssueApiUrl:(url,issue,repo)=>url===`https://api.github.com/repos/${repo}/issues/${issue}`,listGitHubIssueComments:async()=>comments}});
 const response=await POST(new Request("https://app.example.test/api/tasks/task/github-comments",{method:"POST"}),{params:Promise.resolve({id:"task"})});return{response,body:await response.json(),imports,evidenceWrites,importedRows};
}
for(const [count,coverage]of [[0,"complete"],[1001,"partial"],[null,"partial"]])test(`import result reports ${coverage} coverage for exact count ${count}`,async()=>{const result=await route({count});assert.equal(result.response.status,200);assert.equal(result.body.commentsCoverage,coverage);assert.deepEqual(result.body.comments,[]);});
test("stale Evidence comparison rejects before comment mutation without a false Evidence receipt",async()=>{const result=await route({stale:true,evidence:true});assert.equal(result.response.status,409);assert.equal(result.body.code,"github_import_evidence_stale");assert.equal(result.body.evidenceLink,undefined);assert.equal(result.imports,0);assert.equal(result.evidenceWrites,1);});
test("a subsequent failure after Evidence persistence does not claim a complete import",async()=>{const result=await route({profilesFail:true,evidence:true});assert.equal(result.response.status,500);assert.equal(result.evidenceWrites,1);assert.equal(result.body.evidenceLink,undefined);assert.equal(result.body.commentsCoverage,undefined);assert.equal(result.imports,0);});


test("manual import filters mapped Review mirrors and unrelated references before saving or notifying", async () => {
  const issueURL = "https://api.github.com/repos/findmydoc-platform/management/issues/1";
  const comment = (id, body, issue_url = issueURL) => ({ id, body, issue_url, user: { login: "author" },
    html_url: `https://github.com/findmydoc-platform/management/issues/1#issuecomment-${id}`, created_at: "2026-12-24T05:30:00Z" });
  const result = await route({ comments: [comment(12, "Edited to omit marker"), comment(13, "<!-- fmd-review-id:27 -->"),
    comment(14, "An ordinary comment"), comment(15, "A different issue", issueURL.replace(/1$/, "2"))], reviews: [
    { task_review_id: 26, github_issue_number: 1, github_comment_id: 12, github_comment_url: null },
    { task_review_id: 27, github_issue_number: null, github_comment_id: null, github_comment_url: null },
  ] });
  assert.equal(result.response.status, 200);
  assert.deepEqual(result.importedRows.map(({ externalId }) => externalId), ["14"]);
});
