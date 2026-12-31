# Muse connector

Meta's Muse (the assistant on Ashley's phone) can look up clients and the pipeline, add a client, change a
client, add a home to the pipeline and change a home in the pipeline. Changes save at once; the app's **Muse** page lists every one with
an **Undo** button. Muse can never delete, send an email, or touch deals, commissions, marketing or the team.
Closed deals and commissions are never given to it. Sold homes and closed buyers are never included.
Everything else about clients and pipeline homes is, notes included (the owner's choice), and it all goes
through Meta.

## Rules worth knowing

- **Retries.** A call repeated within 10 minutes (Muse retrying after a timeout) is answered "already saved"
  and saves nothing again, but only while it still holds: the client or home it added is still there, or the
  client still has every value that change saved. Otherwise it saves normally. `add_anyway: true` is part of
  the request, so "add another one just the same" saves a second record. A changed home counts only while
  it is not sold and still has every value that change saved.
- **Undo** compares text the way the app's own form saves it (CRLF as LF, ends trimmed: `connector_same`).
  It answers "changed" when the record was edited since, and "linked" for a client that now has other
  records. A home whose seller was deleted since can still be undone (a change to a home puts back no
  seller when the old seller was deleted since). A change to a home that is sold since answers "changed".
  The page lists 50 changes at a time; "Show older changes" shows more.
- **The app's client form** writes only the fields changed on the page (`src/lib/contact-merge.ts`), so a
  page opened before Muse added a phone number or a note doesn't wipe it on Save.
- **The app's home page** does the same (`src/lib/listing-merge.ts`): the form writes only the fields changed
  on the page and never the notes; the Notes box sends the notes it started from and keeps a note Muse added
  since (the same rule as the client form, `mergeNotes`).
- **Sold.** Muse never marks a home sold and can't change a sold home: the app does both. `update_home`
  takes every other status; it sets the contract date to today when a home goes under contract without one.
- **Prices.** `current_price` is the asking price now (a new price or a price reduction). `list_price` is the
  price it was first listed at: once a home is listed, it is changed only together with `current_price`
  (a correction). Changing the list price moves the current and original price along when they were the same.
- **Search** ignores punctuation and case (O'Brien = O’Brien = OBrien, "Miller, Karen"); "and" and "&" are
  ignored when there are other words.
- A client can have at most 10 emails and 10 phone numbers; a call that makes a list longer than that is
  refused, while removing one still works.

## The pieces

- `supabase/muse_connector.sql`: tables `connector_keys` (only a key's sha256), `connector_calls` (300 an
  hour per key), `connector_changes` (what was saved, with the old values, for Undo; 60 an hour per person)
  and the `connector_*` functions (`connector_same`, `connector_patch_contact` and `connector_patch_home` are internal helpers). Service role only, except admins may read `connector_changes`.
- `src/app/api/mcp/route.ts` and `src/lib/muse/`: the MCP endpoint (`endpoint.ts`: gate, key, limits, SDK),
  the tools (`tools.ts`), input rules (`input.ts`), every database call (`store.ts`).
  The endpoint is a plain 404 except on the production deployment with the Supabase keys set.
  `src/proxy.ts` lets exactly `/api/mcp` through without a session.
- `src/app/(app)/muse/`: the page (admins only): connect, new key, disconnect, Changes from Muse, Undo.
  Linked from the Team page; Home shows "Muse saved N changes this week" when there are any.

## Connect

On the Muse page: turn off "Help improve our AI models" in Muse, copy the message into Muse, and when Muse
asks for the key, tap **Make a key** and paste it into Muse's secure key box. A key works for 90 days and
is shown only once. Making a new one stops the old one.

## Stop it

Tap **Disconnect** on the Muse page. To stop every key at once, run in the Supabase SQL editor:

```sql
update public.connector_keys set ended_at = now(), ended_reason = 'disconnected' where ended_at is null;
```

A key also stops working the moment its owner is no longer an admin.

## Order

1. Run `supabase/muse_connector.sql` in the Supabase SQL editor (safe to run again).
2. Then push (push = deploy). The code needs the tables and functions.

## Roll back

Revert the code and push: the endpoint and page are gone, the tables stay unused. To remove the database
part as well (after the code is gone):

```sql
drop function if exists public.connector_undo(uuid, uuid), public.connector_same(jsonb, jsonb), public.connector_update_client(uuid, text, uuid, jsonb, jsonb),
  public.connector_update_home(uuid, text, uuid, jsonb, jsonb), public.connector_patch_home(uuid, jsonb),
  public.connector_add_home(uuid, text, jsonb), public.connector_add_client(uuid, text, jsonb),
  public.connector_patch_contact(uuid, jsonb), public.connector_end_call(uuid, text),
  public.connector_begin_call(uuid, text), public.connector_use_key(text), public.connector_end_key(uuid),
  public.connector_make_key(uuid, text, text);
drop table if exists public.connector_changes, public.connector_calls, public.connector_keys;
```

Dropping `connector_changes` loses the Undo history; clients and homes Muse added stay.
