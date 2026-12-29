import Link from "next/link";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getSessionProfile } from "@/lib/session";
import { PageHeader } from "@/components/ui";
import { isClick2MailConfigured } from "@/lib/click2mail";
import { isOrderableSize, isOurImageUrl } from "@/lib/postcards";
import type { SegmentCriteria } from "@/lib/types";
import PostcardForm, { type FormContact, type FormInitial } from "./_PostcardForm";

export const dynamic = "force-dynamic";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default async function NewPostcardOrderPage({
  searchParams,
}: {
  searchParams: Promise<{ from?: string | string[] }>;
}) {
  const sp = await searchParams;
  const fromId = typeof sp.from === "string" && UUID_RE.test(sp.from) ? sp.from : null;
  const supabase = await createClient();
  const [session, { data: contacts }, { data: segments }, { data: links }, { data: settings }, { data: from }] =
    await Promise.all([
      getSessionProfile(),
      supabase
        .from("contacts")
        .select("id, display_name, role, street, city, state, zip, emails, phones")
        .order("display_name"),
      supabase.from("segments").select("id, name, criteria").order("name"),
      supabase.from("contact_tags").select("contact_id, tag_id"),
      supabase
        .from("postcard_settings")
        .select("live, return_name, return_street, return_city, return_state, return_zip")
        .eq("id", 1)
        .maybeSingle(),
      fromId
        ? supabase
            .from("postcard_orders")
            .select("name, audience, segment_id, size, front_image_url, message, qr_url")
            .eq("id", fromId)
            .maybeSingle()
        : Promise.resolve({ data: null }),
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

  const returnAddress =
    settings?.return_name &&
    settings?.return_street &&
    settings?.return_city &&
    settings?.return_state &&
    settings?.return_zip
      ? {
          name: settings.return_name,
          street: settings.return_street,
          city: settings.return_city,
          state: settings.return_state,
          zip: settings.return_zip,
        }
      : null;

  const sizeOk = from && isOrderableSize(from.size);
  const initial: FormInitial | null = from
    ? {
        name: from.name ?? "",
        audience: from.audience === "neighborhood" ? "neighborhood" : "contacts",
        segment_id: from.segment_id ?? "all",
        size: sizeOk ? from.size : "4.25x6",
        // The picture is cropped for its size, so only keep it when the size still exists.
        front_image_url: sizeOk && from.front_image_url && isOurImageUrl(from.front_image_url) ? from.front_image_url : null,
        message: from.message ?? "",
        qr_url: from.qr_url ?? "",
      }
    : null;

  const hasKey = isClick2MailConfigured();

  return (
    <div className="space-y-6">
      {back}
      <PageHeader title="Order postcards" />
      {!hasKey && (
        <div className="space-y-1 border border-border-strong bg-surface p-4">
          <h2 className="font-display text-xl text-foreground">Connect Click2Mail first</h2>
          <p className="text-sm text-muted">
            You can fill in the order, but prices and ordering need your Click2Mail user name and password.{" "}
            <Link href="/marketing/postcards" className="text-foreground underline">
              See how to add them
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
        live={!!settings?.live}
        returnAddress={returnAddress}
        initial={initial}
      />
    </div>
  );
}
