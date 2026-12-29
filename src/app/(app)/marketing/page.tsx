import Link from "next/link";
import { Megaphone, Filter, Plus, Users } from "lucide-react";
import { createClient } from "@/lib/supabase/server";
import { PageHeader, Card, Badge, Field, Input, Select, LinkButton } from "@/components/ui";
import SubmitButton from "@/components/SubmitButton";
import { matchContacts, describeCriteria } from "@/lib/segments";
import { formatDate } from "@/lib/format";
import { getSessionProfile } from "@/lib/session";
import { STATUS_LABEL, STATUS_TONE, SIZES, formatPacificTime, type PostcardStatus, type PostcardSize } from "@/lib/postcards";
import type { Contact, Segment, Campaign, SegmentCriteria, Transaction } from "@/lib/types";
import { skipsAnniversary } from "@/lib/anniversaries";
import { createSegmentAction, createCampaignAction } from "./actions";
import { AutoEmailsPanel } from "./_AutoEmails";

export const dynamic = "force-dynamic";

const KIND_LABEL: Record<string, string> = {
  postcard: "Postcard",
  card: "Card",
  mailer: "Mailer",
  other: "Other",
};

export default async function MarketingPage() {
  const supabase = await createClient();
  const [
    { data: segments },
    { data: campaigns },
    { data: contacts },
    { data: tags },
    { data: links },
    { data: txns },
    session,
    { data: postcardOrders },
    { data: postcardSettings },
    autoEmailRes,
  ] = await Promise.all([
      supabase.from("segments").select("*").order("created_at", { ascending: false }),
      supabase
        .from("campaigns")
        .select("id, name, kind, segment_id, scheduled_date, status")
        .order("created_at", { ascending: false }),
      supabase
        .from("contacts")
        .select("id, display_name, role, city, state, zip, emails, phones, birthday"),
      supabase.from("tags").select("id, name, color").order("name"),
      supabase.from("contact_tags").select("contact_id, tag_id"),
      supabase
        .from("transactions")
        .select("id, contact_id, client_name, closed_date, deal_type, address, no_anniversary_email"),
      getSessionProfile(),
      supabase
        .from("postcard_orders")
        .select("id, created_at, name, audience, size, recipient_count, status")
        .order("created_at", { ascending: false })
        .limit(3),
      supabase.from("postcard_settings").select("live").eq("id", 1).maybeSingle(),
      supabase.from("auto_email_settings").select("enabled").eq("id", 1).maybeSingle(),
    ]);
  const autoEmails = autoEmailRes.error || !autoEmailRes.data ? null : autoEmailRes.data.enabled === true;

  const tagsByContact = new Map<string, Set<string>>();
  for (const l of links ?? []) {
    const s = tagsByContact.get(l.contact_id) ?? new Set<string>();
    s.add(l.tag_id);
    tagsByContact.set(l.contact_id, s);
  }
  const allContacts = (contacts ?? []) as Pick<
    Contact,
    "id" | "display_name" | "role" | "city" | "state" | "zip" | "emails" | "phones" | "birthday"
  >[];
  const tagsById = new Map((tags ?? []).map((t) => [t.id, t.name]));

  const segCount = (c: SegmentCriteria) => matchContacts(allContacts, c, tagsByContact).length;
  const segById = new Map((segments ?? []).map((s) => [s.id, s as Segment]));

  // Upcoming milestones — the next 60 days of home anniversaries + birthdays.
  // Lives on the marketing page because that's the only place Ashley cares
  // about them (dashboard was removed; these drive mailer touches, not daily
  // workflow).
  const now = new Date();
  const nowStart = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const windowDays = 60;
  type Milestone = {
    key: string;
    kind: "anniversary" | "birthday";
    name: string;
    contactId: string | null;
    monthDay: string;
    nextDate: Date;
    years: number | null;
  };
  function nextOccurrence(monthDay: string): Date {
    const m = Number(monthDay.slice(0, 2));
    const d = Number(monthDay.slice(3, 5));
    const thisYear = new Date(now.getFullYear(), m - 1, d);
    return thisYear >= nowStart
      ? thisYear
      : new Date(now.getFullYear() + 1, m - 1, d);
  }
  const allTxns = (txns ?? []) as Transaction[];
  const anniversaries: Milestone[] = allTxns
    .filter((t) => t.closed_date && !skipsAnniversary(t, allTxns))
    .map((t) => {
      const monthDay = (t.closed_date as string).slice(5);
      const next = nextOccurrence(monthDay);
      return {
        key: `annv:${t.id}`,
        kind: "anniversary" as const,
        name: t.client_name,
        contactId: t.contact_id,
        monthDay,
        nextDate: next,
        years: next.getFullYear() - Number((t.closed_date as string).slice(0, 4)),
      };
    })
    .filter((m) => m.years !== null && m.years >= 1);
  const birthdays: Milestone[] = allContacts
    .filter((c) => c.birthday)
    .map((c) => {
      const monthDay = (c.birthday as string).slice(5);
      return {
        key: `bday:${c.id}`,
        kind: "birthday" as const,
        name: c.display_name,
        contactId: c.id,
        monthDay,
        nextDate: nextOccurrence(monthDay),
        years: null,
      };
    });
  const upcomingMilestones: Milestone[] = [...anniversaries, ...birthdays]
    .filter((m) => {
      const diff =
        (m.nextDate.getTime() - nowStart.getTime()) / (1000 * 60 * 60 * 24);
      return diff >= 0 && diff <= windowDays;
    })
    .sort((a, b) => a.nextDate.getTime() - b.nextDate.getTime())
    .slice(0, 20);
  const fmtNextDate = (d: Date) =>
    d.toLocaleDateString("en-US", { month: "short", day: "numeric" });

  return (
    <div className="space-y-8">
      <PageHeader title="Marketing" subtitle="Build mailing segments and track campaigns" />

      {/* Upcoming anniversaries + birthdays — the one thing this page needs
          to surface besides segments and campaigns. */}
      <section className="space-y-3">
        {upcomingMilestones.length > 0 && (
          <>
          <div className="flex items-end justify-between">
            <div>
              <h2 className="font-display text-2xl text-foreground">Upcoming touches</h2>
              <p className="text-sm text-muted mt-1">
                Home anniversaries and birthdays in the next 60 days.
              </p>
            </div>
          </div>
          <Card className="divide-y divide-border">
            {upcomingMilestones.map((m) => (
              <Link
                key={m.key}
                href={m.contactId ? `/contacts/${m.contactId}` : "/contacts"}
                className="flex items-center justify-between gap-4 p-4 hover:bg-sand"
              >
                <div className="min-w-0 flex items-center gap-3">
                  <span className="eyebrow w-24 flex-shrink-0">
                    {m.kind === "anniversary" ? "Anniversary" : "Birthday"}
                  </span>
                  <span className="text-sm font-medium truncate">{m.name}</span>
                </div>
                <span className="text-xs text-muted whitespace-nowrap">
                  {fmtNextDate(m.nextDate)}
                  {m.years != null ? ` · ${m.years} yr${m.years === 1 ? "" : "s"}` : ""}
                </span>
              </Link>
            ))}
          </Card>
          </>
        )}
        {autoEmails === null ? (
          <p role="alert" className="text-sm text-brand">
            Could not check whether automatic emails are on. Reload the page.
          </p>
        ) : (
          <AutoEmailsPanel enabled={autoEmails} isAdmin={session.isAdmin} />
        )}
      </section>

      <section className="space-y-3">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
          <div className="min-w-0">
            <h2 className="font-display text-2xl text-foreground">Postcards</h2>
            <p className="text-sm text-muted mt-1">
              Mail real postcards through Click2Mail to your contacts or to a mailing list.
            </p>
          </div>
          {session.isAdmin && (
            <LinkButton href="/marketing/postcards/new" className="min-h-11 w-full sm:w-auto">
              Order postcards
            </LinkButton>
          )}
        </div>
        {!postcardSettings?.live && (
          <p className="text-sm text-muted">Practice mode is on. Nothing is mailed or charged.</p>
        )}
        {(postcardOrders ?? []).length > 0 && (
          <Card className="divide-y divide-border">
            {(postcardOrders ?? []).map((o) => (
              <Link
                key={o.id}
                href={`/marketing/postcards/${o.id}`}
                className="flex items-center justify-between gap-3 p-4 hover:bg-sand"
              >
                <div className="min-w-0">
                  <div className="text-sm font-medium text-foreground [overflow-wrap:anywhere]">{o.name}</div>
                  <div className="text-xs text-muted">
                    {o.recipient_count.toLocaleString("en-US")}{" "}
                    {o.audience === "neighborhood" ? "homes" : "cards"} ·{" "}
                    {SIZES[o.size as PostcardSize]?.label ?? o.size} · {formatPacificTime(o.created_at)}
                  </div>
                </div>
                <Badge tone={STATUS_TONE[o.status as PostcardStatus]} className="shrink-0 whitespace-nowrap">
                  {STATUS_LABEL[o.status as PostcardStatus] ?? o.status}
                </Badge>
              </Link>
            ))}
          </Card>
        )}
        <Link href="/marketing/postcards" className="inline-flex min-h-11 items-center text-sm text-foreground underline">
          All postcard orders
        </Link>
      </section>

      {/* Segments */}
      <section className="space-y-4">
        <h2 className="text-sm font-semibold flex items-center gap-2">
          <Filter size={15} /> Segments
        </h2>

        {(segments ?? []).length > 0 && (
          <Card className="divide-y divide-slate-100 dark:divide-slate-800">
            {(segments ?? []).map((s) => (
              <Link
                key={s.id}
                href={`/marketing/segments/${s.id}`}
                className="flex items-center justify-between gap-3 p-4 hover:bg-slate-50 dark:hover:bg-slate-800/50"
              >
                <div className="min-w-0">
                  <div className="font-medium [overflow-wrap:anywhere]">{s.name}</div>
                  <div className="text-xs text-slate-500 dark:text-slate-400 [overflow-wrap:anywhere]">
                    {describeCriteria(
                      (s as Segment).criteria,
                      (s as Segment).criteria.tag_id
                        ? tagsById.get((s as Segment).criteria.tag_id!)
                        : undefined
                    )}
                  </div>
                </div>
                <Badge tone="planned" className="shrink-0 whitespace-nowrap">
                  <Users size={12} className="mr-1" /> {segCount((s as Segment).criteria)}
                </Badge>
              </Link>
            ))}
          </Card>
        )}

        <Card className="p-5">
          <h3 className="text-sm font-medium mb-3 flex items-center gap-2">
            <Plus size={14} /> New segment
          </h3>
          <form action={createSegmentAction} className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <Field label="Name">
                <Input name="name" required placeholder="e.g. Past sellers in Sacramento" />
              </Field>
              <Field label="Description">
                <Input name="description" />
              </Field>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <Field label="Role">
                <Select name="role" defaultValue="">
                  <option value="">Any</option>
                  <option value="buyer">Buyer</option>
                  <option value="seller">Seller</option>
                  <option value="both">Buyer &amp; Seller</option>
                </Select>
              </Field>
              <Field label="City">
                <Input name="city" placeholder="Any" />
              </Field>
              <Field label="ZIP starts with">
                <Input name="zip" placeholder="Any" />
              </Field>
              <Field label="Tag">
                <Select name="tag_id" defaultValue="">
                  <option value="">Any</option>
                  {(tags ?? []).map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name}
                    </option>
                  ))}
                </Select>
              </Field>
            </div>
            <div className="flex items-center justify-between">
              <label className="inline-flex items-center gap-2 text-sm">
                <input type="checkbox" name="has_email" /> Only contacts with email
              </label>
              <SubmitButton variant="secondary" size="sm">
                Create segment
              </SubmitButton>
            </div>
          </form>
        </Card>
      </section>

      {/* Campaigns */}
      <section className="space-y-4">
        <h2 className="text-sm font-semibold flex items-center gap-2">
          <Megaphone size={15} /> Campaigns
        </h2>

        {(campaigns ?? []).length > 0 && (
          <Card className="divide-y divide-slate-100 dark:divide-slate-800">
            {(campaigns ?? []).map((c) => {
              const seg = (c as Campaign).segment_id ? segById.get((c as Campaign).segment_id!) : null;
              return (
                <Link
                  key={c.id}
                  href={`/marketing/campaigns/${c.id}`}
                  className="flex items-center justify-between gap-3 p-4 hover:bg-slate-50 dark:hover:bg-slate-800/50"
                >
                  <div className="min-w-0">
                    <div className="font-medium flex flex-wrap items-baseline gap-x-2">
                      <span className="min-w-0 [overflow-wrap:anywhere]">{c.name}</span>
                      <span className="text-xs text-slate-400 shrink-0">{KIND_LABEL[(c as Campaign).kind]}</span>
                    </div>
                    <div className="text-xs text-slate-500 dark:text-slate-400 [overflow-wrap:anywhere]">
                      {seg ? seg.name : "No segment"}
                      {(c as Campaign).scheduled_date ? ` · ${formatDate((c as Campaign).scheduled_date)}` : ""}
                    </div>
                  </div>
                  <Badge tone={(c as Campaign).status} className="shrink-0 whitespace-nowrap">{(c as Campaign).status.replace("_", " ")}</Badge>
                </Link>
              );
            })}
          </Card>
        )}

        <Card className="p-5">
          <h3 className="text-sm font-medium mb-3 flex items-center gap-2">
            <Plus size={14} /> New campaign
          </h3>
          <form action={createCampaignAction} className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <Field label="Name">
                <Input name="name" required placeholder="e.g. 2026 Holiday cards" />
              </Field>
              <Field label="Type">
                <Select name="kind" defaultValue="postcard">
                  <option value="postcard">Postcard</option>
                  <option value="card">Card</option>
                  <option value="mailer">Mailer</option>
                  <option value="other">Other</option>
                </Select>
              </Field>
              <Field label="Target segment">
                <Select name="segment_id" defaultValue="">
                  <option value="">— None —</option>
                  {(segments ?? []).map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label="Scheduled date">
                <Input type="date" name="scheduled_date" />
              </Field>
            </div>
            <div className="flex justify-end">
              <SubmitButton variant="secondary" size="sm">
                Create campaign
              </SubmitButton>
            </div>
          </form>
        </Card>
      </section>
    </div>
  );
}
