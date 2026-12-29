import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getSessionProfile } from "@/lib/session";
import { Badge, Card, PageHeader } from "@/components/ui";
import {
  SIZES,
  STATUS_LABEL,
  STATUS_TONE,
  canCancel,
  cancelDeadline,
  formatCents,
  formatPacificClock,
  formatPacificTime,
  type PostcardOrder,
} from "@/lib/postcards";
import OrderActions from "./_OrderActions";

export const dynamic = "force-dynamic";

export default async function PostcardOrderPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const supabase = await createClient();
  const [session, { data }] = await Promise.all([
    getSessionProfile(),
    supabase
      .from("postcard_orders")
      .select(
        "id, created_at, name, audience, segment_name, center_address, size, front_image_url, message, qr_url, recipients, recipient_count, approved_cents, charged_cents, status, provider_order_id, provider_status, ordered_at, cancelled_at, error"
      )
      .eq("id", id)
      .maybeSingle(),
  ]);
  if (!session.user) redirect("/login");
  if (!data) notFound();
  const order = data as PostcardOrder;

  const now = new Date();
  const cancellable = canCancel(order, now);
  const deadline = cancelDeadline(order);
  const isNeighborhood = order.audience === "neighborhood";
  const ageMs = now.getTime() - new Date(order.created_at).getTime();

  let statusText: string;
  switch (order.status) {
    case "practice":
      statusText = "Practice order. Nothing was mailed or charged.";
      break;
    case "ordered":
      statusText = `Ordered ${formatPacificTime(order.ordered_at)}.`;
      break;
    case "unconfirmed":
      statusText = "We could not confirm this order with thanks.io. Do not order again until you check.";
      break;
    case "ordering":
      statusText =
        ageMs > 2 * 60 * 1000
          ? "This order was being placed and we never heard back. Do not order again until you check."
          : "This order is being placed.";
      break;
    case "failed":
      statusText = `This order was not placed. ${order.error || ""}`.trim();
      break;
    case "cancelled":
      statusText = `Cancelled ${formatPacificTime(order.cancelled_at)}.`;
      break;
    default:
      statusText = "";
  }

  const showCheck =
    session.isAdmin &&
    (order.status === "ordered" ||
      order.status === "unconfirmed" ||
      (order.status === "ordering" && ageMs > 2 * 60 * 1000));
  const checkLabel = order.status === "ordered" ? "Check status" : "Check with thanks.io";
  const cancelConfirm = isNeighborhood
    ? "Cancel this order? The cards are refunded, but the address lookups may not be."
    : "Cancel this order? Nothing will be mailed and the cards are refunded.";

  return (
    <div className="space-y-6">
      <div>
        <Link href="/marketing/postcards" className="text-sm text-muted hover:underline">
          ← Postcards
        </Link>
      </div>
      <PageHeader title={order.name} />

      <section className="space-y-3">
        <div className="flex flex-wrap items-center gap-3">
          <Badge tone={STATUS_TONE[order.status]}>{STATUS_LABEL[order.status] ?? order.status}</Badge>
          {order.provider_status && order.status === "ordered" && (
            <span className="text-sm text-muted">thanks.io says: {order.provider_status}</span>
          )}
        </div>
        <p className={`text-sm ${order.status === "unconfirmed" || order.status === "failed" ? "text-brand" : "text-foreground"}`}>
          {statusText}
        </p>
        {order.status === "ordered" && order.charged_cents != null && (
          <p className="text-sm text-foreground">Charged {formatCents(order.charged_cents)}.</p>
        )}
        {cancellable && deadline && (
          <p className="text-sm text-foreground">You can cancel until {formatPacificClock(deadline)}.</p>
        )}
        {session.isAdmin && (
          <OrderActions
            id={order.id}
            canCancelNow={cancellable}
            cancelConfirm={cancelConfirm}
            checkLabel={checkLabel}
            showCheck={showCheck}
          />
        )}
      </section>

      <Card className="divide-y divide-border text-sm">
        <div className="flex justify-between gap-3 p-3">
          <span className="text-muted">Sent to</span>
          <span className="min-w-0 text-right text-foreground [overflow-wrap:anywhere]">
            {isNeighborhood ? `Homes near ${order.center_address ?? ""}` : order.segment_name || "Contacts"}
          </span>
        </div>
        <div className="flex justify-between gap-3 p-3">
          <span className="text-muted">{isNeighborhood ? "Homes" : "Cards"}</span>
          <span className="text-foreground">{order.recipient_count.toLocaleString("en-US")}</span>
        </div>
        <div className="flex justify-between gap-3 p-3">
          <span className="text-muted">Size</span>
          <span className="text-foreground">{SIZES[order.size]?.label ?? order.size}</span>
        </div>
        <div className="flex justify-between gap-3 p-3">
          <span className="text-muted">Price shown</span>
          <span className="text-foreground">{formatCents(order.approved_cents)}</span>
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
        <h2 className="font-display text-2xl text-foreground">Message on the back</h2>
        <p className="whitespace-pre-wrap border border-border bg-surface p-4 text-sm text-foreground [overflow-wrap:anywhere]">
          {order.message}
        </p>
      </section>

      {!isNeighborhood && (order.recipients ?? []).length > 0 && (
        <details className="border border-border bg-surface">
          <summary className="min-h-11 cursor-pointer px-4 py-3 text-sm text-foreground">
            Who gets a card ({order.recipients.length.toLocaleString("en-US")})
          </summary>
          <ul className="divide-y divide-border border-t border-border">
            {order.recipients.map((r) => (
              <li key={r.contact_id} className="px-4 py-2">
                <Link
                  href={`/contacts/${r.contact_id}`}
                  className="text-sm text-foreground underline [overflow-wrap:anywhere]"
                >
                  {r.name}
                </Link>
                <div className="text-xs text-muted [overflow-wrap:anywhere]">
                  {r.street}, {r.city}, {r.state} {r.zip}
                </div>
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}
