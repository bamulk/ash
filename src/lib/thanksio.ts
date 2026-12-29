// Server only: reads THANKS_IO_API_KEY. Never import from a client component.

export type ProviderRecipient = {
  name: string;
  address: string;
  city: string;
  province: string;
  postal_code: string;
  country: "US";
  custom1?: string;
};

export type ProviderRadiusSearch = {
  address: string;
  record_count: number;
  // Always "all": targeting by family status, age or renters can break fair housing law.
  record_types: "all";
  include_condos: true;
  append_data: false;
};

export type PostcardRequestBody = {
  size: "4x6" | "6x9";
  front_image_url?: string;
  message: string;
  qrcode_url?: string;
  return_name?: string;
  return_address?: string;
  return_city?: string;
  return_state?: string;
  return_postal_code?: string;
  recipients?: ProviderRecipient[];
  radius_search?: ProviderRadiusSearch;
  append_or_current_resident?: boolean;
  metadata?: Record<string, string>;
};

export type PreviewRequestBody = Omit<
  PostcardRequestBody,
  "recipients" | "radius_search" | "append_or_current_resident" | "metadata"
> & { recipients: [ProviderRecipient] };

export type CallResult<T> =
  | { kind: "ok"; data: T }
  | { kind: "refused"; status: number; message: string; code?: string; orderId?: number }
  | { kind: "unknown"; message: string };

export type Estimate = {
  totalCents: number;
  cardCents: number;
  totalRecipients: number;
  balanceCents: number;
  coveredByBalance: boolean;
  testMode: boolean;
  notes: string[];
};

export type ProviderOrder = {
  id: number;
  status: string | null;
  chargedCents: number | null;
  createdAt: string | null;
};

const DEFAULT_TIMEOUT_MS = 20_000;
const SEND_TIMEOUT_MS = 60_000;

function baseUrl(): string {
  return (process.env.THANKS_IO_API_BASE || "https://api.thanks.io/api/v2").replace(/\/+$/, "");
}

export function isThanksIoConfigured(): boolean {
  return !!process.env.THANKS_IO_API_KEY;
}

type Json = Record<string, unknown>;

function isObj(v: unknown): v is Json {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function num(v: unknown): number | null {
  if (typeof v === "number" && Number.isFinite(v)) return v;
  if (typeof v === "string" && v.trim() !== "" && Number.isFinite(Number(v))) return Number(v);
  return null;
}

function str(v: unknown): string | null {
  return typeof v === "string" ? v : null;
}

function readableMessage(body: Json, status: number): string {
  const parts: string[] = [];
  const msg = str(body.message) || str(body.status) || str(body.error);
  if (msg) parts.push(msg);
  if (isObj(body.errors)) {
    for (const v of Object.values(body.errors)) {
      const first = Array.isArray(v) ? str(v[0]) : str(v);
      if (first && !parts.includes(first)) parts.push(first);
      if (parts.length >= 3) break;
    }
  }
  return parts.length ? parts.join(" ") : `thanks.io refused the request (code ${status}).`;
}

async function call(
  method: "GET" | "POST" | "PUT",
  path: string,
  body?: unknown,
  timeoutMs = DEFAULT_TIMEOUT_MS
): Promise<CallResult<unknown>> {
  const key = process.env.THANKS_IO_API_KEY;
  if (!key) {
    return { kind: "refused", status: 0, message: "The thanks.io key is not set up yet." };
  }

  let res: Response;
  try {
    res = await fetch(`${baseUrl()}${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${key}`,
        Accept: "application/json",
        ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
      cache: "no-store",
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (e) {
    const name = e instanceof Error ? e.name : "";
    return {
      kind: "unknown",
      message:
        name === "TimeoutError" || name === "AbortError"
          ? "thanks.io did not answer in time."
          : "Could not reach thanks.io.",
    };
  }

  let parsed: unknown = undefined;
  try {
    const text = await res.text();
    parsed = text ? JSON.parse(text) : undefined;
  } catch {
    parsed = undefined;
  }

  if (res.ok) {
    if (parsed === undefined || parsed === null) {
      return { kind: "unknown", message: "thanks.io sent an answer we could not read." };
    }
    return { kind: "ok", data: parsed };
  }

  if (res.status >= 400 && res.status < 500 && isObj(parsed)) {
    const orderId = num(parsed.order_id);
    return {
      kind: "refused",
      status: res.status,
      message: readableMessage(parsed, res.status),
      code: str(parsed.code) ?? undefined,
      orderId: orderId ?? undefined,
    };
  }

  return {
    kind: "unknown",
    message: `thanks.io had a problem (code ${res.status}).`,
  };
}

function notOk<T>(r: Exclude<CallResult<unknown>, { kind: "ok" }>): CallResult<T> {
  return r;
}

function unreadable<T>(): CallResult<T> {
  return { kind: "unknown", message: "thanks.io sent an answer we could not read." };
}

export async function estimatePostcard(body: PostcardRequestBody): Promise<CallResult<Estimate>> {
  const r = await call("POST", "/estimate/postcard", body);
  if (r.kind !== "ok") return notOk(r);
  const d = isObj(r.data) && isObj(r.data.data) ? r.data.data : null;
  if (!d) return unreadable();
  const costs = isObj(d.costs_in_cents) ? d.costs_in_cents : {};
  const total = num(d.total_cost_in_cents) ?? num(costs.grand_total);
  if (total == null) return unreadable();
  const cardCents =
    (num(costs.united_states) ?? 0) +
    (num(costs.international) ?? 0) +
    (num(costs.additional_pages) ?? 0);
  return {
    kind: "ok",
    data: {
      totalCents: total,
      cardCents,
      totalRecipients: num(d.total_recipients) ?? 0,
      balanceCents: num(d.current_balance_in_cents) ?? 0,
      coveredByBalance: d.covered_by_balance === true,
      // Unknown counts as on, so a missing flag can never unlock real mailing.
      testMode: d.test_mode !== false,
      notes: Array.isArray(d.notes) ? d.notes.filter((n): n is string => typeof n === "string") : [],
    },
  };
}

export async function countHomes(args: {
  address: string;
  postal_code: string;
  record_count: number;
}): Promise<CallResult<number>> {
  const r = await call("POST", "/mailing-lists-utils/count-radius-search", {
    address: args.address,
    postal_code: args.postal_code,
    record_count: args.record_count,
    // Always "all": targeting by family status, age or renters can break fair housing law.
    record_types: "all",
    include_condos: true,
  });
  if (r.kind !== "ok") return notOk(r);
  if (!isObj(r.data)) return unreadable();
  if (r.data.failure === true) {
    return {
      kind: "refused",
      status: 200,
      message: readableMessage(r.data, 200),
    };
  }
  const count = num(r.data.count);
  if (count == null) return unreadable();
  return { kind: "ok", data: count };
}

/**
 * A preview only. Never places an order: preview is forced on, and one
 * recipient at most, so even a mistake could not mail a list.
 */
export async function previewPostcard(body: PreviewRequestBody): Promise<CallResult<string[]>> {
  const loose = body as PostcardRequestBody;
  if (
    !Array.isArray(loose.recipients) ||
    loose.recipients.length !== 1 ||
    loose.radius_search !== undefined
  ) {
    return { kind: "refused", status: 0, message: "A preview needs exactly one address." };
  }
  const r = await call("POST", "/send/postcard", { ...body, preview: true });
  if (r.kind !== "ok") return notOk(r);
  const data = isObj(r.data) ? r.data : null;
  const inner = data && isObj(data.data) ? data.data : null;
  if (inner && Array.isArray(inner.previews)) {
    return {
      kind: "ok",
      data: inner.previews.filter((p): p is string => typeof p === "string"),
    };
  }
  const placedId = data ? num(data.id) : null;
  if (placedId != null) {
    const c = await cancelOrder(placedId);
    const cancelled = c.kind === "ok" && (c.data.status || "").toLowerCase() === "cancelled";
    console.error("[postcards] preview returned a real order", { placedId, cancelled });
    return {
      kind: "refused",
      status: 200,
      message: cancelled
        ? `thanks.io placed a real order (number ${placedId}) instead of a preview, so we cancelled it right away. Check your thanks.io account.`
        : `thanks.io placed a real order (number ${placedId}) instead of a preview and we could not cancel it. Cancel it in your thanks.io account now.`,
    };
  }
  return unreadable();
}

export async function placePostcard(
  body: PostcardRequestBody & { metadata: { postcard_order_id: string } }
): Promise<CallResult<{ id: number | null; status: string | null; chargedCents: number | null }>> {
  const r = await call("POST", "/send/postcard", body, SEND_TIMEOUT_MS);
  if (r.kind !== "ok") return notOk(r);
  if (!isObj(r.data)) return unreadable();
  const id = num(r.data.id);
  const auth = num(r.data.authorization_total);
  const leads = num(r.data.leads_fee) ?? 0;
  return {
    kind: "ok",
    data: {
      id,
      status: str(r.data.display_status) || str(r.data.status),
      chargedCents: auth == null ? null : auth + leads,
    },
  };
}

function readOrder(o: Json): ProviderOrder | null {
  const id = num(o.id);
  if (id == null) return null;
  const auth = num(o.authorization_total);
  const leads = num(o.leads_fee) ?? 0;
  return {
    id,
    status: str(o.display_status) || str(o.status),
    chargedCents: auth == null ? null : auth + leads,
    createdAt: str(o.created_at),
  };
}

export async function cancelOrder(id: number): Promise<CallResult<{ status: string | null }>> {
  const r = await call("PUT", `/orders/${encodeURIComponent(String(id))}/cancel`);
  if (r.kind !== "ok") return notOk(r);
  const order = isObj(r.data) && isObj(r.data.order) ? r.data.order : null;
  if (!order) return unreadable();
  return { kind: "ok", data: { status: str(order.status) || str(order.display_status) } };
}

export async function trackOrder(id: number): Promise<CallResult<{ status: string | null }>> {
  const r = await call("GET", `/orders/${encodeURIComponent(String(id))}/track`);
  if (r.kind !== "ok") return notOk(r);
  const d = isObj(r.data) && isObj(r.data.data) ? r.data.data : null;
  const order = d && isObj(d.order) ? d.order : null;
  if (!order) return unreadable();
  return { kind: "ok", data: { status: str(order.display_status) || str(order.status) } };
}

export type OrderLookup =
  | { found: ProviderOrder }
  | { found: null; conclusive: boolean; nearbyOrderId: number | null };

const LIST_PAGE_SIZE = 25;
const NEARBY_MS = 2 * 60 * 1000;

function readMetadataId(meta: unknown): string | null {
  let m: unknown = meta;
  if (typeof m === "string") {
    try {
      m = JSON.parse(m);
    } catch {
      return null;
    }
  }
  if (!isObj(m)) return null;
  return typeof m.postcard_order_id === "string" ? m.postcard_order_id : null;
}

function readTime(v: unknown): number | null {
  if (typeof v !== "string" || !v.trim()) return null;
  // thanks.io uses both ISO and "YYYY-MM-DD HH:MM:SS" (UTC).
  const iso = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(v) ? `${v.replace(" ", "T")}Z` : v;
  const t = new Date(iso).getTime();
  return Number.isNaN(t) ? null : t;
}

/**
 * Looks through the newest orders for one stamped with our order id.
 * "Not found" is only conclusive when the page reaches back past our
 * order and shows no unlabelled order from around the same time.
 */
export async function findOrderByMetadata(
  ourId: string,
  createdAtIso: string
): Promise<CallResult<OrderLookup>> {
  // 25 is the documented page size; the docs give no maximum.
  const r = await call("GET", `/orders/list?items_per_page=${LIST_PAGE_SIZE}`);
  if (r.kind !== "ok") return notOk(r);
  const list = isObj(r.data) && Array.isArray(r.data.data) ? r.data.data : null;
  if (!list) return unreadable();

  const ourTime = new Date(createdAtIso).getTime();
  if (Number.isNaN(ourTime)) return { kind: "ok", data: { found: null, conclusive: false, nearbyOrderId: null } };
  const windowStart = ourTime - NEARBY_MS;

  let nearbyOrderId: number | null = null;
  let badDate = false;
  let oldest: number | null = null;
  for (const o of list) {
    if (!isObj(o)) {
      badDate = true;
      continue;
    }
    const metaId = readMetadataId(o.metadata);
    if (metaId === ourId) {
      const order = readOrder(o);
      if (order) return { kind: "ok", data: { found: order } };
    }
    const t = readTime(o.created_at);
    if (t == null) {
      badDate = true;
      continue;
    }
    if (oldest == null || t < oldest) oldest = t;
    if (metaId == null && t >= windowStart && nearbyOrderId == null) {
      nearbyOrderId = num(o.id);
      if (nearbyOrderId == null) badDate = true;
    }
  }

  const pageFullAndRecent = list.length >= LIST_PAGE_SIZE && (oldest == null || oldest > windowStart);
  const conclusive = nearbyOrderId == null && !badDate && !pageFullAndRecent;
  return { kind: "ok", data: { found: null, conclusive, nearbyOrderId } };
}
