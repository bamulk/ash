/**
 * Vercel cron (daily, 17:00 UTC). Does nothing unless the owner has
 * turned automatic emails on (auto_email_settings row id 1, switch on
 * the Marketing page): off means no email sent and no row written; a
 * failed read of the switch is a 500 and sends nothing.
 *
 * When on, first cancels queue rows more than 3 days overdue ("Too late
 * to send"), so turning the switch on after a long while does not
 * release a stale pile. Then runs three passes in order:
 *
 *   1. drip_* — anything in scheduled_emails whose send_at is <= now()
 *      and that hasn't been sent or cancelled (also retries of a failed
 *      anniversary/birthday; metadata.years keeps the anniversary wording).
 *      Skipped for the run if the stale cancel failed.
 *   2. anniversary — for every buyer-side transaction whose closed_date
 *      month-day matches today, queue + send one anniversary email per
 *      deal per year (dedupe_key `annv:<transaction_id>:<year>`). Deals
 *      ticked "No anniversary email" and homes later sold through Ashley
 *      (src/lib/anniversaries.ts) are skipped.
 *   3. birthday — for every contact whose birthday month-day matches
 *      today, queue + send one birthday email per contact per year
 *      (dedupe_key `bday:<contact_id>:<year>`).
 *
 * Idempotent: the scheduled_emails.dedupe_key unique index means
 * re-running on the same day is safe — the second insert returns a
 * conflict and the row isn't re-sent. Opt-outs:
 *   - contacts.unsubscribed_at — kills everything (lead drip included)
 *   - contacts.auto_touches_opt_out — kills birthday/anniversary only
 *
 * Guard: either header "authorization: Bearer <CRON_SECRET>" (Vercel's
 * standard cron trigger) or any request from Vercel's internal cron
 * identity passes. Everything else is 403.
 */
import { NextRequest, NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { sendTouch, TouchKind } from "@/lib/touches";
import { skipsAnniversary, type AnniversaryDeal } from "@/lib/anniversaries";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type ContactRow = {
  id: string;
  display_name: string;
  first_name: string;
  last_name: string;
  emails: string[];
  unsubscribe_token: string;
  unsubscribed_at: string | null;
  auto_touches_opt_out: boolean;
};

async function handle(req: NextRequest) {
  const expected = process.env.CRON_SECRET?.trim();
  const auth = req.headers.get("authorization")?.replace(/^Bearer\s+/i, "").trim();
  if (!expected || auth !== expected) {
    return NextResponse.json({ error: "forbidden" }, { status: 403 });
  }

  const supabase = createAdminClient();

  // The owner's switch. Fail closed: no row or a failed read sends nothing.
  const { data: settings, error: settingsErr } = await supabase
    .from("auto_email_settings")
    .select("enabled")
    .eq("id", 1)
    .maybeSingle();
  if (settingsErr || !settings) {
    return NextResponse.json({ error: "could not read the automatic email switch" }, { status: 500 });
  }
  if (settings.enabled !== true) {
    return NextResponse.json({ skipped: "automatic emails are off" });
  }

  const now = new Date();
  const todayIso = now.toISOString();
  const year = now.getUTCFullYear();
  const mm = String(now.getUTCMonth() + 1).padStart(2, "0");
  const dd = String(now.getUTCDate()).padStart(2, "0");
  const monthDay = `${mm}-${dd}`;

  const sent: { contact_id: string; kind: TouchKind; message_id: string }[] = [];
  const failed: { contact_id: string; kind: TouchKind; error: string }[] = [];

  async function trySend(contact: ContactRow, kind: TouchKind, queueRowId?: string, years?: number | null) {
    if (contact.unsubscribed_at) {
      if (queueRowId) {
        await supabase
          .from("scheduled_emails")
          .update({ cancelled_at: todayIso, error: "contact unsubscribed" })
          .eq("id", queueRowId);
      }
      return;
    }
    try {
      const messageId = await sendTouch({
        kind,
        contact,
        unsubscribeToken: contact.unsubscribe_token,
        years,
      });
      sent.push({ contact_id: contact.id, kind, message_id: messageId });
      if (queueRowId) {
        await supabase
          .from("scheduled_emails")
          .update({ sent_at: todayIso, resend_message_id: messageId })
          .eq("id", queueRowId);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      failed.push({ contact_id: contact.id, kind, error: msg });
      if (queueRowId) {
        await supabase
          .from("scheduled_emails")
          .update({ error: msg })
          .eq("id", queueRowId);
      }
    }
  }

  // -------- stale queue rows: more than 3 days overdue are not sent --------
  const staleBefore = new Date(now.getTime() - 3 * 24 * 60 * 60 * 1000).toISOString();
  const { error: staleErr } = await supabase
    .from("scheduled_emails")
    .update({ cancelled_at: todayIso, error: "Too late to send" })
    .is("sent_at", null)
    .is("cancelled_at", null)
    .lt("send_at", staleBefore);
  if (staleErr) console.error("[daily-touches] stale cancel failed, skipping the queue this run:", staleErr.message);

  // -------- pass 1: due scheduled_emails (drip + anything else) --------
  const { data: due } = staleErr
    ? { data: [] as { id: string; contact_id: string; kind: string; metadata: Record<string, unknown> | null }[] }
    : await supabase
        .from("scheduled_emails")
        .select("id, contact_id, kind, metadata")
        .is("sent_at", null)
        .is("cancelled_at", null)
        .lte("send_at", todayIso)
        .limit(500);

  const dueContactIds = Array.from(new Set((due ?? []).map((r) => r.contact_id)));
  const contactsById = new Map<string, ContactRow>();
  if (dueContactIds.length) {
    const { data: rows } = await supabase
      .from("contacts")
      .select(
        "id, display_name, first_name, last_name, emails, unsubscribe_token, unsubscribed_at, auto_touches_opt_out"
      )
      .in("id", dueContactIds);
    (rows ?? []).forEach((r) => contactsById.set(r.id, r as ContactRow));
  }

  for (const row of due ?? []) {
    const contact = contactsById.get(row.contact_id);
    if (!contact) continue;
    const metaYears = (row.metadata as { years?: unknown } | null)?.years;
    await trySend(contact, row.kind as TouchKind, row.id, typeof metaYears === "number" ? metaYears : null);
  }

  // -------- pass 2: today's anniversaries --------
  // Pull closed transactions whose month-day matches today, link to the
  // buyer-side contact (seller-side has already moved; a seller
  // anniversary doesn't make sense). Seller deals are loaded too, to spot
  // homes that were sold again later. About 150 rows, under the 1000 cap.
  // If this read fails, no anniversary is sent this run.
  const { data: closedDeals, error: dealsErr } = await supabase
    .from("transactions")
    .select("id, contact_id, closed_date, deal_type, address, no_anniversary_email")
    .not("closed_date", "is", null)
    .in("deal_type", ["buyer", "seller"]);
  if (dealsErr) console.error("[daily-touches] could not load deals, no anniversaries this run:", dealsErr.message);

  type DealRow = AnniversaryDeal & { contact_id: string | null };
  const allDeals = (dealsErr ? [] : closedDeals ?? []) as DealRow[];
  const todayAnnivTx = allDeals.filter((t) => {
    if (t.deal_type !== "buyer" || !t.contact_id || !t.closed_date) return false;
    const d = t.closed_date; // date in 'YYYY-MM-DD'
    if (d.slice(5, 10) !== monthDay || Number(d.slice(0, 4)) >= year) return false;
    return !skipsAnniversary(t, allDeals);
  });

  if (todayAnnivTx.length) {
    const annivContactIds = Array.from(new Set(todayAnnivTx.map((t) => t.contact_id!)));
    const { data: annivContacts } = await supabase
      .from("contacts")
      .select(
        "id, display_name, first_name, last_name, emails, unsubscribe_token, unsubscribed_at, auto_touches_opt_out"
      )
      .in("id", annivContactIds);
    const annivById = new Map<string, ContactRow>(
      (annivContacts ?? []).map((r) => [r.id, r as ContactRow])
    );

    for (const tx of todayAnnivTx) {
      const contact = annivById.get(tx.contact_id!);
      if (!contact) continue;
      if (contact.auto_touches_opt_out || contact.unsubscribed_at) continue;
      if (!(contact.emails || []).some((e) => /@/.test(e))) continue;
      const dedupeKey = `annv:${tx.id}:${year}`;
      const years = year - Number(tx.closed_date!.slice(0, 4));
      // Claim the touch via a unique-indexed insert; if someone else
      // already inserted (another cron run today), skip the send.
      const { data: claim } = await supabase
        .from("scheduled_emails")
        .insert({
          contact_id: contact.id,
          kind: "anniversary",
          send_at: todayIso,
          dedupe_key: dedupeKey,
          metadata: { transaction_id: tx.id, year, years },
        })
        .select("id")
        .maybeSingle();
      if (!claim) continue;
      await trySend(contact, "anniversary", claim.id, years);
    }
  }

  // -------- pass 3: today's birthdays --------
  const { data: birthdayContacts } = await supabase
    .from("contacts")
    .select(
      "id, display_name, first_name, last_name, emails, unsubscribe_token, unsubscribed_at, auto_touches_opt_out, birthday"
    )
    .not("birthday", "is", null);
  const todayBirthdays = (birthdayContacts ?? []).filter((c) => {
    if (!c.birthday) return false;
    return (c.birthday as string).slice(5) === monthDay;
  });

  for (const c of todayBirthdays) {
    const contact = c as unknown as ContactRow;
    if (contact.auto_touches_opt_out || contact.unsubscribed_at) continue;
    if (!(contact.emails || []).some((e) => /@/.test(e))) continue;
    const dedupeKey = `bday:${contact.id}:${year}`;
    const { data: claim } = await supabase
      .from("scheduled_emails")
      .insert({
        contact_id: contact.id,
        kind: "birthday",
        send_at: todayIso,
        dedupe_key: dedupeKey,
        metadata: { year },
      })
      .select("id")
      .maybeSingle();
    if (!claim) continue;
    await trySend(contact, "birthday", claim.id);
  }

  return NextResponse.json({
    ran_at: todayIso,
    sent_count: sent.length,
    failed_count: failed.length,
    sent,
    failed,
  });
}

export async function GET(req: NextRequest) {
  return handle(req);
}

// Allow POST too so Vercel's cron (which may use either verb) and a
// one-off curl both work.
export async function POST(req: NextRequest) {
  return handle(req);
}
