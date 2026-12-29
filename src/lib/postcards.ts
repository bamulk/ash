export type PostcardAudience = "contacts" | "neighborhood";
export type PostcardSize = "4x6" | "6x9";
export type PostcardStatus =
  | "practice"
  | "ordering"
  | "ordered"
  | "cancelled"
  | "failed"
  | "unconfirmed";

export type PostcardRecipient = {
  contact_id: string;
  name: string;
  first_name: string;
  street: string;
  city: string;
  state: string;
  zip: string;
};

export type PostcardOrder = {
  id: string;
  created_at: string;
  created_by: string | null;
  name: string;
  audience: PostcardAudience;
  segment_id: string | null;
  segment_name: string | null;
  center_address: string | null;
  size: PostcardSize;
  front_image_url: string;
  message: string;
  qr_url: string | null;
  recipients: PostcardRecipient[];
  recipient_count: number;
  approved_cents: number;
  charged_cents: number | null;
  status: PostcardStatus;
  provider_order_id: number | null;
  provider_status: string | null;
  ordered_at: string | null;
  cancelled_at: string | null;
  error: string | null;
  campaign_id: string | null;
};

export type PostcardSettings = {
  id: number;
  live: boolean;
  return_name: string | null;
  return_street: string | null;
  return_city: string | null;
  return_state: string | null;
  return_zip: string | null;
  updated_at: string | null;
  updated_by: string | null;
};

/** What the order form sends to the server. Recipients are never in here. */
export type PostcardDraft = {
  name: string;
  audience: PostcardAudience;
  /** "all" or a segment id. Only used for the contacts audience. */
  segment_id: string;
  street: string;
  city: string;
  state: string;
  zip: string;
  home_count: number;
  size: PostcardSize;
  front_image_url: string;
  message: string;
  qr_url: string;
};

export type SkippedContact = { id: string; name: string; reason: string };

export type QuoteResult =
  | {
      ok: true;
      count: number;
      skipped: SkippedContact[];
      cardCents: number;
      lookupCents: number;
      totalCents: number;
      balanceCents: number;
      coveredByBalance: boolean;
      testMode: boolean;
      live: boolean;
      previews: string[];
      previewNote: string | null;
      notes: string[];
    }
  | { ok: false; error: string; fieldErrors?: Record<string, string> };

export type OrderResult =
  | { ok: true; id: string; warning?: string }
  | {
      ok: false;
      error: string;
      changed?: boolean;
      count?: number;
      totalCents?: number;
      orderId?: string;
      fieldErrors?: Record<string, string>;
    };

export type ActionResult = { ok: true; message?: string } | { ok: false; error: string };

export const SIZES: Record<PostcardSize, { label: string; width: number; height: number }> = {
  "4x6": { label: "4 x 6 inches", width: 1875, height: 1275 },
  "6x9": { label: "6 x 9 inches", width: 2738, height: 1838 },
};

export const LOOKUP_CENTS_PER_HOME = 5;
export const MAX_HOMES = 2500;
export const MESSAGE_MAX = 600;
export const NAME_MAX = 80;
export const CANCEL_WINDOW_MS = 60 * 60 * 1000;

export const FIRST_NAME_TOKEN = "{first name}";

export const STATUS_LABEL: Record<PostcardStatus, string> = {
  practice: "Practice",
  ordering: "Placing",
  ordered: "Ordered",
  cancelled: "Cancelled",
  failed: "Failed",
  unconfirmed: "Not confirmed",
};

export const STATUS_TONE: Record<PostcardStatus, string> = {
  practice: "planned",
  ordering: "in_progress",
  ordered: "done",
  cancelled: "planned",
  failed: "overdue",
  unconfirmed: "overdue",
};

export type RecipientSource = {
  id: string;
  display_name: string | null;
  first_name: string | null;
  street: string | null;
  city: string | null;
  state: string | null;
  zip: string | null;
};

const ZIP_RE = /^(\d{5})(?:-?\d{4})?$/;

function isCaliforniaZip(zip5: string): boolean {
  const n = Number(zip5);
  return n >= 90001 && n <= 96162;
}

function householdKey(street: string, zip5: string): string {
  const s = street
    .toLowerCase()
    .replace(/[.,#]/g, "")
    .replace(/\s+/g, " ")
    .trim();
  return `${s}|${zip5}`;
}

/** Turn contact rows into mailable recipients, one card per household. */
export function buildRecipients(contacts: RecipientSource[]): {
  mailable: PostcardRecipient[];
  skipped: SkippedContact[];
} {
  const mailable: PostcardRecipient[] = [];
  const skipped: SkippedContact[] = [];
  const keptByHousehold = new Map<string, string>();

  for (const c of contacts) {
    const name = (c.display_name || "").trim() || "Unnamed contact";
    const street = (c.street || "").trim();
    const city = (c.city || "").trim();
    const zip = (c.zip || "").trim();
    let state = (c.state || "").trim();
    if (/^[a-z]{2}$/i.test(state)) state = state.toUpperCase();

    if (!street) {
      skipped.push({ id: c.id, name, reason: "No street address" });
      continue;
    }
    if (!city) {
      skipped.push({ id: c.id, name, reason: "No city" });
      continue;
    }
    const zipMatch = ZIP_RE.exec(zip);
    if (!zipMatch) {
      skipped.push({
        id: c.id,
        name,
        reason: zip ? "ZIP code is not 5 digits" : "No ZIP code",
      });
      continue;
    }
    const zip5 = zipMatch[1];
    if (!state) {
      if (isCaliforniaZip(zip5)) {
        state = "CA";
      } else {
        skipped.push({ id: c.id, name, reason: "No state" });
        continue;
      }
    }

    const key = householdKey(street, zip5);
    const keptName = keptByHousehold.get(key);
    if (keptName !== undefined) {
      skipped.push({ id: c.id, name, reason: `Same address as ${keptName}` });
      continue;
    }
    keptByHousehold.set(key, name);

    mailable.push({
      contact_id: c.id,
      name,
      first_name: (c.first_name || "").trim() || name,
      street,
      city,
      state,
      zip,
    });
  }

  return { mailable, skipped };
}

/** thanks.io fills %CUSTOM1% per card; we put the first name in custom1. */
export function toProviderMessage(message: string): string {
  return message.replace(/\{first name\}/gi, "%CUSTOM1%");
}

export function hasFirstNameToken(message: string): boolean {
  return /\{first name\}/i.test(message);
}

export function frontImagePrefix(supabaseUrl: string | undefined): string | null {
  if (!supabaseUrl) return null;
  return `${supabaseUrl.replace(/\/+$/, "")}/storage/v1/object/public/postcards/`;
}

/** Field-keyed errors. An empty object means the draft is fine. */
export function validateDraft(
  input: PostcardDraft,
  opts: { supabaseUrl?: string } = {}
): Record<string, string> {
  const errors: Record<string, string> = {};
  const supabaseUrl = opts.supabaseUrl ?? process.env.NEXT_PUBLIC_SUPABASE_URL;

  const name = (input.name || "").trim();
  if (!name) errors.name = "Give this order a name.";
  else if (name.length > NAME_MAX) errors.name = `Keep the name under ${NAME_MAX} characters.`;

  if (input.size !== "4x6" && input.size !== "6x9") {
    errors.size = "Choose a card size.";
  }

  const message = (input.message || "").trim();
  if (!message) errors.message = "Write a message for the back of the card.";
  else if ((input.message || "").length > MESSAGE_MAX) {
    errors.message = `The message is too long. Keep it to ${MESSAGE_MAX} characters.`;
  }

  const qr = (input.qr_url || "").trim();
  if (qr) {
    let okUrl = false;
    try {
      okUrl = new URL(qr).protocol === "https:";
    } catch {
      okUrl = false;
    }
    if (!okUrl) errors.qr_url = "The QR code link must be a full web address starting with https://";
  }

  const prefix = frontImagePrefix(supabaseUrl);
  const front = (input.front_image_url || "").trim();
  if (!front) {
    errors.front_image_url = "Add a picture for the front of the card.";
  } else if (!prefix || !front.startsWith(prefix) || front.includes("..")) {
    errors.front_image_url = "Upload the front picture again.";
  }

  if (input.audience === "contacts") {
    if (!(input.segment_id || "").trim()) {
      errors.segment_id = "Choose who gets the cards.";
    }
  } else if (input.audience === "neighborhood") {
    if (!(input.street || "").trim()) errors.street = "Enter the street address.";
    if (!(input.city || "").trim()) errors.city = "Enter the city.";
    if (!(input.state || "").trim()) errors.state = "Enter the state.";
    if (!/^\d{5}$/.test((input.zip || "").trim())) errors.zip = "Enter a 5-digit ZIP code.";
    const n = input.home_count;
    if (!Number.isInteger(n) || n < 1 || n > MAX_HOMES) {
      errors.home_count = `Choose between 1 and ${MAX_HOMES.toLocaleString("en-US")} homes.`;
    }
    if (hasFirstNameToken(input.message || "")) {
      errors.message =
        "Neighborhood cards go to people who are not in your contacts, so take out {first name}.";
    }
  } else {
    errors.audience = "Choose who gets the cards.";
  }

  return errors;
}

export function formatCents(cents: number | null | undefined): string {
  if (cents == null || Number.isNaN(cents)) return "—";
  return new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(cents / 100);
}

export function cancelDeadline(order: Pick<PostcardOrder, "ordered_at">): Date | null {
  if (!order.ordered_at) return null;
  const t = new Date(order.ordered_at).getTime();
  if (Number.isNaN(t)) return null;
  return new Date(t + CANCEL_WINDOW_MS);
}

export function canCancel(
  order: Pick<PostcardOrder, "status" | "ordered_at">,
  now: Date | number = Date.now()
): boolean {
  if (order.status !== "ordered") return false;
  const deadline = cancelDeadline(order);
  if (!deadline) return false;
  const nowMs = typeof now === "number" ? now : now.getTime();
  return nowMs < deadline.getTime();
}

export function formatPacificTime(iso: string | Date | null | undefined): string {
  if (!iso) return "—";
  const d = typeof iso === "string" ? new Date(iso) : iso;
  return d.toLocaleString("en-US", {
    timeZone: "America/Los_Angeles",
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

export function formatPacificClock(d: Date): string {
  return d.toLocaleTimeString("en-US", {
    timeZone: "America/Los_Angeles",
    hour: "numeric",
    minute: "2-digit",
  });
}
