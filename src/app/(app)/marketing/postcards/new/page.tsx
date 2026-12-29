import Link from "next/link";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getSessionProfile } from "@/lib/session";
import { PageHeader } from "@/components/ui";
import { isThanksIoConfigured } from "@/lib/thanksio";
import type { SegmentCriteria } from "@/lib/types";
import PostcardForm, { type FormContact } from "./_PostcardForm";

export const dynamic = "force-dynamic";

export default async function NewPostcardOrderPage() {
  const supabase = await createClient();
  const [session, { data: contacts }, { data: segments }, { data: links }, { data: listings }, { data: settings }] =
    await Promise.all([
      getSessionProfile(),
      supabase
        .from("contacts")
        .select("id, display_name, first_name, role, street, city, state, zip, emails, phones")
        .order("display_name"),
      supabase.from("segments").select("id, name, criteria").order("name"),
      supabase.from("contact_tags").select("contact_id, tag_id"),
      supabase
        .from("listings")
        .select("id, address, city, state, zip")
        .eq("status", "active")
        .order("address"),
      supabase.from("postcard_settings").select("live, return_name, return_street, return_city, return_state, return_zip").eq("id", 1).maybeSingle(),
    ]);

  if (!session.user) redirect("/login");

  const back = (
    <div>
      <Link href="/marketing/postcards" className="text-sm text-muted hover:underline">
        ← Postcards
      </Link>
    </div>
  );

  if (!session.isAdmin) {
    return (
      <div className="space-y-6">
        {back}
        <PageHeader title="Order postcards" />
        <p className="text-sm text-muted">Only an admin can order postcards. Ask an admin if you need some sent.</p>
      </div>
    );
  }

  const hasReturnAddress = !!(
    settings?.return_name &&
    settings?.return_street &&
    settings?.return_city &&
    settings?.return_state &&
    settings?.return_zip
  );

  const hasKey = isThanksIoConfigured();

  return (
    <div className="space-y-6">
      {back}
      <PageHeader title="Order postcards" />
      {!hasKey && (
        <div className="space-y-1 border border-border-strong bg-surface p-4">
          <h2 className="font-display text-xl text-foreground">Add your thanks.io key first</h2>
          <p className="text-sm text-muted">
            You can fill in the order, but prices and ordering need the key.{" "}
            <Link href="/marketing/postcards" className="text-foreground underline">
              See how to add it
            </Link>
          </p>
        </div>
      )}
      <PostcardForm
        hasKey={hasKey}
        contacts={(contacts ?? []).map((c) => ({
          ...c,
          emails: c.emails ?? [],
          phones: c.phones ?? [],
        })) as FormContact[]}
        segments={(segments ?? []).map((s) => ({
          id: s.id,
          name: s.name,
          criteria: (s.criteria ?? {}) as SegmentCriteria,
        }))}
        links={links ?? []}
        listings={listings ?? []}
        live={!!settings?.live}
        hasReturnAddress={hasReturnAddress}
      />
    </div>
  );
}
