import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { getSessionProfile } from "@/lib/session";
import { fetchProof, isProofId } from "@/lib/click2mail";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function text(message: string, status: number) {
  return new NextResponse(message, {
    status,
    headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "private, no-store" },
  });
}

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const session = await getSessionProfile();
  if (!session.user || !session.isAdmin) return text("Only an admin can open the proof.", 403);
  if (!UUID_RE.test(id)) return text("That order was not found.", 404);

  const supabase = await createClient();
  const { data: order } = await supabase
    .from("postcard_orders")
    .select("provider_order_id, provider_proof_id")
    .eq("id", id)
    .maybeSingle();
  if (!order) return text("That order was not found.", 404);
  if (order.provider_order_id == null || !isProofId(order.provider_proof_id)) {
    return text("This order has no proof.", 404);
  }

  const r = await fetchProof(Number(order.provider_order_id), order.provider_proof_id);
  if (r.kind !== "ok") return text(`Could not get the proof from Click2Mail. ${r.message} Try again in a minute.`, 502);
  if (!("pdf" in r.data)) return text("Click2Mail is still making the proof. Try again in a minute.", 503);

  return new NextResponse(new Blob([r.data.pdf as BlobPart], { type: "application/pdf" }), {
    status: 200,
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": 'inline; filename="postcard-proof.pdf"',
      "Cache-Control": "private, no-store",
    },
  });
}
