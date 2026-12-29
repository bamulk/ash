/**
 * Vercel cron, every 5 minutes. Sends postcard orders whose cancel window has
 * passed, once each, and settles any whose result was uncertain by asking
 * Click2Mail for that job's own status. Same CRON_SECRET guard as daily-touches.
 */
import { NextRequest, NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { sendDueOrders } from "@/lib/postcard-sender";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

export async function GET(req: NextRequest) {
  const expected = process.env.CRON_SECRET?.trim();
  const auth = req.headers.get("authorization")?.replace(/^Bearer\s+/i, "").trim();
  if (!expected || auth !== expected) {
    return NextResponse.json({ error: "forbidden" }, { status: 403 });
  }
  const counts = await sendDueOrders(createAdminClient());
  // A 500 makes an unreadable run show up as failed in Vercel. Nothing is sent in that case.
  return NextResponse.json({ ran_at: new Date().toISOString(), ...counts }, { status: counts.problem ? 500 : 200 });
}
