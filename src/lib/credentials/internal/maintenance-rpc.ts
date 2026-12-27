import "server-only";

export function maintenanceConfiguration() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SECRET_KEY;
  return { url, key };
}

export function maintenanceFetch(input: URL, init: RequestInit) {
  return fetch(input, init);
}
