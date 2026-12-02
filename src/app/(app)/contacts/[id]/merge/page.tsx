import { notFound, redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { duplicateMatch } from "@/lib/contact-match";
import type { Contact } from "@/lib/types";
import { mergeContactsAction } from "../../actions";
import { MergePickView, MergeReviewView, type PickRow, type RelatedCounts } from "./_MergeView";

export const dynamic = "force-dynamic";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const COUNT_TABLES: [string, keyof RelatedCounts][] = [
  ["transactions", "deals"],
  ["listings", "listings"],
  ["buyer_engagements", "buyers"],
  ["reminders", "reminders"],
  ["contact_tags", "tags"],
  ["campaign_contacts", "campaigns"],
  ["home_valuations", "valuations"],
  ["home_value_requests", "inquiries"],
  ["scheduled_emails", "autoEmails"],
];

function emptyCounts(): RelatedCounts {
  return {
    deals: 0,
    listings: 0,
    buyers: 0,
    reminders: 0,
    tags: 0,
    campaigns: 0,
    valuations: 0,
    inquiries: 0,
    autoEmails: 0,
  };
}

type OtherRow = {
  id: string;
  display_name: string;
  role: string | null;
  emails: string[] | null;
  phones: string[] | null;
  street: string | null;
  city: string | null;
  state: string | null;
  zip: string | null;
};

export default async function MergeContactsPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ with?: string; q?: string }>;
}) {
  const { id } = await params;
  const sp = await searchParams;
  const supabase = await createClient();

  const { data: contactRow } = await supabase
    .from("contacts")
    .select("*")
    .eq("id", id)
    .single();
  if (!contactRow) notFound();
  const contact = contactRow as Contact;

  const withId = sp.with && UUID_RE.test(sp.with) && sp.with !== id ? sp.with : null;

  if (withId) {
    const { data: otherRow } = await supabase
      .from("contacts")
      .select("*")
      .eq("id", withId)
      .maybeSingle();
    if (!otherRow) redirect(`/contacts/${id}/merge`);
    const other = otherRow as Contact;

    const results = await Promise.all(
      COUNT_TABLES.map(([table]) =>
        supabase.from(table).select("contact_id").in("contact_id", [id, withId])
      )
    );
    const keepCounts = emptyCounts();
    const removeCounts = emptyCounts();
    results.forEach(({ data }, i) => {
      const key = COUNT_TABLES[i][1];
      for (const row of (data ?? []) as { contact_id: string }[]) {
        if (row.contact_id === id) keepCounts[key] += 1;
        else if (row.contact_id === withId) removeCounts[key] += 1;
      }
    });

    return (
      <MergeReviewView
        keep={contact}
        remove={other}
        keepCounts={keepCounts}
        removeCounts={removeCounts}
        mergeAction={mergeContactsAction.bind(null, id, withId)}
      />
    );
  }

  const { data: otherRows } = await supabase
    .from("contacts")
    .select("id, display_name, role, emails, phones, street, city, state, zip")
    .neq("id", id)
    .order("display_name");
  const others = (otherRows ?? []) as OtherRow[];
  const q = (sp.q || "").trim();

  const scored = others.map((o) => {
    const { reasons, score } = duplicateMatch(contact, o);
    const row: PickRow = {
      id: o.id,
      display_name: o.display_name,
      role: o.role,
      city: o.city,
      state: o.state,
      emails: o.emails,
      phones: o.phones,
      reasons,
    };
    return { row, score, other: o };
  });

  const suggestions = scored
    .filter((s) => s.score > 0)
    .sort((a, b) => b.score - a.score || a.row.display_name.localeCompare(b.row.display_name))
    .map((s) => s.row);

  const needle = q.toLowerCase();
  const results = scored
    .filter(({ other: o }) => {
      if (!needle) return true;
      const hay = [o.display_name, o.city, o.zip, o.street, ...(o.emails || []), ...(o.phones || [])]
        .filter(Boolean)
        .join(" ")
        .toLowerCase();
      return hay.includes(needle);
    })
    .map((s) => s.row);

  return (
    <MergePickView
      contact={{ id: contact.id, display_name: contact.display_name }}
      suggestions={suggestions}
      results={results}
      q={q}
    />
  );
}
