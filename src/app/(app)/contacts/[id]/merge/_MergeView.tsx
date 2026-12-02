import Link from "next/link";
import type { ReactNode } from "react";
import { Badge, Button, Card, Input, LinkButton, PageHeader } from "@/components/ui";
import SubmitButton from "@/components/SubmitButton";
import { formatDate, formatRole } from "@/lib/format";
import type { Contact } from "@/lib/types";

export type RelatedCounts = {
  deals: number;
  listings: number;
  buyers: number;
  reminders: number;
  tags: number;
  campaigns: number;
  valuations: number;
  inquiries: number;
  autoEmails: number;
};

export type PickRow = {
  id: string;
  display_name: string;
  role: string | null;
  city: string | null;
  state: string | null;
  emails: string[] | null;
  phones: string[] | null;
  reasons: string[];
};

function BackLink({ href, label }: { href: string; label: string }) {
  return (
    <div>
      <Link href={href} className="text-sm text-muted hover:text-foreground break-words">
        ← {label}
      </Link>
    </div>
  );
}

function PickList({ contactId, rows }: { contactId: string; rows: PickRow[] }) {
  return (
    <Card>
      {rows.length === 0 ? (
        <p className="p-4 text-sm text-muted">No contacts match.</p>
      ) : (
        <div className="divide-y divide-border">
          {rows.map((row) => {
            const details = [
              [row.city, row.state].filter(Boolean).join(", "),
              row.emails?.[0],
              row.phones?.[0],
            ].filter(Boolean);
            return (
              <Link
                key={row.id}
                href={`/contacts/${contactId}/merge?with=${row.id}`}
                className="block p-4 hover:bg-sand min-w-0"
              >
                <div className="flex flex-wrap items-center gap-2 min-w-0">
                  <span className="font-medium text-foreground break-words min-w-0">
                    {row.display_name}
                  </span>
                  {row.role && <Badge tone={row.role}>{formatRole(row.role)}</Badge>}
                </div>
                {details.length > 0 && (
                  <p className="mt-1 text-xs text-muted break-words">{details.join(" · ")}</p>
                )}
                {row.reasons.length > 0 && (
                  <p className="mt-1 text-xs text-brand">{row.reasons.join(" · ")}</p>
                )}
              </Link>
            );
          })}
        </div>
      )}
    </Card>
  );
}

export function MergePickView({
  contact,
  suggestions,
  results,
  q,
}: {
  contact: { id: string; display_name: string };
  suggestions: PickRow[];
  results: PickRow[];
  q: string;
}) {
  return (
    <div className="space-y-6">
      <BackLink href={`/contacts/${contact.id}`} label={contact.display_name} />

      <PageHeader
        title="Merge contacts"
        subtitle={`Pick the duplicate of ${contact.display_name}. You will review everything before it changes.`}
      />

      <form method="get" className="flex flex-wrap items-center gap-2">
        <Input
          name="q"
          defaultValue={q}
          placeholder="Search by name, email, phone or address"
          className="flex-1 min-w-[12rem]"
        />
        <Button type="submit" variant="secondary">
          Search
        </Button>
        {q && (
          <Link
            href={`/contacts/${contact.id}/merge`}
            className="text-sm text-muted hover:text-foreground"
          >
            Clear
          </Link>
        )}
      </form>

      {!q && suggestions.length > 0 && (
        <section className="space-y-3">
          <h2 className="font-display text-lg text-foreground">Possible duplicates</h2>
          <PickList contactId={contact.id} rows={suggestions} />
        </section>
      )}

      <section className="space-y-3">
        <h2 className="font-display text-lg text-foreground">{q ? "Results" : "All contacts"}</h2>
        <PickList contactId={contact.id} rows={results} />
      </section>
    </div>
  );
}

const COUNT_LABELS: [keyof RelatedCounts, string, string][] = [
  ["deals", "deal", "deals"],
  ["listings", "listing", "listings"],
  ["buyers", "buyer record", "buyer records"],
  ["reminders", "reminder", "reminders"],
  ["tags", "tag", "tags"],
  ["campaigns", "campaign", "campaigns"],
  ["valuations", "home value check", "home value checks"],
  ["inquiries", "lead inquiry", "lead inquiries"],
  ["autoEmails", "automatic email", "automatic emails"],
];

function linkedSummary(counts: RelatedCounts): string {
  const parts = COUNT_LABELS.filter(([key]) => counts[key] > 0).map(
    ([key, one, many]) => `${counts[key]} ${counts[key] === 1 ? one : many}`
  );
  return parts.length > 0 ? parts.join(" · ") : "None";
}

function ContactCard({
  label,
  contact,
  counts,
}: {
  label: string;
  contact: Contact;
  counts: RelatedCounts;
}) {
  const address = [contact.street, contact.city, contact.state, contact.zip]
    .filter(Boolean)
    .join(", ");
  const rows: [string, ReactNode][] = [];
  if (contact.emails?.length)
    rows.push([
      "Emails",
      contact.emails.map((e) => (
        <span key={e} className="block">
          {e}
        </span>
      )),
    ]);
  if (contact.phones?.length)
    rows.push([
      "Phones",
      contact.phones.map((p) => (
        <span key={p} className="block">
          {p}
        </span>
      )),
    ]);
  if (address) rows.push(["Address", address]);
  if (contact.birthday) rows.push(["Birthday", formatDate(contact.birthday)]);
  rows.push(["Linked records", linkedSummary(counts)]);

  return (
    <Card className="p-4 space-y-3 min-w-0">
      <p className="eyebrow">{label}</p>
      <h2 className="font-display text-lg text-foreground break-words">{contact.display_name}</h2>
      {contact.role && <Badge tone={contact.role}>{formatRole(contact.role)}</Badge>}
      <dl className="space-y-2">
        {rows.map(([term, value]) => (
          <div key={term}>
            <dt className="text-xs text-muted">{term}</dt>
            <dd className="text-sm text-foreground break-words">{value}</dd>
          </div>
        ))}
      </dl>
    </Card>
  );
}

export function MergeReviewView({
  keep,
  remove,
  keepCounts,
  removeCounts,
  mergeAction,
}: {
  keep: Contact;
  remove: Contact;
  keepCounts: RelatedCounts;
  removeCounts: RelatedCounts;
  mergeAction: () => void | Promise<void>;
}) {
  const rolesDiffer = !!keep.role && !!remove.role && keep.role !== remove.role;
  const keepStreet = (keep.street ?? "").trim().toLowerCase();
  const removeStreet = (remove.street ?? "").trim().toLowerCase();
  const streetsDiffer = !!keepStreet && !!removeStreet && keepStreet !== removeStreet;
  const unsubscribedName = keep.unsubscribed_at
    ? keep.display_name
    : remove.unsubscribed_at
      ? remove.display_name
      : null;
  const pausedName = keep.auto_touches_opt_out
    ? keep.display_name
    : remove.auto_touches_opt_out
      ? remove.display_name
      : null;

  return (
    <div className="space-y-6">
      <BackLink href={`/contacts/${keep.id}`} label={keep.display_name} />

      <PageHeader title="Merge contacts" subtitle="Review before merging. This cannot be undone." />

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <ContactCard label="Keeping" contact={keep} counts={keepCounts} />
        <ContactCard label="Merging in, then deleting" contact={remove} counts={removeCounts} />
      </div>

      <Card className="p-4">
        <h2 className="font-display text-lg text-foreground">What happens</h2>
        <ul className="mt-2 space-y-1.5 text-sm list-disc pl-5 break-words">
          <li>The name stays {keep.display_name}.</li>
          <li>Emails, phones and tags from both are combined.</li>
          <li>
            Blank details on {keep.display_name}, such as address, role and birthday, are filled in from {remove.display_name}.
          </li>
          <li>
            Everything linked to {remove.display_name} moves over: deals, listings, buyer records, reminders and email history.
          </li>
          <li>
            {remove.display_name}&rsquo;s notes are added to the notes, with a line saying when the merge happened.
          </li>
          {rolesDiffer && (
            <li>One is a buyer and the other a seller, so the merged contact becomes Buyer &amp; Seller.</li>
          )}
          {streetsDiffer && (
            <li>{keep.display_name}&rsquo;s address is kept. The other address is saved in the notes.</li>
          )}
          {unsubscribedName && (
            <li>{unsubscribedName} has unsubscribed from emails, so the merged contact stays unsubscribed.</li>
          )}
          {pausedName && (
            <li>Automatic birthday and anniversary emails are paused on {pausedName}, so they stay paused.</li>
          )}
          <li>{remove.display_name} is then deleted.</li>
        </ul>
      </Card>

      <div className="flex flex-wrap gap-3 items-center">
        <form action={mergeAction} className="max-w-full">
          <SubmitButton className="max-w-full whitespace-normal! text-left">
            Merge into {keep.display_name}
          </SubmitButton>
        </form>
        <LinkButton
          variant="secondary"
          href={`/contacts/${remove.id}/merge?with=${keep.id}`}
          className="max-w-full whitespace-normal! text-left"
        >
          Keep {remove.display_name} instead
        </LinkButton>
        <Link href={`/contacts/${keep.id}/merge`} className="text-sm text-muted hover:text-foreground">
          Pick a different contact
        </Link>
        <Link href={`/contacts/${keep.id}`} className="text-sm text-muted hover:text-foreground">
          Cancel
        </Link>
      </div>
    </div>
  );
}
