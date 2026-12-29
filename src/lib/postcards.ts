export type PostcardAudience = "contacts" | "neighborhood";
/** "4x6" only appears on old orders. New orders are 4.25x6 or 6x9. */
export type PostcardSize = "4.25x6" | "6x9" | "4x6";
export type OrderableSize = "4.25x6" | "6x9";
export type PostcardStatus =
  | "preparing"
  | "ready"
  | "practice"
  | "scheduled"
  | "submitting"
  | "ordering"
  | "ordered"
  | "cancelled"
  | "failed"
  | "unconfirmed";

export type PostcardRecipient = {
  /** Null for people from an uploaded mailing list. */
  contact_id: string | null;
  name: string;
  street: string;
  street2?: string;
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
  list_name: string | null;
  center_address: string | null;
  size: PostcardSize;
  front_image_url: string;
  back_image_url: string | null;
  message: string;
  qr_url: string | null;
  recipients: PostcardRecipient[];
  recipient_count: number;
  quoted_cents: number | null;
  approved_cents: number | null;
  charged_cents: number | null;
  status: PostcardStatus;
  provider_document_id: number | null;
  provider_address_list_id: number | null;
  provider_order_id: number | null;
  provider_proof_id: string | null;
  provider_status: string | null;
  prep_lock_until: string | null;
  send_after: string | null;
  submitted_at: string | null;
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

/** What the order form sends to the server. */
export type PostcardDraft = {
  name: string;
  audience: PostcardAudience;
  /** "all" or a segment id. Only used for the contacts audience. */
  segment_id: string;
  /** File name of the uploaded list. Only used for the neighborhood audience. */
  list_name: string;
  size: OrderableSize;
  front_image_url: string;
  back_image_url: string;
  message: string;
  qr_url: string;
};

export type SkippedContact = { id: string; name: string; reason: string };
export type SkippedRow = { row: number; name: string; reason: string };

export type ActionResult = { ok: true; message?: string } | { ok: false; error: string };

export type CreateOrderResult =
  | { ok: true; id: string }
  | { ok: false; error: string; fieldErrors?: Record<string, string> };

export type AdvanceResult =
  | { state: "working"; step: string; error?: string }
  | { state: "done"; status: PostcardStatus }
  | { state: "failed"; error: string };

type SizeInfo = {
  label: string;
  /** Finished card, inches, landscape. */
  widthIn: number;
  heightIn: number;
  /** Artwork with bleed at 300 dpi. */
  width: number;
  height: number;
  documentClass: string | null;
};

export const BLEED_IN = 0.25;
export const SAFE_IN = 0.25;
export const DPI = 300;

export const SIZES: Record<PostcardSize, SizeInfo> = {
  "4.25x6": {
    label: "4.25 x 6 inches",
    widthIn: 6,
    heightIn: 4.25,
    width: 1950,
    height: 1425,
    documentClass: "Postcard 4.25 x 6",
  },
  "6x9": {
    label: "6 x 9 inches",
    widthIn: 9,
    heightIn: 6,
    width: 2850,
    height: 1950,
    documentClass: "Postcard 6 x 9",
  },
  "4x6": { label: "4 x 6 inches", widthIn: 6, heightIn: 4, width: 1875, height: 1275, documentClass: null },
};

export const ORDERABLE_SIZES: OrderableSize[] = ["4.25x6", "6x9"];

export function isOrderableSize(s: unknown): s is OrderableSize {
  return s === "4.25x6" || s === "6x9";
}

/** Back of the card, in finished inches from the trimmed card's top left. */
export type BackLayout = {
  returnX: number;
  returnY: number;
  returnSize: number;
  colX0: number;
  colX1: number;
  colY0: number;
  colY1: number;
  qrSize: number;
};

export const BACK_LAYOUT: Record<OrderableSize, BackLayout> = {
  "4.25x6": {
    returnX: 0.3,
    returnY: 0.3,
    returnSize: 0.11,
    colX0: 0.3,
    colX1: 2.45,
    colY0: 0.85,
    colY1: 3.95,
    qrSize: 0.8,
  },
  "6x9": {
    returnX: 0.35,
    returnY: 0.35,
    returnSize: 0.11,
    colX0: 0.35,
    colX1: 4.1,
    colY0: 0.95,
    colY1: 5.6,
    qrSize: 1.1,
  },
};

export const QR_GAP_IN = 0.15;
export const TEXT_MAX_IN = 0.17;
export const TEXT_MIN_IN = 0.115;
export const LINE_HEIGHT = 1.3;

export const MAX_CARDS = 500;
export const HOLD_MS = 60 * 60 * 1000;
export const MESSAGE_MAX = 400;
export const NAME_MAX = 80;
/** Settle and give-up timings shared by the sender and the order page. */
export const SETTLE_AFTER_MS = 3 * 60 * 1000;
/** Click2Mail's own status can lag after a submit, so "not sent" is only trusted after this. */
export const NOT_SENT_AFTER_MS = 15 * 60 * 1000;

export const FIRST_NAME_TOKEN = "{first name}";

export const STATUS_LABEL: Record<PostcardStatus, string> = {
  preparing: "Preparing",
  ready: "Ready to order",
  practice: "Practice",
  scheduled: "Sending soon",
  submitting: "Sending",
  ordering: "Sending",
  ordered: "Ordered",
  cancelled: "Cancelled",
  failed: "Failed",
  unconfirmed: "Not confirmed",
};

export const STATUS_TONE: Record<PostcardStatus, string> = {
  preparing: "in_progress",
  ready: "in_progress",
  practice: "planned",
  scheduled: "in_progress",
  submitting: "in_progress",
  ordering: "in_progress",
  ordered: "done",
  cancelled: "planned",
  failed: "overdue",
  unconfirmed: "overdue",
};

// --- Message fitting -------------------------------------------------------

export type FitResult =
  | { ok: true; size: number; lineHeight: number; lines: string[] }
  | { ok: false };

/**
 * Wraps the message into a box, starting at maxSize and shrinking to minSize.
 * `measure(text, size)` returns the width of `text` at font size `size`, in
 * the same unit as the box.
 */
export function fitMessage(
  message: string,
  box: { width: number; height: number },
  measure: (text: string, size: number) => number,
  opts: { maxSize?: number; minSize?: number; step?: number; lineHeight?: number } = {}
): FitResult {
  const maxSize = opts.maxSize ?? TEXT_MAX_IN;
  const minSize = opts.minSize ?? TEXT_MIN_IN;
  const step = opts.step ?? 0.005;
  const lh = opts.lineHeight ?? LINE_HEIGHT;
  const text = message.replace(/\r\n?/g, "\n").replace(/\s+$/, "");
  if (!text.trim()) return { ok: true, size: maxSize, lineHeight: maxSize * lh, lines: [] };

  // Work in thousandths so the loop always reaches minSize exactly.
  for (let m = Math.round(maxSize * 1000); m >= Math.round(minSize * 1000); m -= Math.max(1, Math.round(step * 1000))) {
    const size = m / 1000;
    const lines = wrapText(text, box.width, (t) => measure(t, size));
    if (lines && lines.length * size * lh <= box.height + 1e-9) {
      return { ok: true, size, lineHeight: size * lh, lines };
    }
  }
  return { ok: false };
}

/** Word wrap that keeps the user's line breaks and breaks words too long for a line. */
export function wrapText(text: string, width: number, measure: (t: string) => number): string[] | null {
  const out: string[] = [];
  for (const para of text.split("\n")) {
    const words = para.split(/[ \t]+/).filter(Boolean);
    if (words.length === 0) {
      out.push("");
      continue;
    }
    let line = "";
    for (const word of words) {
      const candidate = line ? `${line} ${word}` : word;
      if (measure(candidate) <= width) {
        line = candidate;
        continue;
      }
      if (line) out.push(line);
      line = "";
      if (measure(word) <= width) {
        line = word;
        continue;
      }
      // Long word: break it by characters.
      let piece = "";
      for (const ch of Array.from(word)) {
        if (measure(piece + ch) <= width) {
          piece += ch;
        } else {
          if (!piece) return null;
          out.push(piece);
          piece = ch;
        }
      }
      line = piece;
    }
    out.push(line);
  }
  return out;
}

// --- Recipients ------------------------------------------------------------

export type RecipientSource = {
  id: string;
  display_name: string | null;
  street: string | null;
  city: string | null;
  state: string | null;
  zip: string | null;
};

const ZIP_RE = /^(\d{5})(?:-?\d{4})?$/;
const FIELD_MAX = { name: 80, street: 80, street2: 60, city: 50 } as const;

function isCaliforniaZip(zip5: string): boolean {
  const n = Number(zip5);
  return n >= 90001 && n <= 96162;
}

function squash(s: string): string {
  return s
    .toLowerCase()
    .replace(/[.,#]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function householdKey(street: string, zip5: string, street2 = ""): string {
  return `${squash(street)}|${squash(street2)}|${zip5}`;
}

function cleanText(v: unknown): string {
  return String(v ?? "").replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim();
}

type CheckedAddress =
  | { ok: true; street: string; street2: string; city: string; state: string; zip: string; zip5: string }
  | { ok: false; reason: string };

function checkAddress(raw: { street: unknown; street2?: unknown; city: unknown; state: unknown; zip: unknown }): CheckedAddress {
  const street = cleanText(raw.street);
  const street2 = cleanText(raw.street2);
  const city = cleanText(raw.city);
  const zip = cleanText(raw.zip);
  let state = cleanText(raw.state);
  if (/^[a-z]{2}$/i.test(state)) state = state.toUpperCase();

  if (!street) return { ok: false, reason: "No street address" };
  if (street.length > FIELD_MAX.street || street2.length > FIELD_MAX.street2) {
    return { ok: false, reason: "Street address is too long" };
  }
  if (!city) return { ok: false, reason: "No city" };
  if (city.length > FIELD_MAX.city) return { ok: false, reason: "City is too long" };
  if (/^\d{4}(?:-?\d{4})?$/.test(zip)) {
    return { ok: false, reason: "ZIP code has 4 digits. Excel may have dropped its first 0" };
  }
  const zipMatch = ZIP_RE.exec(zip);
  if (!zipMatch) return { ok: false, reason: zip ? "ZIP code is not 5 digits" : "No ZIP code" };
  const zip5 = zipMatch[1];
  if (!state) {
    if (isCaliforniaZip(zip5)) state = "CA";
    else return { ok: false, reason: "No state" };
  }
  if (!/^[A-Z]{2}$/.test(state)) return { ok: false, reason: "State is not a 2-letter code" };
  return { ok: true, street, street2, city, state, zip, zip5 };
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
    const name = cleanText(c.display_name).slice(0, FIELD_MAX.name) || "Unnamed contact";
    const a = checkAddress({ street: c.street, city: c.city, state: c.state, zip: c.zip });
    if (!a.ok) {
      skipped.push({ id: c.id, name, reason: a.reason });
      continue;
    }
    const key = householdKey(a.street, a.zip5);
    const keptName = keptByHousehold.get(key);
    if (keptName !== undefined) {
      skipped.push({ id: c.id, name, reason: `Same address as ${keptName}` });
      continue;
    }
    keptByHousehold.set(key, name);
    mailable.push({ contact_id: c.id, name, street: a.street, city: a.city, state: a.state, zip: a.zip });
  }

  return { mailable, skipped };
}

// --- Mailing list CSV ------------------------------------------------------

/** Reads CSV text into rows. Handles quotes, quoted commas and line breaks, CRLF and a BOM. */
export function readCsv(text: string, sep: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  let i = 0;
  const s = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  while (i < s.length) {
    const ch = s[i];
    if (quoted) {
      if (ch === '"') {
        if (s[i + 1] === '"') {
          field += '"';
          i += 2;
          continue;
        }
        quoted = false;
        i++;
        continue;
      }
      field += ch;
      i++;
      continue;
    }
    if (ch === '"' && field.trim() === "") {
      field = "";
      quoted = true;
      i++;
      continue;
    }
    if (ch === sep) {
      row.push(field);
      field = "";
      i++;
      continue;
    }
    if (ch === "\r" || ch === "\n") {
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
      i += ch === "\r" && s[i + 1] === "\n" ? 2 : 1;
      continue;
    }
    field += ch;
    i++;
  }
  if (field !== "" || row.length) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

function guessSeparator(text: string): string {
  const s = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  let firstLine = "";
  let quoted = false;
  for (const ch of s) {
    if (ch === '"') quoted = !quoted;
    if (!quoted && (ch === "\n" || ch === "\r")) break;
    if (!quoted) firstLine += ch;
  }
  const counts: [string, number][] = [",", "\t", ";"].map((c) => [c, firstLine.split(c).length - 1]);
  counts.sort((a, b) => b[1] - a[1]);
  return counts[0][1] > 0 ? counts[0][0] : ",";
}

const HEADERS: Record<string, string[]> = {
  name: ["name", "fullname", "recipient", "recipientname"],
  first: ["firstname", "first", "fname"],
  last: ["lastname", "last", "lname", "surname"],
  street: ["address", "address1", "addressline1", "street", "streetaddress", "mailingaddress"],
  street2: ["address2", "addressline2", "unit", "apt", "apartment", "suite"],
  city: ["city", "town"],
  state: ["state", "st", "province"],
  zip: ["zip", "zipcode", "postalcode", "postcode", "zip5"],
};

function headerKey(h: string): string {
  return h.toLowerCase().replace(/[^a-z0-9]/g, "");
}

export const LIST_ROWS_MAX = 5000;

export function parseAddressCsv(text: string): {
  recipients: PostcardRecipient[];
  skipped: SkippedRow[];
  error: string | null;
} {
  const none = { recipients: [] as PostcardRecipient[], skipped: [] as SkippedRow[] };
  const rows = readCsv(text, guessSeparator(text)).filter((r) => r.some((c) => c.trim() !== ""));
  if (rows.length === 0) return { ...none, error: "This file is empty. Choose the CSV file you downloaded." };

  const header = rows[0].map(headerKey);
  const col: Record<string, number> = {};
  for (const [field, names] of Object.entries(HEADERS)) {
    const idx = header.findIndex((h) => names.includes(h));
    if (idx >= 0) col[field] = idx;
  }
  if (col.street === undefined || col.city === undefined || col.zip === undefined) {
    return {
      ...none,
      error:
        "We could not find the address columns in this file. It needs columns named Address, City, State and Zip. Open it in Excel or Numbers, check the column names, and save it as CSV.",
    };
  }
  const body = rows.slice(1);
  if (body.length > LIST_ROWS_MAX) {
    return {
      ...none,
      error: `This file has ${body.length.toLocaleString("en-US")} rows. Choose a list of up to ${MAX_CARDS} homes.`,
    };
  }

  const recipients: PostcardRecipient[] = [];
  const skipped: SkippedRow[] = [];
  const kept = new Map<string, number>();
  body.forEach((r, i) => {
    const rowNo = i + 2;
    const get = (k: string) => (col[k] === undefined ? "" : cleanText(r[col[k]]));
    let name = get("name");
    if (!name) name = [get("first"), get("last")].filter(Boolean).join(" ");
    if (!name) name = "Current Resident";
    if (name.length > FIELD_MAX.name) {
      skipped.push({ row: rowNo, name: name.slice(0, 40), reason: "Name is too long" });
      return;
    }
    const a = checkAddress({
      street: get("street"),
      street2: get("street2"),
      city: get("city"),
      state: get("state"),
      zip: get("zip"),
    });
    if (!a.ok) {
      skipped.push({ row: rowNo, name, reason: a.reason });
      return;
    }
    const key = householdKey(a.street, a.zip5, a.street2);
    const keptRow = kept.get(key);
    if (keptRow !== undefined) {
      skipped.push({ row: rowNo, name, reason: `Same address as row ${keptRow}` });
      return;
    }
    kept.set(key, rowNo);
    recipients.push({
      contact_id: null,
      name,
      street: a.street,
      ...(a.street2 ? { street2: a.street2 } : {}),
      city: a.city,
      state: a.state,
      zip: a.zip,
    });
  });

  if (recipients.length === 0) {
    return { recipients, skipped, error: "None of the rows in this file have a full mailing address." };
  }
  if (recipients.length > MAX_CARDS) {
    return {
      recipients,
      skipped,
      error: `This list has ${recipients.length.toLocaleString("en-US")} homes. Click2Mail takes up to ${MAX_CARDS} per order, so use a smaller list.`,
    };
  }
  return { recipients, skipped, error: null };
}

/** Server side check of a list sent by the browser. Every row must pass the same rules again. */
export function checkListRecipients(input: unknown): { ok: true; recipients: PostcardRecipient[] } | { ok: false; error: string } {
  if (!Array.isArray(input) || input.length === 0) {
    return { ok: false, error: "Choose the mailing list file again." };
  }
  if (input.length > MAX_CARDS) {
    return { ok: false, error: `Click2Mail takes up to ${MAX_CARDS} homes per order. Use a smaller list.` };
  }
  const out: PostcardRecipient[] = [];
  const seen = new Set<string>();
  for (const item of input) {
    if (typeof item !== "object" || item === null) return { ok: false, error: "Choose the mailing list file again." };
    const o = item as Record<string, unknown>;
    for (const k of ["name", "street", "street2", "city", "state", "zip"]) {
      if (o[k] !== undefined && o[k] !== null && typeof o[k] !== "string") {
        return { ok: false, error: "Choose the mailing list file again." };
      }
    }
    const name = cleanText(o.name) || "Current Resident";
    if (name.length > FIELD_MAX.name) return { ok: false, error: "A name in the list is too long. Choose the file again." };
    const a = checkAddress({ street: o.street, street2: o.street2, city: o.city, state: o.state, zip: o.zip });
    if (!a.ok) return { ok: false, error: "An address in the list is not complete. Choose the file again." };
    const key = householdKey(a.street, a.zip5, a.street2);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({
      contact_id: null,
      name,
      street: a.street,
      ...(a.street2 ? { street2: a.street2 } : {}),
      city: a.city,
      state: a.state,
      zip: a.zip,
    });
  }
  return { ok: true, recipients: out };
}

// --- Draft checks ----------------------------------------------------------

export function hasFirstNameToken(message: string): boolean {
  return /\{first name\}/i.test(message);
}

export function imagePrefix(supabaseUrl: string | undefined): string | null {
  if (!supabaseUrl) return null;
  return `${supabaseUrl.replace(/\/+$/, "")}/storage/v1/object/public/postcards/`;
}

export function isOurImageUrl(url: string, supabaseUrl?: string): boolean {
  const prefix = imagePrefix(supabaseUrl ?? process.env.NEXT_PUBLIC_SUPABASE_URL);
  if (!prefix || !url.startsWith(prefix)) return false;
  const rest = url.slice(prefix.length);
  return /^[A-Za-z0-9_-]+\.(?:jpg|png)$/.test(rest);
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

  if (!isOrderableSize(input.size)) errors.size = "Choose a card size.";

  const message = (input.message || "").trim();
  if (!message) errors.message = "Write a message for the back of the card.";
  else if ((input.message || "").length > MESSAGE_MAX) {
    errors.message = `The message is too long. Keep it to ${MESSAGE_MAX} characters.`;
  } else if (hasFirstNameToken(input.message)) {
    errors.message = "Names cannot be printed on the cards yet, so take out {first name}.";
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
    else if (qr.length > 300) errors.qr_url = "The QR code link is too long. Use a shorter web address.";
  }

  const front = (input.front_image_url || "").trim();
  if (!front) errors.front_image_url = "Add a picture for the front of the card.";
  else if (!isOurImageUrl(front, supabaseUrl)) errors.front_image_url = "Upload the front picture again.";

  const back = (input.back_image_url || "").trim();
  if (!back || !isOurImageUrl(back, supabaseUrl)) {
    errors.back_image_url = "The back of the card did not upload. Try again.";
  }

  if (input.audience === "contacts") {
    if (!(input.segment_id || "").trim()) errors.segment_id = "Choose who gets the cards.";
  } else if (input.audience === "neighborhood") {
    if (!(input.list_name || "").trim()) errors.list_name = "Choose the mailing list file.";
  } else {
    errors.audience = "Choose who gets the cards.";
  }

  return errors;
}

// --- Display ---------------------------------------------------------------

export function formatCents(cents: number | null | undefined): string {
  if (cents == null || Number.isNaN(cents)) return "-";
  return new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(cents / 100);
}

export function canCancel(order: Pick<PostcardOrder, "status">): boolean {
  return order.status === "scheduled";
}

export function formatPacificTime(iso: string | Date | null | undefined): string {
  if (!iso) return "-";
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
