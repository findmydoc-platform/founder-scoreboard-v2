import { vi } from "vitest";

// Existing unit protocols model a running workspace. Integration tests use the local database RPC.
vi.mock("@/lib/credentials/internal/maintenance-rpc", () => ({
  maintenanceConfiguration: () => ({ url: "https://synthetic-workspace.example.test", key: "synthetic-service" }),
  maintenanceFetch: async (target: URL, init: RequestInit) => {
    if (target.href !== "https://synthetic-workspace.example.test/rest/v1/rpc/production_maintenance_active"
      || init.method !== "POST" || init.body !== "{}") throw new Error("Unscripted maintenance request.");
    return Response.json(false);
  },
}));
