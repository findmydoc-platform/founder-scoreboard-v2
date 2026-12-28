export function mockAccountLifecycle(
  mode: string,
  account?: { linked: boolean; workspaceEmail?: string; workspaceAvatarUrl?: string } | (() => Promise<Response>),
  respond?: (input: RequestInfo | URL, init?: RequestInit) => Response | Promise<Response> | undefined,
  onRead?: (area: "login-mode" | "account-state") => void,
) {
  const previous = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    if (String(input).includes("/api/auth/login-mode")) {
      onRead?.("login-mode");
      return Response.json({ mode });
    }
    if (String(input).includes("/api/auth/account-state")) {
      onRead?.("account-state");
      return typeof account === "function" ? account() : Response.json(account || { linked: false });
    }
    return respond?.(input, init) ?? previous(input, init);
  };
  return () => { globalThis.fetch = previous; };
}
