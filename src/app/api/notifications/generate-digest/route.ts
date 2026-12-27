import { NextResponse, type NextRequest } from "next/server";
import { authorizeCredentialAction } from "@/lib/credentials";
import { apiError, authzError, supabaseUnavailable } from "@/lib/api-response";

export async function POST(request: NextRequest) {
  try {
    const payload = await request.json().catch(() => null);
    const permission = await authorizeCredentialAction({
      credential: { kind: "notification-delivery-request", request },
      action: "notifications.digest.generate",
      limit: payload?.limit,
      dryRun: Boolean(payload?.dryRun),
    });
    if (!permission.ok) return permission.status === 501 ? supabaseUnavailable() : authzError(permission);
    const summary = await permission.digest.generate();
    return NextResponse.json({ ok: true, ...summary });
  } catch (error) {
    if (error instanceof Error && "status" in error && typeof error.status === "number") {
      return NextResponse.json({
        error: error.message,
        ...("code" in error && error.code ? { code: error.code } : {}),
      }, { status: error.status });
    }
    return apiError("Erinnerungen konnten nicht erstellt werden.", 500);
  }
}
