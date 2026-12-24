import "server-only";
import { maintenanceResponse, requireWritesAllowed, writesAllowed } from "./production-maintenance";
import { runtimeObservationActive, observeProviderHttp, runtimeObservationScope } from "../../runtime-logging";
import type { SafeOperation } from "../../runtime-logging/output";

// Classification is private and finite. No input URL or credential enters telemetry.
export async function observedSupabaseFetch(input: RequestInfo | URL, init?: RequestInit, assertCurrent?: () => void): Promise<Response> {
  const method = (init?.method || (input instanceof Request ? input.method : "GET")).toUpperCase();
  if (method !== "GET" && method !== "HEAD" && !await writesAllowed()) return maintenanceResponse();
  assertCurrent?.();
  return dispatchSupabase(input, init);
}

// These two parameterless user RPCs are STABLE. Their Workspace preparation
// and permit release are separate writes and always take the normal guard.
export async function observedPreparedSessionFetch(request: Request, assertCurrent: () => void): Promise<Response> {
  const { origin } = new URL(request.url);
  if (request.method === "POST"
    && (request.url === origin + "/rest/v1/rpc/current_authenticated_profile"
      || request.url === origin + "/rest/v1/rpc/planning_board_publication_context")
    && request.headers.get("content-profile") === "public"
    && request.headers.get("content-type") === "application/json"
    && !request.headers.has("prefer")
    && await request.clone().text() === "{}") {
    const read = new Request(request, { redirect: "error", cache: "no-store" });
    assertCurrent();
    return dispatchSupabase(read);
  }
  return observedSupabaseFetch(request, undefined, assertCurrent);
}

// The private receipt store only inserts verified deliveries and reads their deduplication keys.
export const observedGitHubReceiptFetch: typeof fetch = (input, init) => {
  const request = new Request(input, init);
  const target = new URL(request.url);
  if (!["GET", "POST"].includes(request.method)
    || !["/rest/v1/github_webhook_deliveries", "/rest/v1/github_planning_webhook_deliveries"].includes(target.pathname)) {
    return Promise.resolve(maintenanceResponse());
  }
  return dispatchSupabase(request, { redirect: "error" });
};

const dispatchSupabase: typeof fetch = (input, init) => {
  try {
    const method = (init?.method || (input instanceof Request ? input.method : "GET")).toUpperCase();
    const pathname = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url).pathname;
    if (method === "GET" && pathname === "/auth/v1/user") {
      // Each live identity check must reach the provider. An explicit signal
      // opts out of GET memoization within a render without changing data caches.
      const inherited = init?.signal === null ? undefined : input instanceof Request ? input.signal : undefined;
      init = { ...init, signal: init?.signal ?? inherited ?? new AbortController().signal };
    }
  } catch { /* Let fetch retain its existing invalid-input failure semantics. */ }
  if (!runtimeObservationActive()) return fetch(input, init);
  let operation: SafeOperation = "supabase.other";
  try {
    const method = (init?.method || (input instanceof Request ? input.method : "GET")).toUpperCase();
    const calendar = runtimeObservationScope() === "calendar";
    const pathname = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url).pathname;
    if (pathname === "/auth/v1/.well-known/jwks.json") operation = "supabase.jwks";
    else if (pathname === "/auth/v1/user") operation = "supabase.user";
    else if (pathname === "/auth/v1/token") operation = "supabase.refresh";
    else if (pathname === "/auth/v1/settings") operation = "supabase.settings";
    else if (pathname === "/rest/v1/rpc/workspace_access_context") operation = "workspace.context";
    else if (pathname === "/rest/v1/rpc/workspace_calendar_entry") operation = "workspace.entry";
    else if (["/rest/v1/rpc/workspace_session_allowed", "/rest/v1/rpc/workspace_linking_session_allowed"].includes(pathname)) operation = "workspace.session";
    else if (["/rest/v1/rpc/workspace_calendar_prepare", "/rest/v1/rpc/workspace_dispatch_prepare"].includes(pathname)) operation = "workspace.dispatch.prepare";
    else if (pathname === "/rest/v1/rpc/workspace_issue_permit") operation = "workspace.permit.issue";
    else if (pathname === "/rest/v1/rpc/workspace_release_permit") operation = "workspace.permit.release";
    else if (pathname === "/rest/v1/rpc/current_authenticated_profile") operation = calendar ? "calendar.profile" : "supabase.db.identity.rpc";
    else if (pathname === "/rest/v1/profiles" && calendar) operation = "calendar.snapshot";
    else if (pathname === "/rest/v1/team_workweek_publications" && calendar) operation = "calendar.publications";
    else if (pathname.startsWith("/auth/v1/")) operation = "supabase.auth.other";
    else if (pathname.startsWith("/rest/v1/rpc/")) operation = "supabase.db.rpc";
    else if (pathname.startsWith("/rest/v1/")) {
      const read = method === "GET" || method === "HEAD";
      if (["/rest/v1/tasks", "/rest/v1/task_comments", "/rest/v1/task_dependencies"].includes(pathname)) operation = read ? "supabase.db.planning.read" : "supabase.db.planning.write";
      else if (["/rest/v1/profiles", "/rest/v1/github_app_user_tokens", "/rest/v1/google_workspace_connections"].includes(pathname)) operation = read ? "supabase.db.identity.read" : "supabase.db.identity.write";
      else operation = read ? "supabase.db.read" : "supabase.db.write";
    }
  } catch { /* An unrecognized attempt lowers coverage without leaking its input. */ }
  if (!runtimeObservationActive()) return fetch(input, init);
  return observeProviderHttp(operation, () => fetch(input, init));
};

export async function observedDirectoryFetch(operation: "directory.sts" | "directory.iam" | "directory.membership", input: string, init: RequestInit): Promise<Response> {
  await requireWritesAllowed();
  if (!runtimeObservationActive()) return fetch(input, init);
  return observeProviderHttp(operation, () => fetch(input, init));
}


export async function observedProviderFetch(operation: SafeOperation, input: RequestInfo | URL, init?: RequestInit, allowedStatuses?: readonly number[], assertCurrent?: () => void): Promise<Response> {
  await requireWritesAllowed();
  assertCurrent?.();
  if (!runtimeObservationActive()) return fetch(input, init);
  return observeProviderHttp(operation, () => fetch(input, init), allowedStatuses);
}
