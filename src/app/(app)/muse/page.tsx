import { redirect } from "next/navigation";
import { getSessionProfile } from "@/lib/session";
import { Card, PageHeader } from "@/components/ui";
import { appUrl } from "@/lib/resend";
import { formatCurrency, formatDate, formatRole } from "@/lib/format";
import { pacificDate, pacificWhen } from "@/lib/muse/input";
import { liveMuseStore } from "@/lib/muse/live";
import { museMessage, museNewKeyMessage } from "@/lib/muse/message";
import { LISTING_STATUS_LABELS } from "@/lib/types";
import type { ListingStatus, MuseChange, MuseChangeView, MuseConnection, MuseKeyRow } from "@/lib/types";
import { MuseConnect } from "./_MuseConnect";
import { MuseChanges } from "./_MuseChanges";

export const dynamic = "force-dynamic";

const LABELS: Record<string, string> = {
  first_name: "First name",
  last_name: "Last name",
  display_name: "List name",
  emails: "Emails",
  phones: "Phones",
  street: "Street",
  address: "Address",
  city: "City",
  state: "State",
  zip: "ZIP",
  role: "Role",
  birthday: "Birthday",
  notes: "Notes",
  mls_number: "MLS number",
  status: "Status",
  list_date: "List date",
  list_price: "List price",
  current_price: "Current price",
  original_price: "Original price",
  contract_date: "Contract date",
  est_close_date: "Closing date",
  bedrooms: "Bedrooms",
  bathrooms: "Bathrooms",
  sqft: "Square feet",
  lot_size: "Lot size",
  next_action: "Next action",
  next_action_date: "Next action date",
};

/** The order details show in, for every kind. A key not listed goes last. */
const ORDER = [
  "first_name", "last_name", "display_name", "role", "emails", "phones", "contact_id", "address", "street",
  "city", "state", "zip", "birthday", "status", "list_price", "current_price", "original_price", "list_date",
  "contract_date", "est_close_date", "bedrooms", "bathrooms", "sqft", "lot_size", "mls_number", "next_action",
  "next_action_date", "notes",
];

function ordered(keys: string[]): string[] {
  const rank = (k: string) => {
    const i = ORDER.indexOf(k);
    return i < 0 ? ORDER.length : i;
  };
  return [...keys].sort((a, b) => rank(a) - rank(b));
}

const DATES = new Set(["birthday", "list_date", "contract_date", "est_close_date", "next_action_date"]);
const PRICES = new Set(["list_price", "current_price", "original_price"]);

function show(key: string, v: unknown): string | string[] | undefined {
  if (v === null || v === undefined || v === "") return undefined;
  if (Array.isArray(v)) return v.length ? v.map(String) : undefined;
  if (DATES.has(key)) return formatDate(String(v));
  if (PRICES.has(key)) return formatCurrency(Number(v));
  if (key === "role") return formatRole(String(v));
  if (key === "status") return LISTING_STATUS_LABELS[String(v) as ListingStatus] ?? String(v);
  return String(v);
}

/** Notes: only what Muse added. */
function addedNote(before: unknown, after: unknown): string | undefined {
  const a = typeof after === "string" ? after : "";
  // update_client trims the end of the old notes before adding.
  const b = typeof before === "string" ? before.replace(/\s+$/, "") : "";
  const added = b && a.startsWith(b) ? a.slice(b.length) : a;
  return added.trim() || undefined;
}

function changeView(
  c: MuseChange,
  now: Date,
  names: Map<string, string> | null,
  sellers: Map<string, string> | null,
): MuseChangeView {
  const fields: MuseChangeView["fields"] = [];
  const after = c.after ?? {};
  const before = c.before ?? {};
  if (c.kind === "update_client" || c.kind === "update_home") {
    for (const k of ordered(Object.keys(after))) {
      if (k === "notes") {
        fields.push({ label: "Note added", now: addedNote(before[k], after[k]) });
      } else if (k === "contact_id") {
        // The seller's names, both sides; left out when the names couldn't be read.
        if (!sellers) continue;
        const name = (v: unknown) =>
          typeof v === "string" && v ? sellers.get(v) ?? "No longer in the app" : undefined;
        fields.push({ label: "Seller", was: name(before[k]), now: name(after[k]) });
      } else {
        fields.push({ label: LABELS[k] ?? k, was: show(k, before[k]), now: show(k, after[k]) });
      }
    }
  } else {
    for (const k of ordered(Object.keys(after))) {
      const v = after[k];
      if (k === "first_name" || k === "last_name") continue;
      // Nothing said twice: the heading already names it.
      if (c.kind === "add_client" && k === "display_name" && v === c.title) continue;
      if (c.kind === "add_home" && k === "address" && v === c.title) continue;
      if (c.kind === "add_home" && (k === "current_price" || k === "original_price")) {
        if (v !== null && v !== undefined && Number(v) === Number(after.list_price)) continue;
      }
      if (k === "contact_id") {
        // The seller's name; left out when the names couldn't be read.
        if (c.kind === "add_home" && typeof v === "string" && v && sellers) {
          fields.push({ label: "Seller", now: sellers.get(v) ?? "No longer in the app" });
        }
        continue;
      }
      const now = show(k, v);
      if (now !== undefined) fields.push({ label: LABELS[k] ?? k, now });
    }
  }
  const heading =
    c.kind === "add_client"
      ? `Added ${c.title}`
      : c.kind === "update_client" || c.kind === "update_home"
        ? `Changed ${c.title}`
        : `Added ${c.title} to the pipeline`;
  return {
    id: c.id,
    kind: c.kind,
    heading,
    href:
      c.kind === "add_home" || c.kind === "update_home"
        ? `/pipeline/listings/${c.record_id}`
        : `/contacts/${c.record_id}`,
    when: pacificWhen(c.at, now),
    askedBy: names ? (c.user_id ? names.get(c.user_id) : null) ?? "Someone no longer on the team" : null,
    fields,
    undone: !!c.undone_at,
    title: c.title,
  };
}

function connectionOf(key: MuseKeyRow | null, now: Date): MuseConnection {
  if (!key) return { connected: false };
  const ends = new Date(key.expires_at).getTime();
  const ending = ends <= now.getTime() ? "expired" : ends - now.getTime() <= 14 * 86_400_000 ? "soon" : "no";
  return {
    connected: true,
    last4: key.last4,
    lastUsed: key.last_used_at ? pacificWhen(key.last_used_at, now) : null,
    endsOn: pacificDate(key.expires_at),
    ending,
  };
}

/** ?show=: 50 at a time, at most 500; anything odd is 50. */
function showCount(raw: string | string[] | undefined): number {
  const v = typeof raw === "string" && /^\d{2,3}$/.test(raw) ? Number(raw) : 50;
  return v >= 50 && v <= 500 && v % 50 === 0 ? v : 50;
}

export default async function MusePage({
  searchParams,
}: {
  searchParams: Promise<{ show?: string | string[] }>;
}) {
  const show = showCount((await searchParams).show);
  const { user, isAdmin } = await getSessionProfile();
  if (!user) redirect("/login");
  if (!isAdmin) redirect("/");

  const now = new Date();
  const origin = appUrl();
  let connection: MuseConnection = { connected: false };
  let changes: MuseChangeView[] = [];
  let more = false;
  let failed = false;
  try {
    const store = liveMuseStore();
    const [key, rows, team] = await Promise.all([store.liveKey(user.id), store.latestChanges(show + 1), store.teamNames()]);
    connection = connectionOf(key, now);
    const names = team.length > 1 ? new Map(team.map((p) => [p.id, p.full_name || p.email])) : null;
    // Sellers named in a home change: add_home's, and both sides of update_home's.
    const sellerIds = rows
      .flatMap((c) =>
        c.kind === "add_home"
          ? [c.after?.contact_id]
          : c.kind === "update_home"
            ? [c.before?.contact_id, c.after?.contact_id]
            : [],
      )
      .filter((v): v is string => typeof v === "string" && v !== "");
    let sellers: Map<string, string> | null = new Map();
    if (sellerIds.length) {
      try {
        sellers = await store.clientNames(sellerIds);
      } catch (e) {
        console.error(`[muse] seller names failed (${e instanceof Error ? e.name : typeof e})`);
        sellers = null;
      }
    }
    more = rows.length > show;
    changes = rows.slice(0, show).map((c) => changeView(c, now, names, sellers));
  } catch (e) {
    console.error(`[muse] page load failed (${e instanceof Error ? e.name : typeof e})`);
    failed = true;
  }

  return (
    <div className="space-y-8">
      <PageHeader title="Muse" subtitle="Look up and change clients and your pipeline by asking Muse on your phone." />

      {failed ? (
        <Card className="p-4">
          <p role="alert" className="text-sm text-brand">
            The Muse page couldn&rsquo;t load just now. Reload the page in a minute.
          </p>
        </Card>
      ) : (
        <>
          <MuseConnect
            connection={connection}
            message={museMessage(origin)}
            newKeyMessage={museNewKeyMessage(origin)}
          />
          <section className="space-y-3">
            <h2 className="font-display text-2xl text-foreground">Changes from Muse</h2>
            <MuseChanges changes={changes} moreHref={more && show < 500 ? `/muse?show=${show + 50}` : null} />
          </section>
        </>
      )}
    </div>
  );
}
