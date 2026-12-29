"use client";

import Link from "next/link";
import { useMemo, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Button, Field, Input, Textarea } from "@/components/ui";
import AddressAutocomplete from "@/components/AddressAutocomplete";
import { matchContacts, type MatchableContact } from "@/lib/segments";
import type { SegmentCriteria } from "@/lib/types";
import {
  FIRST_NAME_TOKEN,
  MAX_HOMES,
  MESSAGE_MAX,
  NAME_MAX,
  SIZES,
  buildRecipients,
  formatCents,
  type PostcardAudience,
  type PostcardDraft,
  type PostcardSize,
  type QuoteResult,
} from "@/lib/postcards";
import { orderPostcardsAction, quotePostcardsAction } from "../actions";
import FrontImage from "./_FrontImage";

export type FormContact = MatchableContact & {
  first_name: string | null;
  street: string | null;
};

type Quote = Extract<QuoteResult, { ok: true }>;
type Address = { street: string; city: string; state: string; zip: string };

const selectClass =
  "w-full min-h-11 border border-border px-3 py-2 text-base text-foreground bg-surface";
const QUICK_COUNTS = [100, 200, 300, 500];

function plural(n: number, one: string, many: string) {
  return `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;
}

function Segmented<T extends string>({
  value,
  options,
  onChange,
  label,
}: {
  value: T;
  options: { value: T; label: string }[];
  onChange: (v: T) => void;
  label: string;
}) {
  return (
    <div role="group" aria-label={label} className="grid grid-cols-2 border border-border-strong">
      {options.map((o, i) => (
        <button
          key={o.value}
          type="button"
          aria-pressed={value === o.value}
          onClick={() => onChange(o.value)}
          className={`min-h-11 px-3 py-2 text-sm font-medium ${i > 0 ? "border-l border-border-strong" : ""} ${
            value === o.value ? "bg-foreground text-background" : "bg-surface text-foreground hover:bg-sand"
          }`}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

function FieldError({ text }: { text?: string }) {
  if (!text) return null;
  return (
    <p role="alert" className="text-sm text-brand">
      {text}
    </p>
  );
}

export default function PostcardForm({
  contacts,
  segments,
  links,
  listings,
  live,
  hasReturnAddress,
  hasKey,
}: {
  contacts: FormContact[];
  segments: { id: string; name: string; criteria: SegmentCriteria }[];
  links: { contact_id: string; tag_id: string }[];
  listings: { id: string; address: string; city: string | null; state: string | null; zip: string | null }[];
  live: boolean;
  hasReturnAddress: boolean;
  hasKey: boolean;
}) {
  const router = useRouter();
  const [audience, setAudience] = useState<PostcardAudience>("contacts");
  const [segmentId, setSegmentId] = useState("all");
  const [listingId, setListingId] = useState("");
  const [addr, setAddr] = useState<Address>({ street: "", city: "", state: "", zip: "" });
  const [addrDefaults, setAddrDefaults] = useState<Address>({ street: "", city: "", state: "", zip: "" });
  const [addrKey, setAddrKey] = useState(0);
  const [homeCount, setHomeCount] = useState("200");
  const [size, setSize] = useState<PostcardSize>("4x6");
  const [frontUrl, setFrontUrl] = useState<string | null>(null);
  const [message, setMessage] = useState("");
  const [qrUrl, setQrUrl] = useState("");
  const [name, setName] = useState("");

  const [quote, setQuote] = useState<Quote | null>(null);
  const [requestId, setRequestId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [failedOrderId, setFailedOrderId] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [quoting, startQuote] = useTransition();
  const [ordering, startOrder] = useTransition();
  const versionRef = useRef(0);
  const busyRef = useRef(false);
  const messageRef = useRef<HTMLTextAreaElement>(null);

  // Any change at all throws the price away, so an order always matches what was priced.
  function touch() {
    versionRef.current += 1;
    setQuote(null);
    setRequestId(null);
  }

  const tagsByContact = useMemo(() => {
    const m = new Map<string, Set<string>>();
    for (const l of links) {
      const s = m.get(l.contact_id) ?? new Set<string>();
      s.add(l.tag_id);
      m.set(l.contact_id, s);
    }
    return m;
  }, [links]);

  const audiencePreview = useMemo(() => {
    const seg = segments.find((s) => s.id === segmentId);
    const matched =
      segmentId === "all" ? contacts : seg ? matchContacts(contacts, seg.criteria, tagsByContact) : [];
    return buildRecipients(matched);
  }, [contacts, segments, segmentId, tagsByContact]);

  function draft(): PostcardDraft {
    return {
      name,
      audience,
      segment_id: segmentId,
      street: addr.street,
      city: addr.city,
      state: addr.state,
      zip: addr.zip,
      home_count: Number(homeCount),
      size,
      front_image_url: frontUrl ?? "",
      message,
      qr_url: qrUrl,
    };
  }

  function getQuote() {
    const version = versionRef.current;
    setError(null);
    setFailedOrderId(null);
    setFieldErrors({});
    startQuote(async () => {
      let r: QuoteResult;
      try {
        r = await quotePostcardsAction(draft());
      } catch {
        if (version === versionRef.current) setError("Could not get the price. Check your connection and try again.");
        return;
      }
      if (version !== versionRef.current) return;
      if (r.ok) {
        setQuote(r);
        setRequestId(crypto.randomUUID());
      } else {
        setError(r.error);
        setFieldErrors(r.fieldErrors ?? {});
      }
    });
  }

  const orderLabel = quote
    ? quote.live
      ? `Order ${plural(quote.count, "postcard", "postcards")} for ${formatCents(quote.totalCents)}`
      : "Finish practice order (nothing is mailed)"
    : "";

  function placeOrder() {
    if (!quote || !requestId || busyRef.current) return;
    if (
      quote.live &&
      !confirm(`${orderLabel}? This mails real postcards and charges your thanks.io account.`)
    ) {
      return;
    }
    busyRef.current = true;
    setError(null);
    setFailedOrderId(null);
    const args = {
      requestId,
      draft: draft(),
      approvedCents: quote.totalCents,
      approvedCount: quote.count,
    };
    startOrder(async () => {
      try {
        const r = await orderPostcardsAction(args);
        if (r.ok) {
          // Stays locked: we are leaving the page.
          router.push(`/marketing/postcards/${r.id}`);
          return;
        }
        busyRef.current = false;
        setError(r.error);
        setFieldErrors(r.fieldErrors ?? {});
        setFailedOrderId(r.orderId ?? null);
        touch();
      } catch {
        // Same requestId on a retry, so the server hands back the first order instead of placing another.
        busyRef.current = false;
        setError(
          "We lost the connection before thanks.io answered. Tap the button again: it will not order twice."
        );
      }
    });
  }

  function insertFirstName() {
    const el = messageRef.current;
    const start = el?.selectionStart ?? message.length;
    const end = el?.selectionEnd ?? start;
    const next = message.slice(0, start) + FIRST_NAME_TOKEN + message.slice(end);
    if (next.length > MESSAGE_MAX) return;
    setMessage(next);
    touch();
    const pos = start + FIRST_NAME_TOKEN.length;
    requestAnimationFrame(() => {
      el?.focus();
      el?.setSelectionRange(pos, pos);
    });
  }

  const { mailable, skipped } = audiencePreview;
  const busy = quoting || ordering;

  return (
    <div className="space-y-8">
      {!live && (
        <p className="border border-border bg-sand p-4 text-sm text-foreground">
          Practice mode is on. Nothing is mailed or charged.
        </p>
      )}

      <section className="space-y-4">
        <h2 className="font-display text-2xl text-foreground">Who gets it</h2>
        <Segmented
          label="Who gets it"
          value={audience}
          onChange={(v) => {
            setAudience(v);
            touch();
          }}
          options={[
            { value: "contacts", label: "My contacts" },
            { value: "neighborhood", label: "Homes near an address" },
          ]}
        />

        {audience === "contacts" ? (
          <div className="space-y-3">
            <label className="block space-y-1.5">
              <span className="eyebrow block">Send to</span>
              <select
                className={selectClass}
                value={segmentId}
                onChange={(e) => {
                  setSegmentId(e.target.value);
                  touch();
                }}
              >
                <option value="all">All contacts</option>
                {segments.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </label>
            <FieldError text={fieldErrors.segment_id} />
            <p className="text-sm text-foreground">
              {plural(mailable.length, "card", "cards")}.
              {skipped.length > 0 &&
                ` ${plural(skipped.length, "contact is", "contacts are")} skipped.`}
            </p>
            {skipped.length > 0 && (
              <details className="border border-border bg-surface">
                <summary className="min-h-11 cursor-pointer px-4 py-3 text-sm text-foreground">
                  See who is skipped and why
                </summary>
                <ul className="divide-y divide-border border-t border-border">
                  {skipped.map((s) => (
                    <li key={s.id} className="flex flex-wrap items-baseline justify-between gap-x-3 px-4 py-2">
                      <Link
                        href={`/contacts/${s.id}`}
                        className="min-w-0 text-sm text-foreground underline [overflow-wrap:anywhere]"
                      >
                        {s.name}
                      </Link>
                      <span className="text-xs text-muted">{s.reason}</span>
                    </li>
                  ))}
                </ul>
              </details>
            )}
          </div>
        ) : (
          <div className="space-y-4">
            {listings.length > 0 && (
              <label className="block space-y-1.5">
                <span className="eyebrow block">Start from a listing (optional)</span>
                <select
                  className={selectClass}
                  value={listingId}
                  onChange={(e) => {
                    const id = e.target.value;
                    setListingId(id);
                    const l = listings.find((x) => x.id === id);
                    if (l) {
                      const next = {
                        street: l.address || "",
                        city: l.city || "",
                        state: l.state || "",
                        zip: l.zip || "",
                      };
                      setAddr(next);
                      setAddrDefaults(next);
                      setAddrKey((k) => k + 1);
                    }
                    touch();
                  }}
                >
                  <option value="">Type an address instead</option>
                  {listings.map((l) => (
                    <option key={l.id} value={l.id}>
                      {l.address}
                      {l.city ? `, ${l.city}` : ""}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <AddressAutocomplete
                key={addrKey}
                defaultStreet={addrDefaults.street}
                defaultCity={addrDefaults.city}
                defaultState={addrDefaults.state}
                defaultZip={addrDefaults.zip}
                streetLabel="Center address"
                streetHint="The cards go to the homes nearest this address."
                onChange={(v) => {
                  setAddr(v);
                  setListingId("");
                  touch();
                }}
              />
            </div>
            <FieldError text={fieldErrors.street || fieldErrors.city || fieldErrors.state || fieldErrors.zip} />

            <div className="space-y-2">
              <span className="eyebrow block">Number of homes</span>
              <div className="grid grid-cols-4 gap-2">
                {QUICK_COUNTS.map((n) => (
                  <button
                    key={n}
                    type="button"
                    aria-pressed={homeCount === String(n)}
                    onClick={() => {
                      setHomeCount(String(n));
                      touch();
                    }}
                    className={`min-h-11 border border-border-strong text-sm font-medium ${
                      homeCount === String(n)
                        ? "bg-foreground text-background"
                        : "bg-surface text-foreground hover:bg-sand"
                    }`}
                  >
                    {n}
                  </button>
                ))}
              </div>
              <Input
                type="number"
                inputMode="numeric"
                min={1}
                max={MAX_HOMES}
                aria-label="Number of homes"
                className="min-h-11 text-base"
                value={homeCount}
                onChange={(e) => {
                  setHomeCount(e.target.value);
                  touch();
                }}
              />
              <p className="text-xs text-soft">Up to {MAX_HOMES.toLocaleString("en-US")} homes.</p>
              <FieldError text={fieldErrors.home_count} />
            </div>
          </div>
        )}
      </section>

      <section className="space-y-4">
        <h2 className="font-display text-2xl text-foreground">Front of the card</h2>
        <Segmented
          label="Card size"
          value={size}
          onChange={(v) => {
            setSize(v);
            setFrontUrl(null);
            touch();
          }}
          options={(Object.keys(SIZES) as PostcardSize[]).map((k) => ({ value: k, label: SIZES[k].label }))}
        />
        <FrontImage
          size={size}
          onChange={(url) => {
            setFrontUrl(url);
            touch();
          }}
        />
        <FieldError text={fieldErrors.front_image_url || fieldErrors.size} />
      </section>

      <section className="space-y-4">
        <h2 className="font-display text-2xl text-foreground">Message on the back</h2>
        <div className="space-y-1.5">
          <Textarea
            ref={messageRef}
            rows={6}
            maxLength={MESSAGE_MAX}
            aria-label="Message on the back"
            className="text-base"
            value={message}
            onChange={(e) => {
              setMessage(e.target.value);
              touch();
            }}
          />
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs text-soft">
              {message.length} of {MESSAGE_MAX} characters
            </span>
            {audience === "contacts" && (
              <Button type="button" variant="secondary" className="min-h-11" onClick={insertFirstName}>
                Add first name
              </Button>
            )}
          </div>
          {audience === "contacts" && (
            <p className="text-xs text-soft">
              {FIRST_NAME_TOKEN}{" "}is replaced with each person&rsquo;s first name.
            </p>
          )}
          <FieldError text={fieldErrors.message} />
        </div>
        <Field label="Link for a QR code (optional)" hint="A web address starting with https://">
          <Input
            type="url"
            inputMode="url"
            className="min-h-11 text-base"
            value={qrUrl}
            onChange={(e) => {
              setQrUrl(e.target.value);
              touch();
            }}
          />
        </Field>
        <FieldError text={fieldErrors.qr_url} />
      </section>

      <section className="space-y-4">
        <h2 className="font-display text-2xl text-foreground">Name this order</h2>
        <Field label="Order name" hint="Only you see this, for example Spring just listed.">
          <Input
            maxLength={NAME_MAX}
            className="min-h-11 text-base"
            value={name}
            onChange={(e) => {
              setName(e.target.value);
              touch();
            }}
          />
        </Field>
        <FieldError text={fieldErrors.name} />
      </section>

      {!quote && (
        <div className="space-y-3">
          {error && (
            <p role="alert" className="text-sm text-brand">
              {error}
              {failedOrderId && (
                <>
                  {" "}
                  <Link href={`/marketing/postcards/${failedOrderId}`} className="underline">
                    See the order
                  </Link>
                </>
              )}
            </p>
          )}
          <Button type="button" className="min-h-11 w-full sm:w-auto" disabled={busy || !hasKey} onClick={getQuote}>
            {quoting ? "Getting the price…" : "See price and preview"}
          </Button>
        </div>
      )}

      {quote && (
        <section className="space-y-4 border-t border-border-strong pt-6">
          <h2 className="font-display text-2xl text-foreground">Price and preview</h2>
          <dl className="divide-y divide-border border border-border bg-surface text-sm">
            <div className="flex justify-between gap-3 p-3">
              <dt className="text-muted">Cards</dt>
              <dd className="text-foreground">{quote.count.toLocaleString("en-US")}</dd>
            </div>
            <div className="flex justify-between gap-3 p-3">
              <dt className="text-muted">Cost per card</dt>
              <dd className="text-foreground">{formatCents(quote.cardCents / quote.count)}</dd>
            </div>
            {quote.lookupCents > 0 && (
              <div className="space-y-1 p-3">
                <div className="flex justify-between gap-3">
                  <dt className="text-muted">Address lookup</dt>
                  <dd className="text-foreground">{formatCents(quote.lookupCents)}</dd>
                </div>
                <p className="text-xs text-soft">
                  5¢ per home to look up addresses. This part may not be refunded if you cancel.
                </p>
              </div>
            )}
            <div className="flex justify-between gap-3 p-3">
              <dt className="font-medium text-foreground">Total</dt>
              <dd className="font-medium text-foreground">{formatCents(quote.totalCents)}</dd>
            </div>
          </dl>

          {!quote.coveredByBalance && (
            <p className="text-sm text-foreground">
              Your thanks.io balance is {formatCents(quote.balanceCents)}. thanks.io charges the card on file for
              the rest and may add its automatic top-up.
            </p>
          )}
          {quote.live && quote.testMode && (
            <p className="text-sm text-brand">
              Your thanks.io account is in Test Mode, so this order will be refused. Turn Test Mode off in
              thanks.io first.
            </p>
          )}
          {quote.notes.length > 0 && (
            <ul className="list-disc space-y-1 pl-5 text-sm text-muted">
              {quote.notes.map((n) => (
                <li key={n}>{n}</li>
              ))}
            </ul>
          )}

          {quote.previews.length > 0 ? (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              {quote.previews.map((src, i) => (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  key={src}
                  src={src}
                  alt={i === 0 ? "Preview of the front" : "Preview of the back"}
                  className="w-full border border-border bg-surface"
                />
              ))}
            </div>
          ) : null}
          {quote.previewNote && <p className="text-sm text-muted">{quote.previewNote}</p>}
          {!hasReturnAddress && audience === "contacts" && quote.previews.length > 0 && (
            <p className="text-xs text-soft">The preview uses the first person on the list.</p>
          )}

          {error && (
            <p role="alert" className="text-sm text-brand">
              {error}
            </p>
          )}
          <Button
            type="button"
            className="min-h-11 w-full whitespace-normal sm:w-auto"
            disabled={busy}
            onClick={placeOrder}
          >
            {ordering ? (quote.live ? "Ordering…" : "Saving…") : orderLabel}
          </Button>
          <p className="text-xs text-soft">Change anything above and you will get a new price first.</p>
        </section>
      )}
    </div>
  );
}
