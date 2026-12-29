// Server only. Used by the postcards cron and by the order page's "Check" button.

import type { SupabaseClient } from "@supabase/supabase-js";
import { getJobCost, getJobState, submitJob } from "@/lib/click2mail";
import { HOLD_MS, NOT_SENT_AFTER_MS, SETTLE_AFTER_MS, formatCents, type PostcardOrder, type PostcardRecipient } from "@/lib/postcards";

const BATCH = 10;
const RETRY_GAP_MS = 10 * 60 * 1000;
const GIVE_UP_MS = 6 * 60 * 60 * 1000;
export const TURNED_OFF = "Real mailing was turned off.";

type Row = Pick<
  PostcardOrder,
  | "id"
  | "name"
  | "audience"
  | "segment_id"
  | "recipients"
  | "status"
  | "approved_cents"
  | "provider_order_id"
  | "provider_document_id"
  | "send_after"
  | "submitted_at"
  | "campaign_id"
  | "error"
>;

const ROW_COLUMNS =
  "id, name, audience, segment_id, recipients, status, approved_cents, provider_order_id, provider_document_id, send_after, submitted_at, campaign_id, error";

export type SendCounts = {
  due: number;
  ordered: number;
  failed: number;
  cancelled: number;
  retrying: number;
  unconfirmed: number;
  settled: number;
  /** True when the run could not do its job (orders or settings unreadable). */
  problem: boolean;
};

function todayPacific(): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Los_Angeles",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}

/** Conditional status change. Only a returned row counts as saved. */
async function move(
  client: SupabaseClient,
  id: string,
  from: string | string[],
  patch: Record<string, unknown>
): Promise<boolean> {
  let q = client.from("postcard_orders").update(patch).eq("id", id);
  q = Array.isArray(from) ? q.in("status", from) : q.eq("status", from);
  const { data, error } = await q.select("id");
  if (error) console.error("[postcards] status change failed", { id, code: error.code });
  return !error && !!data?.length;
}

async function readLive(client: SupabaseClient): Promise<boolean | null> {
  const { data, error } = await client.from("postcard_settings").select("live").eq("id", 1).maybeSingle();
  if (error) return null;
  return data?.live === true;
}

export async function linkCampaign(
  client: SupabaseClient,
  order: { id: string; name: string; segment_id: string | null; recipients: PostcardRecipient[] }
) {
  try {
    const { data: campaign, error } = await client
      .from("campaigns")
      .insert({
        name: order.name,
        kind: "postcard",
        status: "done",
        scheduled_date: todayPacific(),
        segment_id: order.segment_id,
      })
      .select("id")
      .single();
    if (error || !campaign) throw error ?? new Error("no campaign id");
    const now = new Date().toISOString();
    const ids = [...new Set(order.recipients.map((r) => r.contact_id).filter((v): v is string => !!v))];
    if (ids.length) {
      const { error: ccErr } = await client.from("campaign_contacts").insert(
        ids.map((contact_id) => ({ campaign_id: campaign.id, contact_id, status: "sent", touched_at: now }))
      );
      if (ccErr) throw ccErr;
    }
    const { error: upErr } = await client.from("postcard_orders").update({ campaign_id: campaign.id }).eq("id", order.id);
    if (upErr) throw upErr;
  } catch (e) {
    console.error("[postcards] could not record marketing touches", {
      orderId: order.id,
      error: e instanceof Error ? e.message : String((e as { message?: string })?.message ?? e),
    });
  }
}

async function markOrdered(
  client: SupabaseClient,
  order: Row,
  from: string | string[],
  patch: { charged_cents: number | null; provider_status: string | null }
): Promise<boolean> {
  const saved = await move(client, order.id, from, {
    status: "ordered",
    ordered_at: new Date().toISOString(),
    charged_cents: patch.charged_cents,
    provider_status: patch.provider_status,
    error: null,
  });
  // Only the run whose update won gets here, so the campaign is made once.
  if (saved && order.audience === "contacts" && !order.campaign_id) {
    await linkCampaign(client, {
      id: order.id,
      name: order.name,
      segment_id: order.segment_id,
      recipients: (order.recipients ?? []) as PostcardRecipient[],
    });
  }
  return saved;
}

export type SettleOutcome = "ordered" | "failed" | "cancelled" | "unchanged" | "refreshed";

/** Asks Click2Mail what happened to this job and records it. Never submits. */
export async function settleOrder(
  client: SupabaseClient,
  order: Row
): Promise<{ outcome: SettleOutcome; label?: string; message?: string; notYet?: boolean }> {
  // Rows from the old postcard service have no Click2Mail document, and their order numbers are not Click2Mail's.
  if (order.provider_order_id == null || order.provider_document_id == null) return { outcome: "unchanged" };
  const st = await getJobState(Number(order.provider_order_id));
  if (st.kind !== "ok") return { outcome: "unchanged", message: st.message };
  const { phase, label } = st.data;

  if (order.status === "ordered") {
    const { data, error } = await client
      .from("postcard_orders")
      .update({ provider_status: label || null })
      .eq("id", order.id)
      .eq("status", "ordered")
      .select("id");
    return { outcome: !error && data?.length ? "refreshed" : "unchanged", label };
  }

  const pending = ["submitting", "unconfirmed"];
  if (!pending.includes(order.status)) return { outcome: "unchanged", label };

  if (phase === "submitted") {
    const cost = await getJobCost(Number(order.provider_order_id));
    const saved = await markOrdered(client, order, pending, {
      charged_cents: cost.kind === "ok" ? cost.data : null,
      provider_status: label || null,
    });
    return { outcome: saved ? "ordered" : "unchanged", label };
  }
  if (phase === "draft") {
    const sentAt = order.submitted_at ? new Date(order.submitted_at).getTime() : NaN;
    // A submit still in flight could land, and Click2Mail's status can lag, so wait until it surely has not.
    if (!Number.isFinite(sentAt) || Date.now() - sentAt < NOT_SENT_AFTER_MS) return { outcome: "unchanged", label, notYet: true };
    const reason = (order.error || "").trim();
    const saved = await move(client, order.id, pending, {
      status: "failed",
      provider_status: label || null,
      error: `Click2Mail did not take this order. Nothing was charged.${reason ? ` ${reason}` : ""}`,
    });
    return { outcome: saved ? "failed" : "unchanged", label };
  }
  if (phase === "cancelled") {
    const saved = await move(client, order.id, pending, {
      status: "cancelled",
      cancelled_at: new Date().toISOString(),
      provider_status: label || null,
    });
    return { outcome: saved ? "cancelled" : "unchanged", label };
  }
  return { outcome: "unchanged", label };
}

type Attempt = "ordered" | "failed" | "cancelled" | "retrying" | "unconfirmed" | "skipped";

async function putBack(client: SupabaseClient, order: Row, message: string): Promise<Attempt> {
  const approvedAt = order.send_after ? new Date(order.send_after).getTime() - HOLD_MS : NaN;
  if (Number.isFinite(approvedAt) && Date.now() - approvedAt > GIVE_UP_MS) {
    await move(client, order.id, "submitting", {
      status: "failed",
      error: `Click2Mail could not be reached for 6 hours, so this order was not sent. Nothing was charged. ${message}`.trim(),
    });
    return "failed";
  }
  // send_after keeps the original time; submitted_at marks this try so the next one waits RETRY_GAP_MS.
  await move(client, order.id, "submitting", {
    status: "scheduled",
    error: `Not sent yet: ${message} We will try again in a few minutes.`,
  });
  return "retrying";
}

async function sendOne(client: SupabaseClient, order: Row): Promise<Attempt> {
  const jobId = order.provider_order_id;
  const approved = order.approved_cents;
  if (jobId == null || approved == null || order.provider_document_id == null) return "skipped";

  const now = new Date();
  const claimed = await (async () => {
    const { data, error } = await client
      .from("postcard_orders")
      .update({ status: "submitting", submitted_at: now.toISOString() })
      .eq("id", order.id)
      .eq("status", "scheduled")
      .lte("send_after", now.toISOString())
      .or(`submitted_at.is.null,submitted_at.lte."${new Date(now.getTime() - RETRY_GAP_MS).toISOString()}"`)
      .select("id");
    return !error && !!data?.length;
  })();
  if (!claimed) return "skipped";

  // Checks before paying. Nothing has been charged yet, so any doubt means try later.
  const live = await readLive(client);
  if (live === null) return putBack(client, order, "Could not read the postcard settings.");
  if (!live) {
    await move(client, order.id, "submitting", {
      status: "cancelled",
      cancelled_at: new Date().toISOString(),
      error: TURNED_OFF,
    });
    return "cancelled";
  }

  const st = await getJobState(jobId);
  if (st.kind === "unknown") return putBack(client, order, st.message);
  if (st.kind === "refused") {
    await move(client, order.id, "submitting", { status: "failed", error: `${st.message} Nothing was charged.` });
    return "failed";
  }
  if (st.data.phase === "submitted") {
    const cost = await getJobCost(jobId);
    await markOrdered(client, order, "submitting", {
      charged_cents: cost.kind === "ok" ? cost.data : null,
      provider_status: st.data.label || null,
    });
    return "ordered";
  }
  if (st.data.phase === "unknown") return putBack(client, order, `Click2Mail shows this order as "${st.data.label}".`);
  if (st.data.phase !== "draft") {
    await move(client, order.id, "submitting", {
      status: "failed",
      provider_status: st.data.label || null,
      error: `Click2Mail shows this order as "${st.data.label}", so it was not sent. Nothing was charged.`,
    });
    return "failed";
  }

  const cost = await getJobCost(jobId);
  if (cost.kind === "unknown") return putBack(client, order, cost.message);
  if (cost.kind === "refused") {
    await move(client, order.id, "submitting", { status: "failed", error: `${cost.message} It was not sent. Nothing was charged.` });
    return "failed";
  }
  if (cost.data > approved) {
    await move(client, order.id, "submitting", {
      status: "failed",
      quoted_cents: cost.data,
      error: `The price went up from ${formatCents(approved)} to ${formatCents(cost.data)}, so it was not sent. Nothing was charged. Use Change something to order at the new price.`,
    });
    return "failed";
  }

  // Sent once. Never retried: a retry could mail and charge twice.
  const sent = await submitJob(jobId);
  if (sent.kind === "ok") {
    const saved = await markOrdered(client, order, "submitting", {
      charged_cents: cost.data,
      provider_status: sent.data.label || null,
    });
    // Not saved: the row stays "submitting" and the settle pass records it.
    if (!saved) console.error("[postcards] submitted but could not save", { id: order.id });
    return "ordered";
  }

  const submittedAt = now.toISOString();
  await move(client, order.id, "submitting", { status: "unconfirmed", error: sent.message });
  await settleOrder(client, { ...order, status: "unconfirmed", submitted_at: submittedAt, error: sent.message });
  return "unconfirmed";
}

export async function sendDueOrders(client: SupabaseClient): Promise<SendCounts> {
  const counts: SendCounts = {
    due: 0,
    ordered: 0,
    failed: 0,
    cancelled: 0,
    retrying: 0,
    unconfirmed: 0,
    settled: 0,
    problem: false,
  };
  const now = Date.now();
  const nowIso = new Date(now).toISOString();
  const retryBefore = new Date(now - RETRY_GAP_MS).toISOString();
  const stuckBefore = new Date(now - SETTLE_AFTER_MS).toISOString();

  // One small query when there is nothing to do.
  const { data: rows, error } = await client
    .from("postcard_orders")
    .select(ROW_COLUMNS)
    .or(
      `and(status.eq.scheduled,send_after.lte."${nowIso}"),and(status.in.(submitting,unconfirmed),submitted_at.lt."${stuckBefore}")`
    )
    .not("provider_document_id", "is", null)
    .order("send_after", { ascending: true })
    .limit(BATCH * 3);
  if (error) {
    console.error("[postcards] could not load due orders", { code: error.code });
    counts.problem = true;
    return counts;
  }
  const all = (rows ?? []) as Row[];
  const due = all
    .filter((r) => r.status === "scheduled" && (!r.submitted_at || r.submitted_at <= retryBefore))
    .slice(0, BATCH);
  const stuck = all.filter((r) => r.status !== "scheduled").slice(0, BATCH);
  counts.due = due.length;

  if (due.length) {
    const live = await readLive(client);
    if (live === false) {
      for (const r of due) {
        const ok = await move(client, r.id, "scheduled", {
          status: "cancelled",
          cancelled_at: new Date().toISOString(),
          error: TURNED_OFF,
        });
        if (ok) counts.cancelled++;
      }
    } else if (live === null) {
      console.error("[postcards] could not read the postcard settings", { due: due.length });
      counts.problem = true;
    } else {
      for (const r of due) {
        const a = await sendOne(client, r);
        if (a !== "skipped") counts[a]++;
      }
    }
  }

  for (const r of stuck) {
    const s = await settleOrder(client, r);
    if (s.outcome !== "unchanged") counts.settled++;
  }
  return counts;
}

export { ROW_COLUMNS as SENDER_ROW_COLUMNS };
export type SenderRow = Row;
