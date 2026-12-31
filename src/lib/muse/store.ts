// Every database call the Muse connector and the Muse page make, through the
// SupabaseClient they are given (the service role for the connector and the
// page's actions; the signed-in user's own client for the Home page card).
// Nothing else in src/lib/muse sees Supabase. Writes are the connector_*
// functions in supabase/muse_connector.sql; argument names and answers are
// exactly theirs.

import type { SupabaseClient } from "@supabase/supabase-js";
import { BUYER_PIPELINE_STATUSES, LISTING_PIPELINE_STATUSES } from "@/lib/types";
import type { MuseChange, MuseChangeKind, MuseKeyRow } from "@/lib/types";
import { sameValue } from "./input";

/** PostgREST answers at most 1000 rows a request. */
const BLOCK = 1000;

export const CLIENT_COLUMNS =
  "id, first_name, last_name, display_name, emails, phones, street, city, state, zip, role, birthday, notes, source, unsubscribed_at, auto_touches_opt_out, created_at, updated_at";

export type ClientRow = {
  id: string;
  first_name: string;
  last_name: string;
  display_name: string;
  emails: string[] | null;
  phones: string[] | null;
  street: string | null;
  city: string | null;
  state: string | null;
  zip: string | null;
  role: "buyer" | "seller" | "both" | null;
  birthday: string | null;
  notes: string | null;
  source: string | null;
  unsubscribed_at: string | null;
  auto_touches_opt_out: boolean | null;
  created_at: string;
  updated_at: string;
};

const LISTING_COLUMNS =
  "id, contact_id, address, city, state, zip, mls_number, status, list_date, list_price, current_price, original_price, contract_date, est_close_date, bedrooms, bathrooms, sqft, lot_size, notes, next_action, next_action_date, created_at";

/** A pipeline home, without its sold date, sold price and deal link.
 *  Sold homes and closed buyers are never included in what Muse sees. */
export type ListingRow = {
  id: string;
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
  bedrooms: number | null;
  bathrooms: number | null;
  sqft: number | null;
  lot_size: string | null;
  notes: string | null;
  next_action: string | null;
  next_action_date: string | null;
  created_at: string;
};

/** What Muse may see. Sold homes and closed buyers are never included. */
const OPEN_HOMES: string[] = LISTING_PIPELINE_STATUSES;
const ALL_HOMES: string[] = [...LISTING_PIPELINE_STATUSES, "withdrawn", "expired"];
const OPEN_BUYERS: string[] = BUYER_PIPELINE_STATUSES;
const ALL_BUYERS: string[] = [...BUYER_PIPELINE_STATUSES, "paused"];

const BUYER_COLUMNS =
  "id, contact_id, status, budget_min, budget_max, preapproval_lender, preapproval_amount, preapproval_expires, target_neighborhoods, must_haves, property_type, min_beds, min_baths, notes, next_action, next_action_date, under_contract_address, under_contract_price, est_close_date, created_at";

export type BuyerRow = {
  id: string;
  contact_id: string;
  status: string;
  budget_min: number | null;
  budget_max: number | null;
  preapproval_lender: string | null;
  preapproval_amount: number | null;
  preapproval_expires: string | null;
  target_neighborhoods: string | null;
  must_haves: string | null;
  property_type: string | null;
  min_beds: number | null;
  min_baths: number | null;
  notes: string | null;
  next_action: string | null;
  next_action_date: string | null;
  under_contract_address: string | null;
  under_contract_price: number | null;
  est_close_date: string | null;
  created_at: string;
};

export type KeyCheck = { ok: true; keyId: string; userId: string } | { ok: false; why: "unknown" | "expired" };
export type BeginCall = { ok: true; id: string } | { ok: false };

/** What connector_add_client / _add_home / _update_client / _update_home answer. */
export type WriteResult =
  | { status: "saved" | "repeat"; change_id: string; record_id: string }
  | { status: "limit" | "seller_gone" | "gone" | "changed" };

export type UndoStatus = "undone" | "gone" | "already" | "changed" | "linked";

export type ChangeRow = {
  id: string;
  at: string;
  user_id: string | null;
  kind: MuseChangeKind;
  record_id: string;
  title: string;
  before: Record<string, unknown> | null;
  after: Record<string, unknown>;
  undone_at: string | null;
};

export type RepeatRow = { change_id: string; record_id: string; kind: MuseChangeKind };

function fail(what: string, error: { message?: string; code?: string } | null): never {
  // The message can quote data; the caller logs the error name only.
  const e = new Error(`muse store: ${what} failed${error?.code ? ` (${error.code})` : ""}`);
  e.name = "MuseStoreError";
  throw e;
}

function obj(data: unknown): Record<string, unknown> {
  return data && typeof data === "object" ? (data as Record<string, unknown>) : {};
}

export function museStore(db: SupabaseClient) {
  async function rpc(fn: string, args: Record<string, unknown>): Promise<Record<string, unknown>> {
    const { data, error } = await db.rpc(fn, args);
    if (error) fail(fn, error);
    return obj(data);
  }

  async function allRows<T>(table: string, columns: string, order: string[]): Promise<T[]> {
    const out: T[] = [];
    for (let from = 0; ; from += BLOCK) {
      let q = db.from(table).select(columns);
      for (const col of order) q = q.order(col, { ascending: true });
      const { data, error } = await q.range(from, from + BLOCK - 1);
      if (error) fail(`read ${table}`, error);
      const rows = (data ?? []) as T[];
      out.push(...rows);
      if (rows.length < BLOCK) return out;
    }
  }

  function writeResult(r: Record<string, unknown>): WriteResult {
    const status = r.status;
    if (status === "saved" || status === "repeat") {
      return { status, change_id: String(r.change_id), record_id: String(r.record_id) };
    }
    if (status === "limit" || status === "seller_gone" || status === "gone" || status === "changed") return { status };
    return fail("unknown write answer", null);
  }

  return {
    // ---------- keys and calls ----------
    async useKey(hash: string): Promise<KeyCheck> {
      const r = await rpc("connector_use_key", { p_hash: hash });
      if (r.ok === true) return { ok: true, keyId: String(r.key_id), userId: String(r.user_id) };
      return { ok: false, why: r.why === "expired" ? "expired" : "unknown" };
    },
    async beginCall(keyId: string, tool: string): Promise<BeginCall> {
      const r = await rpc("connector_begin_call", { p_key: keyId, p_tool: tool });
      return r.ok === true ? { ok: true, id: String(r.id) } : { ok: false };
    },
    async endCall(id: string, outcome: string): Promise<void> {
      await rpc("connector_end_call", { p_id: id, p_outcome: outcome });
    },
    async makeKey(userId: string, hash: string, last4: string): Promise<{ id: string; expires_at: string }> {
      const r = await rpc("connector_make_key", { p_user: userId, p_hash: hash, p_last4: last4 });
      return { id: String(r.id), expires_at: String(r.expires_at) };
    },
    async endKey(userId: string): Promise<{ ended: boolean }> {
      const r = await rpc("connector_end_key", { p_user: userId });
      return { ended: r.ended === true };
    },
    /** The person's key in use (not ended), or null. */
    async liveKey(userId: string): Promise<MuseKeyRow | null> {
      const { data, error } = await db
        .from("connector_keys")
        .select("id, last4, created_at, expires_at, last_used_at")
        .eq("user_id", userId)
        .is("ended_at", null)
        .maybeSingle();
      if (error) fail("read connector_keys", error);
      return (data as MuseKeyRow | null) ?? null;
    },

    // ---------- changes ----------
    async addClient(userId: string, hash: string, fields: Record<string, unknown>): Promise<WriteResult> {
      return writeResult(await rpc("connector_add_client", { p_user: userId, p_hash: hash, p_fields: fields }));
    },
    async addHome(userId: string, hash: string, fields: Record<string, unknown>): Promise<WriteResult> {
      return writeResult(await rpc("connector_add_home", { p_user: userId, p_hash: hash, p_fields: fields }));
    },
    async updateClient(
      userId: string,
      hash: string,
      clientId: string,
      before: Record<string, unknown>,
      patch: Record<string, unknown>,
    ): Promise<WriteResult> {
      return writeResult(
        await rpc("connector_update_client", {
          p_user: userId,
          p_hash: hash,
          p_client: clientId,
          p_before: before,
          p_patch: patch,
        }),
      );
    },
    async updateHome(
      userId: string,
      hash: string,
      homeId: string,
      before: Record<string, unknown>,
      patch: Record<string, unknown>,
    ): Promise<WriteResult> {
      return writeResult(
        await rpc("connector_update_home", {
          p_user: userId,
          p_hash: hash,
          p_home: homeId,
          p_before: before,
          p_patch: patch,
        }),
      );
    },
    async undo(userId: string, changeId: string): Promise<UndoStatus> {
      const r = await rpc("connector_undo", { p_user: userId, p_change: changeId });
      const s = r.status;
      if (s === "undone" || s === "gone" || s === "already" || s === "changed" || s === "linked") return s;
      return fail("unknown undo answer", null);
    },
    /** The same lookup as the functions' step 2: this request, saved in the
     *  last 10 minutes and not undone, and still holding: an added client or
     *  home still there; a changed client, or a changed home not sold since,
     *  still holding every value that change saved (newest first, one that no
     *  longer holds is skipped). */
    async findRepeat(userId: string, hash: string, now: Date): Promise<RepeatRow | null> {
      const since = new Date(now.getTime() - 10 * 60_000).toISOString();
      const { data, error } = await db
        .from("connector_changes")
        .select("id, record_id, kind, after")
        .eq("user_id", userId)
        .eq("request_hash", hash)
        .is("undone_at", null)
        .gte("at", since)
        .order("at", { ascending: false })
        .limit(20);
      if (error) fail("read connector_changes", error);
      const rows = (data ?? []) as { id: string; record_id: string; kind: MuseChangeKind; after: Record<string, unknown> }[];
      for (const d of rows) {
        if (d.kind === "add_home") {
          const { data: l, error: le } = await db.from("listings").select("id").eq("id", d.record_id).maybeSingle();
          if (le) fail("read listings", le);
          if (l) return { change_id: d.id, record_id: d.record_id, kind: d.kind };
          continue;
        }
        if (d.kind === "update_home") {
          const { data: l, error: le } = await db.from("listings").select(LISTING_COLUMNS).eq("id", d.record_id).maybeSingle();
          if (le) fail("read listings", le);
          if (!l) continue;
          const row = l as Record<string, unknown>;
          if (row.status === "sold") continue;
          const after = d.after ?? {};
          if (!Object.keys(after).every((k) => sameValue(row[k], after[k]))) continue;
          return { change_id: d.id, record_id: d.record_id, kind: d.kind };
        }
        const { data: c, error: ce } = await db.from("contacts").select(CLIENT_COLUMNS).eq("id", d.record_id).maybeSingle();
        if (ce) fail("read contacts", ce);
        if (!c) continue;
        if (d.kind === "update_client") {
          const row = c as Record<string, unknown>;
          const after = d.after ?? {};
          if (!Object.keys(after).every((k) => sameValue(row[k], after[k]))) continue;
        }
        return { change_id: d.id, record_id: d.record_id, kind: d.kind };
      }
      return null;
    },
    /** One person's changes since `since`, newest first. */
    async recentChanges(userId: string, since: Date, limit: number): Promise<ChangeRow[]> {
      const { data, error } = await db
        .from("connector_changes")
        .select("id, at, user_id, kind, record_id, title, before, after, undone_at")
        .eq("user_id", userId)
        .gte("at", since.toISOString())
        .order("at", { ascending: false })
        .limit(limit);
      if (error) fail("read connector_changes", error);
      return (data ?? []) as ChangeRow[];
    },
    /** Everyone's changes, newest first (the Muse page). */
    async latestChanges(limit: number): Promise<MuseChange[]> {
      const { data, error } = await db
        .from("connector_changes")
        .select("id, at, user_id, kind, record_id, title, before, after, undone_at")
        .order("at", { ascending: false })
        .limit(limit);
      if (error) fail("read connector_changes", error);
      return (data ?? []) as MuseChange[];
    },
    /** The Home page card: changes in the last 7 days not undone (RLS: admins
     *  only, so a member's own client sees none). */
    async weekSummary(now: Date): Promise<{ count: number; latestTitle: string | null }> {
      const since = new Date(now.getTime() - 7 * 86_400_000).toISOString();
      const { data, count, error } = await db
        .from("connector_changes")
        .select("title", { count: "exact" })
        .gte("at", since)
        .is("undone_at", null)
        .order("at", { ascending: false })
        .limit(1);
      if (error) fail("read connector_changes", error);
      const first = (data ?? [])[0] as { title?: string } | undefined;
      return { count: count ?? 0, latestTitle: first?.title ?? null };
    },
    async teamNames(): Promise<{ id: string; full_name: string; email: string }[]> {
      const { data, error } = await db.from("profiles").select("id, full_name, email").order("created_at");
      if (error) fail("read profiles", error);
      return (data ?? []) as { id: string; full_name: string; email: string }[];
    },

    // ---------- clients ----------
    /** Every client, in blocks of 1000 in a stable order. */
    async allClients(): Promise<ClientRow[]> {
      return allRows<ClientRow>("contacts", CLIENT_COLUMNS, ["id"]);
    },
    /** Tag names by client id. */
    async allTags(): Promise<Map<string, string[]>> {
      const [links, tags] = await Promise.all([
        allRows<{ contact_id: string; tag_id: string }>("contact_tags", "contact_id, tag_id", ["contact_id", "tag_id"]),
        allRows<{ id: string; name: string }>("tags", "id, name", ["id"]),
      ]);
      const names = new Map(tags.map((t) => [t.id, t.name]));
      const out = new Map<string, string[]>();
      for (const l of links) {
        const n = names.get(l.tag_id);
        if (!n) continue;
        const list = out.get(l.contact_id) ?? [];
        list.push(n);
        out.set(l.contact_id, list);
      }
      return out;
    },
    async getClient(id: string): Promise<ClientRow | null> {
      const { data, error } = await db.from("contacts").select(CLIENT_COLUMNS).eq("id", id).maybeSingle();
      if (error) fail("read contacts", error);
      return (data as ClientRow | null) ?? null;
    },
    async tagsFor(id: string): Promise<string[]> {
      const { data, error } = await db.from("contact_tags").select("tags(name)").eq("contact_id", id);
      if (error) fail("read contact_tags", error);
      return ((data ?? []) as { tags: { name: string } | { name: string }[] | null }[])
        .flatMap((r) => (Array.isArray(r.tags) ? r.tags : r.tags ? [r.tags] : []))
        .map((t) => t.name)
        .sort((a, b) => a.localeCompare(b));
    },
    async clientNames(ids: string[]): Promise<Map<string, string>> {
      const out = new Map<string, string>();
      const unique = [...new Set(ids)];
      for (let i = 0; i < unique.length; i += 100) {
        const { data, error } = await db
          .from("contacts")
          .select("id, display_name")
          .in("id", unique.slice(i, i + 100));
        if (error) fail("read contacts", error);
        for (const r of (data ?? []) as { id: string; display_name: string }[]) out.set(r.id, r.display_name);
      }
      return out;
    },

    // ---------- pipeline ----------
    async listingsFor(clientId: string): Promise<ListingRow[]> {
      const { data, error } = await db
        .from("listings")
        .select(LISTING_COLUMNS)
        .eq("contact_id", clientId)
        .in("status", ALL_HOMES)
        .order("created_at", { ascending: false })
        .limit(50);
      if (error) fail("read listings", error);
      return (data ?? []) as ListingRow[];
    },
    async buyersFor(clientId: string): Promise<BuyerRow[]> {
      const { data, error } = await db
        .from("buyer_engagements")
        .select(BUYER_COLUMNS)
        .eq("contact_id", clientId)
        .in("status", ALL_BUYERS)
        .order("created_at", { ascending: false })
        .limit(50);
      if (error) fail("read buyer_engagements", error);
      return (data ?? []) as BuyerRow[];
    },
    /** Newest first, at most `limit` of each, with the full counts. Open, or
     *  also withdrawn / expired homes and paused buyers; sold homes and
     *  closed buyers are never included. */
    async pipeline(openOnly: boolean, limit: number) {
      const lq = db
        .from("listings")
        .select(LISTING_COLUMNS, { count: "exact" })
        .in("status", openOnly ? OPEN_HOMES : ALL_HOMES);
      const bq = db
        .from("buyer_engagements")
        .select(BUYER_COLUMNS, { count: "exact" })
        .in("status", openOnly ? OPEN_BUYERS : ALL_BUYERS);
      const [l, b] = await Promise.all([
        lq.order("created_at", { ascending: false }).order("id").limit(limit),
        bq.order("created_at", { ascending: false }).order("id").limit(limit),
      ]);
      if (l.error) fail("read listings", l.error);
      if (b.error) fail("read buyer_engagements", b.error);
      const homes = (l.data ?? []) as ListingRow[];
      const buyers = (b.data ?? []) as BuyerRow[];
      return { homes, homesTotal: l.count ?? homes.length, buyers, buyersTotal: b.count ?? buyers.length };
    },
    /** Every home open in the pipeline (for "already there"). */
    async openListings(): Promise<Pick<ListingRow, "id" | "address" | "city" | "status">[]> {
      const out: Pick<ListingRow, "id" | "address" | "city" | "status">[] = [];
      for (let from = 0; ; from += BLOCK) {
        const { data, error } = await db
          .from("listings")
          .select("id, address, city, status")
          .in("status", OPEN_HOMES)
          .order("id")
          .range(from, from + BLOCK - 1);
        if (error) fail("read listings", error);
        const rows = (data ?? []) as Pick<ListingRow, "id" | "address" | "city" | "status">[];
        out.push(...rows);
        if (rows.length < BLOCK) return out;
      }
    },
    async getListing(id: string): Promise<ListingRow | null> {
      const { data, error } = await db.from("listings").select(LISTING_COLUMNS).eq("id", id).maybeSingle();
      if (error) fail("read listings", error);
      return (data as ListingRow | null) ?? null;
    },
  };
}

export type MuseStore = ReturnType<typeof museStore>;
