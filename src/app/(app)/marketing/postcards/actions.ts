"use server";

import { revalidatePath } from "next/cache";
import type { SupabaseClient } from "@supabase/supabase-js";
import { requireAdmin } from "@/lib/auth";
import { matchContacts } from "@/lib/segments";
import type { SegmentCriteria } from "@/lib/types";
import {
  CANCEL_WINDOW_MS,
  LOOKUP_CENTS_PER_HOME,
  buildRecipients,
  canCancel,
  formatCents,
  toProviderMessage,
  validateDraft,
  type ActionResult,
  type OrderResult,
  type PostcardDraft,
  type PostcardRecipient,
  type PostcardSettings,
  type QuoteResult,
  type SkippedContact,
} from "@/lib/postcards";
import {
  cancelOrder,
  countHomes,
  estimatePostcard,
  findOrderByMetadata,
  isThanksIoConfigured,
  placePostcard,
  previewPostcard,
  trackOrder,
  type Estimate,
  type PostcardRequestBody,
  type ProviderRecipient,
} from "@/lib/thanksio";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const NO_KEY =
  "Add your thanks.io key first. It goes in Vercel as THANKS_IO_API_KEY.";

function revalidateAll(id?: string) {
  revalidatePath("/marketing");
  revalidatePath("/marketing/postcards");
  if (id) revalidatePath(`/marketing/postcards/${id}`);
}

function sleep(ms: number) {
  return new Promise((r) => setTimeout(r, ms));
}

function todayPacific(): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Los_Angeles",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}

function cleanDraft(d: PostcardDraft): PostcardDraft {
  return {
    name: String(d?.name ?? "").trim(),
    audience: d?.audience === "neighborhood" ? "neighborhood" : "contacts",
    segment_id: String(d?.segment_id ?? "").trim(),
    street: String(d?.street ?? "").trim(),
    city: String(d?.city ?? "").trim(),
    state: String(d?.state ?? "").trim(),
    zip: String(d?.zip ?? "").trim(),
    home_count: Number(d?.home_count),
    // Anything else fails validateDraft.
    size: d?.size === "6x9" ? "6x9" : d?.size === "4x6" ? "4x6" : ("" as PostcardDraft["size"]),
    front_image_url: String(d?.front_image_url ?? "").trim(),
    message: String(d?.message ?? "").replace(/\r\n/g, "\n").trim(),
    qr_url: String(d?.qr_url ?? "").trim(),
  };
}

const SETTINGS_COLUMNS =
  "id, live, return_name, return_street, return_city, return_state, return_zip, updated_at, updated_by";

async function readSettings(
  supabase: SupabaseClient
): Promise<{ ok: true; settings: PostcardSettings } | { ok: false }> {
  const { data, error } = await supabase
    .from("postcard_settings")
    .select(SETTINGS_COLUMNS)
    .eq("id", 1)
    .maybeSingle();
  if (error) return { ok: false };
  return {
    ok: true,
    settings: (data as PostcardSettings | null) ?? {
      id: 1,
      live: false,
      return_name: null,
      return_street: null,
      return_city: null,
      return_state: null,
      return_zip: null,
      updated_at: null,
      updated_by: null,
    },
  };
}

function returnAddress(s: PostcardSettings) {
  const name = (s.return_name || "").trim();
  const street = (s.return_street || "").trim();
  const city = (s.return_city || "").trim();
  const state = (s.return_state || "").trim();
  const zip = (s.return_zip || "").trim();
  if (!name || !street || !city || !state || !zip) return null;
  return { name, street, city, state, zip };
}

function toProviderRecipient(r: PostcardRecipient): ProviderRecipient {
  return {
    name: r.name,
    address: r.street,
    city: r.city,
    province: r.state,
    postal_code: r.zip,
    country: "US",
    custom1: r.first_name,
  };
}

type Prepared = {
  request: PostcardRequestBody;
  /** Everything except who it goes to, for the preview. */
  design: Omit<PostcardRequestBody, "recipients" | "radius_search" | "append_or_current_resident">;
  count: number;
  recipients: PostcardRecipient[];
  skipped: SkippedContact[];
  segmentName: string | null;
  centerAddress: string | null;
};

/** Builds the thanks.io request on the server. Recipients always come from the database. */
async function prepare(
  supabase: SupabaseClient,
  draft: PostcardDraft,
  settings: PostcardSettings
): Promise<{ ok: true; p: Prepared } | { ok: false; error: string }> {
  const ret = returnAddress(settings);
  const design: Prepared["design"] = {
    size: draft.size,
    front_image_url: draft.front_image_url,
    message: toProviderMessage(draft.message),
    ...(draft.qr_url ? { qrcode_url: draft.qr_url } : {}),
    ...(ret
      ? {
          return_name: ret.name,
          return_address: ret.street,
          return_city: ret.city,
          return_state: ret.state,
          return_postal_code: ret.zip,
        }
      : {}),
  };

  if (draft.audience === "contacts") {
    let criteria: SegmentCriteria = {};
    let segmentName: string | null = "All contacts";
    if (draft.segment_id !== "all") {
      if (!UUID_RE.test(draft.segment_id)) return { ok: false, error: "Choose who gets the cards." };
      const { data: seg, error } = await supabase
        .from("segments")
        .select("id, name, criteria")
        .eq("id", draft.segment_id)
        .maybeSingle();
      if (error) return { ok: false, error: "Could not load that segment. Try again." };
      if (!seg) return { ok: false, error: "That segment no longer exists. Choose another one." };
      criteria = (seg.criteria ?? {}) as SegmentCriteria;
      segmentName = seg.name;
    }
    const [{ data: contacts, error: cErr }, { data: links, error: lErr }] = await Promise.all([
      supabase
        .from("contacts")
        .select("id, display_name, first_name, role, street, city, state, zip, emails, phones")
        .order("display_name"),
      criteria.tag_id
        ? supabase.from("contact_tags").select("contact_id, tag_id").eq("tag_id", criteria.tag_id)
        : Promise.resolve({ data: [] as { contact_id: string; tag_id: string }[], error: null }),
    ]);
    if (cErr || lErr) return { ok: false, error: "Could not load your contacts. Try again." };
    const tagsByContact = new Map<string, Set<string>>();
    for (const l of links ?? []) {
      const s = tagsByContact.get(l.contact_id) ?? new Set<string>();
      s.add(l.tag_id);
      tagsByContact.set(l.contact_id, s);
    }
    const matched = matchContacts(
      (contacts ?? []).map((c) => ({ ...c, emails: c.emails ?? [], phones: c.phones ?? [] })),
      criteria,
      tagsByContact
    );
    const { mailable, skipped } = buildRecipients(matched);
    if (mailable.length === 0) {
      return { ok: false, error: "None of these contacts have a full mailing address. Add addresses or choose another group." };
    }
    return {
      ok: true,
      p: {
        request: { ...design, recipients: mailable.map(toProviderRecipient) },
        design,
        count: mailable.length,
        recipients: mailable,
        skipped,
        segmentName,
        centerAddress: null,
      },
    };
  }

  const zip5 = draft.zip.slice(0, 5);
  const counted = await countHomes({
    address: draft.street,
    postal_code: zip5,
    record_count: draft.home_count,
  });
  if (counted.kind !== "ok") {
    return {
      ok: false,
      error:
        counted.kind === "refused"
          ? `thanks.io could not count homes near that address: ${counted.message}`
          : `Could not count homes near that address. ${counted.message} Try again.`,
    };
  }
  if (counted.data <= 0) {
    return { ok: false, error: "thanks.io found no homes near that address. Check the address and try again." };
  }
  const centerAddress = `${draft.street}, ${draft.city}, ${draft.state}, ${zip5}`;
  return {
    ok: true,
    p: {
      request: {
        ...design,
        radius_search: {
          address: centerAddress,
          record_count: counted.data,
          record_types: "all",
          include_condos: true,
          append_data: false,
        },
        append_or_current_resident: true,
      },
      design,
      count: counted.data,
      recipients: [],
      skipped: [],
      segmentName: null,
      centerAddress,
    },
  };
}

function priceOf(draft: PostcardDraft, count: number, est: Estimate) {
  const lookupCents = draft.audience === "neighborhood" ? count * LOOKUP_CENTS_PER_HOME : 0;
  // The docs say the total may already include the lookup fee; take the larger so we never under-quote.
  const totalCents = Math.max(est.totalCents, est.cardCents + lookupCents);
  const cardCents = Math.max(0, totalCents - lookupCents);
  const coveredByBalance =
    totalCents === est.totalCents ? est.coveredByBalance : est.balanceCents >= totalCents;
  return { lookupCents, totalCents, cardCents, coveredByBalance };
}

function estimateError(r: { kind: "refused" | "unknown"; message: string }): string {
  return r.kind === "refused"
    ? `thanks.io could not price this order: ${r.message}`
    : `Could not get a price from thanks.io. ${r.message} Try again.`;
}

// ---------------------------------------------------------------------------

export async function savePostcardSettingsAction(formData: FormData): Promise<ActionResult> {
  const { supabase, user } = await requireAdmin();
  const get = (k: string) => String(formData.get(k) ?? "").trim();
  const name = get("return_name");
  const street = get("return_street");
  const city = get("return_city");
  const state = get("return_state").toUpperCase();
  const zip = get("return_zip");
  const filled = [name, street, city, state, zip].filter(Boolean).length;

  if (filled !== 0 && filled !== 5) {
    return { ok: false, error: "Fill in all five parts of the return address, or leave them all empty." };
  }
  if (filled === 5) {
    if (!/^[A-Z]{2}$/.test(state)) return { ok: false, error: "Use the 2-letter state code, like CA." };
    if (!/^\d{5}$/.test(zip)) return { ok: false, error: "Use a 5-digit ZIP code." };
  } else {
    const current = await readSettings(supabase);
    if (!current.ok) return { ok: false, error: "Could not save. Try again." };
    if (current.settings.live) {
      return { ok: false, error: "Switch back to practice mode before removing the return address." };
    }
  }

  // The row always exists and there is no insert policy, so update, never upsert.
  const { data: savedRows, error } = await supabase
    .from("postcard_settings")
    .update({
      return_name: name || null,
      return_street: street || null,
      return_city: city || null,
      return_state: state || null,
      return_zip: zip || null,
      updated_at: new Date().toISOString(),
      updated_by: user.id,
    })
    .eq("id", 1)
    .select("id");
  if (error || !savedRows?.length) return { ok: false, error: "Could not save the return address. Try again." };
  revalidateAll();
  return { ok: true, message: "Return address saved." };
}

export async function setPostcardsLiveAction(live: boolean): Promise<ActionResult> {
  const { supabase, user } = await requireAdmin();

  if (live === true) {
    if (!isThanksIoConfigured()) return { ok: false, error: NO_KEY };
    const current = await readSettings(supabase);
    if (!current.ok) return { ok: false, error: "Could not read the postcard settings. Try again." };
    const ret = returnAddress(current.settings);
    if (!ret) return { ok: false, error: "Save a complete return address first." };
    const est = await estimatePostcard({
      size: "4x6",
      message: "Hello",
      return_name: ret.name,
      return_address: ret.street,
      return_city: ret.city,
      return_state: ret.state,
      return_postal_code: ret.zip,
      recipients: [
        {
          name: ret.name,
          address: ret.street,
          city: ret.city,
          province: ret.state,
          postal_code: ret.zip,
          country: "US",
        },
      ],
    });
    if (est.kind !== "ok") {
      return {
        ok: false,
        error:
          est.kind === "refused"
            ? `thanks.io did not accept the key or the return address: ${est.message}`
            : `Could not reach thanks.io to check the account. ${est.message} Try again.`,
      };
    }
    if (est.data.testMode) {
      return {
        ok: false,
        error: "Your thanks.io account is in Test Mode. Turn it off in thanks.io under Settings, API Access first.",
      };
    }
  }

  const { data: savedRows, error } = await supabase
    .from("postcard_settings")
    .update({
      live: live === true,
      updated_at: new Date().toISOString(),
      updated_by: user.id,
    })
    .eq("id", 1)
    .select("id");
  if (error || !savedRows?.length) return { ok: false, error: "Could not change the mode. Try again." };
  revalidateAll();
  return {
    ok: true,
    message: live === true ? "Real mailing is on." : "Practice mode is on. Nothing is mailed or charged.",
  };
}

export async function quotePostcardsAction(input: PostcardDraft): Promise<QuoteResult> {
  const { supabase } = await requireAdmin();
  const draft = cleanDraft(input);
  const fieldErrors = validateDraft(draft);
  if (Object.keys(fieldErrors).length) {
    return { ok: false, error: "Fix the marked fields and try again.", fieldErrors };
  }
  if (!isThanksIoConfigured()) return { ok: false, error: NO_KEY };

  const s = await readSettings(supabase);
  if (!s.ok) return { ok: false, error: "Could not read the postcard settings. Try again." };
  const settings = s.settings;

  const prep = await prepare(supabase, draft, settings);
  if (!prep.ok) return { ok: false, error: prep.error };
  const p = prep.p;

  const est = await estimatePostcard(p.request);
  if (est.kind !== "ok") return { ok: false, error: estimateError(est) };
  const price = priceOf(draft, p.count, est.data);

  let previews: string[] = [];
  let previewNote: string | null = null;
  const ret = returnAddress(settings);
  let sample: ProviderRecipient | null = null;
  if (ret) {
    sample = {
      name: ret.name,
      address: ret.street,
      city: ret.city,
      province: ret.state,
      postal_code: ret.zip,
      country: "US",
      custom1: "Sample",
    };
  } else if (draft.audience === "contacts" && p.recipients[0]) {
    sample = toProviderRecipient(p.recipients[0]);
  }
  if (sample) {
    const pv = await previewPostcard({ ...p.design, recipients: [sample] });
    if (pv.kind === "ok" && pv.data.length) previews = pv.data;
    else if (pv.kind === "refused" && pv.status === 200) previewNote = pv.message;
    else previewNote = "The preview was not available. The price above is still correct.";
  } else {
    previewNote = "Save a return address to see a preview of neighborhood cards.";
  }

  return {
    ok: true,
    count: p.count,
    skipped: p.skipped,
    cardCents: price.cardCents,
    lookupCents: price.lookupCents,
    totalCents: price.totalCents,
    balanceCents: est.data.balanceCents,
    coveredByBalance: price.coveredByBalance,
    testMode: est.data.testMode,
    live: settings.live && isThanksIoConfigured(),
    previews,
    previewNote,
    notes: est.data.notes,
  };
}

async function linkCampaign(
  supabase: SupabaseClient,
  order: { id: string; name: string; segment_id: string | null; recipients: PostcardRecipient[] }
) {
  try {
    const { data: campaign, error } = await supabase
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
    const ids = [...new Set(order.recipients.map((r) => r.contact_id))];
    if (ids.length) {
      const { error: ccErr } = await supabase.from("campaign_contacts").insert(
        ids.map((contact_id) => ({
          campaign_id: campaign.id,
          contact_id,
          status: "sent",
          touched_at: now,
        }))
      );
      if (ccErr) throw ccErr;
    }
    const { error: upErr } = await supabase
      .from("postcard_orders")
      .update({ campaign_id: campaign.id })
      .eq("id", order.id);
    if (upErr) throw upErr;
  } catch (e) {
    console.error("[postcards] could not record marketing touches", {
      orderId: order.id,
      error: e instanceof Error ? e.message : String((e as { message?: string })?.message ?? e),
    });
  }
}

export async function orderPostcardsAction(input: {
  requestId: string;
  draft: PostcardDraft;
  approvedCents: number;
  approvedCount: number;
}): Promise<OrderResult> {
  const { supabase, user } = await requireAdmin();
  const requestId = String(input?.requestId ?? "");
  const approvedCents = Number(input?.approvedCents);
  const approvedCount = Number(input?.approvedCount);
  if (!UUID_RE.test(requestId) || !Number.isInteger(approvedCents) || !Number.isInteger(approvedCount)) {
    return { ok: false, error: "Something was off with this order. Get the price again and retry." };
  }

  const draft = cleanDraft(input.draft);
  const fieldErrors = validateDraft(draft);
  if (Object.keys(fieldErrors).length) {
    return { ok: false, error: "Fix the marked fields and try again.", fieldErrors };
  }

  // Same form already ordered (double tap or a resubmit): hand back that order.
  const { data: existing, error: exErr } = await supabase
    .from("postcard_orders")
    .select("id")
    .eq("id", requestId)
    .maybeSingle();
  if (exErr) return { ok: false, error: "Could not check for an earlier order. Nothing was ordered. Try again." };
  if (existing) return { ok: true, id: requestId };

  const s = await readSettings(supabase);
  if (!s.ok) return { ok: false, error: "Could not read the postcard settings. Nothing was ordered. Try again." };
  const settings = s.settings;

  if (!isThanksIoConfigured()) return { ok: false, error: NO_KEY };

  const prep = await prepare(supabase, draft, settings);
  if (!prep.ok) return { ok: false, error: `${prep.error} Nothing was ordered.` };
  const p = prep.p;

  const est = await estimatePostcard(p.request);
  if (est.kind !== "ok") return { ok: false, error: `${estimateError(est)} Nothing was ordered.` };
  const price = priceOf(draft, p.count, est.data);

  if (price.totalCents > approvedCents || p.count !== approvedCount) {
    return {
      ok: false,
      changed: true,
      count: p.count,
      totalCents: price.totalCents,
      error: `The order changed since you saw the price. It is now ${p.count} ${
        p.count === 1 ? "card" : "cards"
      } for ${formatCents(price.totalCents)}. Nothing was ordered. Get the price again to continue.`,
    };
  }

  const row = {
    id: requestId,
    created_by: user.id,
    name: draft.name,
    audience: draft.audience,
    segment_id: draft.audience === "contacts" && draft.segment_id !== "all" ? draft.segment_id : null,
    segment_name: p.segmentName,
    center_address: p.centerAddress,
    size: draft.size,
    front_image_url: draft.front_image_url,
    message: draft.message,
    qr_url: draft.qr_url || null,
    recipients: p.recipients,
    recipient_count: p.count,
    approved_cents: approvedCents,
  };

  const live = settings.live && isThanksIoConfigured();
  if (!live) {
    const { error } = await supabase.from("postcard_orders").insert({ ...row, status: "practice" });
    if (error && error.code !== "23505") {
      return { ok: false, error: "Could not save the practice order. Try again." };
    }
    revalidateAll(requestId);
    return { ok: true, id: requestId };
  }

  if (est.data.testMode) {
    return {
      ok: false,
      error:
        "Your thanks.io account is in Test Mode. Turn it off in thanks.io first. Nothing was ordered.",
    };
  }

  // The row goes in before thanks.io is called, so a second tap finds it and stops.
  const { error: insErr } = await supabase.from("postcard_orders").insert({ ...row, status: "ordering" });
  if (insErr) {
    if (insErr.code === "23505") return { ok: true, id: requestId };
    return { ok: false, error: "Could not save the order. Nothing was ordered. Try again." };
  }

  // Sent once. Never retried here: a retry could mail and charge twice.
  const sent = await placePostcard({ ...p.request, metadata: { postcard_order_id: requestId } });

  let update: Record<string, unknown>;
  let result: OrderResult;
  if (sent.kind === "ok" && sent.data.id != null) {
    update = {
      status: "ordered",
      provider_order_id: sent.data.id,
      provider_status: sent.data.status,
      charged_cents: sent.data.chargedCents,
      ordered_at: new Date().toISOString(),
      error: null,
    };
    result = { ok: true, id: requestId };
  } else if (sent.kind === "refused") {
    const message =
      sent.status === 409 && sent.code === "duplicate_order"
        ? "An identical order was placed less than 2 minutes ago, so this one was not placed."
        : sent.message;
    update = { status: "failed", error: message };
    result = { ok: false, error: `thanks.io did not place the order: ${message}`, orderId: requestId };
  } else {
    update = {
      status: "unconfirmed",
      error: sent.kind === "unknown" ? sent.message : "thanks.io answered without an order number.",
    };
    result = {
      ok: true,
      id: requestId,
      warning: "We could not confirm this order with thanks.io. Do not order again until you check.",
    };
  }

  let saved = false;
  for (let attempt = 0; attempt < 3 && !saved; attempt++) {
    if (attempt > 0) await sleep(500 * attempt);
    // A blocked update returns no error and no rows, so only a returned row counts.
    const { data: rows, error } = await supabase
      .from("postcard_orders")
      .update(update)
      .eq("id", requestId)
      .select("id");
    saved = !error && !!rows?.length;
    if (!saved) console.error("[postcards] could not save order result", { requestId, attempt, code: error?.code ?? "no_rows" });
  }

  if (update.status === "ordered") {
    if (saved && draft.audience === "contacts") {
      await linkCampaign(supabase, {
        id: requestId,
        name: draft.name,
        segment_id: row.segment_id,
        recipients: p.recipients,
      });
    }
    if (!saved) {
      result = {
        ok: true,
        id: requestId,
        warning:
          "The postcards were ordered, but we could not save the details here. Do not order again. Tap Check with thanks.io on this page.",
      };
    }
  }

  revalidateAll(requestId);
  return result;
}

const ORDER_COLUMNS =
  "id, created_at, name, audience, segment_id, status, provider_order_id, ordered_at, campaign_id, recipients";

export async function cancelPostcardOrderAction(id: string): Promise<ActionResult> {
  const { supabase } = await requireAdmin();
  if (!UUID_RE.test(String(id))) return { ok: false, error: "That order was not found." };
  const { data: order, error } = await supabase
    .from("postcard_orders")
    .select(ORDER_COLUMNS)
    .eq("id", id)
    .maybeSingle();
  if (error || !order) return { ok: false, error: "Could not load this order. Try again." };
  if (!canCancel(order) || order.provider_order_id == null) {
    return {
      ok: false,
      error: `Orders can only be cancelled in the first ${CANCEL_WINDOW_MS / 60000} minutes after they are placed.`,
    };
  }

  const r = await cancelOrder(Number(order.provider_order_id));
  if (r.kind !== "ok" || (r.data.status || "").toLowerCase() !== "cancelled") {
    return {
      ok: false,
      error: "This order could not be cancelled. Check it in your thanks.io account.",
    };
  }

  const { data: cancelledRows, error: upErr } = await supabase
    .from("postcard_orders")
    .update({
      status: "cancelled",
      cancelled_at: new Date().toISOString(),
      provider_status: r.data.status,
      campaign_id: null,
    })
    .eq("id", id)
    .eq("status", "ordered")
    .select("id");
  if (upErr) {
    revalidateAll(id);
    return {
      ok: false,
      error: "thanks.io cancelled the order, but we could not save that here. Refresh the page in a minute.",
    };
  }
  if (!cancelledRows?.length) {
    // No row back: another tap got there first, or the save was blocked. Tell which.
    const { data: now } = await supabase.from("postcard_orders").select("status").eq("id", id).maybeSingle();
    revalidateAll(id);
    if (now?.status === "cancelled") return { ok: true, message: "This order was already updated." };
    return {
      ok: false,
      error: "thanks.io cancelled the order, but we could not save that here. Refresh the page in a minute.",
    };
  }
  if (order.campaign_id) {
    const { error: delErr } = await supabase.from("campaigns").delete().eq("id", order.campaign_id);
    if (delErr) console.error("[postcards] could not remove campaign", { id, code: delErr.code });
  }
  revalidateAll(id);
  return { ok: true, message: "The order was cancelled." };
}

export async function refreshPostcardOrderAction(id: string): Promise<ActionResult> {
  const { supabase } = await requireAdmin();
  if (!UUID_RE.test(String(id))) return { ok: false, error: "That order was not found." };
  const { data: order, error } = await supabase
    .from("postcard_orders")
    .select(ORDER_COLUMNS)
    .eq("id", id)
    .maybeSingle();
  if (error || !order) return { ok: false, error: "Could not load this order. Try again." };

  if (order.status === "ordered" && order.provider_order_id != null) {
    const t = await trackOrder(Number(order.provider_order_id));
    if (t.kind !== "ok") return { ok: false, error: `Could not check with thanks.io. ${t.message}` };
    const { data: rows, error: upErr } = await supabase
      .from("postcard_orders")
      .update({ provider_status: t.data.status })
      .eq("id", id)
      .select("id");
    if (upErr || !rows?.length) return { ok: false, error: "Could not save the latest status. Try again." };
    revalidateAll(id);
    return { ok: true, message: t.data.status ? `thanks.io says: ${t.data.status}.` : "Status checked." };
  }

  const ageMs = Date.now() - new Date(order.created_at).getTime();
  const lookable =
    order.status === "unconfirmed" || (order.status === "ordering" && ageMs > 2 * 60 * 1000);
  if (!lookable) {
    if (order.status === "ordering") {
      return { ok: false, error: "This order is still being placed. Check again in a minute." };
    }
    return { ok: true, message: "Nothing to check for this order." };
  }

  const found = await findOrderByMetadata(order.id, order.created_at);
  if (found.kind !== "ok") {
    return {
      ok: false,
      error: `Could not check with thanks.io, so nothing changed. ${found.message} Try again in a few minutes.`,
    };
  }

  const lookup = found.data;
  if (lookup.found) {
    const { data: rows, error: upErr } = await supabase
      .from("postcard_orders")
      .update({
        status: "ordered",
        provider_order_id: lookup.found.id,
        provider_status: lookup.found.status,
        charged_cents: lookup.found.chargedCents,
        ordered_at: lookup.found.createdAt || new Date().toISOString(),
        error: null,
      })
      .eq("id", id)
      .in("status", ["ordering", "unconfirmed"])
      .select("id");
    if (upErr) return { ok: false, error: "thanks.io has this order, but we could not save it here. Try again." };
    if (!rows?.length) {
      revalidateAll(id);
      return { ok: true, message: "This order was already updated." };
    }
    // Only the tap whose update won gets here, so the campaign is made once.
    if (order.audience === "contacts" && !order.campaign_id) {
      await linkCampaign(supabase, {
        id: order.id,
        name: order.name,
        segment_id: order.segment_id,
        recipients: (order.recipients ?? []) as PostcardRecipient[],
      });
    }
    revalidateAll(id);
    return { ok: true, message: "thanks.io has this order. It is confirmed." };
  }

  if (!lookup.conclusive) {
    return {
      ok: false,
      error:
        lookup.nearbyOrderId != null
          ? `thanks.io shows an order placed around the same time (number ${lookup.nearbyOrderId}). Look at it in your thanks.io account before you order again.`
          : "We could not tell whether this order was placed. Look in your thanks.io account before you order again.",
    };
  }

  if (ageMs > 5 * 60 * 1000) {
    const { data: rows, error: upErr } = await supabase
      .from("postcard_orders")
      .update({ status: "failed", error: "No order was placed. You can order again." })
      .eq("id", id)
      .in("status", ["ordering", "unconfirmed"])
      .select("id");
    if (upErr) return { ok: false, error: "Could not save the result. Try again." };
    if (!rows?.length) {
      revalidateAll(id);
      return { ok: true, message: "This order was already updated." };
    }
    revalidateAll(id);
    return { ok: true, message: "No order was placed. You can order again." };
  }

  return {
    ok: false,
    error: "thanks.io does not show this order yet. Check again in a few minutes before ordering again.",
  };
}
