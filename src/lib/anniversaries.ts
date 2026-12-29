/**
 * Which buyer deals must NOT get a home anniversary email. Pure: no I/O.
 *
 * A buyer is skipped when the deal is ticked "No anniversary email for this
 * home", or when the same home was later sold (any seller-side deal at that
 * address with a later closing date, whoever is linked to it).
 */
import type { Transaction } from "./types";

export type AnniversaryDeal = Pick<Transaction, "id" | "address" | "closed_date" | "deal_type"> & {
  no_anniversary_email?: boolean | null;
};

const DIRECTIONS = new Set(["n", "s", "e", "w", "ne", "nw", "se", "sw", "north", "south", "east", "west"]);

type Parsed = { number: string; street: string; unit: string | null };

function parse(addr: string | null | undefined): Parsed | null {
  const lower = String(addr ?? "").toLowerCase();
  const unitMatch = /(?:#\s*|\b(?:unit|apt|ste)\.?\s+#?\s*)([a-z0-9-]+)/.exec(lower);
  const tokens = lower.replace(/[^a-z0-9\s]/g, " ").split(/\s+/).filter(Boolean);
  const number = tokens[0];
  if (!number || !/^\d/.test(number)) return null;
  const street = tokens.slice(1).find((t) => !DIRECTIONS.has(t));
  if (!street) return null;
  return { number, street, unit: unitMatch ? unitMatch[1].replace(/-/g, "") : null };
}

/** Same house number and street word; units only count when both addresses have one. */
export function sameHome(a: string | null | undefined, b: string | null | undefined): boolean {
  const x = parse(a);
  const y = parse(b);
  if (!x || !y) return false;
  if (x.number !== y.number || x.street !== y.street) return false;
  if (x.unit && y.unit && x.unit !== y.unit) return false;
  return true;
}

export function skipsAnniversary(deal: AnniversaryDeal, allDeals: AnniversaryDeal[]): boolean {
  if (deal.no_anniversary_email) return true;
  const own = deal.closed_date;
  if (!own) return false;
  return allDeals.some(
    (o) =>
      o.id !== deal.id &&
      o.deal_type === "seller" &&
      !!o.closed_date &&
      o.closed_date.slice(0, 10) > own.slice(0, 10) &&
      sameHome(o.address, deal.address)
  );
}
