"use client";

import Link from "next/link";
import { useMemo, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { Button, Field, Input, Textarea } from "@/components/ui";
import { matchContacts, type MatchableContact } from "@/lib/segments";
import type { SegmentCriteria } from "@/lib/types";
import {
  MAX_CARDS,
  MESSAGE_MAX,
  NAME_MAX,
  ORDERABLE_SIZES,
  SIZES,
  buildRecipients,
  hasFirstNameToken,
  parseAddressCsv,
  type OrderableSize,
  type PostcardAudience,
  type PostcardDraft,
  type PostcardRecipient,
  type SkippedRow,
} from "@/lib/postcards";
import { createPostcardOrderAction } from "../actions";
import { BackArt, FrontArt, type ReturnAddress } from "./_CardArt";

export type FormContact = MatchableContact & { street: string | null };

export type FormInitial = {
  name: string;
  audience: PostcardAudience;
  segment_id: string;
  size: OrderableSize;
  front_image_url: string | null;
  message: string;
  qr_url: string;
};

type ListState = {
  fileName: string;
  recipients: PostcardRecipient[];
  skipped: SkippedRow[];
  error: string | null;
};

const selectClass = "w-full min-h-11 border border-border px-3 py-2 text-base text-foreground bg-surface";
const LIST_FILE_MAX = 5 * 1024 * 1024;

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
  live,
  returnAddress,
  hasKey,
  initial,
}: {
  contacts: FormContact[];
  segments: { id: string; name: string; criteria: SegmentCriteria }[];
  links: { contact_id: string; tag_id: string }[];
  live: boolean;
  returnAddress: ReturnAddress;
  hasKey: boolean;
  initial: FormInitial | null;
}) {
  const router = useRouter();
  const [audience, setAudience] = useState<PostcardAudience>(initial?.audience ?? "contacts");
  const [segmentId, setSegmentId] = useState(
    initial?.segment_id && (initial.segment_id === "all" || segments.some((s) => s.id === initial.segment_id))
      ? initial.segment_id
      : "all"
  );
  const [list, setList] = useState<ListState | null>(null);
  const [listReading, setListReading] = useState(false);
  const [size, setSize] = useState<OrderableSize>(initial?.size ?? "4.25x6");
  const [frontUrl, setFrontUrl] = useState<string | null>(initial?.front_image_url ?? null);
  const [frontKey, setFrontKey] = useState(0);
  const [message, setMessage] = useState(initial?.message ?? "");
  const [qrUrl, setQrUrl] = useState(initial?.qr_url ?? "");
  const [name, setName] = useState(initial?.name ?? "");
  const [backFits, setBackFits] = useState<boolean | null>(null);

  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [sending, startSend] = useTransition();
  const busyRef = useRef(false);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  // One id per version of the form, so a double tap or a retry makes one order.
  const requestIdRef = useRef<string | null>(null);
  const backUploadRef = useRef<{ key: string; url: string } | null>(null);

  function touch() {
    requestIdRef.current = null;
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

  async function chooseFile(f: File | null) {
    touch();
    if (!f) {
      setList(null);
      return;
    }
    if (f.size > LIST_FILE_MAX) {
      setList({ fileName: f.name, recipients: [], skipped: [], error: "This file is too large. Choose a list of up to 500 homes." });
      return;
    }
    setListReading(true);
    try {
      const text = await f.text();
      setList({ fileName: f.name, ...parseAddressCsv(text) });
    } catch {
      setList({ fileName: f.name, recipients: [], skipped: [], error: "That file could not be read. Choose the CSV file again." });
    } finally {
      setListReading(false);
    }
  }

  const { mailable, skipped } = audiencePreview;
  const count = audience === "contacts" ? mailable.length : list?.recipients.length ?? 0;
  const tooMany = count > MAX_CARDS;
  const listBad = audience === "neighborhood" && (!list || !!list.error || listReading);
  const tokenError = hasFirstNameToken(message)
    ? "Names cannot be printed on the cards yet, so take out {first name}."
    : undefined;
  const blocked = tooMany || listBad || count === 0 || backFits !== true || !frontUrl || !!tokenError || !hasKey;
  const waitingFor = !hasKey
    ? null
    : audience === "neighborhood" && !list
      ? "Choose the mailing list file first."
      : count === 0 && audience === "contacts"
        ? "No one in this group has a full mailing address."
        : !frontUrl
          ? "Add a picture for the front first."
          : backFits === null
            ? "Drawing the back of the card…"
            : null;

  async function uploadBack(): Promise<string | null> {
    const key = JSON.stringify([size, message, qrUrl, returnAddress]);
    if (backUploadRef.current?.key === key) return backUploadRef.current.url;
    const canvas = canvasRef.current;
    if (!canvas) return null;
    const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, "image/png"));
    if (!blob) return null;
    const path = `${crypto.randomUUID()}.png`;
    const supabase = createClient();
    const { error: upErr } = await supabase.storage
      .from("postcards")
      .upload(path, blob, { contentType: "image/png", upsert: false });
    if (upErr) return null;
    const url = supabase.storage.from("postcards").getPublicUrl(path).data.publicUrl;
    backUploadRef.current = { key, url };
    return url;
  }

  function submit() {
    if (busyRef.current || blocked) return;
    busyRef.current = true;
    setError(null);
    setFieldErrors({});
    if (!requestIdRef.current) requestIdRef.current = crypto.randomUUID();
    const requestId = requestIdRef.current;
    startSend(async () => {
      try {
        const backUrl = await uploadBack();
        if (!backUrl) {
          busyRef.current = false;
          setError("The back of the card did not upload. Check your connection and try again.");
          return;
        }
        const draft: PostcardDraft = {
          name,
          audience,
          segment_id: segmentId,
          list_name: list?.fileName ?? "",
          size,
          front_image_url: frontUrl ?? "",
          back_image_url: backUrl,
          message,
          qr_url: qrUrl,
        };
        const r = await createPostcardOrderAction({
          requestId,
          draft,
          ...(audience === "neighborhood" ? { listRecipients: list?.recipients ?? [] } : {}),
        });
        if (r.ok) {
          // Stays locked: we are leaving the page.
          router.push(`/marketing/postcards/${r.id}`);
          return;
        }
        busyRef.current = false;
        setError(r.error);
        setFieldErrors(r.fieldErrors ?? {});
      } catch {
        // Same request id on a retry, so the server hands back the first order instead of making another.
        busyRef.current = false;
        setError("We lost the connection. Tap the button again: it will not make the order twice.");
      }
    });
  }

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
            { value: "neighborhood", label: "A mailing list" },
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
              {skipped.length > 0 && ` ${plural(skipped.length, "contact is", "contacts are")} skipped.`}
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
            <ol className="space-y-1 text-sm text-foreground">
              <li>
                1. Order a list of homes on{" "}
                <a href="https://click2mail.com/lists" target="_blank" rel="noopener noreferrer" className="underline">
                  Click2Mail&rsquo;s website
                </a>
                .
              </li>
              <li>2. Download it within 30 days. If it is not a CSV file, open it in Excel or Numbers and save it as CSV.</li>
              <li>3. Choose the file here.</li>
            </ol>
            <p className="text-sm text-muted">
              Click2Mail rents its lists. You pay for a set number of mailings, so only mail a list as many times as
              you paid for.
            </p>
            <p className="text-sm text-muted">
              Choose everyone in the area. Picking homes by age, family or renters can break fair housing rules.
            </p>
            <label className="block">
              <span className="eyebrow block mb-1.5">Mailing list file</span>
              <input
                type="file"
                accept=".csv,text/csv,text/plain"
                className="block w-full min-w-0 text-base text-foreground file:mr-3 file:min-h-11 file:border file:border-border-strong file:bg-surface file:px-4 file:text-sm file:text-foreground"
                onChange={(e) => chooseFile(e.target.files?.[0] ?? null)}
              />
            </label>
            {initial?.audience === "neighborhood" && !list && !listReading && (
              <p className="text-sm text-foreground">
                Choose the file again: the list is not copied from the earlier order.
              </p>
            )}
            {listReading && <p className="text-sm text-muted">Reading the file…</p>}
            {list && !listReading && (
              <div className="space-y-3">
                {list.recipients.length > 0 && (
                  <p className="text-sm text-foreground">
                    {plural(list.recipients.length, "home", "homes")}.
                    {list.skipped.length > 0 && ` ${plural(list.skipped.length, "row is", "rows are")} skipped.`}
                  </p>
                )}
                <FieldError text={list.error ?? undefined} />
                {list.skipped.length > 0 && (
                  <details className="border border-border bg-surface">
                    <summary className="min-h-11 cursor-pointer px-4 py-3 text-sm text-foreground">
                      See which rows are skipped and why
                    </summary>
                    <ul className="divide-y divide-border border-t border-border">
                      {list.skipped.slice(0, 200).map((s) => (
                        <li key={s.row} className="flex flex-wrap items-baseline justify-between gap-x-3 px-4 py-2">
                          <span className="min-w-0 text-sm text-foreground [overflow-wrap:anywhere]">
                            Row {s.row}: {s.name}
                          </span>
                          <span className="text-xs text-muted">{s.reason}</span>
                        </li>
                      ))}
                    </ul>
                  </details>
                )}
              </div>
            )}
            <FieldError text={fieldErrors.list_name} />
          </div>
        )}
        {tooMany && (
          <p role="alert" className="text-sm text-brand">
            That is {plural(count, "card", "cards")}. Click2Mail takes up to {MAX_CARDS} per order, so choose a
            smaller group.
          </p>
        )}
      </section>

      <section className="space-y-4">
        <h2 className="font-display text-2xl text-foreground">Front of the card</h2>
        <Segmented
          label="Card size"
          value={size}
          onChange={(v) => {
            if (v === size) return;
            setSize(v);
            setFrontUrl(null);
            setFrontKey((k) => k + 1);
            touch();
          }}
          options={ORDERABLE_SIZES.map((k) => ({ value: k, label: SIZES[k].label }))}
        />
        <FrontArt
          key={frontKey}
          size={size}
          initialUrl={frontKey === 0 ? initial?.front_image_url ?? null : null}
          onChange={(url) => {
            setFrontUrl(url);
            touch();
          }}
        />
        <FieldError text={fieldErrors.front_image_url || fieldErrors.size} />
      </section>

      <section className="space-y-4">
        <h2 className="font-display text-2xl text-foreground">Back of the card</h2>
        <div className="space-y-1.5">
          <Textarea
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
          <span className="block text-xs text-soft">
            {message.length} of {MESSAGE_MAX} characters
          </span>
          <FieldError text={tokenError || fieldErrors.message} />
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
        <BackArt
          canvasRef={canvasRef}
          size={size}
          message={message}
          qrUrl={/^https:\/\/\S+$/.test(qrUrl.trim()) ? qrUrl.trim() : ""}
          returnAddress={returnAddress}
          onState={setBackFits}
        />
        {!returnAddress && (
          <p className="text-sm text-muted">
            No return address is saved, so none is printed.{" "}
            <Link href="/marketing/postcards" className="text-foreground underline">
              Add one
            </Link>
          </p>
        )}
        <FieldError text={fieldErrors.back_image_url} />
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

      <div className="space-y-3 border-t border-border-strong pt-6">
        {error && (
          <p role="alert" className="text-sm text-brand">
            {error}
          </p>
        )}
        <Button
          type="button"
          className="min-h-11 w-full whitespace-normal sm:w-auto"
          disabled={sending || blocked}
          onClick={submit}
        >
          {sending ? "Getting the price and proof…" : "See price and proof"}
        </Button>
        {waitingFor && !sending && <p className="text-sm text-muted">{waitingFor}</p>}
        <p className="text-xs text-soft">Nothing is ordered yet. You see the exact price and a proof first.</p>
      </div>
    </div>
  );
}
