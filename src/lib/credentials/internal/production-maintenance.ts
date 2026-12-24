import "server-only";
import { maintenanceConfiguration, maintenanceFetch } from "./maintenance-rpc";

// No positive cache, even within a render. Never follow a redirect with service credentials.
export async function writesAllowed(): Promise<boolean> {
  const { url, key } = maintenanceConfiguration();
  if (!url || !key?.trim()) return false;
  try {
    const signal = AbortSignal.timeout(3000);
    const response = await maintenanceFetch(new URL("/rest/v1/rpc/production_maintenance_active", url), {
      method: "POST",
      headers: { apikey: key, authorization: `Bearer ${key}`, "content-type": "application/json" },
      body: "{}",
      signal,
      cache: "no-store",
      redirect: "error",
    });
    if (response.status !== 200 || response.redirected || !response.headers.get("content-type")?.toLowerCase().startsWith("application/json")) return false;
    if (await response.json() !== false) return false;
    const current = maintenanceConfiguration();
    return !signal.aborted && url === current.url && key === current.key;
  } catch {
    return false;
  }
}

export async function requireWritesAllowed() {
  if (!await writesAllowed()) throw new Error("FounderOps wird gewartet.");
}

export function maintenanceResponse() {
  return Response.json({
    code: "maintenance_active",
    error: "FounderOps wird gewartet. Bitte versuche es später erneut.",
  }, { status: 503, headers: { "Cache-Control": "no-store", "Retry-After": "60" } });
}
