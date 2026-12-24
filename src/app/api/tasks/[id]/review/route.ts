import { NextResponse, type NextRequest } from "next/server";
import { requirePlanningContext } from "@/features/planning/server/planning-api-context";
const noStore = { "Cache-Control": "private, no-store" };

const reviewBasisFailures = {
  forbidden: { status: 403, code: "review_basis_denied", error: "Diese Review-Grundlage ist nicht verfügbar." },
  notFound: { status: 404, code: "review_target_not_found", error: "Das Deliverable wurde nicht gefunden." },
  stale: { status: 409, code: "stale_review_basis", error: "Die Review-Grundlage hat sich geändert. Bitte aktualisieren." },
  unavailable: { status: 503, code: "review_basis_unavailable", error: "Die Review-Grundlage konnte nicht vollständig geprüft werden." },
} as const;

function reviewBasisFailure(status: keyof typeof reviewBasisFailures) {
  const failure = reviewBasisFailures[status];
  return NextResponse.json({ code: failure.code, error: failure.error }, { status: failure.status, headers: noStore });
}

export async function GET(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  const apiContext = await requirePlanningContext(request, "planning.review.basis.read", id);
  if (!apiContext.ok) return apiContext.response;
  const result = await apiContext.planning.loadDeliverableReviewBasis(request.signal);
  return result.status === "ready"
    ? NextResponse.json({ ok: true, basis: result.basis }, { headers: noStore })
    : reviewBasisFailure(result.status);
}
