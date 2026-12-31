// What the home form (pipeline/listings/[id]) writes, so a page opened before
// Muse (or the other person) changed the home never puts the old values back
// on Save. Pure. The notes are not here: the Notes box owns them (see
// mergeNotes in src/lib/contact-merge.ts).
//
//   base = the values the page was rendered with
//   form = listingFields(formData)
//
// Only the columns the form changed from base are written. null and "" count
// as equal, text is compared after CRLF -> LF and trimming, numbers as numbers.

export type ListingEditFields = {
  contact_id: string | null;
  address: string;
  city: string | null;
  state: string | null;
  zip: string | null;
  mls_number: string | null;
  status: string;
  list_date: string | null;
  list_price: number | null;
  current_price: number | null;
  original_price: number | null;
  contract_date: string | null;
  est_close_date: string | null;
  sold_date: string | null;
  sold_price: number | null;
  bedrooms: number | null;
  bathrooms: number | null;
  sqft: number | null;
  lot_size: string | null;
  next_action: string | null;
  next_action_date: string | null;
};

const KEYS = [
  "contact_id", "address", "city", "state", "zip", "mls_number", "status", "list_date", "list_price",
  "current_price", "original_price", "contract_date", "est_close_date", "sold_date", "sold_price",
  "bedrooms", "bathrooms", "sqft", "lot_size", "next_action", "next_action_date",
] as const satisfies readonly (keyof ListingEditFields)[];

export const LISTING_EDIT_COLUMNS = KEYS.join(", ");

const NUMBERS = new Set<string>(["list_price", "current_price", "original_price", "sold_price", "bedrooms", "bathrooms", "sqft"]);

function norm(v: unknown): string {
  return v == null ? "" : String(v).replace(/\r\n?/g, "\n").trim();
}

function asNumber(v: unknown): number | null {
  if (v == null || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

function same(key: string, a: unknown, b: unknown): boolean {
  return NUMBERS.has(key) ? asNumber(a) === asNumber(b) : norm(a) === norm(b);
}

/** The edit fields of a listing row (what the page binds as base). */
export function listingEditBase(row: ListingEditFields): ListingEditFields {
  const out = {} as Record<string, unknown>;
  for (const k of KEYS) out[k] = row[k] ?? null;
  return out as ListingEditFields;
}

export function mergeListingEdit(base: ListingEditFields, form: ListingEditFields): Partial<ListingEditFields> {
  const out: Partial<ListingEditFields> = {};
  for (const k of KEYS) {
    if (!same(k, form[k], base[k])) (out as Record<string, unknown>)[k] = form[k];
  }
  return out;
}
