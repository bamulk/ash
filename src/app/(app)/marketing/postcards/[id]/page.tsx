import type { ReactNode } from "react";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getSessionProfile } from "@/lib/session";
import { isClick2MailConfigured } from "@/lib/click2mail";
import { Badge, Card, LinkButton, PageHeader } from "@/components/ui";
import {
  SETTLE_AFTER_MS,
  SIZES,
  STATUS_LABEL,
  STATUS_TONE,
  formatCents,
  formatPacificClock,
  formatPacificTime,
  type PostcardOrder,
} from "@/lib/postcards";
import { CancelButton, CheckButton, PlaceButton } from "./_OrderActions";
import Preparing from "./_Preparing";

export const dynamic = "force-dynamic";

function plural(n: number, one: string, many: string) {
  return `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;
}

export default async function PostcardOrderPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const supabase = await createClient();
  const [session, { data }, { data: settings }] = await Promise.all([
    getSessionProfile(),
    supabase
      .from("postcard_orders")
      .select(
        "id, created_at, name, audience, segment_name, list_name, center_address, size, front_image_url, back_image_url, message, qr_url, recipients, recipient_count, quoted_cents, approved_cents, charged_cents, status, provider_order_id, provider_document_id, provider_proof_id, provider_status, send_after, submitted_at, ordered_at, cancelled_at, error"
      )
      .eq("id", id)
      .maybeSingle(),
    supabase.from("postcard_settings").select("live").eq("id", 1).maybeSingle(),
  ]);
  if (!session.user) redirect("/login");
  if (!data) notFound();
  const order = data as PostcardOrder;
  const admin = session.isAdmin;
  // Same rule as placePostcardOrderAction, so the button and the server agree on the mode.
  const live = !!settings?.live && isClick2MailConfigured();

  const now = new Date().getTime();
  const sentAt = order.submitted_at ? new Date(order.submitted_at).getTime() : NaN;
  const oldSubmitting = order.status === "submitting" && Number.isFinite(sentAt) && now - sentAt > SETTLE_AFTER_MS;
  const sendAfter = order.send_after ? new Date(order.send_after) : null;
  const isList = order.audience === "neighborhood";
  const isClick2Mail = order.provider_document_id != null;
  const changeHref = `/marketing/postcards/new?from=${order.id}`;
  const count = order.recipient_count;

  const changeButton = admin ? (
    <LinkButton href={changeHref} variant="secondary" className="min-h-11 w-full sm:w-auto">
      Change something
    </LinkButton>
  ) : null;

  let body: ReactNode = null;
  switch (order.status) {
    case "preparing":
      body = (
        <>
          {admin ? <Preparing id={order.id} /> : <p className="text-sm text-foreground">The price and proof are being prepared.</p>}
          {admin && (
            <CancelButton id={order.id} label="Discard" confirmText="Discard this order? Nothing has been ordered." />
          )}
        </>
      );
      break;
    case "ready": {
      const total = order.quoted_cents ?? 0;
      const label = live
        ? `Order ${plural(count, "postcard", "postcards")} for ${formatCents(total)}`
        : "Finish practice order (nothing is mailed)";
      body = (
        <>
          <dl className="divide-y divide-border border border-border bg-surface text-sm">
            <div className="flex justify-between gap-3 p-3">
              <dt className="text-muted">Cards</dt>
              <dd className="text-foreground">{count.toLocaleString("en-US")}</dd>
            </div>
            <div className="flex justify-between gap-3 p-3">
              <dt className="text-muted">Cost per card</dt>
              <dd className="text-foreground">{formatCents(Math.round(total / count))}</dd>
            </div>
            <div className="flex justify-between gap-3 p-3">
              <dt className="font-medium text-foreground">Total</dt>
              <dd className="font-medium text-foreground">{formatCents(total)}</dd>
            </div>
          </dl>
          {!admin ? null : order.provider_proof_id ? (
            <div className="space-y-2">
              <a
                href={`/marketing/postcards/${order.id}/proof`}
                target="_blank"
                rel="noopener"
                className="inline-flex min-h-11 items-center border border-border-strong bg-surface px-4 text-sm font-medium text-foreground hover:bg-foreground hover:text-background"
              >
                Open the proof
              </a>
              <p className="text-sm text-muted">Check the proof before you order: it shows exactly how the card will print.</p>
            </div>
          ) : (
            <p className="text-sm text-foreground">
              Click2Mail did not send a proof this time. The price is still exact. Check the front and back below
              before you order.
            </p>
          )}
          {!live && <p className="text-sm text-muted">Practice mode is on. Nothing is mailed or charged.</p>}
          {admin && (
            <div className="space-y-3">
              <PlaceButton
                id={order.id}
                approvedCents={total}
                live={live}
                label={label}
                confirmText={
                  live
                    ? `${label}? It is sent to Click2Mail in one hour, and you can cancel until then. After that it is mailed and paid from your Click2Mail balance.`
                    : null
                }
              />
              <div className="grid grid-cols-1 gap-2 sm:flex sm:flex-wrap">
                {changeButton}
                <CancelButton id={order.id} label="Discard" confirmText="Discard this order? Nothing has been ordered." />
              </div>
            </div>
          )}
        </>
      );
      break;
    }
    case "scheduled":
      body = (
        <>
          {sendAfter && sendAfter.getTime() > now ? (
            <p className="text-sm text-foreground">
              This order goes to Click2Mail after {formatPacificClock(sendAfter)}. You can cancel until then.
            </p>
          ) : sendAfter && now - sendAfter.getTime() > 30 * 60 * 1000 ? (
            <p className="text-sm text-brand">
              This order should have gone to Click2Mail by now, and it has not. Nothing has been mailed or charged. You
              can cancel it, or leave it and it will be tried again.
            </p>
          ) : (
            <p className="text-sm text-foreground">This order is about to go to Click2Mail. You can still cancel it now.</p>
          )}
          {order.error && <p className="text-sm text-muted">{order.error}</p>}
          <p className="text-sm text-foreground">Price {formatCents(order.approved_cents)}.</p>
          {admin && (
            <CancelButton
              id={order.id}
              label="Cancel this order"
              confirmText="Cancel this order? Nothing will be mailed or charged."
            />
          )}
        </>
      );
      break;
    case "submitting":
    case "ordering":
    case "unconfirmed": {
      const unsure = order.status !== "submitting" || oldSubmitting;
      body = unsure ? (
        <>
          <p className="text-sm text-brand">
            We could not confirm this order with Click2Mail. Do not order again until you check.
          </p>
          {order.error && <p className="text-sm text-muted">{order.error}</p>}
          {admin && isClick2Mail && <CheckButton id={order.id} label="Check with Click2Mail" />}
        </>
      ) : (
        <p className="text-sm text-foreground">This order is being sent to Click2Mail right now. Check back in a few minutes.</p>
      );
      break;
    }
    case "ordered":
      body = (
        <>
          <p className="text-sm text-foreground">Ordered {formatPacificTime(order.ordered_at)}.</p>
          {order.charged_cents != null && (
            <p className="text-sm text-foreground">Charged {formatCents(order.charged_cents)}.</p>
          )}
          {order.provider_status && (
            <p className="text-sm text-muted [overflow-wrap:anywhere]">Click2Mail says: {order.provider_status}</p>
          )}
          {isClick2Mail && (
            <p className="text-sm text-muted">
              Click2Mail cannot promise to stop an order once it is sent. To try, call them at 866-665-2787.
            </p>
          )}
          {admin && isClick2Mail && <CheckButton id={order.id} label="Check status" />}
        </>
      );
      break;
    case "failed":
      body = (
        <>
          <p className="text-sm text-brand [overflow-wrap:anywhere]">
            This order was not sent. {order.error || ""}
          </p>
          {changeButton}
        </>
      );
      break;
    case "cancelled":
      body = (
        <>
          <p className="text-sm text-foreground">
            Cancelled {formatPacificTime(order.cancelled_at)}. Nothing was mailed or charged.
          </p>
          {order.error && <p className="text-sm text-muted">{order.error}</p>}
          {changeButton}
        </>
      );
      break;
    case "practice":
      body = (
        <>
          <p className="text-sm text-foreground">Practice order. Nothing was mailed or charged.</p>
          {order.approved_cents != null && (
            <p className="text-sm text-muted">The real price would have been {formatCents(order.approved_cents)}.</p>
          )}
          {changeButton}
        </>
      );
      break;
  }

  const sentTo = isList
    ? order.list_name
      ? `Mailing list: ${order.list_name}`
      : order.center_address
        ? `Homes near ${order.center_address}`
        : "Mailing list"
    : order.segment_name || "Contacts";

  return (
    <div className="space-y-6">
      <div>
        <Link href="/marketing/postcards" className="text-sm text-muted hover:underline">
          ← Postcards
        </Link>
      </div>
      <PageHeader title={order.name} />

      <section className="space-y-3">
        <Badge tone={STATUS_TONE[order.status]}>{STATUS_LABEL[order.status] ?? order.status}</Badge>
        {body}
      </section>

      <Card className="divide-y divide-border text-sm">
        <div className="flex justify-between gap-3 p-3">
          <span className="text-muted">Sent to</span>
          <span className="min-w-0 text-right text-foreground [overflow-wrap:anywhere]">{sentTo}</span>
        </div>
        <div className="flex justify-between gap-3 p-3">
          <span className="text-muted">{isList ? "Homes" : "Cards"}</span>
          <span className="text-foreground">{count.toLocaleString("en-US")}</span>
        </div>
        <div className="flex justify-between gap-3 p-3">
          <span className="text-muted">Size</span>
          <span className="text-foreground">{SIZES[order.size]?.label ?? order.size}</span>
        </div>
        <div className="flex justify-between gap-3 p-3">
          <span className="text-muted">Created</span>
          <span className="text-foreground">{formatPacificTime(order.created_at)}</span>
        </div>
        {order.qr_url && (
          <div className="flex justify-between gap-3 p-3">
            <span className="text-muted">QR code link</span>
            <span className="min-w-0 text-right text-foreground [overflow-wrap:anywhere]">{order.qr_url}</span>
          </div>
        )}
      </Card>

      <section className="space-y-3">
        <h2 className="font-display text-2xl text-foreground">Front of the card</h2>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={order.front_image_url} alt="Front of the card" className="w-full max-w-xl border border-border bg-surface" />
      </section>

      <section className="space-y-3">
        <h2 className="font-display text-2xl text-foreground">Back of the card</h2>
        {order.back_image_url ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={order.back_image_url} alt="Back of the card" className="w-full max-w-xl border border-border bg-surface" />
        ) : (
          <p className="whitespace-pre-wrap border border-border bg-surface p-4 text-sm text-foreground [overflow-wrap:anywhere]">
            {order.message}
          </p>
        )}
      </section>

      {(order.recipients ?? []).length > 0 && (
        <details className="border border-border bg-surface">
          <summary className="min-h-11 cursor-pointer px-4 py-3 text-sm text-foreground">
            Who gets a card ({order.recipients.length.toLocaleString("en-US")})
          </summary>
          <ul className="divide-y divide-border border-t border-border">
            {order.recipients.map((r, i) => (
              <li key={r.contact_id ?? `row-${i}`} className="px-4 py-2">
                {r.contact_id ? (
                  <Link href={`/contacts/${r.contact_id}`} className="text-sm text-foreground underline [overflow-wrap:anywhere]">
                    {r.name}
                  </Link>
                ) : (
                  <span className="text-sm text-foreground [overflow-wrap:anywhere]">{r.name}</span>
                )}
                <div className="text-xs text-muted [overflow-wrap:anywhere]">
                  {r.street}
                  {r.street2 ? ` ${r.street2}` : ""}, {r.city}, {r.state} {r.zip}
                </div>
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}
