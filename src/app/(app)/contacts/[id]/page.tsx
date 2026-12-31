import Link from "next/link";
import { notFound } from "next/navigation";
import { Mail, Phone, MapPin, Plus, X, Home, AlertTriangle, Merge, MessageSquare, Navigation } from "lucide-react";
import { createClient } from "@/lib/supabase/server";
import { Card, PageHeader, Badge, Input, Button, LinkButton } from "@/components/ui";
import SubmitButton from "@/components/SubmitButton";
import DeleteButton from "@/components/DeleteButton";
import ContactForm from "@/components/ContactForm";
import { formatRole, formatCurrency, formatDate, todayISO } from "@/lib/format";
import type { Contact, Tag, Transaction, Reminder, HomeValuation } from "@/lib/types";
import { isRentCastConfigured } from "@/lib/rentcast";
import { telHref, smsHref } from "@/lib/phone";
import {
  updateContactAction,
  deleteContactAction,
  addTagAction,
  removeTagAction,
  checkContactValueAction,
  toggleAutoTouchesOptOutAction,
  cancelScheduledTouchAction,
} from "../actions";
import { createReminderAction, toggleReminderAction } from "../../reminders/actions";

export const dynamic = "force-dynamic";

const quickActionCols: Record<number, string> = {
  1: "grid-cols-1",
  2: "grid-cols-2",
  3: "grid-cols-3",
  4: "grid-cols-4",
};

export default async function ContactDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const supabase = await createClient();

  const [
    { data: contact },
    { data: linkRows },
    { data: txns },
    { data: reminders },
    { data: campRows },
    { data: valRows },
    { data: leadRows },
    { data: scheduledRows },
  ] = await Promise.all([
    supabase.from("contacts").select("*").eq("id", id).single(),
    supabase.from("contact_tags").select("tag_id, tags(id, name, color)").eq("contact_id", id),
    supabase.from("transactions").select("*").eq("contact_id", id).order("closed_date", { ascending: false }),
    supabase.from("reminders").select("*").eq("contact_id", id).order("due_date"),
    supabase
      .from("campaign_contacts")
      .select("touched_at, status, campaigns(id, name, scheduled_date, kind)")
      .eq("contact_id", id),
    supabase
      .from("home_valuations")
      .select("*")
      .eq("contact_id", id)
      .order("queried_at", { ascending: false }),
    supabase
      .from("home_value_requests")
      .select("*")
      .eq("contact_id", id)
      .order("requested_at", { ascending: false }),
    supabase
      .from("scheduled_emails")
      .select("id, kind, send_at, sent_at, cancelled_at, error, resend_message_id")
      .eq("contact_id", id)
      .order("send_at", { ascending: true }),
  ]);
  if (!contact) notFound();
  const c = contact as Contact;

  const tags = (linkRows ?? [])
    .map((r) => (r as unknown as { tags: Tag }).tags)
    .filter(Boolean) as Tag[];
  const transactions = (txns ?? []) as Transaction[];
  const rems = (reminders ?? []) as Reminder[];
  const valuations = (valRows ?? []) as HomeValuation[];
  const latestVal = valuations[0];
  const leadRequests = (leadRows ?? []) as {
    id: string;
    address: string;
    city: string | null;
    state: string | null;
    zip: string | null;
    source: string;
    message: string | null;
    avm_estimate: number | null;
    avm_low: number | null;
    avm_high: number | null;
    avm_error: string | null;
    avm_fetched_at: string | null;
    requested_at: string;
  }[];
  const scheduled = (scheduledRows ?? []) as {
    id: string;
    kind: string;
    send_at: string;
    sent_at: string | null;
    cancelled_at: string | null;
    error: string | null;
    resend_message_id: string | null;
  }[];
  const rentcastOn = isRentCastConfigured();
  const campaigns = (campRows ?? []) as unknown as {
    touched_at: string | null;
    status: string;
    campaigns: { id: string; name: string; scheduled_date: string | null; kind: string } | null;
  }[];

  // What the form was rendered with, so Save writes only what was changed.
  const updateAction = updateContactAction.bind(null, id, {
    first_name: c.first_name,
    last_name: c.last_name,
    display_name: c.display_name,
    emails: c.emails ?? [],
    phones: c.phones ?? [],
    street: c.street,
    city: c.city,
    state: c.state,
    zip: c.zip,
    role: c.role,
    birthday: c.birthday,
    notes: c.notes,
  });
  const deleteAction = deleteContactAction.bind(null, id);

  const fullAddress = [c.street, c.city, c.state, c.zip].filter(Boolean).join(", ");
  const firstTel = telHref(c.phones?.[0]);
  const firstSms = smsHref(c.phones?.[0]);
  const quickActions = [
    firstTel && { href: firstTel, label: "Call", icon: Phone },
    firstSms && { href: firstSms, label: "Text", icon: MessageSquare },
    c.emails?.[0] && { href: `mailto:${c.emails[0]}`, label: "Email", icon: Mail },
    (c.street || c.city) && {
      href: `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(fullAddress)}`,
      label: "Directions",
      icon: Navigation,
      external: true,
    },
  ].filter(Boolean) as { href: string; label: string; icon: typeof Phone; external?: boolean }[];

  return (
    <div className="space-y-6">
      <div>
        <Link href="/contacts" className="text-sm text-muted hover:underline">
          ← All contacts
        </Link>
      </div>

      <PageHeader
        title={c.display_name}
        subtitle={[c.city, c.state].filter(Boolean).join(", ") || undefined}
      />

      {quickActions.length > 0 ? (
        <div className={`grid ${quickActionCols[quickActions.length]} gap-2 max-w-xl`}>
          {quickActions.map((a) => {
            const Icon = a.icon;
            return (
              <a
                key={a.label}
                href={a.href}
                {...(a.external ? { target: "_blank", rel: "noopener noreferrer" } : {})}
                className="min-h-12 flex flex-col items-center justify-center gap-1 px-2 py-2 border border-border-strong bg-surface text-foreground text-sm font-medium hover:bg-sand active:bg-sand focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
              >
                <Icon size={18} aria-hidden="true" />
                {a.label}
              </a>
            );
          })}
        </div>
      ) : (
        <p className="text-sm text-muted">No phone, email or address yet. Add one under Edit details.</p>
      )}

      {/* Quick facts */}
      <div className="flex flex-wrap items-center gap-x-6 gap-y-1 text-sm text-muted">
        {c.role && <Badge tone={c.role}>{formatRole(c.role)}</Badge>}
        {c.emails?.map((e) => (
          <a key={e} href={`mailto:${e}`} className="min-h-11 sm:min-h-0 min-w-0 inline-flex items-center gap-1 hover:underline [overflow-wrap:anywhere]">
            <Mail size={14} className="shrink-0" /> {e}
          </a>
        ))}
        {c.phones?.map((p) => {
          const tel = telHref(p);
          return tel ? (
            <a key={p} href={tel} className="min-h-11 sm:min-h-0 inline-flex items-center gap-1 hover:underline">
              <Phone size={14} className="shrink-0" /> {p}
            </a>
          ) : (
            <span key={p} className="inline-flex items-center gap-1">
              <Phone size={14} className="shrink-0" /> {p}
            </span>
          );
        })}
        {(c.street || c.city) && (
          <span className="min-w-0 inline-flex items-center gap-1 [overflow-wrap:anywhere]">
            <MapPin size={14} className="shrink-0" /> {fullAddress}
          </span>
        )}
      </div>

      {/* Tags */}
      <Card className="p-4">
        <h2 className="text-sm font-medium mb-3">Tags</h2>
        <div className="flex flex-wrap items-center gap-2">
          {tags.length === 0 && <span className="text-sm text-soft">No tags yet.</span>}
          {tags.map((t) => {
            const remove = removeTagAction.bind(null, id, t.id);
            return (
              <span key={t.id} className="inline-flex items-center gap-1">
                <Badge tone="planned">{t.name}</Badge>
                <form action={remove}>
                  <button className="text-soft hover:text-brand" aria-label={`Remove ${t.name}`}>
                    <X size={13} />
                  </button>
                </form>
              </span>
            );
          })}
        </div>
        <form action={addTagAction.bind(null, id)} className="mt-3 flex gap-2">
          <Input name="tag" placeholder="Add a tag (e.g. Past client, VIP)" className="max-w-xs" />
          <Button type="submit" variant="secondary" size="sm">
            <Plus size={14} /> Add
          </Button>
        </form>
      </Card>

      {/* Transactions */}
      <Card className="p-4">
        <h2 className="text-sm font-medium mb-3">Deals ({transactions.length})</h2>
        {transactions.length === 0 ? (
          <p className="text-sm text-soft">No deals linked to this contact.</p>
        ) : (
          <div className="divide-y divide-border">
            {transactions.map((t) => (
              <Link
                key={t.id}
                href={`/transactions/${t.id}`}
                className="flex items-center justify-between gap-3 py-2 text-sm hover:underline"
              >
                <span className="min-w-0 [overflow-wrap:anywhere]">
                  {t.address || t.client_name}{" "}
                  <span className="text-soft">· {formatDate(t.closed_date)}</span>
                </span>
                <span className="font-medium shrink-0 tabular-nums">{formatCurrency(t.sold_price)}</span>
              </Link>
            ))}
          </div>
        )}
      </Card>

      {/* Home value (RentCast AVM) */}
      <Card className="p-4">
        <div className="flex items-center justify-between mb-3 gap-3 flex-wrap">
          <h2 className="text-sm font-medium flex items-center gap-2">
            <Home size={14} className="text-brand" /> Home value
          </h2>
          {c.street ? (
            <form action={checkContactValueAction.bind(null, id)}>
              <SubmitButton variant="secondary" size="sm" disabled={!rentcastOn}>
                {latestVal ? "Refresh value" : "Check value"}
              </SubmitButton>
            </form>
          ) : (
            <span className="text-xs text-soft">Add a street address to check value</span>
          )}
        </div>

        {!rentcastOn && (
          <div className="flex items-start gap-2 text-xs bg-surface border border-brand text-brand p-3 mb-3">
            <AlertTriangle size={13} className="mt-0.5 shrink-0" />
            <span>
              Set <code className="font-mono">RENTCAST_API_KEY</code> in <code className="font-mono">.env.local</code> (and Vercel) to enable RentCast valuations. Free tier covers 50 checks/mo.
            </span>
          </div>
        )}

        {latestVal ? (
          <div className="space-y-2">
            <div className="flex items-baseline gap-3 flex-wrap">
              <span className="text-2xl font-semibold">{formatCurrency(latestVal.estimate)}</span>
              <span className="text-xs text-muted">
                {latestVal.range_low != null && latestVal.range_high != null
                  ? `range ${formatCurrency(latestVal.range_low)} – ${formatCurrency(latestVal.range_high)}`
                  : ""}{" "}
                · as of {formatDate(latestVal.queried_at)}
              </span>
            </div>
            {valuations.length > 1 && (
              <details className="text-xs text-muted">
                <summary className="cursor-pointer">History ({valuations.length - 1} earlier)</summary>
                <div className="mt-2 space-y-1">
                  {valuations.slice(1).map((v) => (
                    <div key={v.id} className="flex justify-between">
                      <span>{formatDate(v.queried_at)}</span>
                      <span>{formatCurrency(v.estimate)}</span>
                    </div>
                  ))}
                </div>
              </details>
            )}
            {latestVal.raw?.comparables && latestVal.raw.comparables.length > 0 && (
              <details className="text-xs text-muted pt-1">
                <summary className="cursor-pointer font-medium">
                  Comparable sales ({latestVal.raw.comparables.length})
                </summary>
                <div className="mt-2 divide-y divide-border">
                  {latestVal.raw.comparables.map((cp, i) => (
                    <div key={cp.id || i} className="py-2 flex items-start justify-between gap-3">
                      <div className="min-w-0 flex-1">
                        <div className="text-foreground truncate">
                          {cp.formattedAddress || cp.addressLine1 || "—"}
                        </div>
                        <div className="text-muted mt-0.5">
                          {[
                            cp.bedrooms != null ? `${cp.bedrooms} bd` : null,
                            cp.bathrooms != null ? `${cp.bathrooms} ba` : null,
                            cp.squareFootage != null ? `${cp.squareFootage.toLocaleString()} sqft` : null,
                            cp.yearBuilt != null ? `built ${cp.yearBuilt}` : null,
                          ]
                            .filter(Boolean)
                            .join(" · ")}
                        </div>
                        <div className="text-muted">
                          {[
                            cp.distance != null ? `${cp.distance.toFixed(2)} mi` : null,
                            cp.daysOld != null ? `sold ${cp.daysOld}d ago` : null,
                            cp.correlation != null ? `${Math.round(cp.correlation * 100)}% match` : null,
                          ]
                            .filter(Boolean)
                            .join(" · ")}
                        </div>
                      </div>
                      <div className="text-right whitespace-nowrap">
                        <div className="font-semibold text-foreground">
                          {formatCurrency(cp.price)}
                        </div>
                        {cp.removedDate && (
                          <div className="text-soft">{formatDate(cp.removedDate)}</div>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </details>
            )}
          </div>
        ) : (
          rentcastOn && (
            <p className="text-sm text-soft">
              No value snapshot yet. Click {c.street ? "“Check value”" : "Check value"} to fetch an estimate from RentCast.
            </p>
          )
        )}
      </Card>

      {/* Reminders */}
      <Card className="p-4">
        <h2 className="text-sm font-medium mb-3">Reminders</h2>
        <div className="space-y-2">
          {rems.length === 0 && <p className="text-sm text-soft">No reminders.</p>}
          {rems.map((r) => {
            const toggle = toggleReminderAction.bind(null, r.id);
            return (
              <div key={r.id} className="flex items-center gap-2 text-sm">
                <form action={toggle}>
                  <button
                    className={`w-4 h-4 border ${r.is_done ? "bg-brand border-brand" : "border-border-strong"}`}
                    aria-label="Toggle done"
                  />
                </form>
                <span className={r.is_done ? "line-through text-soft" : ""}>
                  {r.title} <span className="text-soft">· {formatDate(r.due_date)}</span>
                </span>
              </div>
            );
          })}
        </div>
        <form action={createReminderAction} className="mt-3 grid grid-cols-1 sm:grid-cols-[1fr_auto_auto] gap-2">
          <input type="hidden" name="contact_id" value={id} />
          <input type="hidden" name="kind" value="follow_up" />
          <Input name="title" placeholder="Quick follow-up…" />
          <Input type="date" name="due_date" defaultValue={todayISO()} />
          <SubmitButton variant="secondary" size="sm">
            <Plus size={14} /> Add
          </SubmitButton>
        </form>
      </Card>

      {/* Campaign history */}
      {campaigns.length > 0 && (
        <Card className="p-4">
          <h2 className="text-sm font-medium mb-3">Marketing touches</h2>
          <div className="divide-y divide-border">
            {campaigns.map((cc, i) => (
              <div key={i} className="flex items-center justify-between gap-3 py-2 text-sm">
                <Link href={`/marketing/campaigns/${cc.campaigns?.id}`} className="min-w-0 [overflow-wrap:anywhere] hover:underline">
                  {cc.campaigns?.name ?? "Campaign"}
                </Link>
                <span className="text-soft shrink-0 whitespace-nowrap">
                  {cc.status}
                  {cc.touched_at ? ` · ${formatDate(cc.touched_at)}` : ""}
                </span>
              </div>
            ))}
          </div>
        </Card>
      )}

      {/* Lead inquiries (home-value form submissions) */}
      {leadRequests.length > 0 && (
        <Card className="p-4">
          <h2 className="text-sm font-medium mb-3">Lead inquiries</h2>
          <div className="divide-y divide-border">
            {leadRequests.map((r) => (
              <div key={r.id} className="py-3 text-sm">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-medium">
                    {r.address}{r.city ? `, ${r.city}` : ""}{r.state ? `, ${r.state}` : ""}
                  </span>
                  <span className="text-muted text-xs">{formatDate(r.requested_at)}</span>
                </div>
                <div className="mt-1 text-xs text-muted flex flex-wrap gap-x-4 gap-y-1">
                  <span>Source: {r.source}</span>
                  {r.avm_fetched_at && r.avm_estimate != null && (
                    <span>
                      RentCast: {formatCurrency(Number(r.avm_estimate))}
                      {r.avm_low != null && r.avm_high != null
                        ? ` (${formatCurrency(Number(r.avm_low))}–${formatCurrency(Number(r.avm_high))})`
                        : ""}
                    </span>
                  )}
                  {r.avm_error && (
                    <span className="text-brand">AVM: {r.avm_error}</span>
                  )}
                </div>
                {r.message && (
                  <p className="mt-2 text-sm text-muted whitespace-pre-wrap">{r.message}</p>
                )}
              </div>
            ))}
          </div>
        </Card>
      )}

      {/* Automation (automated birthday / anniversary / drip queue) */}
      <Card className="p-4">
        <div className="flex items-center justify-between mb-3">
          <h2 className="text-sm font-medium">Automation</h2>
          <form action={toggleAutoTouchesOptOutAction.bind(null, id)}>
            <input
              type="hidden"
              name="opt_out"
              value={c.auto_touches_opt_out ? "false" : "true"}
            />
            <SubmitButton variant="secondary" size="sm">
              {c.auto_touches_opt_out ? "Resume auto touches" : "Pause auto touches"}
            </SubmitButton>
          </form>
        </div>
        {c.auto_touches_opt_out && (
          <p className="text-xs text-brand mb-3">
            Birthday + anniversary emails are paused for this contact. Lead
            drip and campaign sends still go out.
          </p>
        )}
        {scheduled.length === 0 ? (
          <p className="text-sm text-soft">
            No automated touches scheduled or sent yet.
          </p>
        ) : (
          <div className="divide-y divide-border">
            {scheduled.map((s) => {
              const label =
                s.kind === "drip_welcome" ? "Welcome drip" :
                s.kind === "drip_market" ? "Market update drip" :
                s.kind === "drip_cta" ? "Follow-up drip" :
                s.kind === "anniversary" ? "Home anniversary" :
                s.kind === "birthday" ? "Birthday" : s.kind;
              const status = s.sent_at
                ? `sent ${formatDate(s.sent_at)}`
                : s.cancelled_at
                  ? `cancelled ${formatDate(s.cancelled_at)}`
                  : s.error
                    ? `error: ${s.error}`
                    : `queued for ${formatDate(s.send_at)}`;
              const canCancel = !s.sent_at && !s.cancelled_at;
              const cancel = cancelScheduledTouchAction.bind(null, id, s.id);
              return (
                <div key={s.id} className="py-2 text-sm flex items-center justify-between gap-3">
                  <div>
                    <span className="font-medium">{label}</span>
                    <span className="text-muted"> · {status}</span>
                  </div>
                  {canCancel && (
                    <form action={cancel}>
                      <button className="text-xs text-muted hover:text-brand" aria-label="Cancel scheduled touch">
                        Cancel
                      </button>
                    </form>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </Card>

      {/* Edit */}
      <div>
        <h2 className="text-sm font-medium mb-3 text-foreground">Edit details</h2>
        <ContactForm action={updateAction} contact={c} submitLabel="Save changes" />
      </div>

      <div className="border-t border-border pt-6 space-y-3">
        <h2 className="font-display text-lg">Manage contact</h2>
        <div className="flex flex-wrap gap-2">
          <LinkButton href={`/contacts/${id}/merge`} variant="secondary" size="sm" className="min-h-11">
            <Merge size={14} /> Merge
          </LinkButton>
          <DeleteButton action={deleteAction} label="Delete contact" confirmText={`Delete ${c.display_name}? This cannot be undone.`} className="min-h-11" />
        </div>
      </div>
    </div>
  );
}
