"use server";

import { revalidatePath } from "next/cache";
import type { SupabaseClient } from "@supabase/supabase-js";
import { PDFDocument } from "pdf-lib";
import { requireAdmin } from "@/lib/auth";
import { matchContacts } from "@/lib/segments";
import type { SegmentCriteria } from "@/lib/types";
import {
  HOLD_MS,
  MAX_CARDS,
  NOT_SENT_AFTER_MS,
  SETTLE_AFTER_MS,
  SIZES,
  buildRecipients,
  checkListRecipients,
  formatCents,
  formatPacificClock,
  isOrderableSize,
  isOurImageUrl,
  validateDraft,
  type ActionResult,
  type AdvanceResult,
  type CreateOrderResult,
  type OrderableSize,
  type PostcardDraft,
  type PostcardOrder,
  type PostcardRecipient,
  type PostcardSettings,
  type PostcardStatus,
} from "@/lib/postcards";
import {
  addressListReady,
  click2mailEnv,
  createJob,
  fetchProof,
  getCredit,
  getJobCost,
  getJobState,
  isClick2MailConfigured,
  requestProof,
  uploadAddressList,
  uploadDocument,
} from "@/lib/click2mail";
import { SENDER_ROW_COLUMNS, TURNED_OFF, settleOrder, type SenderRow } from "@/lib/postcard-sender";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const NO_KEY =
  "Add your Click2Mail user name and password first. They go in Vercel as CLICK2MAIL_USERNAME and CLICK2MAIL_PASSWORD.";
const LEASE_MS = 90_000;
const STEP_BUDGET_MS = 20_000;
const PROOF_WAIT_MS = 3 * 60 * 1000;
// First Class postage alone costs more than this per card, so a lower total is a misread price.
const MIN_CENTS_PER_CARD = 30;

function revalidateAll(id?: string) {
  revalidatePath("/marketing");
  revalidatePath("/marketing/postcards");
  if (id) revalidatePath(`/marketing/postcards/${id}`);
}

function cleanDraft(d: PostcardDraft): PostcardDraft {
  return {
    name: String(d?.name ?? "").trim(),
    audience: d?.audience === "neighborhood" ? "neighborhood" : "contacts",
    segment_id: String(d?.segment_id ?? "").trim(),
    list_name: String(d?.list_name ?? "").trim().slice(0, 120),
    // Anything else fails validateDraft.
    size: isOrderableSize(d?.size) ? d.size : ("" as OrderableSize),
    front_image_url: String(d?.front_image_url ?? "").trim(),
    back_image_url: String(d?.back_image_url ?? "").trim(),
    message: String(d?.message ?? "").replace(/\r\n/g, "\n").trim(),
    qr_url: String(d?.qr_url ?? "").trim(),
  };
}

const SETTINGS_COLUMNS =
  "id, live, return_name, return_street, return_city, return_state, return_zip, updated_at, updated_by";

async function readSettings(
  supabase: SupabaseClient
): Promise<{ ok: true; settings: PostcardSettings } | { ok: false }> {
  const { data, error } = await supabase.from("postcard_settings").select(SETTINGS_COLUMNS).eq("id", 1).maybeSingle();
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

function hasReturnAddress(s: PostcardSettings): boolean {
  return [s.return_name, s.return_street, s.return_city, s.return_state, s.return_zip].every((v) => (v || "").trim());
}

const NO_TIMER = "Approved orders cannot be sent yet. Add CRON_SECRET in Vercel and redeploy first.";

// The cron sends approved orders; without these it is refused or cannot read the orders.
function senderReady(): boolean {
  return !!process.env.CRON_SECRET?.trim() && !!process.env.SUPABASE_SERVICE_ROLE_KEY;
}

/** Names the missing setting, never its value. */
function missingSenderName(): string {
  return process.env.CRON_SECRET?.trim() ? "SUPABASE_SERVICE_ROLE_KEY" : "CRON_SECRET";
}

function noTimerError(): string {
  return NO_TIMER.replace("CRON_SECRET", missingSenderName());
}

function stageNote(): string {
  return click2mailEnv() === "stage" ? " This is Click2Mail's test system, so nothing is mailed." : "";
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
    if (name.length > 60 || street.length > 80 || city.length > 50) {
      return { ok: false, error: "Part of the return address is too long. Shorten it and save again." };
    }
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

export async function checkConnectionAction(): Promise<ActionResult> {
  await requireAdmin();
  if (!isClick2MailConfigured()) return { ok: false, error: NO_KEY };
  const c = await getCredit();
  if (c.kind === "refused") return { ok: false, error: c.message };
  if (c.kind === "unknown") return { ok: false, error: `${c.message} Try again in a minute.` };
  const bal = c.data.balanceCents;
  return {
    ok: true,
    message:
      (bal == null ? "Connected. We could not read your Click2Mail balance." : `Connected. Your Click2Mail balance is ${formatCents(bal)}.`) +
      stageNote() +
      (senderReady()
        ? ""
        : ` But approved orders cannot be sent yet: add ${missingSenderName()} in Vercel and redeploy.`),
  };
}

export async function setPostcardsLiveAction(live: boolean): Promise<ActionResult> {
  const { supabase, user } = await requireAdmin();

  if (live === true) {
    if (!isClick2MailConfigured()) return { ok: false, error: NO_KEY };
    if (!senderReady()) return { ok: false, error: noTimerError() };
    const current = await readSettings(supabase);
    if (!current.ok) return { ok: false, error: "Could not read the postcard settings. Try again." };
    if (!hasReturnAddress(current.settings)) return { ok: false, error: "Save a complete return address first." };
    const c = await getCredit();
    if (c.kind !== "ok") {
      return {
        ok: false,
        error: c.kind === "refused" ? c.message : `Could not reach Click2Mail to check the account. ${c.message} Try again.`,
      };
    }
    const { data: savedRows, error } = await supabase
      .from("postcard_settings")
      .update({ live: true, updated_at: new Date().toISOString(), updated_by: user.id })
      .eq("id", 1)
      .select("id");
    if (error || !savedRows?.length) return { ok: false, error: "Could not change the mode. Try again." };
    revalidateAll();
    return { ok: true, message: `Real mailing is on.${stageNote()}` };
  }

  // Off first, so the cron cannot send anything while the waiting orders are cancelled.
  const { data: savedRows, error } = await supabase
    .from("postcard_settings")
    .update({ live: false, updated_at: new Date().toISOString(), updated_by: user.id })
    .eq("id", 1)
    .select("id");
  if (error || !savedRows?.length) return { ok: false, error: "Could not change the mode. Try again." };

  const { data: cancelled, error: cErr } = await supabase
    .from("postcard_orders")
    .update({ status: "cancelled", cancelled_at: new Date().toISOString(), error: TURNED_OFF })
    .eq("status", "scheduled")
    .select("id");
  revalidateAll();
  if (cErr) {
    return {
      ok: false,
      error: "Practice mode is on, but we could not cancel the orders waiting to be sent. They will not be sent while practice mode is on.",
    };
  }
  const n = cancelled?.length ?? 0;
  return {
    ok: true,
    message:
      "Practice mode is on. Nothing is mailed or charged." +
      (n ? ` ${n === 1 ? "1 order waiting to be sent was" : `${n} orders waiting to be sent were`} cancelled.` : ""),
  };
}

async function contactRecipients(
  supabase: SupabaseClient,
  segmentId: string
): Promise<{ ok: true; recipients: PostcardRecipient[]; segmentName: string } | { ok: false; error: string }> {
  let criteria: SegmentCriteria = {};
  let segmentName = "All contacts";
  if (segmentId !== "all") {
    if (!UUID_RE.test(segmentId)) return { ok: false, error: "Choose who gets the cards." };
    const { data: seg, error } = await supabase
      .from("segments")
      .select("id, name, criteria")
      .eq("id", segmentId)
      .maybeSingle();
    if (error) return { ok: false, error: "Could not load that segment. Try again." };
    if (!seg) return { ok: false, error: "That segment no longer exists. Choose another one." };
    criteria = (seg.criteria ?? {}) as SegmentCriteria;
    segmentName = seg.name;
  }
  const [{ data: contacts, error: cErr }, { data: links, error: lErr }] = await Promise.all([
    supabase
      .from("contacts")
      .select("id, display_name, role, street, city, state, zip, emails, phones")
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
  const { mailable } = buildRecipients(matched);
  if (mailable.length === 0) {
    return {
      ok: false,
      error: "None of these contacts have a full mailing address. Add addresses or choose another group.",
    };
  }
  return { ok: true, recipients: mailable, segmentName };
}

export async function createPostcardOrderAction(input: {
  requestId: string;
  draft: PostcardDraft;
  listRecipients?: unknown;
}): Promise<CreateOrderResult> {
  const { supabase, user } = await requireAdmin();
  const requestId = String(input?.requestId ?? "");
  if (!UUID_RE.test(requestId)) return { ok: false, error: "Something was off with this order. Reload the page and try again." };

  const draft = cleanDraft(input.draft);
  const fieldErrors = validateDraft(draft);
  if (Object.keys(fieldErrors).length) {
    return { ok: false, error: "Fix the marked fields and try again.", fieldErrors };
  }
  if (!isClick2MailConfigured()) return { ok: false, error: NO_KEY };

  let recipients: PostcardRecipient[];
  let segmentName: string | null = null;
  if (draft.audience === "contacts") {
    const r = await contactRecipients(supabase, draft.segment_id);
    if (!r.ok) return { ok: false, error: r.error };
    recipients = r.recipients;
    segmentName = r.segmentName;
  } else {
    const r = checkListRecipients(input.listRecipients);
    if (!r.ok) return { ok: false, error: r.error };
    recipients = r.recipients;
  }
  if (recipients.length > MAX_CARDS) {
    return {
      ok: false,
      error: `That is ${recipients.length.toLocaleString("en-US")} cards. Click2Mail takes up to ${MAX_CARDS} per order, so choose a smaller group.`,
    };
  }

  const { error } = await supabase.from("postcard_orders").insert({
    id: requestId,
    created_by: user.id,
    name: draft.name,
    audience: draft.audience,
    segment_id: draft.audience === "contacts" && draft.segment_id !== "all" ? draft.segment_id : null,
    segment_name: segmentName,
    list_name: draft.audience === "neighborhood" ? draft.list_name : null,
    size: draft.size,
    front_image_url: draft.front_image_url,
    back_image_url: draft.back_image_url,
    message: draft.message,
    qr_url: draft.qr_url || null,
    recipients,
    recipient_count: recipients.length,
    status: "preparing",
  });
  // Same form sent twice (double tap or a retry): hand back the first one.
  if (error && error.code !== "23505") return { ok: false, error: "Could not save the order. Try again." };
  revalidateAll(requestId);
  return { ok: true, id: requestId };
}

// --- Preparing -------------------------------------------------------------

const PREP_COLUMNS =
  "id, status, size, front_image_url, back_image_url, recipients, recipient_count, provider_document_id, provider_address_list_id, provider_order_id, provider_proof_id, quoted_cents, send_after";

type PrepRow = Pick<
  PostcardOrder,
  | "id"
  | "status"
  | "size"
  | "front_image_url"
  | "back_image_url"
  | "recipients"
  | "recipient_count"
  | "provider_document_id"
  | "provider_address_list_id"
  | "provider_order_id"
  | "provider_proof_id"
  | "quoted_cents"
  | "send_after"
>;

async function fetchOurImage(url: string | null): Promise<{ bytes: Uint8Array; kind: "jpg" | "png" } | null> {
  if (!url || !isOurImageUrl(url)) return null;
  try {
    const res = await fetch(url, { cache: "no-store", redirect: "error", signal: AbortSignal.timeout(20_000) });
    if (!res.ok) return null;
    const bytes = new Uint8Array(await res.arrayBuffer());
    if (bytes.length > 25 * 1024 * 1024) return null;
    if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return { bytes, kind: "jpg" };
    if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return { bytes, kind: "png" };
    return null;
  } catch {
    return null;
  }
}

async function buildCardPdf(order: PrepRow): Promise<Uint8Array | null> {
  if (!isOrderableSize(order.size)) return null;
  const [front, back] = await Promise.all([fetchOurImage(order.front_image_url), fetchOurImage(order.back_image_url)]);
  if (!front || !back) return null;
  const { width, height } = SIZES[order.size];
  const w = (width / 300) * 72;
  const h = (height / 300) * 72;
  try {
    const pdf = await PDFDocument.create();
    for (const img of [front, back]) {
      const embedded = img.kind === "jpg" ? await pdf.embedJpg(img.bytes) : await pdf.embedPng(img.bytes);
      const page = pdf.addPage([w, h]);
      page.drawImage(embedded, { x: 0, y: 0, width: w, height: h });
    }
    return await pdf.save();
  } catch {
    return null;
  }
}

export async function advancePostcardOrderAction(id: string): Promise<AdvanceResult> {
  const { supabase } = await requireAdmin();
  if (!UUID_RE.test(String(id))) return { state: "failed", error: "That order was not found." };
  const started = Date.now();

  async function currentStatus(): Promise<AdvanceResult> {
    const { data } = await supabase.from("postcard_orders").select("status").eq("id", id).maybeSingle();
    if (!data) return { state: "failed", error: "That order was not found." };
    if (data.status === "preparing") return { state: "working", step: "Still working on it" };
    return { state: "done", status: data.status as PostcardStatus };
  }

  if (!isClick2MailConfigured()) return { state: "working", step: "Waiting", error: NO_KEY };

  const nowIso = new Date().toISOString();
  const { data: leased, error: leaseErr } = await supabase
    .from("postcard_orders")
    .update({ prep_lock_until: new Date(Date.now() + LEASE_MS).toISOString() })
    .eq("id", id)
    .eq("status", "preparing")
    .or(`prep_lock_until.is.null,prep_lock_until.lt."${nowIso}"`)
    .select(PREP_COLUMNS);
  if (leaseErr) return { state: "working", step: "Waiting", error: "Could not load this order. Trying again." };
  if (!leased?.length) return currentStatus();
  const o = leased[0] as PrepRow;

  async function save(patch: Record<string, unknown>): Promise<boolean> {
    const { data, error } = await supabase
      .from("postcard_orders")
      .update(patch)
      .eq("id", id)
      .eq("status", "preparing")
      .select("id");
    return !error && !!data?.length;
  }
  async function release() {
    await supabase.from("postcard_orders").update({ prep_lock_until: null }).eq("id", id).eq("status", "preparing").select("id");
  }
  async function fail(message: string): Promise<AdvanceResult> {
    const saved = await save({ status: "failed", error: message, prep_lock_until: null });
    revalidateAll(id);
    return saved ? { state: "failed", error: message } : currentStatus();
  }
  async function retryLater(step: string, error?: string): Promise<AdvanceResult> {
    await release();
    return { state: "working", step, ...(error ? { error } : {}) };
  }
  async function toReady(proofId: string | null): Promise<AdvanceResult> {
    const saved = await save({ status: "ready", provider_proof_id: proofId, prep_lock_until: null, send_after: null });
    revalidateAll(id);
    return saved ? { state: "done", status: "ready" } : currentStatus();
  }
  const timeLeft = () => Date.now() - started < STEP_BUDGET_MS;
  const gone = async () => {
    await release();
    return currentStatus();
  };

  // 1. The card file.
  if (o.provider_document_id == null) {
    if (!isOrderableSize(o.size)) return fail("This card size cannot be ordered. Use Change something to pick a size.");
    const pdf = await buildCardPdf(o);
    if (!pdf) return fail("The card pictures could not be loaded. Use Change something to add them again.");
    const r = await uploadDocument(pdf, `ashley-stone-${id.slice(0, 8)}`, o.size);
    if (r.kind === "refused") return fail(`Click2Mail did not accept the card file. ${r.message}`);
    if (r.kind === "unknown") return retryLater("Sending the card to Click2Mail", r.message);
    if (!(await save({ provider_document_id: r.data }))) return gone();
    o.provider_document_id = r.data;
    if (!timeLeft()) return retryLater("Sending the addresses");
  }

  // 2. The addresses.
  if (o.provider_address_list_id == null) {
    const r = await uploadAddressList((o.recipients ?? []) as PostcardRecipient[], `Ashley Stone ${id.slice(0, 8)}`);
    if (r.kind === "refused") return fail(`Click2Mail did not accept the address list. ${r.message}`);
    if (r.kind === "unknown") return retryLater("Sending the addresses", r.message);
    if (!(await save({ provider_address_list_id: r.data }))) return gone();
    o.provider_address_list_id = r.data;
    if (!timeLeft()) return retryLater("Click2Mail is checking the addresses");
  }

  // 3. Wait for the addresses to be standardised, then make the draft job.
  if (o.provider_order_id == null) {
    const ready = await addressListReady(o.provider_address_list_id);
    if (ready.kind === "refused") return fail(`Click2Mail could not check the addresses. ${ready.message}`);
    if (ready.kind === "unknown") return retryLater("Click2Mail is checking the addresses", ready.message);
    if (!ready.data) return retryLater("Click2Mail is checking the addresses");
    if (!timeLeft()) return retryLater("Setting up the order");
    const job = await createJob({
      documentId: o.provider_document_id,
      addressListId: o.provider_address_list_id,
      size: o.size as OrderableSize,
    });
    if (job.kind === "refused") return fail(`Click2Mail could not set up the order. ${job.message}`);
    if (job.kind === "unknown") return retryLater("Setting up the order", job.message);
    // While preparing, send_after holds when the draft job was made, for the proof wait below.
    const madeAt = new Date().toISOString();
    if (!(await save({ provider_order_id: job.data, send_after: madeAt }))) return gone();
    o.provider_order_id = job.data;
    o.send_after = madeAt;
    if (!timeLeft()) return retryLater("Getting the price");
  }
  const jobId = o.provider_order_id;

  // 4. The exact price.
  if (o.quoted_cents == null) {
    const cost = await getJobCost(jobId);
    if (cost.kind === "refused") return fail(cost.message);
    if (cost.kind === "unknown") return retryLater("Getting the price", cost.message);
    if (cost.data < o.recipient_count * MIN_CENTS_PER_CARD) {
      console.error("[postcards] price looks too low", { count: o.recipient_count, cents: cost.data });
      return fail("Click2Mail sent a price that looks too low for this many cards, so we stopped. Nothing was ordered.");
    }
    if (!(await save({ quoted_cents: cost.data }))) return gone();
    o.quoted_cents = cost.data;
    if (!timeLeft()) return retryLater("Making the proof");
  }

  // 5. The proof. Not getting one is not a reason to stop.
  const madeAtMs = o.send_after ? new Date(o.send_after).getTime() : NaN;
  const proofLate = !Number.isFinite(madeAtMs) || Date.now() - madeAtMs > PROOF_WAIT_MS;
  if (!o.provider_proof_id) {
    const p = await requestProof(jobId);
    if (p.kind === "refused") return toReady(null);
    if (p.kind === "unknown") return proofLate ? toReady(null) : retryLater("Making the proof", p.message);
    if (!(await save({ provider_proof_id: p.data }))) return gone();
    o.provider_proof_id = p.data;
  }
  const f = await fetchProof(jobId, o.provider_proof_id);
  if (f.kind === "ok" && "pdf" in f.data) return toReady(o.provider_proof_id);
  // A proof that is not ready yet may come back as a 4xx, so only a login problem or the deadline ends the wait.
  if (proofLate || (f.kind === "refused" && (f.status === 401 || f.status === 403))) return toReady(null);
  return retryLater("Click2Mail is making the proof");
}

// --- Ordering --------------------------------------------------------------

export async function placePostcardOrderAction(input: {
  id: string;
  approvedCents: number;
  /** The mode the page showed when the button was tapped. */
  live: boolean;
}): Promise<ActionResult> {
  const { supabase } = await requireAdmin();
  const id = String(input?.id ?? "");
  const approvedCents = Number(input?.approvedCents);
  if (!UUID_RE.test(id) || !Number.isInteger(approvedCents) || approvedCents <= 0) {
    return { ok: false, error: "Something was off with this order. Reload the page and try again." };
  }
  const { data: order, error } = await supabase
    .from("postcard_orders")
    .select("id, status, quoted_cents, provider_order_id")
    .eq("id", id)
    .maybeSingle();
  if (error || !order) return { ok: false, error: "Could not load this order. Try again." };
  if (order.status !== "ready") {
    revalidateAll(id);
    return { ok: false, error: "This order has already moved on. Reload the page to see where it is." };
  }
  if (order.quoted_cents !== approvedCents) {
    revalidateAll(id);
    return { ok: false, error: "The price changed. Look at the new price first." };
  }

  const s = await readSettings(supabase);
  if (!s.ok) return { ok: false, error: "Could not read the postcard settings. Nothing was ordered. Try again." };
  const live = s.settings.live && isClick2MailConfigured();
  if (input?.live !== live) {
    revalidateAll(id);
    return {
      ok: false,
      error: `Real mailing was turned ${live ? "on" : "off"} since you opened this page. Look at the order again first.`,
    };
  }

  if (!live) {
    const { data: rows, error: upErr } = await supabase
      .from("postcard_orders")
      .update({ status: "practice", approved_cents: approvedCents })
      .eq("id", id)
      .eq("status", "ready")
      .eq("quoted_cents", approvedCents)
      .select("id");
    revalidateAll(id);
    if (upErr || !rows?.length) return { ok: false, error: "Could not save the practice order. Reload the page and try again." };
    return { ok: true, message: "Practice order finished. Nothing was mailed or charged." };
  }

  if (!senderReady()) return { ok: false, error: noTimerError() };
  if (order.provider_order_id == null) return { ok: false, error: "This order is not set up with Click2Mail. Use Change something to start again." };

  const credit = await getCredit();
  if (credit.kind === "ok" && credit.data.balanceCents != null && credit.data.balanceCents < approvedCents) {
    return {
      ok: false,
      error: `Your Click2Mail balance is ${formatCents(credit.data.balanceCents)}, and this order costs ${formatCents(approvedCents)}. Add credit on Click2Mail's website, then order again. Nothing was ordered.`,
    };
  }
  const st = await getJobState(Number(order.provider_order_id));
  if (st.kind !== "ok") {
    return { ok: false, error: `Could not check the order with Click2Mail. ${st.message} Nothing was ordered. Try again.` };
  }
  if (st.data.phase !== "draft") {
    return {
      ok: false,
      error: `Click2Mail shows this order as "${st.data.label}", so it cannot be ordered from here. Nothing was ordered. Use Change something to start again.`,
    };
  }

  const sendAfter = new Date(Date.now() + HOLD_MS);
  const { data: rows, error: upErr } = await supabase
    .from("postcard_orders")
    .update({ status: "scheduled", approved_cents: approvedCents, send_after: sendAfter.toISOString(), error: null })
    .eq("id", id)
    .eq("status", "ready")
    .eq("quoted_cents", approvedCents)
    .select("id");
  revalidateAll(id);
  if (upErr || !rows?.length) {
    return { ok: false, error: "Could not save the order. Nothing was ordered. Reload the page and try again." };
  }
  return {
    ok: true,
    message: `Ordered. It goes to Click2Mail after ${formatPacificClock(sendAfter)}. You can cancel until then.`,
  };
}

const AFTER_STATUS: Partial<Record<PostcardStatus, string>> = {
  submitting: "It is being sent to Click2Mail right now, so it can no longer be cancelled here.",
  ordered: "It has already been sent.",
  unconfirmed: "It may already have been sent. Use Check with Click2Mail to find out.",
  cancelled: "It was already cancelled.",
  practice: "It is a practice order. Nothing was mailed or charged.",
  failed: "It was not sent. Nothing was charged.",
  ready: "It was not ordered yet.",
  preparing: "It was not ordered yet.",
};

export async function cancelPostcardOrderAction(id: string): Promise<ActionResult> {
  const { supabase } = await requireAdmin();
  if (!UUID_RE.test(String(id))) return { ok: false, error: "That order was not found." };
  const { data: order, error } = await supabase.from("postcard_orders").select("id, status").eq("id", id).maybeSingle();
  if (error || !order) return { ok: false, error: "Could not load this order. Try again." };

  const from = order.status as PostcardStatus;
  if (from !== "scheduled" && from !== "ready" && from !== "preparing") {
    return { ok: false, error: AFTER_STATUS[from] ?? "This order can no longer be cancelled." };
  }
  const { data: rows, error: upErr } = await supabase
    .from("postcard_orders")
    .update({ status: "cancelled", cancelled_at: new Date().toISOString(), prep_lock_until: null })
    .eq("id", id)
    .eq("status", from)
    .select("id");
  revalidateAll(id);
  if (upErr) return { ok: false, error: "Could not cancel. Try again." };
  if (!rows?.length) {
    const { data: now } = await supabase.from("postcard_orders").select("status").eq("id", id).maybeSingle();
    const st = (now?.status ?? "") as PostcardStatus;
    if (st === "cancelled") return { ok: true, message: "It was already cancelled." };
    return { ok: false, error: AFTER_STATUS[st] ?? "Could not cancel. Reload the page and try again." };
  }
  return {
    ok: true,
    message: from === "scheduled" ? "Cancelled. Nothing will be mailed or charged." : "Discarded. Nothing was mailed or charged.",
  };
}

export async function refreshPostcardOrderAction(id: string): Promise<ActionResult> {
  const { supabase } = await requireAdmin();
  if (!UUID_RE.test(String(id))) return { ok: false, error: "That order was not found." };
  const { data, error } = await supabase.from("postcard_orders").select(SENDER_ROW_COLUMNS).eq("id", id).maybeSingle();
  if (error || !data) return { ok: false, error: "Could not load this order. Try again." };
  const order = data as unknown as SenderRow;

  const sentAt = order.submitted_at ? new Date(order.submitted_at).getTime() : NaN;
  const oldEnough = Number.isFinite(sentAt) && Date.now() - sentAt > SETTLE_AFTER_MS;
  const checkable =
    order.status === "ordered" || order.status === "unconfirmed" || (order.status === "submitting" && oldEnough);
  if (!checkable) {
    if (order.status === "submitting") return { ok: false, error: "This order is being sent. Check again in a few minutes." };
    return { ok: true, message: "Nothing to check for this order." };
  }
  if (order.provider_document_id == null) {
    return { ok: false, error: "This is an older order that was not made through Click2Mail, so it cannot be checked here." };
  }

  const r = await settleOrder(supabase, order);
  revalidateAll(id);
  if (r.notYet && Number.isFinite(sentAt)) {
    return {
      ok: false,
      error: `Click2Mail does not show this order as sent yet. Do not order again. Check again after ${formatPacificClock(new Date(sentAt + NOT_SENT_AFTER_MS))}.`,
    };
  }
  const says = r.label ? ` Click2Mail says: ${r.label}.` : "";
  switch (r.outcome) {
    case "refreshed":
      return { ok: true, message: `Status checked.${says}` };
    case "ordered":
      return { ok: true, message: `Click2Mail has this order. It is confirmed.${says}` };
    case "failed":
      return { ok: true, message: "Click2Mail did not take this order. Nothing was charged. You can order again." };
    case "cancelled":
      return { ok: true, message: `Click2Mail shows this order as cancelled.${says}` };
    default:
      if (r.message) return { ok: false, error: `Could not check with Click2Mail, so nothing changed. ${r.message} Try again in a few minutes.` };
      return {
        ok: false,
        error: `We still cannot tell whether Click2Mail has this order.${says} Do not order again. Check again in a few minutes, or look in your Click2Mail account.`,
      };
  }
}
